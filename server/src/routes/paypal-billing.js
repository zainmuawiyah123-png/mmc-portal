'use strict';
/**
 * PayPal subscription checkout for the contractor tender directory only.
 * Entitlements are granted exclusively after a verified PAYMENT.SALE.COMPLETED webhook.
 */
const express = require('express');
const config = require('../config');
const { getDB, uid } = require('../db');
const A = require('../lib/auth');
const { wrap, E } = require('../lib/errors');
const { audit } = require('../lib/audit');

const router = express.Router();
const auth = A.requireAuth;

function paypalBase() {
  return config.PAYPAL.mode === 'live'
    ? 'https://api-m.paypal.com'
    : 'https://api-m.sandbox.paypal.com';
}
function checkoutConfigured() {
  return !!(config.PAYPAL.clientId && config.PAYPAL.clientSecret && config.PAYPAL.planTenders10);
}
function webhookConfigured() {
  return !!(config.PAYPAL.clientId && config.PAYPAL.clientSecret && config.PAYPAL.webhookId);
}
async function accessToken() {
  if (!config.PAYPAL.clientId || !config.PAYPAL.clientSecret) throw new Error('PayPal credentials are not configured.');
  const basic = Buffer.from(config.PAYPAL.clientId + ':' + config.PAYPAL.clientSecret).toString('base64');
  const response = await fetch(paypalBase() + '/v1/oauth2/token', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials'
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error('PayPal OAuth failed (' + response.status + ').');
  return data.access_token;
}
async function paypalRequest(path, options = {}) {
  const token = await accessToken();
  const response = await fetch(paypalBase() + path, {
    ...options,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error('PayPal API request failed (' + response.status + ').');
    err.status = response.status;
    err.details = data;
    throw err;
  }
  return data;
}
async function assertMonthlyUsdPlan(planId, expectedAmount) {
  const plan = await paypalRequest('/v1/billing/plans/' + encodeURIComponent(planId), { method: 'GET' });
  const cycles = Array.isArray(plan.billing_cycles) ? plan.billing_cycles : [];
  if (String(plan.status || '').toUpperCase() !== 'ACTIVE' || cycles.length !== 1) {
    throw E.conflict('خطة PayPal غير نشطة أو تحتوي على دورة/تجربة إضافية. راجع إعداد الخطة قبل استقبال الدفع.');
  }
  const cycle = cycles[0] || {};
  const frequency = cycle.frequency || {};
  const fixed = cycle.pricing_scheme && cycle.pricing_scheme.fixed_price || {};
  const amount = Number(fixed.value);
  if (String(cycle.tenure_type || '').toUpperCase() !== 'REGULAR' ||
      String(frequency.interval_unit || '').toUpperCase() !== 'MONTH' ||
      Number(frequency.interval_count) !== 1 ||
      String(fixed.currency_code || '').toUpperCase() !== 'USD' ||
      !Number.isFinite(amount) || Math.abs(amount - Number(expectedAmount)) > 0.001) {
    throw E.conflict('سعر أو عملة أو دورة خطة PayPal لا تطابق باقة MMC. لم يبدأ الدفع.');
  }
  return plan;
}

function publicBase(req) {
  const configuredBase = String(config.PAYPAL.publicUrl || '').replace(/\/+$/, '');
  if (configuredBase) return configuredBase;
  return req.protocol + '://' + req.get('host');
}
function dbHasConsultingFirmMembership(userId) {
  return !!getDB().prepare('SELECT 1 FROM consulting_firm_members WHERE user_id=?').get(userId);
}

function subscriptionIdFromEvent(event) {
  const r = event && event.resource || {};
  return r.billing_agreement_id || r.id || r.subscription_id || null;
}
async function verifyWebhook(req) {
  const h = req.headers;
  const transmissionId = h['paypal-transmission-id'];
  const transmissionTime = h['paypal-transmission-time'];
  const certUrl = h['paypal-cert-url'];
  const authAlgo = h['paypal-auth-algo'];
  const transmissionSig = h['paypal-transmission-sig'];
  if (!transmissionId || !transmissionTime || !certUrl || !authAlgo || !transmissionSig || !config.PAYPAL.webhookId) return false;
  const result = await paypalRequest('/v1/notifications/verify-webhook-signature', {
    method: 'POST',
    body: JSON.stringify({
      auth_algo: authAlgo,
      cert_url: certUrl,
      transmission_id: transmissionId,
      transmission_sig: transmissionSig,
      transmission_time: transmissionTime,
      webhook_id: config.PAYPAL.webhookId,
      webhook_event: req.body
    })
  });
  return result.verification_status === 'SUCCESS';
}

router.post('/create-subscription', auth, wrap(async (req, res) => {
  if (!webhookConfigured()) throw E.conflict('يجب إكمال إعداد Webhook في PayPal قبل استقبال أي اشتراك.');
  if (req.user.role !== 'contractor') throw E.forbidden('اشتراك دليل العطاءات متاح لحساب المقاول فقط.');
  const db = getDB();
  const plan = db.prepare("SELECT key, audience, price_month FROM plans WHERE key='tenders_10'").get();
  if (!plan || plan.audience !== 'tenders' || Number(plan.price_month) !== 10) throw E.conflict('تعذر التحقق من باقة العطاءات الشهرية.');
  await assertMonthlyUsdPlan(config.PAYPAL.planTenders10, 10);
  // Do not start a second PayPal checkout when the contractor already has a paid
  // tender entitlement from PayPal, CliQ, or bank transfer.
  if (A.hasActivePaidSubscription(req.user.id, 'tenders')) {
    throw E.conflict('لديك اشتراك عطاءات فعّال بالفعل. لا حاجة لإنشاء اشتراك جديد.');
  }
  const existing = db.prepare("SELECT paypal_subscription_id, approval_url FROM paypal_tender_subscriptions WHERE user_id=? AND status='pending' ORDER BY created_at DESC LIMIT 1").get(req.user.id);
  if (existing && existing.approval_url) return res.json({ subscriptionId: existing.paypal_subscription_id, approvalUrl: existing.approval_url, reused: true });

  const base = publicBase(req);
  const created = await paypalRequest('/v1/billing/subscriptions', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      plan_id: config.PAYPAL.planTenders10,
      custom_id: req.user.id,
      application_context: {
        brand_name: 'MMC Ecosystem',
        user_action: 'SUBSCRIBE_NOW',
        shipping_preference: 'NO_SHIPPING',
        return_url: base + '/portal/pt-9f3c7a1e5b2d/billing.html?audience=tenders&paypal=return',
        cancel_url: base + '/portal/pt-9f3c7a1e5b2d/billing.html?audience=tenders&paypal=cancel'
      }
    })
  });
  const approval = (created.links || []).find((link) => link.rel === 'approve');
  if (!created.id || !approval || !approval.href) throw E.conflict('لم يُرجع PayPal رابط الموافقة على الاشتراك.');
  db.prepare(`INSERT INTO paypal_tender_subscriptions
    (id,user_id,paypal_subscription_id,paypal_plan_id,status,approval_url,created_at,updated_at)
    VALUES (?,?,?,?, 'pending', ?, unixepoch(), unixepoch())`)
    .run(uid('ppsub_'), req.user.id, created.id, config.PAYPAL.planTenders10, approval.href);
  audit({ action: 'paypal_subscription_created', entity: 'paypal_subscription', entityId: created.id, userId: req.user.id, ip: req.ip, detail: { mode: config.PAYPAL.mode, plan: 'tenders_10' } });
  res.status(201).json({ subscriptionId: created.id, approvalUrl: approval.href, status: 'pending' });
}));

