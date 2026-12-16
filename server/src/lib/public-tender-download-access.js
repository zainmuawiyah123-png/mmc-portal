'use strict';

// Access control for public opportunity attachments only.
// This module deliberately does not fetch, cache, relay, or store source documents.
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const config = require('../config');
const A = require('./auth');
const { getDB } = require('../db');
const { ALLOWED_EMAIL } = require('./demo-sso');

const GUEST_COOKIE = 'mmc_public_tender_trial';
const USED_TRIAL_COOKIE = 'mmc_public_tender_trial_used';
const REGISTRATION_URL = '/portal/pt-9f3c7a1e5b2d/register.html?purpose=tenders&reason=tender_trial_used';

function guestIdentity(req, res) {
  let id = '';
  const token = req.cookies && req.cookies[GUEST_COOKIE];
  if (token) {
    try {
      const payload = jwt.verify(token, config.JWT_SECRET, { issuer: 'mmc-public-tender-trial' });
      if (payload.purpose === 'public-tender-trial' && typeof payload.sub === 'string') id = payload.sub;
    } catch (_) {}
  }
  if (!id) {
    id = crypto.randomUUID();
    const signed = jwt.sign({ sub: id, purpose: 'public-tender-trial' }, config.JWT_SECRET, {
      expiresIn: '365d', issuer: 'mmc-public-tender-trial'
    });
    res.cookie(GUEST_COOKIE, signed, {
      httpOnly: true, sameSite: 'lax', secure: config.COOKIE_SECURE,
      maxAge: 365 * 24 * 60 * 60 * 1000, path: '/'
    });
  }
  return 'guest:' + id;
}

function requestUser(req) {
  const token = A.extractToken(req);
  if (!token) return null;
  try {
    const payload = A.verifyToken(token);
    const user = A.loadUser(payload.sub);
    if (!user || (user.account_status || 'active') !== 'active') return null;
    return user;
  } catch (_) { return null; }
}

function demoPresenterId() {
  const demoHash = crypto.createHash('sha256').update(ALLOWED_EMAIL).digest('hex');
  return 'demo_presenter_' + demoHash.slice(0, 24);
}

function isDemoPresenter(user) {
  // The exact allowlisted email is the stable presenter identity.
  // requestUser() has already verified the signed session and active account.
  // Keep the contractor role check; do not rely on a generated database ID.
  return !!(user && user.role === 'contractor' &&
    String(user.email || '').trim().toLowerCase() === ALLOWED_EMAIL);
}

function bindGuestTrialToUser(req, userId) {
  const token = req.cookies && req.cookies[GUEST_COOKIE];
  if (!token || !userId) return;
  try {
    const payload = jwt.verify(token, config.JWT_SECRET, { issuer: 'mmc-public-tender-trial' });
    if (payload.purpose !== 'public-tender-trial' || typeof payload.sub !== 'string') return;
    getDB().prepare("UPDATE OR IGNORE public_tender_download_trials SET identity_key=? WHERE identity_key=?")
      .run('user:' + userId, 'guest:' + payload.sub);
    getDB().prepare("DELETE FROM public_tender_download_trials WHERE identity_key=?")
      .run('guest:' + payload.sub);
  } catch (_) {}
}

function usedTrialOpportunity(req) {
  const token = req.cookies && req.cookies[USED_TRIAL_COOKIE];
  if (!token) return '';
  try {
    const payload = jwt.verify(token, config.JWT_SECRET, { issuer: 'mmc-public-tender-trial-used' });
    return payload.purpose === 'public-tender-trial-used' && typeof payload.opportunityId === 'string'
      ? payload.opportunityId : '';
  } catch (_) { return ''; }
}

function markUsedTrialCookie(res, opportunityId) {
  const token = jwt.sign({ opportunityId, purpose: 'public-tender-trial-used' }, config.JWT_SECRET, {
    expiresIn: '365d', issuer: 'mmc-public-tender-trial-used'
  });
  res.cookie(USED_TRIAL_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: config.COOKIE_SECURE,
    maxAge: 365 * 24 * 60 * 60 * 1000, path: '/'
  });
}

function activeTenderSubscription(user, now) {
  if (!user || user.role !== 'contractor') return false;
  return !!getDB().prepare(`
    SELECT 1
    FROM subscriptions s
    JOIN plans p ON p.key=s.plan_key
    WHERE s.user_id=? AND s.status='active'
      AND p.audience='tenders'
      AND (s.ends_at IS NULL OR s.ends_at>?)
    LIMIT 1
  `).get(user.id, now);
}

function hasDirectoryAccess(req) {
  const user = requestUser(req);
  if (user && user.role === 'admin') return true;
  if (isDemoPresenter(user)) return true;
  return activeTenderSubscription(user, Math.floor(Date.now() / 1000));
}

