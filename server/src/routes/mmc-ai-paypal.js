'use strict';
/**
 * Dedicated PayPal subscriptions for the independent MMC AI audience.
 * Access is activated only after a verified PayPal payment webhook.
 */
const express = require('express');
const config = require('../config');
const { getDB, uid } = require('../db');
const A = require('../lib/auth');
const { E, wrap } = require('../lib/errors');
const { audit } = require('../lib/audit');

const router = express.Router();
const auth = A.requireAuth;
const PLAN_MAP = {
  mmc_ai_standard: { envKey: 'mmcAiStandard', price: 30 },
  mmc_ai_professional: { envKey: 'mmcAiProfessional', price: 50 }
};

function paypalBase() {
  return config.PAYPAL.mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}
function configured() {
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
    const error = new Error('PayPal API request failed (' + response.status + ').');
    error.status = response.status;
    throw error;
  }
  return data;
}
async function assertMonthlyUsdPlan(planId, expectedAmount) {
  const plan = await paypalRequest('/v1/billing/plans/' + encodeURIComponent(planId), { method: 'GET' });
  const cycles = Array.isArray(plan.billing_cycles) ? plan.billing_cycles : [];
  if (String(plan.status || '').toUpperCase() !== 'ACTIVE' || cycles.length !== 1) {
    throw E.conflict('خطة PayPal غير نشطة أو تحتوي على دورة أو تجربة إضافية.');
  }
  const cycle = cycles[0] || {};
  const frequency = cycle.frequency || {};
  const fixed = cycle.pricing_scheme && cycle.pricing_scheme.fixed_price || {};
  if (String(cycle.tenure_type || '').toUpperCase() !== 'REGULAR' ||
      String(frequency.interval_unit || '').toUpperCase() !== 'MONTH' ||
      Number(frequency.interval_count) !== 1 ||
      String(fixed.currency_code || '').toUpperCase() !== 'USD' ||
      !Number.isFinite(Number(fixed.value)) ||
      Math.abs(Number(fixed.value) - Number(expectedAmount)) > 0.001) {
    throw E.conflict('سعر أو عملة أو دورة خطة PayPal لا تطابق باقة MMC AI. لم يبدأ الدفع.');
  }
}
function publicBase(req) {
  return String(config.PAYPAL.publicUrl || '').replace(/\\/+$/, '') || (req.protocol + '://' + req.get('host'));
}
function subscriptionIdFromEvent(event) {
  const resource = event && event.resource || {};
  return resource.billing_agreement_id || resource.id || resource.subscription_id || null;
}
async function verifyWebhook(req) {
  const headers = req.headers;
  const transmissionId = headers['paypal-transmission-id'];
  const transmissionTime = headers['paypal-transmission-time'];
  const certUrl = headers['paypal-cert-url'];
  const authAlgo = headers['paypal-auth-algo'];
  const transmissionSig = headers['paypal-transmission-sig'];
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
  if (req.user.role !== 'ai_user') throw E.forbidden('اشتراك PayPal هذا مخصص لحساب MMC AI فقط.');
  const db = getDB();
  const account = db.prepare('SELECT account_status,plan_key FROM users WHERE id=?').get(req.user.id);
  if (!account || account.account_status !== 'active') throw E.forbidden('يجب اعتماد حساب MMC AI من الإدارة قبل بدء الاشتراك.');
  if (!configured()) throw E.conflict('إعداد PayPal أو Webhook غير مكتمل على خدمة MMC AI.');
  const planKey = String(req.body && req.body.planKey || '');
  const mapping = PLAN_MAP[planKey];
  const plan = mapping && db.prepare('SELECT key,audience,price_month FROM plans WHERE key=?').get(planKey);
  const planId = mapping && config.PAYPAL.plans && config.PAYPAL.plans[mapping.envKey];
  if (!mapping || !plan || plan.audience !== 'mmc_ai' || Number(plan.price_month) !== mapping.price || !planId) {
    throw E.conflict('لم تكتمل مطابقة باقة MMC AI مع خطة PayPal.');
  }
  if (A.hasActivePaidSubscription(req.user.id, 'mmc_ai')) {
    throw E.conflict('لديك اشتراك MMC AI مدفوع وفعّال بالفعل.');
  }
  const pending = db.prepare("SELECT paypal_subscription_id,approval_url FROM paypal_ai_subscriptions WHERE user_id=? AND plan_key=? AND status='pending' ORDER BY created_at DESC LIMIT 1").get(req.user.id, planKey);
  if (pending && pending.approval_url) return res.json({ subscriptionId: pending.paypal_subscription_id, approvalUrl: pending.approval_url, reused: true });

  await assertMonthlyUsdPlan(planId, mapping.price);
  const base = publicBase(req);
  const created = await paypalRequest('/v1/billing/subscriptions', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      plan_id: planId,
      custom_id: req.user.id,
      application_context: {
        brand_name: 'MMC Ecosystem',
        user_action: 'SUBSCRIBE_NOW',
        shipping_preference: 'NO_SHIPPING',
        return_url: base + '/portal/pt-9f3c7a1e5b2d/billing.html?ai_paypal=return',
        cancel_url: base + '/portal/pt-9f3c7a1e5b2d/billing.html?ai_paypal=cancel'
      }
    })
  });
  const approval = (created.links || []).find(link => link.rel === 'approve');
  if (!created.id || !approval || !approval.href) throw E.conflict('لم يُرجع PayPal رابط الموافقة على الاشتراك.');
  db.prepare(`INSERT INTO paypal_ai_subscriptions
    (id,user_id,paypal_subscription_id,paypal_plan_id,plan_key,status,approval_url,created_at,updated_at)
    VALUES (?,?,?,?,?,'pending',?,unixepoch(),unixepoch())`)
    .run(uid('ppai_'), req.user.id, created.id, planId, planKey, approval.href);
  audit({ action: 'mmc_ai_paypal_subscription_created', entity: 'paypal_subscription', entityId: created.id, userId: req.user.id, ip: req.ip, detail: { plan: planKey, mode: config.PAYPAL.mode } });
  res.status(201).json({ subscriptionId: created.id, approvalUrl: approval.href, status: 'pending' });
}));

