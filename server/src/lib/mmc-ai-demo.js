'use strict';
const crypto = require('crypto');
const { getDB, uid } = require('../db');

const TRIAL_SECONDS = 7 * 24 * 60 * 60;

function hashIp(ip) {
  return crypto.createHash('sha256').update(String(ip || '')).digest('hex');
}

function verifiedEmail(db, userId) {
  return db.prepare('SELECT verified_at FROM email_verifications WHERE user_id=?').get(userId);
}

function ensureTrial(user, req) {
  const db = getDB();
  const email = String(user.email || '').trim().toLowerCase();
  const verification = verifiedEmail(db, user.id);
  if (!verification || !verification.verified_at) {
    db.prepare(`INSERT INTO mmc_ai_demo_events(id,user_id,email,event_type,ip_hash)
      VALUES(?,?,?,'blocked_unverified',?)`).run(uid('mde_'), user.id, email, hashIp(req && req.ip));
    return { allowed: false, reason: 'email_unverified' };
  }

  const now = Math.floor(Date.now() / 1000);
  const existing = db.prepare('SELECT * FROM mmc_ai_demo_trials WHERE user_id=? OR email=? COLLATE NOCASE').get(user.id, email);
  if (!existing) {
    const tx = db.transaction(() => {
      const raced = db.prepare('SELECT * FROM mmc_ai_demo_trials WHERE user_id=? OR email=? COLLATE NOCASE').get(user.id, email);
      if (raced) return raced;
      db.prepare(`INSERT INTO mmc_ai_demo_trials(user_id,email,started_at,expires_at,status)
        VALUES(?,?,?,?, 'active')`).run(user.id, email, now, now + TRIAL_SECONDS);
      db.prepare(`INSERT INTO mmc_ai_demo_events(id,user_id,email,event_type,ip_hash)
        VALUES(?,?,?,'started',?)`).run(uid('mde_'), user.id, email, hashIp(req && req.ip));
      return db.prepare('SELECT * FROM mmc_ai_demo_trials WHERE user_id=?').get(user.id);
    });
    try {
      const trial = tx();
      return trial && trial.expires_at > now
        ? { allowed: true, trial }
        : { allowed: false, reason: 'trial_used', trial };
    } catch (err) {
      if (!String(err.code || '').startsWith('SQLITE_CONSTRAINT')) throw err;
    }
  }

  const trial = db.prepare('SELECT * FROM mmc_ai_demo_trials WHERE user_id=? OR email=? COLLATE NOCASE').get(user.id, email);
  if (!trial || trial.user_id !== user.id) return { allowed: false, reason: 'trial_used', trial: trial || null };
  if (trial.expires_at <= now || trial.status !== 'active') {
    db.prepare("UPDATE mmc_ai_demo_trials SET status='expired' WHERE user_id=?").run(user.id);
    db.prepare(`INSERT INTO mmc_ai_demo_events(id,user_id,email,event_type,ip_hash)
      VALUES(?,?,?,'blocked_expired',?)`).run(uid('mde_'), user.id, email, hashIp(req && req.ip));
    return { allowed: false, reason: 'expired', trial };
  }
  return { allowed: true, trial };
}

function trialSummary(trial) {
  const now = Math.floor(Date.now() / 1000);
  return {
    startedAt: trial.started_at,
    expiresAt: trial.expires_at,
    secondsRemaining: Math.max(0, trial.expires_at - now),
    daysRemaining: Math.max(0, Math.ceil((trial.expires_at - now) / 86400)),
    status: trial.expires_at > now && trial.status === 'active' ? 'active' : 'expired'
  };
}

module.exports = { ensureTrial, trialSummary, TRIAL_SECONDS };
