'use strict';
const crypto = require('crypto');

const ISSUER = 'https://token.actions.githubusercontent.com';
const AUDIENCE = 'mmc-tender-ingest';
const REPOSITORY = 'zainmuawiyah123-png/mmc-portal';
const WORKFLOW = 'zainmuawiyah123-png/mmc-portal/.github/workflows/external-tender-collector.yml';
let jwksCache = { expiresAt: 0, keys: [] };

function decodeSegment(segment) {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

function verifyClaims(claims, now = Math.floor(Date.now() / 1000)) {
  if (!claims || claims.iss !== ISSUER || claims.aud !== AUDIENCE) return false;
  if (claims.repository !== REPOSITORY) return false;
  const productionWorkflow = claims.ref === 'refs/heads/main' && claims.workflow_ref === WORKFLOW + '@refs/heads/main' && ['schedule', 'workflow_dispatch'].includes(claims.event_name);
  const previewWorkflow = claims.ref === 'refs/heads/integration/erp-clean-from-main' && claims.workflow_ref === REPOSITORY + '/.github/workflows/joneps-preview-import.yml@refs/heads/integration/erp-clean-from-main' && ['push', 'workflow_dispatch'].includes(claims.event_name);
  if (!productionWorkflow && !previewWorkflow) return false;
  if (!Number.isInteger(claims.exp) || claims.exp <= now || claims.exp > now + 3600) return false;
  if (!Number.isInteger(claims.iat) || claims.iat > now + 60 || claims.iat < now - 3600) return false;
  if (claims.nbf != null && (!Number.isInteger(claims.nbf) || claims.nbf > now + 60)) return false;
  return true;
}

async function getSigningKeys(fetchImpl = fetch, now = Date.now()) {
  if (jwksCache.expiresAt > now && jwksCache.keys.length) return jwksCache.keys;
  const response = await fetchImpl(ISSUER + '/.well-known/jwks', {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error('GitHub OIDC signing keys unavailable');
  const body = await response.json();
  if (!body || !Array.isArray(body.keys)) throw new Error('Invalid GitHub OIDC JWKS');
  jwksCache = { keys: body.keys.filter(k => k.kty === 'RSA' && k.use === 'sig' && k.alg === 'RS256'), expiresAt: now + 5 * 60 * 1000 };
  return jwksCache.keys;
}

async function verifyGitHubActionsToken(token, options = {}) {
  if (typeof token !== 'string' || token.length < 100 || token.length > 12000) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  let header, claims;
  try {
    header = decodeSegment(parts[0]);
    claims = decodeSegment(parts[1]);
  } catch (_) {
    return false;
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !verifyClaims(claims, options.now)) return false;
  const keys = await getSigningKeys(options.fetch || fetch, options.clockMs);
  const jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) return false;
  let publicKey;
  try {
    publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  } catch (_) {
    return false;
  }
  const signature = Buffer.from(parts[2], 'base64url');
  const signingInput = Buffer.from(parts[0] + '.' + parts[1], 'utf8');
  return crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
}

module.exports = { verifyGitHubActionsToken, verifyClaims };