async function reconcileFirstPayment(linked) {
  const details = await paypalRequest('/v1/billing/subscriptions/' + encodeURIComponent(linked.paypal_subscription_id), { method: 'GET' });
  if (details.status !== 'ACTIVE' || details.plan_id !== config.PAYPAL.planTenders10 || details.custom_id !== linked.user_id) return false;

  const nextBilling = details.billing_info && details.billing_info.next_billing_time;
  const nextBillingMs = nextBilling ? Date.parse(nextBilling) : NaN;
  if (!Number.isFinite(nextBillingMs)) return false;

  const createdAt = Number(linked.created_at || Math.floor(Date.now() / 1000));
  const startTime = new Date(Math.max(0, createdAt - 86400) * 1000).toISOString();
  const endTime = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  const txPath = '/v1/billing/subscriptions/' + encodeURIComponent(linked.paypal_subscription_id) +
    '/transactions?start_time=' + encodeURIComponent(startTime) + '&end_time=' + encodeURIComponent(endTime);
  const txData = await paypalRequest(txPath, { method: 'GET' });
  const transactions = Array.isArray(txData.transactions) ? txData.transactions : [];
  const paid = transactions.find((tx) => {
    const gross = tx.amount_with_breakdown && tx.amount_with_breakdown.gross_amount || {};
    return String(tx.status || '').toUpperCase() === 'COMPLETED' &&
      String(gross.currency_code || '').toUpperCase() === 'USD' &&
      Math.abs(Number(gross.value) - 10) <= 0.001;
  });
  const paidTransactionId = paid && paid.id;
  if (!paidTransactionId) return false;

  const db = getDB();
  const now = Math.floor(Date.now() / 1000);
  const endsAt = Math.floor(nextBillingMs / 1000);
  const syntheticEventId = 'reconcile:' + String(paidTransactionId);
  const applied = db.transaction(() => {
    const eventInsert = db.prepare('INSERT OR IGNORE INTO paypal_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())')
      .run(syntheticEventId, 'PAYMENT.SALE.COMPLETED');
    if (!eventInsert.changes) return false;
    const local = db.prepare("SELECT id FROM subscriptions WHERE user_id=? AND plan_key='tenders_10' AND source='paypal' ORDER BY started_at DESC LIMIT 1").get(linked.user_id);
    if (local) {
      db.prepare("UPDATE subscriptions SET status='active', started_at=?, ends_at=? WHERE id=?").run(now, endsAt, local.id);
    } else {
      db.prepare("INSERT INTO subscriptions (id,user_id,plan_key,status,source,started_at,ends_at) VALUES (?,?,?,'active','paypal',?,?)")
        .run(uid('sub_'), linked.user_id, 'tenders_10', now, endsAt);
    }
    db.prepare("UPDATE paypal_tender_subscriptions SET status='active', updated_at=unixepoch() WHERE paypal_subscription_id=?")
      .run(linked.paypal_subscription_id);
    return true;
  })();
  if (applied) {
    audit({ action: 'paypal_subscription_activated', entity: 'paypal_subscription', entityId: linked.paypal_subscription_id, userId: linked.user_id, detail: { transactionId: paidTransactionId, source: 'verified_paypal_transaction_reconciliation' } });
  }
  return true;
}

