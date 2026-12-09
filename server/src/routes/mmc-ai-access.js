'use strict';
const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { getDB, uid } = require('../db');
const { E, wrap } = require('../lib/errors');
const A = require('../lib/auth');
const config = require('../config');
const mailer = require('../lib/mailer');
const authRoutes = require('./auth');
const { audit } = require('../lib/audit');
const { ALLOWED_EMAIL: DEMO_EMAIL } = require('../lib/demo-sso');

const router = express.Router();
const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com','googlemail.com','yahoo.com','hotmail.com','outlook.com','live.com',
  'icloud.com','me.com','aol.com','proton.me','protonmail.com','yandex.com',
  'mail.ru','gmx.com','zoho.com','fastmail.com','tuta.com','hey.com'
]);
const isCorporateEmail = (email) => {
  const parts = String(email || '').trim().toLowerCase().split('@');
  return parts.length === 2 && !!parts[1] && !PUBLIC_EMAIL_DOMAINS.has(parts[1]);
};
const catalog = () => ({
  currency: 'USD',
  billingCycle: 'monthly',
  plans: [
    { key: 'free', nameAr: 'المشاهدة المجانية', priceMonth: 0, featuresAr: ['الاطلاع ومشاهدة الخدمات والتعريف بها فقط', 'لا تشمل إنشاء المشاريع أو رفع الملفات أو المعالجة أو التنزيل'] },
    { key: 'mmc_ai_standard', nameAr: 'الباقة الأساسية', priceMonth: 30, featuresAr: ['إنشاء المشاريع واستخدام خدمات MMC AI الأساسية', 'BOQ والبرنامج الزمني وإدارة المخاطر والعقود والتقارير', 'لا تشمل قراءة المخططات أو Quantity Takeoff أو BIM'] },
    { key: 'mmc_ai_professional', nameAr: 'الباقة الشاملة', priceMonth: 50, featuresAr: ['جميع خدمات MMC AI', 'قراءة وتحليل المخططات', 'Quantity Takeoff وBIM', 'التقارير والتصدير المدعوم'] }
  ]
});
function isPrivileged(user) {
  return !!user && (user.role === 'admin' ||
    (String(user.id || '').startsWith('demo_ai_presenter_') &&
     String(user.email || '').toLowerCase() === DEMO_EMAIL));
}
function accessFor(user) {
  if (isPrivileged(user)) return {
    tier: user.role === 'admin' ? 'admin' : 'demo', approved: true,
    canViewServices: true, canUseWorkspace: true, canReadDrawings: true, canTakeoff: true, canUseBim: true
  };
  const isAi = !!user && user.role === 'ai_user';
  const approved = isAi && user.account_status === 'active';
  const plan = isAi ? (user.plan_key || 'free') : 'none';
  const standard = approved && plan === 'mmc_ai_standard';
  const professional = approved && plan === 'mmc_ai_professional';
  return {
    tier: !user ? 'guest' : isAi ? (professional ? 'professional' : standard ? 'standard' : 'free') : 'unentitled',
    approved,
    canViewServices: true,
    canUseWorkspace: standard || professional,
    canReadDrawings: professional,
    canTakeoff: professional,
    canUseBim: professional
  };
}

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false,
  skip: () => config.NODE_ENV === 'test',
  handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'عدد كبير من طلبات التسجيل. حاول لاحقاً.' } })
});

router.get('/plans', (_req, res) => res.setHeader('Cache-Control', 'no-store').json(catalog()));
router.post('/register', registerLimiter, wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim().slice(0, 120);
  const company = String(req.body?.company || '').trim().slice(0, 160);
  const country = String(req.body?.country || '').trim().toUpperCase().slice(0, 2);
  const password = String(req.body?.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw E.validation('أدخل بريداً إلكترونياً صحيحاً.');
  if (!isCorporateEmail(email)) throw E.validation('يتطلب التسجيل في MMC AI بريداً رسمياً تابعاً للشركة أو المكتب، وليس بريداً شخصياً.');
  if (name.length < 2 || company.length < 2) throw E.validation('الاسم واسم الشركة أو المكتب مطلوبان.');
  if (!/^[A-Z]{2}$/.test(country)) throw E.validation('اختر الدولة برمزها الصحيح.');
  if (password.length < 10 || password.length > 200) throw E.validation('كلمة المرور يجب ألا تقل عن 10 أحرف.');
  if (!mailer.enabled()) throw E.server('خدمة البريد الإلكتروني غير مفعّلة. لا يمكن إكمال التسجيل قبل تفعيل إرسال رمز التحقق.');
  const db = getDB();
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw E.conflict('هذا البريد مسجّل بالفعل. سجّل الدخول بدلاً من إنشاء حساب جديد.');
  const id = uid('aiusr_');
  const passwordHash = await A.hashPassword(password);
  db.transaction(() => {
    db.prepare("INSERT INTO users (id,email,password_hash,name,company,role,country,plan_key,account_status) VALUES (?,?,?,?,?,'ai_user',?,'free','pending')")
      .run(id, email, passwordHash, name, company, country);
    db.prepare("INSERT INTO subscriptions (id,user_id,plan_key,status,source) VALUES (?,?,'free','active','system')")
      .run(uid('sub_'), id);
  }).immediate();
  const user = db.prepare('SELECT id,email FROM users WHERE id=?').get(id);
  try {
    await authRoutes.issueOtp(db, user);
  } catch (err) {
    console.error('[mmc-ai] OTP delivery failed:', err.message);
    return res.status(201).json({
      verificationRequired: true, mailSent: false, email,
      message: 'تم حفظ طلب التسجيل، لكن تعذّر إرسال رمز التحقق. استخدم إعادة إرسال الرمز لاحقاً.'
    });
  }
  if (config.MAIL.adminNotify) mailer.notify(config.MAIL.adminNotify, 'طلب تسجيل MMC AI جديد', 'طلب تسجيل MMC AI جديد بانتظار تأكيد البريد ومراجعة الإدارة: ' + email + ' · ' + company + ' · ' + country);
  audit({ action: 'mmc_ai_register', entity: 'user', entityId: id, userId: id, ip: req.ip, detail: { company, country } });
  res.status(201).json({
    verificationRequired: true, mailSent: true, email,
    message: 'أرسلنا رمز التحقق إلى بريد الشركة. بعد تأكيد البريد سيبقى الحساب بانتظار اعتماد إدارة MMC.'
  });
}));
router.get('/me', A.requireAuth, wrap(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  A.expireIfDue(req.user.id);
  const user = A.loadUser(req.user.id);
  res.json({ access: accessFor(user), plan: catalog().plans.find(p => p.key === user.plan_key) || catalog().plans[0] });
}));

