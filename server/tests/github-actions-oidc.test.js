'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { verifyGitHubActionsToken, verifyClaims } = require('../src/lib/github-actions-oidc');

const now = Math.floor(Date.now() / 1000);
function claims(overrides = {}) {
  return {
    iss: 'https://token.actions.githubusercontent.com',
    aud: 'mmc-tender-ingest',
    repository: 'zainmuawiyah123-png/mmc-portal',
    ref: 'refs/heads/main',
    workflow_ref: 'zainmuawiyah123-png/mmc-portal/.github/workflows/external-tender-collector.yml@refs/heads/main',
    event_name: 'schedule',
    iat: now,
    exp: now + 300,
    ...overrides
  };
}
function tokenFor(privateKey, kid, payload) {
  const header = Buffer.from(JSON.stringify({ alg:'RS256', typ:'JWT', kid })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const input = header + '.' + body;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
  return input + '.' + signature;
}

test('production OIDC claims require repository, main branch, workflow and scheduled/manual event', () => {
  assert.equal(verifyClaims(claims(), now), true);
  for (const bad of [
    { repository:'attacker/repo' },
    { ref:'refs/heads/feature/foo' },
    { workflow_ref:'.github/workflows/other.yml@refs/heads/main' },
    { event_name:'pull_request' },
    { aud:'https://other-service' },
    { exp:now-1 }
  ]) assert.equal(verifyClaims(claims(bad), now), false);
});

test('one-time JONEPS import accepts only its exact branch, workflow and push event', () => {
  const oneTime = {
    ref: 'refs/heads/mmc-joneps-import-once-20270101',
    workflow_ref: 'zainmuawiyah123-png/mmc-portal/.github/workflows/joneps-one-time-import.yml@refs/heads/mmc-joneps-import-once-20270101',
    event_name: 'push'
  };
  assert.equal(verifyClaims(claims(oneTime), now), true);
  for (const bad of [
    { ...oneTime, ref: 'refs/heads/main' },
    { ...oneTime, workflow_ref: 'zainmuawiyah123-png/mmc-portal/.github/workflows/other.yml@refs/heads/mmc-joneps-import-once-20270101' },
    { ...oneTime, event_name: 'workflow_dispatch' },
    { ...oneTime, repository: 'attacker/repo' }
  ]) assert.equal(verifyClaims(claims(bad), now), false);
});

test('valid GitHub OIDC signature is accepted and tampering is rejected', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength:2048 });
  const jwk = publicKey.export({ format:'jwk' });
  const kid = 'test-signing-key';
  const signed = tokenFor(privateKey, kid, claims());
  const fetchMock = async () => ({
    ok:true,
    json:async()=>({ keys:[{ ...jwk, kid, kty:'RSA', use:'sig', alg:'RS256' }] })
  });
  assert.equal(await verifyGitHubActionsToken(signed, { fetch:fetchMock, clockMs:Date.now() }), true);
  const parts=signed.split('.');
  const altered=tokenFor(privateKey,kid,claims({repository:'attacker/repo'}));
  assert.equal(await verifyGitHubActionsToken(altered,{fetch:fetchMock,clockMs:Date.now()}),false);
  assert.equal(await verifyGitHubActionsToken(parts[0]+'.'+parts[1]+'.'+'AAAA',{fetch:fetchMock,clockMs:Date.now()}),false);
});