const PAYPAL_PLAN_MAP = {
  starter: { audience: 'contractor', role: 'contractor', configKey: 'contractorStarter' },
  pro: { audience: 'contractor', role: 'contractor', configKey: 'contractorPro' },
  ent: { audience: 'contractor', role: 'contractor', configKey: 'contractorEnterprise' },
  consultant_20: { audience: 'consultant', role: 'consultant', configKey: 'consultant20' },
  mmc_ai_standard: { audience: 'mmc_ai', roles: ['contractor','consultant'], configKey: 'mmcAiStandard' },
  mmc_ai_professional: { audience: 'mmc_ai', roles: ['contractor','consultant'], configKey: 'mmcAiProfessional' },
};

router.get('/mmc-ai-plans', auth, wrap(async (req,res)=>{
  const account=getDB().prepare('SELECT access_purpose FROM users WHERE id=?').get(req.user.id);
  const eligible=!!account && ['mmc_ai','mmc_ai_demo'].includes(account.access_purpose);
  const standardConfigured=webhookConfigured() && !!config.PAYPAL.plans.mmcAiStandard;
  const professionalConfigured=webhookConfigured() && !!config.PAYPAL.plans.mmcAiProfessional;
  const active=A.hasActivePaidSubscription(req.user.id,'mmc_ai');
  const activePlan=active ? getDB().prepare("SELECT p.key FROM subscriptions s JOIN plans p ON p.key=s.plan_key WHERE s.user_id=? AND s.status='active' AND p.audience='mmc_ai' AND (s.ends_at IS NULL OR s.ends_at>unixepoch()) ORDER BY s.started_at DESC LIMIT 1").get(req.user.id)?.key||null : null;
  res.setHeader('Cache-Control','no-store');
  res.json({eligible,configured:standardConfigured||professionalConfigured,active,activePlan,
    plans:{mmc_ai_standard:standardConfigured,mmc_ai_professional:professionalConfigured}});
}));

