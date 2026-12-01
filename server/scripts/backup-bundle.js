'use strict';

/**
 * Full backup bundle: SQLite snapshot + uploaded files in one gzip tar archive.
 * This is an explicit CLI only. It is NOT wired to the scheduler.
 *
 *   node scripts/backup-bundle.js [--upload-cloud]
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
const { pipeline } = require('node:stream/promises');
const Database = require('better-sqlite3');
const config = require('../src/config');

const TABLES = ['users', 'plans', 'subscriptions', 'tenders', 'files', 'requests', 'audit_log'];

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function safeRelativePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.startsWith('/') ||
      /^[A-Za-z]:/.test(value) || /[\u0000-\u001f\u007f]/.test(value) ||
      value.split('/').some((part) => part === '..' || part === '.' || part === '')) {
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

async function walkFiles(root, relative = '') {
  if (!fs.existsSync(root)) return [];
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Upload directory must not be a symbolic link: ' + root);
  const out = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const abs = path.join(root, entry.name);
    const rel = relative ? relative + '/' + entry.name : entry.name;
    if (entry.isSymbolicLink()) throw new Error('Symbolic links are not allowed in upload backups: ' + rel);
    if (entry.isDirectory()) out.push(...await walkFiles(abs, rel));
    else if (entry.isFile()) out.push({ abs, relative: rel, ...(await hashFile(abs)) });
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

function quoteIdentifier(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

async function hashFile(filePath) {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const chunk of fs.createReadStream(filePath)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { bytes, sha256: hash.digest('hex') };
}

/**
 * Discover every persisted storage reference in every SQLite table.
 * A row with an unknown driver or missing object aborts the backup rather
 * than silently producing a database whose referenced documents are absent.
 */
async function collectStorageReferences(db, uploadDir, stage, storageOverride = null) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const seen = new Map();
  const references = [];
  const objectFiles = [];

  for (const { name: table } of tables) {
    const columns = db.prepare('PRAGMA table_info(' + quoteIdentifier(table) + ')').all().map((c) => c.name);
    const keyColumns = columns.filter((column) => column === 'storage_key' || column.endsWith('_storage_key'));
    if (!keyColumns.length) continue;
    const rows = db.prepare('SELECT * FROM ' + quoteIdentifier(table)).iterate();

    for (const row of rows) {
      for (const keyColumn of keyColumns) {
        const key = row[keyColumn];
        if (typeof key !== 'string' || !key.trim()) continue;
        if (key.length > 512 || key.startsWith('/') || key.includes('\\') ||
            /[\u0000-\u001f\u007f]/.test(key) ||
            key.split('/').some((part) => !part || part === '.' || part === '..')) {
          throw new Error('Unsafe storage key found in ' + table + '.' + keyColumn);
        }
        const driverColumn = keyColumn === 'storage_key'
          ? 'storage_driver'
          : keyColumn.replace(/_key$/, '_driver');
        const driver = columns.includes(driverColumn)
          ? String(row[driverColumn] || config.STORAGE_DRIVER || 'local').toLowerCase()
          : String(config.STORAGE_DRIVER || 'local').toLowerCase();
        if (!['local', 's3'].includes(driver)) throw new Error('Unknown storage driver "' + driver + '" for ' + table + '.' + keyColumn);

        const identity = driver + ':' + key;
        const expected = row.checksum_sha256 || row.checksum || row.sha256 || null;
        if (seen.has(identity)) {
          const previous = seen.get(identity);
          if (expected && expected !== previous.sha256) {
            throw new Error('Conflicting checksums for the same stored object: ' + table + ' -> ' + key);
          }
          const alreadyRecorded = references.some((item) =>
            item.table === table && item.keyColumn === keyColumn && item.key === key && item.driver === driver
          );
          if (!alreadyRecorded) references.push({ table, keyColumn, key, driver, archivePath: previous.archivePath, ...previous });
          continue;
        }

        let archivePath;
        if (driver === 'local') {
          archivePath = 'uploads/' + key;
          const localPath = path.resolve(uploadDir, ...key.split('/'));
          const root = path.resolve(uploadDir);
          if (localPath !== root && !localPath.startsWith(root + path.sep)) throw new Error('Local storage key escapes UPLOAD_DIR: ' + key);
          if (!fs.existsSync(localPath) || !fs.statSync(localPath).isFile()) {
            throw new Error('Referenced local upload is missing: ' + table + '.' + keyColumn + ' -> ' + key);
          }
          const localHash = await hashFile(localPath);
          if (expected && expected !== localHash.sha256) throw new Error('Referenced local upload checksum mismatch: ' + table + ' -> ' + key);
          seen.set(identity, localHash);
          references.push({ table, keyColumn, key, driver, archivePath, ...localHash });
        } else {
          archivePath = 'storage-objects/s3/' + key;
          const destination = path.join(stage, ...archivePath.split('/'));
          fs.mkdirSync(path.dirname(destination), { recursive: true });
          const s3 = storageOverride || require('../src/lib/storage/s3');
          const result = await s3.stream(key);
          const body = result && result.body ? result.body : result;
          await pipeline(body, fs.createWriteStream(destination, { flags: 'wx' }));
          const objectHash = await hashFile(destination);
          if (expected && expected !== objectHash.sha256) throw new Error('Referenced S3 object checksum mismatch: ' + table + ' -> ' + key);
          seen.set(identity, objectHash);
          references.push({ table, keyColumn, key, driver, archivePath, ...objectHash });
          objectFiles.push({ path: archivePath, ...objectHash });
        }
      }
    }
  }
  return { references, objectFiles };
}

