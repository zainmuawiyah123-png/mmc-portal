'use strict';
/**
 * المصادقة: bcrypt لتشفير كلمة المرور، JWT في httpOnly cookie للجلسة،
 * وحُرّاس ملكية (ownership guards) لكل مورد.
 */
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { getDB } = require('../db');
const { E } = require('./errors');
const crypto = require('crypto');
const DEMO_PRESENTER_EMAIL = 'samarzaro4@gmail.com';
const DEMO_PRESENTER_ID = 'demo_presenter_' + crypto.createHash('sha256').update(DEMO_PRESENTER_EMAIL).digest('hex').slice(0, 24);

function isIsolatedDemoPresenter(user) {
  return !!(config.DEMO_MODE && user && user.id === DEMO_PRESENTER_ID &&
    String(user.email || '').toLowerCase() === DEMO_PRESENTER_EMAIL && user.access_purpose !== 'tenders');
}

const hashPassword = (plain) => bcrypt.hash(plain, config.BCRYPT_ROUNDS);
const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);

function signToken(user) {
  return jwt.sign({ sub: user.id, email: user.email }, config.JWT_SECRET, {
    expiresIn: config.JWT_TTL,
    issuer: 'tpkit-portal'
  });
}

function verifyToken(token) {
  return jwt.verify(token, config.JWT_SECRET, { issuer: 'tpkit-portal' });
}

function setSessionCookie(res, token) {
  res.cookie(config.COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: config.CORS_ORIGIN ? 'none' : 'lax',
    // SameSite=None is rejected by modern browsers unless Secure is also enabled.
    // Render serves this preview over HTTPS, so cross-origin cookie mode must be Secure.
    secure: config.COOKIE_SECURE || !!config.CORS_ORIGIN,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/'
  });
}

function clearSessionCookie(res) {
  res.clearCookie(config.COOKIE_NAME, { path: '/' });
}

/** يقرأ التوكن من الكوكي، أو من Authorization: Bearer كبديل للاختبار بأدوات سطر الأوامر */
function extractToken(req) {
  if (req.cookies && req.cookies[config.COOKIE_NAME]) return req.cookies[config.COOKIE_NAME];
  const h = req.get('authorization');
  if (h && /^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i, '').trim();
  return null;
}

function loadUser(id) {
  return getDB().prepare(
    'SELECT id, email, name, company, role, country, access_purpose, plan_key, plan_started_at, created_at, last_login_at, account_status FROM users WHERE id = ?'
  ).get(id);
}

/** middleware: يفرض وجود جلسة صالحة */
function requireAuth(req, res, next) {
  const token = extractToken(req);
  if (!token) return next(E.unauthorized());
  try {
    const payload = verifyToken(token);
    const user = loadUser(payload.sub);
    if (!user) return next(E.unauthorized('الجلسة لم تعد صالحة. سجّل الدخول من جديد.'));
    if (user.account_status === 'pending') return next(E.forbidden('حسابك بانتظار اعتماد إدارة MMC قبل الدخول.'));
    if (['rejected','suspended'].includes(user.account_status)) return next(E.forbidden(user.account_status === 'rejected' ? 'لم تتم الموافقة على طلب الحساب. يرجى التواصل مع إدارة MMC.' : 'تم إيقاف هذا الحساب. يرجى التواصل مع إدارة MMC.'));
    req.user = user;
    req.token = token;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') return next(E.unauthorized('انتهت صلاحية الجلسة. سجّل الدخول من جديد.'));
    return next(E.unauthorized('جلسة غير صالحة. سجّل الدخول من جديد.'));
  }
}

/**
 * يجلب عطاءً ويتحقق أن المستخدم يملكه فعلاً.
 * يُرجع 404 (لا 403) لعطاء مستخدم آخر حتى لا يُكشف وجود المعرّف.
 */
function ownTender(req, tenderId) {
  const row = getDB().prepare('SELECT * FROM tenders WHERE id = ?').get(tenderId);
  if (!row) throw E.notFound('العطاء غير موجود.');
  if (row.user_id !== req.user.id) throw E.notFound('العطاء غير موجود.');
  return row;
}

