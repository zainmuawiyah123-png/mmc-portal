'use strict';
/**
 * UNGM OAuth 2.0 Authorization Code integration.
 * Tokens are encrypted at rest; refresh tokens are rotated and persisted atomically.
 */
const crypto = require('crypto');
const config = require('../config');
const { getDB } = require('../db');

const TOKEN_ID = 'primary';
let refreshInFlight = null;

function encryptionKey() {
  const raw = String(config.UNGM_TOKEN_ENCRYPTION_KEY || '');
  if (!raw) throw new Error('UNGM_TOKEN_ENCRYPTION_KEY is not configured.');
  let key;
  try { key = Buffer.from(raw, 'base64'); } catch (_) { key = Buffer.alloc(0); }
  if (key.length !== 32) throw new Error('UNGM_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  return key;
}
function encrypt(value) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join('.');
}
function decrypt(value) {
  const parts = String(value || '').split('.');
  if (parts.length !== 3) throw new Error('Stored UNGM credential has an invalid format.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(parts[0], 'base64'));
  decipher.setAuthTag(Buffer.from(parts[1], 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(parts[2], 'base64')), decipher.final()]).toString('utf8');
}
function configured() {
  return !!(config.UNGM_CLIENT_ID && config.UNGM_CLIENT_SECRET && config.UNGM_REDIRECT_URI && config.UNGM_TOKEN_ENCRYPTION_KEY);
}
function assertConfigured() {
  if (!configured()) throw new Error('UNGM OAuth configuration is incomplete (client ID, client secret, redirect URI, encryption key).');
  encryptionKey();
}
function db() { return getDB(); }
function saveTokens(payload) {
  if (!payload || !payload.access_token || !payload.refresh_token) throw new Error('UNGM token response omitted access_token or refresh_token.');
  const expiresIn = Math.max(60, Number(payload.expires_in) || 0);
  db().prepare(`INSERT INTO ungm_oauth_tokens (id,access_token_enc,refresh_token_enc,expires_at,updated_at)
    VALUES (?,?,?,?,unixepoch())
    ON CONFLICT(id) DO UPDATE SET access_token_enc=excluded.access_token_enc,
      refresh_token_enc=excluded.refresh_token_enc,expires_at=excluded.expires_at,updated_at=unixepoch()`)
    .run(TOKEN_ID, encrypt(payload.access_token), encrypt(payload.refresh_token), Math.floor(Date.now()/1000)+expiresIn);
}
async function postToken(form) {
  const body = new URLSearchParams(form);
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch('https://www.ungm.org/API/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body, signal: controller.signal
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error('UNGM token endpoint returned HTTP ' + response.status + '.');
    return payload;
  } finally { clearTimeout(timer); }
}
async function exchangeAuthorizationCode(code) {
  assertConfigured();
  const payload = await postToken({
    grant_type: 'authorization_code', code, client_id: config.UNGM_CLIENT_ID,
    client_secret: config.UNGM_CLIENT_SECRET, redirect_uri: config.UNGM_REDIRECT_URI
  });
  saveTokens(payload);
  return true;
}
async function refreshAccessToken() {
  assertConfigured();
  const row = db().prepare('SELECT refresh_token_enc FROM ungm_oauth_tokens WHERE id=?').get(TOKEN_ID);
  if (!row) throw new Error('UNGM has not been authorized yet.');
  const refreshToken = decrypt(row.refresh_token_enc);
  const payload = await postToken({
    grant_type: 'refresh_token', refresh_token: refreshToken,
    client_id: config.UNGM_CLIENT_ID, client_secret: config.UNGM_CLIENT_SECRET
  });
  // UNGM rotates refresh tokens; save both new credentials in the same upsert.
  saveTokens(payload);
  return payload.access_token;
}
async function getValidAccessToken() {
  const row = db().prepare('SELECT access_token_enc,expires_at FROM ungm_oauth_tokens WHERE id=?').get(TOKEN_ID);
  if (!row) {
    if (config.UNGM_ACCESS_TOKEN) return config.UNGM_ACCESS_TOKEN; // legacy emergency fallback; migrate to OAuth.
    throw new Error('UNGM is not authorized. Complete the administrator OAuth connection first.');
  }
  if (Number(row.expires_at) > Math.floor(Date.now()/1000) + 300) return decrypt(row.access_token_enc);
  if (!refreshInFlight) {
    refreshInFlight = refreshAccessToken().finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}
function createAuthorizationUrl(state) {
  assertConfigured();
  const url = new URL('https://www.ungm.org/API/OAuth/Auth');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.UNGM_CLIENT_ID);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('scope', '');
  url.searchParams.set('redirect_uri', config.UNGM_REDIRECT_URI);
  url.searchParams.set('state', state);
  return url.toString();
}
function beginAuthorization(adminUserId) {
  assertConfigured();
  if (!adminUserId) throw new Error('An authenticated administrator is required.');
  const state = crypto.randomBytes(32).toString('base64url');
  const stateHash = crypto.createHash('sha256').update(state).digest('hex');
  db().prepare('DELETE FROM ungm_oauth_states WHERE expires_at<=unixepoch()').run();
  db().prepare('INSERT INTO ungm_oauth_states (state_hash,admin_user_id,expires_at) VALUES (?,?,?)')
    .run(stateHash, adminUserId, Math.floor(Date.now()/1000)+600);
  return createAuthorizationUrl(state);
}
async function completeAuthorization(state, code) {
  assertConfigured();
  if (typeof state !== 'string' || state.length < 32 || state.length > 256 || typeof code !== 'string' || !code || code.length > 2048) {
    throw new Error('UNGM authorization callback is missing valid state or code.');
  }
  const stateHash = crypto.createHash('sha256').update(state).digest('hex');
  const claim = db().transaction(() => {
    const row = db().prepare('SELECT admin_user_id,expires_at FROM ungm_oauth_states WHERE state_hash=?').get(stateHash);
    if (!row || Number(row.expires_at) <= Math.floor(Date.now()/1000)) {
      db().prepare('DELETE FROM ungm_oauth_states WHERE state_hash=?').run(stateHash);
      throw new Error('UNGM authorization state is invalid, expired, or already used.');
    }
    const admin = db().prepare("SELECT id FROM users WHERE id=? AND role='admin' AND account_status='active'").get(row.admin_user_id);
    if (!admin) throw new Error('The administrator who initiated UNGM authorization is no longer active.');
    db().prepare('DELETE FROM ungm_oauth_states WHERE state_hash=?').run(stateHash);
    return row.admin_user_id;
  });
  await exchangeAuthorizationCode(code);
  return claim;
}
module.exports = { configured, createAuthorizationUrl, beginAuthorization, completeAuthorization, exchangeAuthorizationCode, getValidAccessToken };