function accessContext(req, res) {
  const user = requestUser(req);
  if (user && user.role === 'admin') return { bypass: 'admin', user };
  // The isolated presenter identity is a demo entitlement, not a paid tender account.
  // Do not depend on DEMO_MODE here: the presenter may open the public directory
  // from a production-facing MMC URL after the SSO handoff.
  if (isDemoPresenter(user)) return { bypass: 'demo-presenter', user };
  const now = Math.floor(Date.now() / 1000);
  if (activeTenderSubscription(user, now)) return { bypass: 'active-tender-subscription', user };
  const identityKey = user ? 'user:' + user.id : guestIdentity(req, res);
  return { bypass: null, user, identityKey, trialOpportunityId: user ? '' : usedTrialOpportunity(req) };
}

function hasDocumentAccess(context) {
  return !!(context && context.bypass);
}

function directorySubscriptionRequiredResponse(res) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(402).json({
    error: {
      code: 'TENDER_SUBSCRIPTION_REQUIRED',
      message: 'فتح الإعلان الفردي والمصدر الرسمي من داخل دليل العطاءات يتطلب اشتراكاً فعالاً بقيمة 10 USD شهرياً.',
      plan: 'tenders_10',
      price: 10,
      currency: 'USD',
      registrationUrl: REGISTRATION_URL
    }
  });
}

function directorySubscriptionRequiredResponse(res) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(402).json({
    error: {
      code: 'TENDER_SUBSCRIPTION_REQUIRED',
      message: 'فتح الإعلان الفردي والمصدر الرسمي من داخل دليل العطاءات يتطلب اشتراكاً فعالاً بقيمة 10 USD شهرياً.',
      plan: 'tenders_10', price: 10, currency: 'USD', registrationUrl: REGISTRATION_URL
    }
  });
}

function subscriptionRequiredResponse(res, context) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(402).json({
    error: {
      code: 'TENDER_SUBSCRIPTION_REQUIRED',
      message: 'تنزيل مرفقات دليل العطاءات يتطلب اشتراكاً مدفوعاً بقيمة 10 USD شهرياً. لا توجد مرفقات مجانية للمشاهدين.',
      plan: 'tenders_10',
      price: 10,
      currency: 'USD',
      registrationUrl: REGISTRATION_URL
    }
  });
}

function reserveTrial(context, opportunityId) {
  if (!context || context.bypass) return { allowed: true, limited: false };
  if (context.trialOpportunityId && context.trialOpportunityId !== opportunityId) {
    return { allowed: false, limited: true };
  }
  const db = getDB();
  const reservation = db.transaction(() => {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(`
      DELETE FROM public_tender_download_trials
      WHERE identity_key=? AND status='pending' AND created_at<?
    `).run(context.identityKey, now - 600);
    const insert = db.prepare(`
      INSERT OR IGNORE INTO public_tender_download_trials
        (identity_key, opportunity_id, status, created_at)
      VALUES (?, ?, 'pending', ?)
    `).run(context.identityKey, opportunityId, now);
    const row = db.prepare('SELECT opportunity_id,status FROM public_tender_download_trials WHERE identity_key=?')
      .get(context.identityKey);
    if (!row || row.opportunity_id !== opportunityId) return { allowed: false, limited: true };
    if (insert.changes) return { allowed: true, limited: true, newlyReserved: true };
    return { allowed: true, limited: true, alreadyReserved: true, consumed: row.status === 'consumed' };
  }).immediate();
  if (!reservation.allowed) return reservation;
  return reservation;
}

function commitTrialOnResponse(res, context, opportunityId) {
  if (!context || context.bypass) return;
  // A signed browser marker protects the same guest across an ephemeral restart;
  // the database remains authoritative for registered users and multiple devices.
  if (context.identityKey && context.identityKey.startsWith('guest:')) markUsedTrialCookie(res, opportunityId);
  res.once('finish', () => {
    getDB().prepare(`
      UPDATE public_tender_download_trials
      SET status='consumed', consumed_at=unixepoch()
      WHERE identity_key=? AND opportunity_id=?
    `).run(context.identityKey, opportunityId);
  });
}

function trialLimitResponse(res) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(402).json({
    error: {
      code: 'PUBLIC_TENDER_TRIAL_USED',
      message: 'استخدمت التنزيل المجاني لعطاء واحد. سجّل المقاول واشترك لمتابعة تنزيل مرفقات العطاءات الأخرى.',
      registrationUrl: REGISTRATION_URL
    }
  });
}

module.exports = {
  accessContext, hasDirectoryAccess, hasDocumentAccess, directorySubscriptionRequiredResponse, subscriptionRequiredResponse, reserveTrial, commitTrialOnResponse, bindGuestTrialToUser,
  trialLimitResponse, REGISTRATION_URL, USED_TRIAL_COOKIE
};
