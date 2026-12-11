'use strict';
const Mail = require('../lib/mailer');
/**
 * Billing / invoices and bank-transfer receipts.
 */
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const config = require('../config');
const { getDB, uid } = require('../db');
const { E, wrap } = require('../lib/errors');
const A = require('../lib/auth');
const S = require('../lib/storage');
const { audit } = require('../lib/audit');
const O = require('../lib/org');

const router = express.Router();
const auth = A.requireAuth;
const admin = [auth, A.requireRole('admin')];
const RECEIPT_MAX_BYTES = Math.min(config.MAX_FILE_BYTES, 10 * 1024 * 1024);
const RECEIPT_EXTS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);

const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: RECEIPT_MAX_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = S.safeExt(file.originalname);
    if (!RECEIPT_EXTS.has(ext)) return cb(E.unsupported('إيصال التحويل يجب أن يكون PDF أو JPG أو PNG أو WEBP.'));
    try { S.assertAllowed(file.originalname, 0); cb(null, true); } catch (err) { cb(err); }
  }
});

function invoiceNumber() {
  const d = new Date();
  return `MMC-${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}
function shapeInvoice(row) {
  return {
    id: row.id, invoiceNumber: row.invoice_number, userId: row.user_id,
    customerName: row.customer_name || null, customerEmail: row.customer_email || null,
    customerCompany: row.customer_company || null, planKey: row.plan_key, audience: row.audience || 'contractor',
    billingCycle: row.billing_cycle, currency: row.currency, amount: row.amount,
    status: row.status, paymentMethod: row.payment_method,
    transferReference: row.transfer_reference, transferDate: row.transfer_date,
    receiptName: row.receipt_original_name || null, receiptUploadedAt: row.receipt_uploaded_at || null,
    paidAt: row.paid_at || null, dueAt: row.due_at || null, notes: row.notes || null,
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}
function invoiceQuery(where = '', params = []) {
  return getDB().prepare(`SELECT i.*, p.audience AS audience, u.name customer_name, u.email customer_email, u.company customer_company
    FROM invoices i JOIN users u ON u.id=i.user_id LEFT JOIN plans p ON p.key=i.plan_key ${where} ORDER BY i.created_at DESC`).all(...params);
}
function ownInvoice(req, id, audience = 'contractor') {
  const row = invoiceQuery('WHERE i.id = ? AND i.user_id = ? AND COALESCE(p.audience, \'contractor\') = ?', [id, req.user.id, audience])[0];
  if (!row) throw E.notFound('الفاتورة غير موجودة.');
  return row;
}

function isConsultingFirmMember(user) { return !!(user && user.role === 'consultant' && getDB().prepare("SELECT 1 FROM consulting_firm_members WHERE user_id=?").get(user.id)); }
function audienceFor(user) { return user.role === 'buyer' ? 'buyer' : user.role === 'consultant' || isConsultingFirmMember(user) ? 'consultant' : 'contractor'; }
function shapePlan(p) {
  return { key: p.key, nameAr: p.name_ar, nameEn: p.name_en, audience: p.audience,
    maxTenders: p.max_tenders === -1 ? null : p.max_tenders, maxSubmissions: p.max_submissions === -1 ? null : p.max_submissions, maxUsers: p.max_users === -1 ? null : p.max_users,
    priceMonth: p.price_month, priceYear: p.price_year, trialDays: p.trial_days || 0 };
}

/* الباقات المتاحة (عامة) — ?audience=buyer|contractor */
router.get('/plans', wrap(async (req, res) => {
  let aud = ['buyer','consultant','tenders','mmc_ai'].includes(req.query.audience) ? req.query.audience : 'contractor';
  const token = A.extractToken(req);
  if (token) { try { const payload = A.verifyToken(token); const account = A.loadUser(payload.sub); if (isConsultingFirmMember(account)) aud = 'consultant'; } catch (_) {} }
  if (aud === 'buyer') return res.json({ plans: [], buyerCoreFree: true, message: 'بوابة المشتريات الأساسية مجانية بالكامل ولا تتطلب باقة أو تجربة.' });
  if (aud === 'tenders') {
    const rows = getDB().prepare("SELECT * FROM plans WHERE audience = 'tenders' ORDER BY sort_order").all();
    return res.json({ plans: rows.map(shapePlan), message: 'اشتراك العطاءات مستقل عن باقات المقاولين.' });
  }
  if (aud === 'consultant') {
    const rows = getDB().prepare("SELECT * FROM plans WHERE audience = 'consultant' AND key = 'consultant_20' ORDER BY sort_order").all();
    return res.json({ plans: rows.map(shapePlan), message: 'اشتراك المكتب الاستشاري مستقل عن باقات المقاولين.' });
  }
  if (aud === 'mmc_ai') {
    const rows = getDB().prepare("SELECT * FROM plans WHERE audience = 'mmc_ai' ORDER BY sort_order").all();
    return res.json({ plans: rows.map(shapePlan), message: 'اشتراكا MMC AI مستقلان عن اشتراكات المقاول والاستشاري والعطاءات.' });
  }
  const rows = getDB().prepare("SELECT * FROM plans WHERE audience = 'contractor' AND key != 'free' ORDER BY sort_order").all();
  res.json({ plans: rows.map(shapePlan), buyerCoreFree: false });
}));

/* حالة اشتراك دليل العطاءات: مستقلة تماماً عن users.plan_key وباقات المقاولين. */
router.get('/tenders/status', auth, wrap(async (req, res) => {
  if (req.user.role === 'buyer') throw E.forbidden('لا يتوفر اشتراك دليل العطاءات لحساب المشتريات الأساسي.');
  const db = getDB();
  const now = Math.floor(Date.now() / 1000);
  const active = db.prepare(`
    SELECT s.plan_key, s.source, s.ends_at, p.name_ar, p.name_en
    FROM subscriptions s JOIN plans p ON p.key=s.plan_key
    WHERE s.user_id=? AND p.audience='tenders' AND p.key <> 'free'
      AND s.status='active' AND (s.ends_at IS NULL OR s.ends_at>?)
    ORDER BY s.started_at DESC LIMIT 1
  `).get(req.user.id, now);
  const pending = db.prepare(`
    SELECT i.id, i.status, i.plan_key, i.created_at
    FROM invoices i JOIN plans p ON p.key=i.plan_key
    WHERE i.user_id=? AND p.audience='tenders' AND i.status IN ('pending','rejected')
    ORDER BY i.created_at DESC LIMIT 1
  `).get(req.user.id);
  const latestPlan = active || (pending && db.prepare("SELECT key, name_ar, name_en FROM plans WHERE key=?").get(pending.plan_key));
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    audience: 'tenders',
    plan: { key: latestPlan?.plan_key || latestPlan?.key || 'tenders_free', nameAr: latestPlan?.name_ar || 'اشتراك دليل العطاءات', nameEn: latestPlan?.name_en || 'Tender Directory' },
    subscription: active ? { source: active.source, endsAt: active.ends_at } : null,
    activation: active ? 'active' : pending ? 'awaiting_payment_or_approval' : 'not_active',
    pendingInvoice: pending ? { id: pending.id, status: pending.status, planKey: pending.plan_key } : null
  });
}));

/* تجربة مجانية لمرة واحدة لكل مستخدم على باقة مشتريات */
router.post('/trial', auth, wrap(async (req, res) => {
  if (String(req.body?.planKey || '').startsWith('proc_')) throw E.forbidden('باقات المشتريات ملغاة؛ خدمات المشتريات الأساسية مجانية بالكامل.');
  if (req.user.role === 'buyer') throw E.forbidden('بوابة المشتريات الأساسية مجانية دائماً ولا تحتاج إلى تجربة أو تفعيل باقة.');
  if (req.user.role === 'contractor') throw E.forbidden('لا توجد تجربة زمنية للمقاولين؛ يشمل الحساب عطاءً أولاً مجانياً واحداً فقط.');
  if (isConsultingFirmMember(req.user)) throw E.forbidden('لا توجد تجربة احترافية مجانية للمكاتب الاستشارية. الباقة الأساسية مجانية، والاحترافية بسعر 20 USD شهرياً عند إتاحة الفوترة المستقلة.');
  const db = getDB();
  const plan = db.prepare('SELECT * FROM plans WHERE key = ?').get(String(req.body?.planKey || ''));
  if (!plan || plan.trial_days <= 0) throw E.validation('هذه الباقة لا تدعم التجربة المجانية.');
  if (plan.audience === 'tenders' && req.user.role === 'buyer') throw E.forbidden('لا يتوفر اشتراك دليل العطاءات لحساب المشتريات الأساسي.');
  if (plan.audience !== 'tenders' && plan.audience !== audienceFor(req.user)) throw E.forbidden('هذه الباقة غير مخصصة لنوع حسابك.');
  const used = db.prepare("SELECT 1 FROM subscriptions s JOIN plans p ON p.key=s.plan_key WHERE s.user_id=? AND s.source='trial' AND p.audience=?").get(req.user.id, plan.audience);
  if (used) throw E.conflict('استخدمت التجربة المجانية سابقاً. أنشئ فاتورة لتفعيل الباقة.');
  const now = Math.floor(Date.now() / 1000);
  const ends = now + plan.trial_days * 86400;
  db.transaction(() => {
    db.prepare("UPDATE subscriptions SET status='cancelled' WHERE user_id=? AND status='active' AND plan_key IN (SELECT key FROM plans WHERE audience=?)").run(req.user.id, plan.audience);
    if (plan.audience === 'contractor') db.prepare('UPDATE users SET plan_key=?, plan_started_at=? WHERE id=?').run(plan.key, now, req.user.id);
    db.prepare('INSERT INTO subscriptions (id,user_id,plan_key,status,source,started_at,ends_at) VALUES (?,?,?,?,?,?,?)')
      .run(uid('sub_'), req.user.id, plan.key, 'active', 'trial', now, ends);
  })();
  audit({ action: 'trial_start', entity: 'subscription', entityId: req.user.id, userId: req.user.id, ip: req.ip, detail: { plan: plan.key, endsAt: ends } });
  res.status(201).json({ planKey: plan.key, endsAt: ends, message: 'بدأت تجربتك المجانية لمدة ' + plan.trial_days + ' يوماً.' });
}));

/* Contractor: create and view invoices */
router.post('/invoices', auth, wrap(async (req, res) => {
  if (req.user.role === 'buyer') throw E.forbidden('لا تُصدر فواتير اشتراك لبوابة المشتريات؛ خدماتها الأساسية مجانية بالكامل.');
  const body = req.body || {};
  const planKey = String(body.planKey || '');
  if (planKey.startsWith('proc_')) throw E.forbidden('باقات المشتريات ملغاة؛ خدمات المشتريات الأساسية مجانية بالكامل.');
  const billingCycle = body.billingCycle === 'annual' ? 'annual' : 'monthly';
  const currency = String(body.currency || 'USD').toUpperCase();
  const requestedPaymentMethod = String(body.paymentMethod || 'cliq');
  if (requestedPaymentMethod !== 'cliq') throw E.validation('وسيلة الدفع اليدوية الوحيدة المتاحة هي CliQ. استخدم PayPal للدفع الإلكتروني.');
  const paymentMethod = 'cliq';
  const requestedAudience = ['tenders','consultant','contractor','mmc_ai'].includes(body.audience) ? body.audience : 'contractor';
  if (!O.INVOICE_CURRENCIES.includes(currency)) throw E.validation('العملة غير مدعومة. المتاح: ' + O.INVOICE_CURRENCIES.join('، ') + ' (الدينار الكويتي بالدولار).');
  const buyerTax = String(body.buyerTaxNumber || '').replace(/\D/g, '');
  if (buyerTax && (buyerTax.length < 8 || buyerTax.length > 12)) throw E.validation('الرقم الضريبي للمشتري يجب أن يكون من 8 إلى 12 رقماً.');
  const db = getDB();
  const plan = db.prepare("SELECT * FROM plans WHERE key = ? AND key != 'free'").get(planKey);
  if (!plan) throw E.validation('اختر باقة مدفوعة صالحة.');
  const tenderPlanForContractor = plan.audience === 'tenders' && req.user.role === 'contractor';
  const aiAccount = plan.audience === 'mmc_ai' ? db.prepare('SELECT access_purpose FROM users WHERE id=?').get(req.user.id) : null;
  const aiPlanForMember = plan.audience === 'mmc_ai' && ['contractor','consultant'].includes(req.user.role) && aiAccount?.access_purpose === 'mmc_ai';
  if (requestedAudience !== plan.audience) throw E.forbidden('الباقة المختارة لا تطابق نوع الاشتراك المطلوب.');
  if (req.user.role !== 'admin' && plan.audience !== audienceFor(req.user) && !tenderPlanForContractor && !aiPlanForMember) throw E.forbidden('هذه الباقة غير مخصصة لنوع حسابك.');
  if (plan.audience === 'tenders' && req.user.role === 'buyer') throw E.forbidden('اشتراك دليل العطاءات غير متاح لحساب المشتريات الأساسي.');
  const usd = billingCycle === 'annual' ? plan.price_year : plan.price_month;
  const amount = O.convertUsd(usd, currency);
  const id = uid('inv_');
  db.prepare(`INSERT INTO invoices (id,invoice_number,user_id,plan_key,billing_cycle,currency,amount,status,payment_method,due_at,notes,buyer_tax_number)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, invoiceNumber(), req.user.id, planKey, billingCycle, currency, amount,
    'pending', paymentMethod, Math.floor(Date.now() / 1000) + 7 * 86400, String(body.notes || '').slice(0, 1000) || null, buyerTax || null);
  res.status(201).json({ invoice: shapeInvoice(invoiceQuery('WHERE i.id=?', [id])[0]), message: 'تم إنشاء الفاتورة. ارفع إيصال التحويل لإكمال الطلب.' });
}));
router.get('/invoices', auth, wrap(async (req, res) => {
  const audience = ['tenders','consultant','mmc_ai'].includes(req.query.audience) ? req.query.audience : 'contractor';
  if (audience === 'tenders' && req.user.role === 'buyer') throw E.forbidden('فواتير العطاءات غير متاحة لحساب المشتريات الأساسي.');
  const rows = invoiceQuery('WHERE i.user_id=? AND COALESCE(p.audience, \'contractor\')=?', [req.user.id, audience]);
  res.json({ invoices: rows.map(shapeInvoice), count: rows.length });
}));
router.get('/invoices/:id', auth, wrap(async (req, res) => {
  const audience = ['tenders','consultant','mmc_ai'].includes(req.query.audience) ? req.query.audience : 'contractor';
  res.json({ invoice: shapeInvoice(ownInvoice(req, req.params.id, audience)) });
}));
router.post('/invoices/:id/receipt', auth, receiptUpload.single('receipt'), wrap(async (req, res) => {
  const audience = ['tenders','consultant','mmc_ai'].includes(req.query.audience) ? req.query.audience : 'contractor';
  const invoice = ownInvoice(req, req.params.id, audience);
  if (invoice.payment_method !== 'cliq') throw E.forbidden('رفع الإيصالات متاح لمدفوعات CliQ الجديدة فقط.');
  if (!['pending', 'rejected'].includes(invoice.status)) throw E.conflict('لا يمكن رفع إيصال لفاتورة حالتها الحالية: ' + invoice.status);
  if (!req.file) throw E.badRequest('أرفق ملف الإيصال في الحقل receipt.');
  const transferReference = String(req.body?.transferReference || '').trim().slice(0, 100);
  const transferDate = String(req.body?.transferDate || '').trim();
  if (!transferReference || !/^\d{4}-\d{2}-\d{2}$/.test(transferDate)) throw E.validation('رقم مرجع التحويل وتاريخه (YYYY-MM-DD) مطلوبان مع الإيصال.');
  const store = S.getStorage();
  const key = `users/${req.user.id}/invoices/${invoice.id}/${S.makeStoredName(req.file.originalname)}`;
  const put = await store.put(key, req.file.buffer, { mime: req.file.mimetype, originalName: S.displayName(req.file.originalname) });
  const db = getDB();
  db.prepare(`UPDATE invoices SET receipt_storage_key=?, receipt_storage_driver=?, receipt_original_name=?, receipt_mime=?,
    receipt_size=?, receipt_checksum_sha256=?, receipt_uploaded_at=unixepoch(), transfer_reference=?, transfer_date=?, status='pending', updated_at=unixepoch() WHERE id=?`)
    .run(key, store.DRIVER, S.displayName(req.file.originalname), req.file.mimetype, req.file.size, put.checksum, transferReference, transferDate, invoice.id);
  audit({ action: 'upload', entity: 'invoice_receipt', entityId: invoice.id, userId: req.user.id, driver: store.DRIVER, ip: req.ip, detail: { key, size: req.file.size, checksum: put.checksum } });
  if (config.MAIL.adminNotify) Mail.notify(config.MAIL.adminNotify, 'إيصال دفع جديد بانتظار المراجعة / New payment receipt', 'رفع المستخدم ' + req.user.email + ' إيصال تحويل. المرجع: ' + transferReference + ' بتاريخ ' + transferDate + '. راجعه من لوحة الإدارة وطابقه مع كشف البنك.'); 
  res.status(201).json({ invoice: shapeInvoice(invoiceQuery('WHERE i.id=?', [invoice.id])[0]), message: 'تم رفع الإيصال وباتت الفاتورة بانتظار مراجعة الإدارة.' });
}));

