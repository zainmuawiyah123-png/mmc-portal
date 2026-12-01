'use strict';

/**
 * Explicit, opt-in Cloudflare R2 round-trip verification.
 * Writes one uniquely named sentinel under mmc-r2-verification/, reads it
 * back, verifies its SHA-256 and size, then deletes only that exact key.
 * Never lists, overwrites, or bulk-deletes objects.
 */
const crypto = require('node:crypto');
const config = require('../src/config');
const storageDefault = require('../src/lib/storage/s3');
const { sha256 } = require('./backup-bundle');

async function runR2Verification(options = {}) {
  const enabled = options.enabled === true;
  const endpoint = options.endpoint || '';
  const bucket = options.bucket || '';
  const accessKeyId = options.accessKeyId || '';
  const secretAccessKey = options.secretAccessKey || '';
  const storage = options.storage || storageDefault;

  if (!enabled) throw new Error('R2 verification is disabled. Set R2_VERIFY_ENABLED=true for an explicit one-time test.');
  if (options.storageDriver !== 's3') throw new Error('R2 verification requires STORAGE_DRIVER=s3.');
  if (!/^[a-z0-9-]+\.r2\.cloudflarestorage\.com$/i.test(new URL(endpoint).hostname)) {
    throw new Error('R2 verification requires a Cloudflare R2 S3 endpoint.');
  }
  if (!bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('R2 verification requires a bucket and dedicated R2 credentials.');
  }

  const key = 'mmc-r2-verification/' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomUUID() + '.txt';
  const payload = Buffer.from('MMC R2 verification sentinel\n' + crypto.randomUUID() + '\n', 'utf8');
  const expectedHash = sha256(payload);
  let created = false;
  let verified = false;
  let deleted = false;

  try {
    if (await storage.exists(key)) throw new Error('Generated R2 verification key unexpectedly exists; refusing to overwrite.');
    const uploaded = await storage.put(key, payload, {
      mime: 'text/plain',
      originalName: 'mmc-r2-verification.txt'
    });
    created = true;
    if (uploaded?.checksum && uploaded.checksum !== expectedHash) {
      throw new Error('R2 upload checksum does not match the local sentinel.');
    }

    const metadata = await storage.headMetadata(key);
    if (!metadata || metadata.ContentLength !== payload.length) {
      throw new Error('R2 HEAD verification failed: object missing or size mismatch.');
    }
    const downloaded = await storage.get(key);
    if (!Buffer.isBuffer(downloaded) || downloaded.length !== payload.length || sha256(downloaded) !== expectedHash) {
      throw new Error('R2 read-back verification failed: downloaded object differs from sentinel.');
    }
    verified = true;
  } finally {
    // Only remove the one key created by this run. Never touch a pre-existing key.
    if (created) {
      await storage.delete(key);
      deleted = true;
    }
  }

  if (!verified || !deleted) throw new Error('R2 round-trip verification did not complete and clean up successfully.');
  return {
    ok: true,
    bucket,
    key,
    bytes: payload.length,
    sha256: expectedHash,
    upload: 'verified',
    head: 'verified',
    download: 'verified',
    cleanup: 'deleted-exact-test-object'
  };
}

if (require.main === module) {
  runR2Verification({
    enabled: process.env.R2_VERIFY_ENABLED === 'true',
    storageDriver: config.STORAGE_DRIVER,
    endpoint: config.S3_ENDPOINT,
    bucket: config.S3_BUCKET,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY
  }).then((result) => {
    console.log(JSON.stringify(result, null, 2));
  }).catch((error) => {
    console.error('R2 verification failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { runR2Verification };