router.post('/create-plan-subscription', auth, wrap(async (req, res) => {
  const planKey = String(req.body && req.body.planKey || '');
  const mapping = PAYPAL_PLAN_MAP[planKey];
  if (!mapping || (mapping.role && req.user.role !== mapping.role) || (mapping.roles && !mapping.roles.includes(req.user.role))) throw E.forbidden('هذه الباقة غير متاحة لنوع حسابك.');
  // A consultant role is also used by individual evaluators. Only verified
  // consulting-firm members may purchase the independent consultant plan.
  if (mapping.audience === 'consultant' && !dbHasConsultingFirmMembership(req.user.id)) {
    throw E.forbidden('اشتراك المكتب الاستشاري متاح لأعضاء المكاتب الاستشارية المسجلين فقط.');
  }
  if (!webhookConfigured()) throw E.conflict('يجب إكمال إعداد Webhook في PayPal قبل استقبال أي اشتراك.');
  if (mapping.audience === 'mmc_ai') {
    const aiAccount = getDB().prepare("SELECT access_purpose FROM users WHERE id=?").get(req.user.id);
    if (!aiAccount || !['mmc_ai','mmc_ai_demo'].includes(aiAccount.access_purpose)) throw E.forbidden('هذه الباقة مخصصة للحسابات المسجلة لخدمة MMC AI فقط.');
  }
  const db = getDB();
  const plan = db.prepare('SELECT key,audience,price_month FROM plans WHERE key=?').get(planKey);
  const paypalPlanId = config.PAYPAL.plans && config.PAYPAL.plans[mapping.configKey];
  if (!plan || plan.audience !== mapping.audience || !paypalPlanId || Number(plan.price_month) <= 0) {
    throw E.conflict('لم تكتمل مطابقة باقة MMC مع خطة PayPal بعد.');
  }
  await assertMonthlyUsdPlan(paypalPlanId, plan.price_month);
  if (A.hasActivePaidSubscription(req.user.id, mapping.audience)) {
    throw E.conflict('لديك اشتراك مدفوع فعّال لهذه الخدمة بالفعل.');
  }
  const existing = db.prepare("SELECT paypal_subscription_id,approval_url FROM paypal_plan_subscriptions WHERE user_id=? AND plan_key=? AND status='pending' ORDER BY created_at DESC LIMIT 1").get(req.user.id, planKey);
  if (existing && existing.approval_url) return res.json({ subscriptionId: existing.paypal_subscription_id, approvalUrl: existing.approval_url, reused: true });
  const base = publicBase(req);
  const created = await paypalRequest('/v1/billing/subscriptions', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      plan_id: paypalPlanId,
      custom_id: req.user.id,
      application_context: {
        brand_name: 'MMC Ecosystem',
        user_action: 'SUBSCRIBE_NOW',
        shipping_preference: 'NO_SHIPPING',
        return_url: mapping.audience === 'mmc_ai' ? base + '/mmc-ai/?subscription=return' : base + '/portal/pt-9f3c7a1e5b2d/billing.html?audience=' + mapping.audience + '&paypal=return',
        cancel_url: mapping.audience === 'mmc_ai' ? base + '/mmc-ai/?subscription=cancel' : base + '/portal/pt-9f3c7a1e5b2d/billing.html?audience=' + mapping.audience + '&paypal=cancel'
      }
    })
  });
  const approval = (created.links || []).find((link) => link.rel === 'approve');
  if (!created.id || !approval || !approval.href) throw E.conflict('لم يُرجع PayPal رابط الموافقة على الاشتراك.');
  db.prepare(`INSERT INTO paypal_plan_subscriptions
    (id,user_id,audience,plan_key,paypal_subscription_id,paypal_plan_id,status,approval_url,created_at,updated_at)
    VALUES (?,?,?,?,?,?,'pending',?,unixepoch(),unixepoch())`)
    .run(uid('ppplan_'), req.user.id, mapping.audience, planKey, created.id, paypalPlanId, approval.href);
  audit({ action: 'paypal_plan_subscription_created', entity: 'paypal_subscription', entityId: created.id, userId: req.user.id, ip: req.ip, detail: { audience: mapping.audience, plan: planKey, mode: config.PAYPAL.mode } });
  res.status(201).json({ subscriptionId: created.id, approvalUrl: approval.href, status: 'pending' });
}));