function accessGate(req, res, next) {
  const token = A.extractToken(req);
  if (!token) return next(E.unauthorized());
  let user;
  try {
    const payload = A.verifyToken(token);
    user = A.loadUser(payload.sub);
  } catch (_) { return next(E.unauthorized()); }
  if (!user) return next(E.unauthorized());

  // Admin and the explicitly provisioned Demo Presenter keep their existing full access.
  if (isPrivileged(user)) return next();
  if ((user.account_status || 'active') !== 'active') {
    return next(E.forbidden('حساب MMC AI بانتظار اعتماد الإدارة أو غير مفعّل.'));
  }

  const db = getDB();
  const now = Math.floor(Date.now() / 1000);

  // Non-AI portal users never inherit their contractor/consultant/buyer plan.
  // A specifically provisioned legacy MMC AI subscription is the only exception.
  if (user.role !== 'ai_user') {
    const legacyAi = db.prepare(`SELECT s.plan_key FROM subscriptions s
      JOIN plans p ON p.key=s.plan_key
      WHERE s.user_id=? AND s.status='active' AND p.audience='mmc_ai'
      AND s.plan_key IN ('mmc_ai_standard','mmc_ai_professional')
      AND (s.ends_at IS NULL OR s.ends_at>?)
      ORDER BY s.started_at DESC LIMIT 1`).get(user.id, now);
    if (!legacyAi) return next(E.forbidden('هذه الخدمة تتطلب حساب MMC AI واشتراكاً مستقلاً.'));
    user = { ...user, role: 'ai_user', plan_key: legacyAi.plan_key };
  } else {
    // Re-evaluate AI subscription expiry on every request; do not rely only on scheduler.
    A.expireIfDue(user.id);
    user = A.loadUser(user.id);
    if (!user) return next(E.unauthorized());
  }

  if (user.plan_key !== 'free') {
    const activeAiSubscription = !!db.prepare(`SELECT 1 FROM subscriptions s
      JOIN plans p ON p.key=s.plan_key
      WHERE s.user_id=? AND s.plan_key=? AND s.status='active' AND p.audience='mmc_ai'
      AND (s.ends_at IS NULL OR s.ends_at>?) LIMIT 1`).get(user.id, user.plan_key, now);
    if (!activeAiSubscription) {
      return next(E.forbidden('اشتراك MMC AI غير فعّال أو انتهت صلاحيته. راجع الفواتير أو جدّد الاشتراك.'));
    }
  }

  const access = accessFor(user);
  if (!access.canUseWorkspace) {
    return next(E.forbidden('الباقة المجانية مخصصة لمشاهدة الخدمات فقط. اختر باقة مدفوعة لاستخدام مساحة العمل.'));
  }
  if (user.plan_key === 'mmc_ai_standard') {
    // Standard may manage project records, but cannot invoke any drawing interpretation,
    // extraction, preflight, takeoff, CAD or BIM operation (including aliases/routes).
    const restricted = /(?:takeoff|\bbim\b|drawing|extract|preflight|ocr|\bifc\b|\bdxf\b|cad|analy[sz]e)/i.test(req.path);
    if (restricted) {
      return next(E.forbidden('هذه الخدمة متاحة ضمن الباقة الشاملة MMC AI Professional فقط.'));
    }
  }
  return next();
}

module.exports = { router, accessGate, catalog, isCorporateEmail, isPrivileged, accessFor };