/** نفس المنطق للملفات */
function ownFile(req, fileId) {
  const row = getDB().prepare('SELECT * FROM files WHERE id = ?').get(fileId);
  if (!row) throw E.notFound('الملف غير موجود.');
  if (row.user_id !== req.user.id) throw E.notFound('الملف غير موجود.');
  return row;
}

/** ملخص الباقة + الاستهلاك الفعلي */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return next(E.forbidden('لا تملك صلاحية استخدام هذه البوابة.'));
    next();
  };
}

/** اشتراك مدفوع وفعّال في جمهور البوابة المطلوبة؛ إنشاء الفاتورة أو رفع الإيصال وحده لا يكفي. */
function hasActivePaidSubscription(userId, audience, now = Math.floor(Date.now() / 1000)) {
  return !!getDB().prepare(`
    SELECT 1 FROM subscriptions s
    JOIN plans p ON p.key = s.plan_key
    WHERE s.user_id=? AND s.status='active' AND p.audience=?
      AND p.key <> 'free' AND (p.audience <> 'tenders' OR COALESCE(s.source,'') <> 'trial')
      AND (s.ends_at IS NULL OR s.ends_at > ?)
    LIMIT 1
  `).get(userId, audience, now);
}

function hasPendingPaidActivation(userId, audience) {
  return !!getDB().prepare(`
    SELECT 1 FROM invoices i
    JOIN plans p ON p.key = i.plan_key
    WHERE i.user_id=? AND p.audience=? AND p.key <> 'free'
      AND i.status IN ('pending','rejected')
    LIMIT 1
  `).get(userId, audience);
}

function requirePaidContractorSubscription() {
  return (req, res, next) => {
    if (!req.user) return next(E.unauthorized());
    if (req.user.role !== 'contractor') return next();
    if (isIsolatedDemoPresenter(req.user)) return next();
    if (req.user.access_purpose === 'tenders') return next(E.forbidden('هذا الحساب مخصص لدليل العطاءات فقط، ولا يملك صلاحية مساحة المقاول.'));
    if (hasActivePaidSubscription(req.user.id, 'contractor')) return next();
    return next(E.forbidden('السماحية المجانية تتيح مسودة عطاء واحدة فقط. رفع الملفات أو عرضها أو تنزيلها يتطلب اشتراك مقاول مدفوعاً وفعّالاً.'));
  };
}