router.get('/plan-subscription-status', auth, wrap(async (req, res) => {
  const audience = String(req.query.audience || '');
  if (!['contractor','consultant','mmc_ai'].includes(audience)) throw E.validation('نوع الاشتراك غير صالح.');
  const expectedRole = audience === 'contractor' ? 'contractor' : audience === 'consultant' ? 'consultant' : null;
  if (expectedRole && req.user.role !== expectedRole) throw E.forbidden('هذه الخدمة غير متاحة لنوع حسابك.');
  if (audience === 'mmc_ai') {
    const aiAccount = getDB().prepare('SELECT access_purpose FROM users WHERE id=?').get(req.user.id);
    if (!aiAccount || !['mmc_ai','mmc_ai_demo'].includes(aiAccount.access_purpose)) throw E.forbidden('هذا الحساب غير مسجل لخدمة MMC AI.');
  }
  const row = getDB().prepare('SELECT plan_key,status,paypal_subscription_id FROM paypal_plan_subscriptions WHERE user_id=? AND audience=? ORDER BY created_at DESC LIMIT 1').get(req.user.id,audience);
  res.json({ status: row ? row.status : 'none', planKey: row ? row.plan_key : null,
    subscriptionId: row ? row.paypal_subscription_id : null,
    active: A.hasActivePaidSubscription(req.user.id,audience) });
}));

router.get('/subscription-status', auth, wrap(async (req, res) => {
  if (req.user.role !== 'contractor') throw E.forbidden('هذه الخدمة متاحة لحساب المقاول فقط.');
  let row = getDB().prepare('SELECT status, paypal_subscription_id, created_at, user_id FROM paypal_tender_subscriptions WHERE user_id=? ORDER BY created_at DESC LIMIT 1').get(req.user.id);
  if (row && row.status === 'pending' && webhookConfigured()) {
    try {
      await reconcileFirstPayment(row);
      row = getDB().prepare('SELECT status, paypal_subscription_id FROM paypal_tender_subscriptions WHERE user_id=? ORDER BY created_at DESC LIMIT 1').get(req.user.id);
    } catch (err) {
      console.error('[paypal] subscription reconciliation pending:', err.message);
    }
  }
  res.json({ status: row ? row.status : 'none', subscriptionId: row ? row.paypal_subscription_id : null,
    active: A.hasActivePaidSubscription(req.user.id, 'tenders') });
}));