function makeObjectKey(fileName) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return config.BACKUP_PREFIX + '/bundles/' + stamp + '-' + crypto.randomUUID() + '/' + fileName;
}

async function createBackupBundle(options = {}) {
  const uploadCloud = options.uploadCloud === true;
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
    source.close();

    const snapshotDb = new Database(snapshot, { readonly: true });
    const integrity = snapshotDb.prepare('PRAGMA integrity_check').get();
    const integrityOk = (integrity.integrity_check || integrity['integrity_check']) === 'ok';
    const snapshotCounts = countRows(snapshotDb);
    snapshotDb.close();
    if (!integrityOk) throw new Error('SQLite snapshot integrity verification failed; bundle cancelled.');

    const uploadFiles = await walkFiles(uploadDir);
    for (const item of uploadFiles) {
      const dest = path.join(uploadStage, ...item.relative.split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(item.abs, dest, fs.constants.COPYFILE_EXCL);
      const copied = await hashFile(dest);
      const sourceAfter = await hashFile(item.abs);
      if (copied.sha256 !== item.sha256 || copied.bytes !== item.bytes ||
          sourceAfter.sha256 !== item.sha256 || sourceAfter.bytes !== item.bytes) {
        throw new Error('Upload changed while backup was being copied: ' + item.relative);
      }
    }

    const inventoryDb = new Database(snapshot, { readonly: true });
    let storageInventory;
    try { storageInventory = await collectStorageReferences(inventoryDb, uploadDir, stage, options.storage || null); }
    finally { inventoryDb.close(); }
    const files = [
      { path: 'database/portal.db', bytes: fs.statSync(snapshot).size, sha256: sha256(fs.readFileSync(snapshot)) },
      ...uploadFiles.map((f) => ({ path: 'uploads/' + f.relative, bytes: f.bytes, sha256: f.sha256 })),
      ...storageInventory.objectFiles
    ];
    const manifest = {
      format: 'mmc-full-backup-v1',
      createdAt: new Date().toISOString(),
      database: { path: 'database/portal.db', integrity: 'ok', counts: snapshotCounts },
      uploads: { fileCount: uploadFiles.length },
      storageReferences: storageInventory.references,
      storageRestore: {
        mode: 'archive-only',
        note: 'S3 objects are included as verified files under storage-objects/s3/. They are not automatically re-uploaded or remapped during restore.'
      },
      consistency: {
        database: 'sqlite-vacuum-snapshot',
        uploads: 'per-file-hash-verified',
        note: 'Database and object storage are not frozen as one atomic transaction. For a strict point-in-time recovery, pause writes/uploads during backup.'
      },
      files
    };
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });

    runTar(['-czf', outputPath, '-C', stage, '.']);
    const listing = runTar(['-tzf', outputPath]).split(/\r?\n/).filter(Boolean);
    validateArchiveEntries(listing);
    const bundleSize = fs.statSync(outputPath).size;
    const bundleDigest = await hashFile(outputPath);
    const bundleHash = bundleDigest.sha256;
    let bundleBytes = null;
    if (uploadCloud) {
      if (bundleSize > 128 * 1024 * 1024) {
        throw new Error('Bundle exceeds the safe in-memory cloud upload limit (128 MiB); use a streaming-capable storage uploader before attempting cloud upload.');
      }
      bundleBytes = fs.readFileSync(outputPath);
    }

    let uploadedKey = null;
    if (uploadCloud) {
      if (config.STORAGE_DRIVER !== 's3' || !config.BACKUP_UPLOAD) {
        throw new Error('Cloud upload was explicitly requested, but STORAGE_DRIVER=s3 and BACKUP_UPLOAD=true are not both configured.');
      }
      const storage = require('../src/lib/storage/s3');
      uploadedKey = makeObjectKey(fileName);
      await storage.put(uploadedKey, bundleBytes, { mime: 'application/gzip', originalName: fileName });
      const downloaded = await storage.get(uploadedKey);
      if (sha256(downloaded) !== bundleHash) throw new Error('Cloud bundle checksum mismatch: ' + uploadedKey);
    }

    const result = {
      ok: true, fileName, outputPath, bytes: bundleSize, sha256: bundleHash,
      uploadedKey, databaseCounts: snapshotCounts, uploadFileCount: uploadFiles.length
    };
    console.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (require.main === module) {
  createBackupBundle({ uploadCloud: process.argv.includes('--upload-cloud') })
    .catch((error) => { console.error('Full backup bundle failed:', error.message); process.exitCode = 1; });
}

module.exports = { createBackupBundle, safeRelativePath, validateArchiveEntries, walkFiles, sha256, makeObjectKey, collectStorageReferences, hashFile };