function requirePaidAudience(audience) {
  return (req, res, next) => {
    if (!req.user) return next(E.unauthorized());
    if (req.user.role === 'admin') return next();
    if (audience === 'tenders') {
      // Tender Directory is a separate paid product: contractor workspace
      // plans, invoices, pending reviews and first-tender trial never unlock it.
      if (hasActivePaidSubscription(req.user.id, 'tenders')) return next();
      return next(E.forbidden('يلزم اشتراك مدفوع وفعّال لدليل العطاءات قبل عرض العطاءات أو تفاصيلها أو مرفقاتها.'));
    }

    // The contractor workspace subscription must never gate the buyer/procurement portal.
    if (audience === 'contractor' && req.user.role !== 'contractor') return next();

    // A Tender Directory registration shares the contractor database role only
    // for account compatibility; it is not entitled to the contractor workspace.
    if (audience === 'contractor' && req.user.role === 'contractor') {
      const purpose = getDB().prepare('SELECT access_purpose FROM users WHERE id=?').get(req.user.id)?.access_purpose;
      if (purpose === 'tenders') return next(E.forbidden('هذا الحساب مخصص لدليل العطاءات فقط. لا يمنح صلاحية دخول مساحة المقاول أو تجربتها المجانية.'));
    }

    if (audience === 'contractor' && isIsolatedDemoPresenter(req.user)) return next();

    if (audience === 'contractor' && req.user.role === 'contractor') {
      if (hasActivePaidSubscription(req.user.id, 'contractor')) return next();
      // The free contractor allowance is one draft only: create/list/read/edit
      // that first tender. Files, requests, submissions and other services are paid.
      const firstTenderRootRoute = req.baseUrl === '/api/tenders' &&
        req.path === '/' && ['GET','POST'].includes(req.method);
      const firstTenderSegments = String(req.path || '').split('/').filter(Boolean);
      const firstTenderItemMatch = req.baseUrl === '/api/tenders' &&
        firstTenderSegments.length === 1 && ['GET','PATCH'].includes(req.method);
      if (firstTenderRootRoute) return next();
      if (firstTenderItemMatch) {
        const tenderId = firstTenderSegments[0];
        const tender = getDB().prepare('SELECT id,user_id FROM tenders WHERE id=?').get(tenderId);
        if (!tender || tender.user_id !== req.user.id) return next(E.notFound('العطاء غير موجود.'));
        try { assertContractorTenderAccess(req.user, tenderId); return next(); }
        catch (err) { return next(err); }
      }
      return next(E.forbidden('الباقة المجانية تسمح بإنشاء مسودة عطاء واحدة وتعديلها فقط، دون ملفات أو طلبات. يلزم اشتراك مقاول مدفوع وفعّال لاستخدام بقية خدمات مساحة المقاول.'));
    }

    const db = getDB();
    const hasAudienceSubscription = !!db.prepare(`
      SELECT 1 FROM subscriptions s JOIN plans p ON p.key=s.plan_key
      WHERE s.user_id=? AND p.audience=? AND p.key <> 'free' LIMIT 1
    `).get(req.user.id, audience);
    const userRow = audience === 'contractor'
      ? db.prepare('SELECT plan_key FROM users WHERE id=?').get(req.user.id) : null;
    const hasPrimaryAudiencePlan = audience === 'contractor' && !!(
      userRow && userRow.plan_key && userRow.plan_key !== 'free' &&
      db.prepare("SELECT 1 FROM plans WHERE key=? AND audience='contractor'").get(userRow.plan_key)
    );
    const requested = hasPrimaryAudiencePlan || hasPendingPaidActivation(req.user.id, audience) || hasAudienceSubscription;
    if (!requested || hasActivePaidSubscription(req.user.id, audience)) return next();
    return next(E.forbidden('لا يمكن استخدام هذه البوابة قبل سداد اشتراكها واعتماد الباقة من إدارة MMC.'));
  };
}

/** يعيد المستخدم للباقة المجانية فوراً إذا انتهى اشتراكه (دون انتظار المهمة المجدولة) */
function expireIfDue(userId) {
  const db = getDB();
  const now = Math.floor(Date.now() / 1000);
  const u = db.prepare('SELECT plan_key FROM users WHERE id = ?').get(userId);
  if (!u || u.plan_key === 'free') return;
  db.prepare("UPDATE subscriptions SET status='expired' WHERE user_id=? AND status='active' AND ends_at IS NOT NULL AND ends_at <= ?").run(userId, now);
  const live = db.prepare("SELECT 1 FROM subscriptions WHERE user_id=? AND status='active' AND plan_key=?").get(userId, u.plan_key);
  if (!live) db.prepare("UPDATE users SET plan_key='free', plan_started_at=? WHERE id=?").run(now, userId);
}