/* Admin: review, download, approve and reject */
router.get('/admin/invoices', admin, wrap(async (req, res) => {
  const status = String(req.query.status || '').trim();
  const audience = ['tenders','contractor'].includes(String(req.query.audience || '')) ? String(req.query.audience) : '';
  const clauses = [], params = [];
  if (status && ['pending','paid','rejected','cancelled','refunded'].includes(status)) { clauses.push('i.status=?'); params.push(status); }
  if (audience) { clauses.push('p.audience=?'); params.push(audience); }
  const rows = invoiceQuery(clauses.length ? 'WHERE ' + clauses.join(' AND ') : '', params);
  const ei = new Map(getDB().prepare('SELECT invoice_id,status,error,einv_number,http_status FROM einvoice_submissions').all().map((r) => [r.invoice_id, r]));
  res.json({ invoices: rows.map((r) => ({ ...shapeInvoice(r), einvoice: ei.get(r.id) ? { status: ei.get(r.id).status, number: ei.get(r.id).einv_number, error: ei.get(r.id).error } : null })), count: rows.length, einvoiceEnabled: require('../lib/jofotara').enabled() });
}));
router.post('/admin/invoices/:id/einvoice/retry', admin, wrap(async (req, res) => {
  const J = require('../lib/jofotara');
  if (!J.enabled()) throw E.conflict('الفوترة الوطنية غير مفعّلة (JOFOTARA_ENABLED).');
  const row = getDB().prepare('SELECT status FROM invoices WHERE id=?').get(req.params.id);
  if (!row || row.status !== 'paid') throw E.conflict('تُرسل الفاتورة بعد اعتماد الدفع فقط.');
  const s = await J.retry(req.params.id);
  res.json({ ok: !!s && s.status === 'accepted', einvoice: s ? { status: s.status, error: s.error, number: s.einv_number } : null });
}));
router.get('/admin/invoices/:id/einvoice-xml', admin, wrap(async (req, res) => {
  const xml = require('../lib/jofotara').previewXml(req.params.id);
  if (!xml) throw E.notFound('الفاتورة غير موجودة.');
  res.type('application/xml').send(xml);
}));
router.get('/admin/invoices/:id/receipt', admin, wrap(async (req, res) => {
  const row = getDB().prepare('SELECT * FROM invoices WHERE id=?').get(req.params.id);
  if (!row || !row.receipt_storage_key) throw E.notFound('إيصال التحويل غير موجود.');
  const driver = row.receipt_storage_driver || 'local';
  const store = driver === 's3' ? require('../lib/storage/s3') : require('../lib/storage/local');
  if (!(await store.exists(row.receipt_storage_key))) throw E.notFound('ملف الإيصال غير موجود في التخزين.');
  res.setHeader('Content-Type', row.receipt_mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', 'inline; filename="' + encodeURIComponent(row.receipt_original_name || 'receipt') + '"');
  res.setHeader('Cache-Control', 'private, no-store');
  store.stream(row.receipt_storage_key).pipe(res);
}));
/* سعر خاص لكل حالة: يعدّل المدير مبلغ/عملة فاتورة معلّقة قبل الاعتماد */
router.post('/admin/invoices/:id/amount', admin, wrap(async (req, res) => {
  const db = getDB();
  const row = db.prepare('SELECT * FROM invoices WHERE id=?').get(req.params.id);
  if (!row) throw E.notFound('الفاتورة غير موجودة.');
  if (row.status !== 'pending') throw E.conflict('يمكن تعديل المبلغ للفواتير المعلّقة فقط.');
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e7) throw E.validation('أدخل مبلغاً صحيحاً.');
  const currency = String(req.body?.currency || row.currency).toUpperCase();
  if (!O.INVOICE_CURRENCIES.includes(currency)) throw E.validation('العملة غير مدعومة.');
  db.prepare('UPDATE invoices SET amount=?, currency=?, updated_at=unixepoch() WHERE id=?').run(amount, currency, row.id);
  audit({ action: 'billing_custom_price', entity: 'invoice', entityId: row.id, userId: req.user.id, ip: req.ip, detail: { from: row.amount, to: amount, currency } });
  res.json({ ok: true, amount, currency, message: 'تم تحديد السعر الخاص لهذه الفاتورة.' });
}));
router.post('/admin/invoices/:id/reject', admin, wrap(async (req, res) => {
  const db = getDB();
  const row = db.prepare('SELECT * FROM invoices WHERE id=?').get(req.params.id);
  if (!row) throw E.notFound('الفاتورة غير موجودة.');
  if (row.status === 'paid') throw E.conflict('لا يمكن رفض فاتورة مدفوعة.');
  const reason = String(req.body?.reason || 'لم تتم مطابقة التحويل.').slice(0, 1000);
  db.prepare("UPDATE invoices SET status='rejected', notes=?, updated_at=unixepoch() WHERE id=?").run(reason, row.id);
  audit({ action: 'billing_reject', entity: 'invoice', entityId: row.id, userId: req.user.id, ip: req.ip, detail: { reason } });
  Mail.notifyUser(row.user_id, 'تعذّر اعتماد التحويل / Payment could not be confirmed', 'لم نتمكن من مطابقة تحويلك. السبب: ' + reason + '\nيمكنك رفع إيصال جديد من صفحة الفواتير.'); 
  res.json({ ok: true, message: 'تم رفض الفاتورة وإبلاغ سبب الرفض.' });
}));
router.post('/admin/invoices/:id/approve', admin, wrap(async (req, res) => {
  const db = getDB();
  const row = db.prepare('SELECT * FROM invoices WHERE id=?').get(req.params.id);
  if (!row) throw E.notFound('الفاتورة غير موجودة.');
  const customer = db.prepare('SELECT role FROM users WHERE id=?').get(row.user_id);
  if (customer?.role === 'buyer') throw E.conflict('لا يجوز تفعيل اشتراك مدفوع لبوابة المشتريات الأساسية.');
  const customerAccount = db.prepare('SELECT account_status FROM users WHERE id=?').get(row.user_id);
  if (!customerAccount || customerAccount.account_status !== 'active') {
    throw E.conflict('لا يمكن تفعيل الاشتراك قبل اعتماد حساب العميل من إدارة MMC.');
  }
  if (row.status === 'paid') throw E.conflict('الفاتورة معتمدة مسبقاً.');
  if (!row.receipt_storage_key) throw E.conflict('لا يمكن الاعتماد قبل رفع إيصال التحويل.');
  const now = Math.floor(Date.now() / 1000);
  const days = row.billing_cycle === 'annual' ? 365 : 30;
  const ends = now + days * 86400;
  const tx = db.transaction(() => {
    const plan = db.prepare('SELECT audience FROM plans WHERE key=?').get(row.plan_key);
    const audience = plan?.audience || 'contractor';
    db.prepare("UPDATE subscriptions SET status='cancelled' WHERE user_id=? AND status='active' AND plan_key IN (SELECT key FROM plans WHERE audience=?)").run(row.user_id, audience);
    if (audience === 'contractor') db.prepare("UPDATE users SET plan_key=?, plan_started_at=? WHERE id=?").run(row.plan_key, now, row.user_id);
    db.prepare("INSERT INTO subscriptions (id,user_id,plan_key,status,source,started_at,ends_at) VALUES (?,?,?,?,?,?,?)")
      .run(uid('sub_'), row.user_id, row.plan_key, 'active', 'manual', now, ends);
    db.prepare("UPDATE invoices SET status='paid', paid_at=?, updated_at=unixepoch() WHERE id=?").run(now, row.id);
  });
  tx();
  audit({ action: 'billing_approve', entity: 'invoice', entityId: row.id, userId: req.user.id, ip: req.ip, detail: { customerId: row.user_id, plan: row.plan_key, endsAt: ends } });
  Mail.notifyUser(row.user_id, 'تم تفعيل باقتك / Your plan is active', 'تم اعتماد تحويلك وتفعيل الباقة حتى ' + new Date(ends * 1000).toISOString().slice(0, 10) + '.\nYour payment was confirmed and your plan is now active.'); 
  require('../lib/jofotara').enqueue(row.id);
  res.json({ ok: true, planKey: row.plan_key, startsAt: now, endsAt: ends, message: 'تم اعتماد التحويل وتفعيل الباقة للمستخدم.' });
}));

module.exports = router;
