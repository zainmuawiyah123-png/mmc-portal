'use strict';

// Access control for public opportunity attachments only.
// This module deliberately does not fetch, cache, relay, or store source documents.
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const config = require('../config');
const A = require('./auth');
const { getDB } = require('../db');
const { ALLOWED_EMAIL } = require('./demo-sso');

const REGISTRATION_URL = '/portal/pt-9f3c7a1e5b2d/register.html?purpose=tenders&reason=subscription_required';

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

function activeTenderSubscription(user, now) {
  if (!user || user.role !== 'contractor') return false;
  return !!getDB().prepare(`
    SELECT 1
    FROM subscriptions s
    JOIN plans p ON p.key=s.plan_key
    WHERE s.user_id=? AND s.status='active'
      AND p.audience='tenders' AND p.key='tenders_10'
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
  return { bypass: null, user, identityKey, trialOpportunityId: '' };
}

function hasDocumentAccess(context) {
  return !!(context && context.bypass);
}

function subscriptionRequiredResponse(res, context) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(402).json({
    error: {
      code: 'TENDER_SUBSCRIPTION_REQUIRED',
      message: 'تنزيل مرفقات العطاءات يتطلب اشتراك دليل العطاءات المستقل بقيمة 10 دولارات شهرياً. تصفح العطاءات متاح مجاناً، واشتراك بوابة المقاول لا يشمل التنزيل.',
      plan: 'tenders_10',
      price: 10,
      currency: 'USD',
      registrationUrl: REGISTRATION_URL
    }
  });
}

function reserveTrial(context, opportunityId) {
  // Free browsing is public, but there is no anonymous or first-tender download.
  // Only explicit admin/demo bypasses or an active plan with audience=tenders
  // are accepted by accessContext(). Contractor workspace plans never qualify.
  return { allowed: !!(context && context.bypass), limited: false, requiresSubscription: !hasDocumentAccess(context) };
}

function commitTrialOnResponse() { /* No free trial exists for Tender Directory downloads. */ }

function trialLimitResponse(res) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(402).json({
    error: {
      code: 'TENDER_SUBSCRIPTION_REQUIRED',
      message: 'تنزيل مرفقات العطاءات يتطلب اشتراك دليل العطاءات المستقل بقيمة 10 دولارات شهرياً. تصفح العطاءات متاح مجاناً، واشتراك بوابة المقاول لا يشمل التنزيل.',
      plan: 'tenders_10', price: 10, currency: 'USD',
      registrationUrl: REGISTRATION_URL
    }
  });
}

module.exports = {
  accessContext, hasDirectoryAccess, hasDocumentAccess, subscriptionRequiredResponse, reserveTrial,
  commitTrialOnResponse, trialLimitResponse, REGISTRATION_URL
};
