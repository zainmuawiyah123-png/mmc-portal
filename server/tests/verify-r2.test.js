'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runR2Verification } = require('../scripts/verify-r2');
const { sha256 } = require('../scripts/backup-bundle');

function options(storage, overrides = {}) {
  return {
    enabled: true,
    storageDriver: 's3',
    endpoint: 'https://abc123.r2.cloudflarestorage.com',
    bucket: 'mmc-r2-test-bucket',
    accessKeyId: 'test-access-key',
    secretAccessKey: 'test-secret-key',
    storage,
    ...overrides
  };
}

test('R2 verifier uploads, HEAD-checks, downloads, hashes and deletes only its own sentinel', async () => {
  const objects = new Map();
  const calls = [];
  const storage = {
    async exists(key) { calls.push(['exists', key]); return objects.has(key); },
    async put(key, bytes, meta) {
      calls.push(['put', key]);
      objects.set(key, Buffer.from(bytes));
      return { checksum: sha256(bytes) };
    },
    async headMetadata(key) {
      calls.push(['head', key]);
      const value = objects.get(key);
      return value ? { ContentLength: value.length } : null;
    },
    async get(key) { calls.push(['get', key]); return Buffer.from(objects.get(key)); },
    async delete(key) { calls.push(['delete', key]); objects.delete(key); }
  };

  const result = await runR2Verification(options(storage));
  assert.equal(result.ok, true);
  assert.equal(result.upload, 'verified');
  assert.equal(result.head, 'verified');
  assert.equal(result.download, 'verified');
  assert.equal(result.cleanup, 'deleted-exact-test-object');
  assert.match(result.key, /^mmc-r2-verification\/.+\.txt$/);
  assert.equal(objects.size, 0);
  assert.deepEqual(calls.map((x) => x[0]), ['exists', 'put', 'head', 'get', 'delete']);
  assert.ok(calls.every((x) => x[1] === result.key));
});

test('R2 verifier deletes its sentinel if read-back verification fails', async () => {
  const objects = new Map();
  let deletedKey = null;
  const storage = {
    async exists(key) { return objects.has(key); },
    async put(key, bytes) { objects.set(key, Buffer.from(bytes)); return {}; },
    async headMetadata(key) { return { ContentLength: objects.get(key).length }; },
    async get() { return Buffer.from('corrupted'); },
    async delete(key) { deletedKey = key; objects.delete(key); }
  };

  await assert.rejects(() => runR2Verification(options(storage)), /read-back verification failed/);
  assert.equal(objects.size, 0);
  assert.match(deletedKey, /^mmc-r2-verification\//);
});

test('R2 verifier refuses to run without explicit opt-in or non-R2 endpoint', async () => {
  let touched = false;
  const storage = { async exists() { touched = true; return false; } };
  await assert.rejects(
    () => runR2Verification(options(storage, { enabled: false })),
    /R2 verification is disabled/
  );
  await assert.rejects(
    () => runR2Verification(options(storage, { endpoint: 'https://s3.amazonaws.com' })),
    /Cloudflare R2/
  );
  assert.equal(touched, false);
});
