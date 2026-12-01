'use strict';

/**
 * Full backup bundle: SQLite snapshot + uploaded files in one gzip tar archive.
 * This is an explicit CLI only. It is NOT wired to the scheduler.
 *
 *   node scripts/backup-bundle.js [--local-only]
 *   node scripts/restore-bundle.js --file=/path/to/bundle.tar.gz --to=/new/empty/location
 *
 * Safety properties:
 * - no retention or deletion of previous backups;
 * - cloud keys are unique and live under BACKUP_PREFIX/bundles/;
 * - cloud upload is downloaded and SHA-256 verified;
 * - restore always targets a new, non-existing directory (never in-place);
 * - archive paths and every extracted file are verified before restore completes.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');
const config = require('../src/config');

const TABLES = ['users', 'plans', 'subscriptions', 'tenders', 'files', 'requests', 'audit_log'];

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function safeRelativePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.startsWith('/') ||
      /^[A-Za-z]:/.test(value) || value.split('/').some((part) => part === '..' || part === '')) {
    return false;
  }
  return true;
}

function validateArchiveEntries(entries) {
  for (const raw of entries) {
    const name = String(raw).replace(/^\.\//, '').replace(/\/$/, '');
    if (!name) continue;
    if (!safeRelativePath(name)) throw new Error('Unsafe archive path: ' + raw);
  }
  return true;
}

function countRows(db) {
  const counts = {};
  for (const table of TABLES) {
    try { counts[table] = db.prepare('SELECT COUNT(*) AS n FROM "' + table + '"').get().n; }
    catch (_) { counts[table] = null; }
  }
  return counts;
}

function walkFiles(root, relative = '') {
  if (!fs.existsSync(root)) return [];
  const out = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const abs = path.join(root, entry.name);
    const rel = relative ? relative + '/' + entry.name : entry.name;
    if (entry.isSymbolicLink()) throw new Error('Symbolic links are not allowed in upload backups: ' + rel);
    if (entry.isDirectory()) out.push(...walkFiles(abs, rel));
    else if (entry.isFile()) out.push({ abs, relative: rel, bytes: fs.statSync(abs).size, sha256: sha256(fs.readFileSync(abs)) });
    else throw new Error('Unsupported filesystem entry in uploads: ' + rel);
  }
  return out;
}

function runTar(args) {
  const result = spawnSync('tar', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('tar failed: ' + (result.stderr || result.stdout || result.status));
  return result.stdout || '';
}

function makeObjectKey(fileName) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return config.BACKUP_PREFIX + '/bundles/' + stamp + '-' + crypto.randomUUID() + '/' + fileName;
}

async function createBackupBundle(options = {}) {
  const localOnly = options.localOnly === true;
  const outputDir = options.outputDir || config.BACKUP_DIR;
  const dbPath = options.dbPath || config.DB_PATH;
  const uploadDir = options.uploadDir || config.UPLOAD_DIR;
  if (!fs.existsSync(dbPath)) throw new Error('Database file does not exist: ' + dbPath);
  fs.mkdirSync(outputDir, { recursive: true });

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-backup-bundle-'));
  const stage = path.join(work, 'payload');
  const dbStage = path.join(stage, 'database');
  const uploadStage = path.join(stage, 'uploads');
  fs.mkdirSync(dbStage, { recursive: true });
  fs.mkdirSync(uploadStage, { recursive: true });

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const fileName = 'mmc-full-' + stamp + '-' + crypto.randomUUID() + '.tar.gz';
  const outputPath = path.join(outputDir, fileName);

  try {
    const snapshot = path.join(dbStage, 'portal.db');
    const source = new Database(dbPath, { readonly: true });
    source.exec("VACUUM INTO '" + snapshot.replace(/'/g, "''") + "'");
    const sourceCounts = countRows(source);
    source.close();

    const snapshotDb = new Database(snapshot, { readonly: true });
    const integrity = snapshotDb.prepare('PRAGMA integrity_check').get();
    const integrityOk = (integrity.integrity_check || integrity['integrity_check']) === 'ok';
    const snapshotCounts = countRows(snapshotDb);
    snapshotDb.close();
    if (!integrityOk || TABLES.some((table) => sourceCounts[table] !== snapshotCounts[table])) {
      throw new Error('SQLite snapshot verification failed; bundle cancelled.');
    }

    const uploadFiles = walkFiles(uploadDir);
    for (const item of uploadFiles) {
      const dest = path.join(uploadStage, ...item.relative.split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(item.abs, dest, fs.constants.COPYFILE_EXCL);
      const copied = fs.readFileSync(dest);
      const sourceAfter = fs.statSync(item.abs);
      if (sha256(copied) !== item.sha256 || sourceAfter.size !== item.bytes) {
        throw new Error('Upload changed while backup was being copied: ' + item.relative);
      }
    }

    const files = [
      { path: 'database/portal.db', bytes: fs.statSync(snapshot).size, sha256: sha256(fs.readFileSync(snapshot)) },
      ...uploadFiles.map((f) => ({ path: 'uploads/' + f.relative, bytes: f.bytes, sha256: f.sha256 }))
    ];
    const manifest = {
      format: 'mmc-full-backup-v1',
      createdAt: new Date().toISOString(),
      database: { path: 'database/portal.db', integrity: 'ok', counts: snapshotCounts },
      uploads: { fileCount: uploadFiles.length },
      files
    };
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });

    runTar(['-czf', outputPath, '-C', stage, '.']);
    const listing = runTar(['-tzf', outputPath]).split(/\r?\n/).filter(Boolean);
    validateArchiveEntries(listing);
    const bundleBytes = fs.readFileSync(outputPath);
    const bundleHash = sha256(bundleBytes);

    let uploadedKey = null;
    if (!localOnly && config.STORAGE_DRIVER === 's3' && config.BACKUP_UPLOAD) {
      const storage = require('../src/lib/storage/s3');
      uploadedKey = makeObjectKey(fileName);
      await storage.put(uploadedKey, bundleBytes, { mime: 'application/gzip', originalName: fileName });
      const downloaded = await storage.get(uploadedKey);
      if (sha256(downloaded) !== bundleHash) throw new Error('Cloud bundle checksum mismatch: ' + uploadedKey);
    }

    const result = {
      ok: true, fileName, outputPath, bytes: bundleBytes.length, sha256: bundleHash,
      uploadedKey, databaseCounts: snapshotCounts, uploadFileCount: uploadFiles.length
    };
    console.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (require.main === module) {
  createBackupBundle({ localOnly: process.argv.includes('--local-only') })
    .catch((error) => { console.error('Full backup bundle failed:', error.message); process.exitCode = 1; });
}

module.exports = { createBackupBundle, safeRelativePath, validateArchiveEntries, walkFiles, sha256, makeObjectKey };