function planAndUsage(userId) {
  const db = getDB();
  let user = db.prepare('SELECT role, plan_key FROM users WHERE id = ?').get(userId);
  if (user && user.role !== 'buyer') {
    expireIfDue(userId);
    user = db.prepare('SELECT role, plan_key FROM users WHERE id = ?').get(userId);
  }
  const buyerCoreFree = !!user && user.role === 'buyer';
  const planKey = buyerCoreFree ? 'free' : (user ? user.plan_key : 'free');
  const storedPlan = db.prepare('SELECT * FROM plans WHERE key = ?').get(planKey) || db.prepare("SELECT * FROM plans WHERE key='free'").get();
  // Buyer core operations are permanently free; retain technical upload limits in middleware/config.
  const plan = buyerCoreFree ? {
    ...storedPlan, key: 'free', max_tenders: -1, max_submissions: -1,
    max_bytes: -1, max_users: -1, price_month: 0, price_year: 0
  } : storedPlan;

  const tenderCount = db.prepare('SELECT COUNT(*) AS n FROM tenders WHERE user_id = ?').get(userId).n;
  const agg = db.prepare(
    'SELECT COUNT(*) AS files, COALESCE(SUM(size),0) AS bytes FROM files WHERE user_id = ?'
  ).get(userId);
  const ready = db.prepare("SELECT COUNT(*) AS n FROM tenders WHERE user_id = ? AND status = 'ready'").get(userId).n;
  const proc = db.prepare("SELECT COUNT(*) AS n FROM tenders WHERE user_id = ? AND status = 'proc'").get(userId).n;

  const subsUsed = db.prepare('SELECT COUNT(*) AS n FROM bid_submissions WHERE contractor_id = ? AND submitted_at >= ?')
    .get(userId, Math.floor(Date.now() / 1000) - 365 * 86400).n;
  const unlimS = plan.max_submissions === -1;
  const unlimT = plan.max_tenders === -1;
  const unlimB = plan.max_bytes === -1;

  const sub = db.prepare("SELECT source, ends_at FROM subscriptions WHERE user_id=? AND status='active' AND plan_key=? ORDER BY started_at DESC LIMIT 1").get(userId, plan.key);
  const pendingInvoice = db.prepare(`
    SELECT i.id, i.status, i.plan_key FROM invoices i
    JOIN plans p ON p.key=i.plan_key
    WHERE i.user_id=? AND p.audience='contractor' AND i.status IN ('pending','rejected')
    ORDER BY i.created_at DESC LIMIT 1
  `).get(userId);
  return {
    subscription: sub ? { source: sub.source, endsAt: sub.ends_at } : null,
    activation: sub && plan.key !== 'free' ? 'active' : pendingInvoice ? 'awaiting_payment_or_approval' : 'not_active',
    pendingInvoice: pendingInvoice ? { id: pendingInvoice.id, status: pendingInvoice.status, planKey: pendingInvoice.plan_key } : null,
    plan: {
      key: plan.key, nameAr: plan.name_ar, nameEn: plan.name_en,
      audience: plan.audience, maxUsers: plan.max_users === -1 ? null : plan.max_users,
      maxTenders: unlimT ? null : plan.max_tenders,
      maxSubmissions: unlimS ? null : plan.max_submissions,
      maxBytes: unlimB ? null : plan.max_bytes,
      priceMonth: plan.price_month, priceYear: plan.price_year
    },
    usage: {
      tenders: tenderCount,
      tendersMax: unlimT ? null : plan.max_tenders,
      tendersPct: unlimT ? null : Math.min(100, Math.round((tenderCount / plan.max_tenders) * 100)),
      bytes: agg.bytes,
      bytesMax: unlimB ? null : plan.max_bytes,
      bytesPct: unlimB ? null : Math.min(100, Math.round((agg.bytes / plan.max_bytes) * 100)),
      files: agg.files,
      submissions: subsUsed, submissionsMax: unlimS ? null : plan.max_submissions,
      ready, processing: proc
    }
  };
}


/** A contractor on the free plan may continue using only the first tender recorded for the account. */
function assertContractorTenderAccess(user, tenderId) {
  if (!user || user.role !== 'contractor') return;
  const db = getDB();
  expireIfDue(user.id);
  const current = db.prepare('SELECT plan_key FROM users WHERE id=?').get(user.id);
  if (!current || current.plan_key !== 'free') return;
  const entitlement = db.prepare('SELECT first_tender_id FROM contractor_tender_entitlements WHERE user_id=?').get(user.id);
  if (!entitlement || entitlement.first_tender_id !== tenderId) {
    throw E.planLimit('استخدمت العطاء المجاني الأول. يلزم اشتراك مقاول مدفوع ومعتمد للمتابعة.', { plan: 'free', limit: 1, upgradeUrl: '../upgrade.html' });
  }
}

module.exports = {
  hashPassword, verifyPassword, signToken, verifyToken,
  setSessionCookie, clearSessionCookie, extractToken,
  requireAuth, requireRole, requirePaidAudience, requirePaidContractorSubscription, hasActivePaidSubscription, hasPendingPaidActivation,
  ownTender, ownFile, loadUser, planAndUsage, expireIfDue, assertContractorTenderAccess
};
