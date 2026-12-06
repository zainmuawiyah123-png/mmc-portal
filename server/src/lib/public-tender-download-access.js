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
const REGISTRATION_URL = '/portal/pt-9f3c7a1e5b2d/register.html?role=contractor&purpose=tenders&reason=tender_trial_used';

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

function activeTenderSubscription(user, now) {
  if (!user || user.role !== 'contractor') return false;
  return !!getDB().prepare(`
    SELECT 1
    FROM subscriptions s
    JOIN plans p ON p.key=s.plan_key
    WHERE s.user_id=? AND s.status='active'
      AND p.audience='tenders'
      AND (s.ends_at IS NULL OR s.ends_at>?)
      AND s.invoice_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM invoices i
        WHERE i.id=s.invoice_id AND i.user_id=s.user_id AND i.plan_key=s.plan_key
          AND i.status='paid' AND i.paid_at IS NOT NULL
          AND i.paid_at >= s.started_at
          AND (s.ends_at IS NULL OR i.paid_at <= s.ends_at)
      )
    LIMIT 1
  `).get(user.id, now);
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
  return { bypass: null, user, identityKey: user ? 'user:' + user.id : guestIdentity(req, res) };
}

function isTedSource(sourceKey, documentUrl) {
  const key = String(sourceKey || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (key === 'ted' || key.startsWith('ted-') || key.endsWith('-ted') || key.includes('ted-europa')) return true;
  try {
    const host = new URL(String(documentUrl || '')).hostname.toLowerCase();
    return host === 'ted.europa.eu' || host.endsWith('.ted.europa.eu');
  } catch (_) { return false; }
}

function reserveTrial(context) {
  // All public tender-source documents are a paid subscription feature; no anonymous or free trial downloads.
  return { allowed: !!(context && context.bypass), limited: false };
}


function commitTrialOnResponse(res, context, opportunityId) {
  if (!context || context.bypass) return;
  res.once('finish', () => {
    getDB().prepare(`
      UPDATE public_tender_download_trials
      SET status='consumed', consumed_at=unixepoch()
      WHERE identity_key=? AND opportunity_id=?
    `).run(context.identityKey, opportunityId);
  });
}

function trialLimitResponse(res, context) {
  res.setHeader('Cache-Control', 'no-store');
  const authenticated = !!(context && context.user);
  return res.status(402).json({
    error: {
      code: 'TENDER_SUBSCRIPTION_REQUIRED',
      message: authenticated
        ? 'فتح وتنزيل وثائق العطاءات يتطلب اشتراك دليل العطاءات المدفوع بقيمة 10 دولارات شهرياً. اعتماد الحساب وحده لا يفعّل الاشتراك.'
        : 'يمكنك تصفح إعلانات العطاءات العامة. لفتح الوثائق وتنزيلها، سجّل حساب مقاول ثم أكمل اشتراك دليل العطاءات بقيمة 10 دولارات شهرياً.',
      registrationUrl: authenticated ? null : REGISTRATION_URL,
      subscriptionUrl: authenticated ? '/portal/pt-9f3c7a1e5b2d/billing.html?audience=tenders' : null
    }
  });
}

module.exports = {
  accessContext, reserveTrial, commitTrialOnResponse, bindGuestTrialToUser, isTedSource,
  trialLimitResponse, REGISTRATION_URL
};
