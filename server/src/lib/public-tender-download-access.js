'use strict';

// Access control for public opportunity attachments only.
// This module deliberately does not fetch, cache, relay, or store source documents.
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const config = require('../config');
const A = require('./auth');
const { getDB } = require('../db');
const { ALLOWED_EMAIL } = require('./demo-sso');
const { E } = require('./errors');

const GUEST_COOKIE = 'mmc_public_tender_trial';
const REGISTRATION_URL = '/portal/pt-9f3c7a1e5b2d/register.html?reason=tender_trial_used';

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

function activeContractorSubscription(user, now) {
  if (!user || user.role !== 'contractor' || !user.plan_key || user.plan_key === 'free') return false;
  return !!getDB().prepare(`
    SELECT 1
    FROM subscriptions s
    JOIN plans p ON p.key=s.plan_key
    WHERE s.user_id=? AND s.plan_key=? AND s.status='active'
      AND p.audience='contractor'
      AND (s.ends_at IS NULL OR s.ends_at>?)
    LIMIT 1
  `).get(user.id, user.plan_key, now);
}

function accessContext(req, res) {
  const user = requestUser(req);
  if (user && user.role === 'admin') return { bypass: 'admin', user };
  if (user && config.DEMO_MODE && !config.IS_PROD) {
    const demoHash = crypto.createHash('sha256').update(ALLOWED_EMAIL).digest('hex');
    const demoIds = new Set([
      'demo_presenter_' + demoHash.slice(0, 24),
      'demo_procurement_' + demoHash.slice(0, 20),
      'demo_consultant_' + demoHash.slice(0, 20)
    ]);
    if (demoIds.has(user.id)) return { bypass: 'demo-presenter', user };
  }
  const now = Math.floor(Date.now() / 1000);
  if (activeContractorSubscription(user, now)) return { bypass: 'active-subscription', user };
  return { bypass: null, user, identityKey: user ? 'user:' + user.id : guestIdentity(req, res) };
}

function checkTrialAccess(context, opportunityId) {
  if (context.bypass) return { allowed: true, limited: false, bypass: context.bypass };
  const db = getDB();
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`
    DELETE FROM public_tender_download_trials
    WHERE identity_key=? AND status='pending' AND created_at<?
  `).run(context.identityKey, now - 600);
  const row = db.prepare('SELECT opportunity_id,status FROM public_tender_download_trials WHERE identity_key=?')
    .get(context.identityKey);
  if (row && row.opportunity_id !== opportunityId) {
    return { allowed: false, limited: true, reason: 'trial-used' };
  }
  return { allowed: true, limited: true, status: row ? row.status : 'unused' };
}

function reserveTrial(context, opportunityId) {
  if (!context || context.bypass) return { allowed: true, limited: false };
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
  // A different concurrent tender may have fetched a source document while the first
  // reservation was still pending. Re-check under the database write lock before send.
  return reservation;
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
  accessContext, checkTrialAccess, reserveTrial, commitTrialOnResponse,
  trialLimitResponse, REGISTRATION_URL
};