router.post('/webhook', wrap(async (req, res) => {
  if (!webhookConfigured()) return res.status(503).json({ error: 'PayPal webhook is not configured.' });
  let verified = false;
  try { verified = await verifyWebhook(req); } catch (err) {
    console.error('[paypal] webhook verification error:', err.message);
    return res.status(503).json({ error: 'Webhook verification unavailable.' });
  }
  if (!verified) return res.status(400).json({ error: 'Invalid PayPal webhook signature.' });

  const event = req.body || {};
  const eventId = String(event.id || '');
  if (!eventId) return res.status(400).json({ error: 'Missing event id.' });
  const db = getDB();
  const type = String(event.event_type || '');
  const paypalId = subscriptionIdFromEvent(event);
  const genericLinked = paypalId ? db.prepare('SELECT * FROM paypal_plan_subscriptions WHERE paypal_subscription_id=?').get(paypalId) : null;
  if (genericLinked) {
    const planMap = PAYPAL_PLAN_MAP[genericLinked.plan_key];
    if (!planMap || planMap.audience !== genericLinked.audience) return res.status(409).json({ error: 'Unknown local PayPal plan mapping.' });
    if (type === 'PAYMENT.SALE.COMPLETED') {
      const details = await paypalRequest('/v1/billing/subscriptions/' + encodeURIComponent(genericLinked.paypal_subscription_id), { method: 'GET' });
      const dbPlan = db.prepare('SELECT price_month,audience FROM plans WHERE key=?').get(genericLinked.plan_key);
      const amount = event.resource && event.resource.amount || {};
      const paidAmount = Number(amount.total !== undefined ? amount.total : amount.value);
      const paidCurrency = String(amount.currency || amount.currency_code || '').toUpperCase();
      const expectedPlanId = config.PAYPAL.plans[planMap.configKey];
      if (!dbPlan || dbPlan.audience !== genericLinked.audience || details.status !== 'ACTIVE' ||
          details.plan_id !== expectedPlanId || genericLinked.paypal_plan_id !== expectedPlanId ||
          details.custom_id !== genericLinked.user_id || paidCurrency !== 'USD' ||
          Math.abs(paidAmount - Number(dbPlan.price_month)) > 0.001) {
        return res.status(409).json({ error: 'PayPal subscription does not match the configured plan, user, amount or currency.' });
      }
      const nextBilling = details.billing_info && details.billing_info.next_billing_time;
      const nextBillingMs = nextBilling ? Date.parse(nextBilling) : NaN;
      if (!Number.isFinite(nextBillingMs)) return res.status(409).json({ error: 'PayPal next billing date is missing; retry webhook delivery.' });
      const now = Math.floor(Date.now() / 1000), endsAt = Math.floor(nextBillingMs / 1000);
      const applied = db.transaction(() => {
        const eventInsert = db.prepare('INSERT OR IGNORE INTO paypal_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())').run(eventId, type);
        if (!eventInsert.changes) return false;
        const local = db.prepare("SELECT id FROM subscriptions WHERE user_id=? AND plan_key=? AND source='paypal' ORDER BY started_at DESC LIMIT 1").get(genericLinked.user_id, genericLinked.plan_key);
        if (local) db.prepare("UPDATE subscriptions SET status='active',started_at=?,ends_at=? WHERE id=?").run(now, endsAt, local.id);
        else db.prepare("INSERT INTO subscriptions (id,user_id,plan_key,status,source,started_at,ends_at) VALUES (?,?,?,'active','paypal',?,?)").run(uid('sub_'), genericLinked.user_id, genericLinked.plan_key, now, endsAt);
        db.prepare("UPDATE paypal_plan_subscriptions SET status='active',updated_at=unixepoch() WHERE paypal_subscription_id=?").run(genericLinked.paypal_subscription_id);
        if (genericLinked.audience === 'contractor') db.prepare('UPDATE users SET plan_key=?,plan_started_at=? WHERE id=?').run(genericLinked.plan_key, now, genericLinked.user_id);
        return true;
      })();
      if (!applied) return res.json({ received: true, duplicate: true });
      audit({ action: 'paypal_plan_subscription_activated', entity: 'paypal_subscription', entityId: genericLinked.paypal_subscription_id, userId: genericLinked.user_id, detail: { eventId, plan: genericLinked.plan_key } });
    } else if (['BILLING.SUBSCRIPTION.CANCELLED','BILLING.SUBSCRIPTION.SUSPENDED','BILLING.SUBSCRIPTION.EXPIRED','BILLING.SUBSCRIPTION.PAYMENT.FAILED','PAYMENT.SALE.REFUNDED','PAYMENT.SALE.REVERSED'].includes(type)) {
      const status = type.endsWith('CANCELLED') ? 'cancelled' : type.endsWith('SUSPENDED') ? 'suspended' : type.endsWith('PAYMENT.FAILED') ? 'past_due' : type.endsWith('REFUNDED') ? 'refunded' : 'expired';
      const applied = db.transaction(() => {
        const eventInsert = db.prepare('INSERT OR IGNORE INTO paypal_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())').run(eventId, type);
        if (!eventInsert.changes) return false;
        db.prepare('UPDATE paypal_plan_subscriptions SET status=?,updated_at=unixepoch() WHERE paypal_subscription_id=?').run(status, genericLinked.paypal_subscription_id);
        if (['cancelled','suspended','expired','refunded','past_due'].includes(status)) {
          db.prepare("UPDATE subscriptions SET status='expired' WHERE user_id=? AND plan_key=? AND source='paypal' AND status='active'").run(genericLinked.user_id, genericLinked.plan_key);
          if (genericLinked.audience === 'contractor') db.prepare("UPDATE users SET plan_key='free',plan_started_at=unixepoch() WHERE id=? AND plan_key=?").run(genericLinked.user_id, genericLinked.plan_key);
        }
        return true;
      })();
      if (!applied) return res.json({ received: true, duplicate: true });
    } else {
      const inserted = db.prepare('INSERT OR IGNORE INTO paypal_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())').run(eventId, type);
      if (!inserted.changes) return res.json({ received: true, duplicate: true });
    }
    return res.json({ received: true });
  }
  const linked = paypalId ? db.prepare('SELECT * FROM paypal_tender_subscriptions WHERE paypal_subscription_id=?').get(paypalId) : null;
  if (!linked) {
    // An event tied to a subscription that is not linked locally may have raced
    // the checkout insert. Ask PayPal to retry instead of permanently consuming it.
    if (paypalId) return res.status(503).json({ error: 'Subscription link is not available yet; retry webhook delivery.' });
    const inserted = db.prepare('INSERT OR IGNORE INTO paypal_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())').run(eventId, type);
    return res.json({ received: true, ignored: true, duplicate: inserted.changes === 0 });
  }

  if (type === 'PAYMENT.SALE.COMPLETED') {
    const details = await paypalRequest('/v1/billing/subscriptions/' + encodeURIComponent(linked.paypal_subscription_id), { method: 'GET' });
    const amount = event.resource && event.resource.amount || {};
    const paidAmount = Number(amount.total !== undefined ? amount.total : amount.value);
    const paidCurrency = String(amount.currency || amount.currency_code || '').toUpperCase();
    if (details.status !== 'ACTIVE' || details.plan_id !== config.PAYPAL.planTenders10 || details.custom_id !== linked.user_id || paidCurrency !== 'USD' || Math.abs(paidAmount - 10) > 0.001) {
      return res.status(409).json({ error: 'PayPal subscription details do not match the expected active tender plan.' });
    }
    const now = Math.floor(Date.now() / 1000);
    const nextBilling = details.billing_info && details.billing_info.next_billing_time;
    const nextBillingMs = nextBilling ? Date.parse(nextBilling) : NaN;
    // Never create an unbounded local entitlement if PayPal omits its next billing date.
    // Return a retryable error without recording the webhook event as processed.
    if (!Number.isFinite(nextBillingMs)) {
      return res.status(409).json({ error: 'PayPal did not provide a valid next billing date; webhook can be retried.' });
    }
    const endsAt = Math.floor(nextBillingMs / 1000);
    const applied = db.transaction(() => {
      const eventInsert = db.prepare('INSERT OR IGNORE INTO paypal_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())').run(eventId, type);
      if (!eventInsert.changes) return false;
      // Renew the existing local entitlement instead of inserting a duplicate row
      // for every monthly PAYMENT.SALE.COMPLETED event. Never cancel CliQ/bank records.
      const local = db.prepare("SELECT id FROM subscriptions WHERE user_id=? AND plan_key='tenders_10' AND source='paypal' ORDER BY started_at DESC LIMIT 1").get(linked.user_id);
      if (local) {
        db.prepare("UPDATE subscriptions SET status='active', started_at=?, ends_at=? WHERE id=?").run(now, endsAt, local.id);
      } else {
        db.prepare("INSERT INTO subscriptions (id,user_id,plan_key,status,source,started_at,ends_at) VALUES (?,?,?,'active','paypal',?,?)")
          .run(uid('sub_'), linked.user_id, 'tenders_10', now, endsAt);
      }
      db.prepare("UPDATE paypal_tender_subscriptions SET status='active', updated_at=unixepoch() WHERE paypal_subscription_id=?").run(linked.paypal_subscription_id);
      return true;
    })();
    if (!applied) return res.json({ received: true, duplicate: true });
    audit({ action: 'paypal_subscription_activated', entity: 'paypal_subscription', entityId: linked.paypal_subscription_id, userId: linked.user_id, detail: { eventId } });
  } else if (['BILLING.SUBSCRIPTION.CANCELLED','BILLING.SUBSCRIPTION.SUSPENDED','BILLING.SUBSCRIPTION.EXPIRED','BILLING.SUBSCRIPTION.PAYMENT.FAILED','PAYMENT.SALE.REFUNDED','PAYMENT.SALE.REVERSED'].includes(type)) {
    const status = type.endsWith('CANCELLED') ? 'cancelled' : type.endsWith('SUSPENDED') ? 'suspended' : type.endsWith('PAYMENT.FAILED') ? 'past_due' : type.endsWith('REFUNDED') ? 'refunded' : 'expired';
    const applied = db.transaction(() => {
      const eventInsert = db.prepare('INSERT OR IGNORE INTO paypal_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())').run(eventId, type);
      if (!eventInsert.changes) return false;
      db.prepare('UPDATE paypal_tender_subscriptions SET status=?, updated_at=unixepoch() WHERE paypal_subscription_id=?').run(status, linked.paypal_subscription_id);
      // A failed renewal does not erase already-paid access immediately. Access remains
      // bounded by ends_at and is revoked by cancellation, suspension, expiry, refund or reversal.
      if (['cancelled','suspended','expired','refunded'].includes(status)) {
        db.prepare("UPDATE subscriptions SET status=? WHERE user_id=? AND plan_key='tenders_10' AND source='paypal' AND status='active'").run(status === 'cancelled' ? 'cancelled' : 'expired', linked.user_id);
      }
      return true;
    })();
    if (!applied) return res.json({ received: true, duplicate: true });
  } else {
    const inserted = db.prepare('INSERT OR IGNORE INTO paypal_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())').run(eventId, type);
    if (!inserted.changes) return res.json({ received: true, duplicate: true });
  }
  res.json({ received: true });
}));

module.exports = router;