router.get('/subscription-status', auth, wrap(async (req, res) => {
  if (req.user.role !== 'ai_user') throw E.forbidden('حالة هذا الاشتراك مخصصة لحساب MMC AI فقط.');
  const row = getDB().prepare('SELECT plan_key,status,paypal_subscription_id FROM paypal_ai_subscriptions WHERE user_id=? ORDER BY created_at DESC LIMIT 1').get(req.user.id);
  const user = A.loadUser(req.user.id);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    status: row ? row.status : 'none',
    planKey: user && user.plan_key !== 'free' ? user.plan_key : (row ? row.plan_key : null),
    subscriptionId: row ? row.paypal_subscription_id : null,
    active: A.hasActivePaidSubscription(req.user.id, 'mmc_ai')
  });
}));

router.post('/webhook', wrap(async (req, res) => {
  if (!configured()) return res.status(503).json({ error: 'PayPal webhook is not configured.' });
  let verified = false;
  try { verified = await verifyWebhook(req); }
  catch (error) {
    console.error('[mmc-ai-paypal] webhook verification unavailable:', error.message);
    return res.status(503).json({ error: 'Webhook verification unavailable.' });
  }
  if (!verified) return res.status(400).json({ error: 'Invalid PayPal webhook signature.' });
  const event = req.body || {};
  const eventId = String(event.id || '');
  if (!eventId) return res.status(400).json({ error: 'Missing PayPal event id.' });
  const type = String(event.event_type || '');
  const paypalId = subscriptionIdFromEvent(event);
  const db = getDB();
  const linked = paypalId ? db.prepare('SELECT * FROM paypal_ai_subscriptions WHERE paypal_subscription_id=?').get(paypalId) : null;
  if (!linked) {
    if (paypalId) return res.status(503).json({ error: 'PayPal subscription link is not available yet; retry delivery.' });
    const inserted = db.prepare('INSERT OR IGNORE INTO paypal_ai_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())').run(eventId, type);
    return res.json({ received: true, ignored: true, duplicate: inserted.changes === 0 });
  }
  const mapping = PLAN_MAP[linked.plan_key];
  if (!mapping || !config.PAYPAL.plans || linked.paypal_plan_id !== config.PAYPAL.plans[mapping.envKey]) {
    return res.status(409).json({ error: 'Unknown or mismatched MMC AI PayPal plan.' });
  }

  if (type === 'PAYMENT.SALE.COMPLETED') {
    const details = await paypalRequest('/v1/billing/subscriptions/' + encodeURIComponent(linked.paypal_subscription_id), { method: 'GET' });
    const plan = db.prepare('SELECT audience,price_month FROM plans WHERE key=?').get(linked.plan_key);
    const amount = event.resource && event.resource.amount || {};
    const paidAmount = Number(amount.total !== undefined ? amount.total : amount.value);
    const currency = String(amount.currency || amount.currency_code || '').toUpperCase();
    if (!plan || plan.audience !== 'mmc_ai' || Number(plan.price_month) !== mapping.price ||
        details.status !== 'ACTIVE' || details.plan_id !== linked.paypal_plan_id ||
        details.custom_id !== linked.user_id || currency !== 'USD' ||
        !Number.isFinite(paidAmount) || Math.abs(paidAmount - mapping.price) > 0.001) {
      return res.status(409).json({ error: 'PayPal payment does not match the MMC AI user, plan, amount or currency.' });
    }
    const nextBilling = details.billing_info && details.billing_info.next_billing_time;
    const nextBillingMs = nextBilling ? Date.parse(nextBilling) : NaN;
    if (!Number.isFinite(nextBillingMs)) return res.status(409).json({ error: 'PayPal next billing date is missing; retry webhook.' });
    const now = Math.floor(Date.now() / 1000);
    const endsAt = Math.floor(nextBillingMs / 1000);
    const applied = db.transaction(() => {
      const inserted = db.prepare('INSERT OR IGNORE INTO paypal_ai_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())').run(eventId, type);
      if (!inserted.changes) return false;
      const local = db.prepare("SELECT id FROM subscriptions WHERE user_id=? AND plan_key=? AND source='paypal' ORDER BY started_at DESC LIMIT 1").get(linked.user_id, linked.plan_key);
      if (local) db.prepare("UPDATE subscriptions SET status='active',started_at=?,ends_at=? WHERE id=?").run(now, endsAt, local.id);
      else db.prepare("INSERT INTO subscriptions (id,user_id,plan_key,status,source,started_at,ends_at) VALUES (?,?,?,'active','paypal',?,?)").run(uid('sub_'), linked.user_id, linked.plan_key, now, endsAt);
      db.prepare("UPDATE subscriptions SET status='cancelled' WHERE user_id=? AND plan_key IN ('mmc_ai_standard','mmc_ai_professional') AND plan_key<>? AND status='active'").run(linked.user_id, linked.plan_key);
      db.prepare("UPDATE users SET plan_key=?,plan_started_at=? WHERE id=? AND role='ai_user'").run(linked.plan_key, now, linked.user_id);
      db.prepare("UPDATE paypal_ai_subscriptions SET status='active',updated_at=unixepoch() WHERE paypal_subscription_id=?").run(linked.paypal_subscription_id);
      return true;
    })();
    if (applied) audit({ action: 'mmc_ai_paypal_subscription_activated', entity: 'paypal_subscription', entityId: linked.paypal_subscription_id, userId: linked.user_id, detail: { eventId, plan: linked.plan_key } });
    return res.json({ received: true, duplicate: !applied });
  }

  if (['BILLING.SUBSCRIPTION.CANCELLED','BILLING.SUBSCRIPTION.SUSPENDED','BILLING.SUBSCRIPTION.EXPIRED','BILLING.SUBSCRIPTION.PAYMENT.FAILED','PAYMENT.SALE.REFUNDED','PAYMENT.SALE.REVERSED'].includes(type)) {
    const status = type.endsWith('CANCELLED') ? 'cancelled' : type.endsWith('SUSPENDED') ? 'suspended' : type.endsWith('PAYMENT.FAILED') ? 'past_due' : type.endsWith('REFUNDED') ? 'refunded' : 'expired';
    const applied = db.transaction(() => {
      const inserted = db.prepare('INSERT OR IGNORE INTO paypal_ai_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())').run(eventId, type);
      if (!inserted.changes) return false;
      db.prepare('UPDATE paypal_ai_subscriptions SET status=?,updated_at=unixepoch() WHERE paypal_subscription_id=?').run(status, linked.paypal_subscription_id);
      if (['cancelled','suspended','expired','refunded'].includes(status)) {
        db.prepare("UPDATE subscriptions SET status='expired' WHERE user_id=? AND plan_key=? AND source='paypal' AND status='active'").run(linked.user_id, linked.plan_key);
        db.prepare("UPDATE users SET plan_key='free',plan_started_at=unixepoch() WHERE id=? AND role='ai_user' AND plan_key=?").run(linked.user_id, linked.plan_key);
      }
      return true;
    })();
    return res.json({ received: true, duplicate: !applied });
  }
  const inserted = db.prepare('INSERT OR IGNORE INTO paypal_ai_webhook_events (event_id,event_type,processed_at) VALUES (?,?,unixepoch())').run(eventId, type);
  return res.json({ received: true, duplicate: inserted.changes === 0 });
}));

module.exports = router;
