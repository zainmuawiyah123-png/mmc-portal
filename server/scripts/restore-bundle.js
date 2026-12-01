'use strict';

/**
 * Safe full-bundle restore. Always restores to a NEW directory.
 * It intentionally has no in-place or overwrite mode.
 *
 *   node scripts/restore-bundle.js --file=/path/to/bundle.tar.gz --to=/new/restore-directory
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');
const { safeRelativePath, validateArchiveEntries, sha256 } = require('./backup-bundle');

function runTar(args) {
  const result = spawnSync('tar', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('tar failed: ' + (result.stderr || result.stdout || result.status));
  return result.stdout || '';
}

function validateArchiveTypes(bundlePath) {
  const listing = runTar(['-tvzf', bundlePath]).split(/\r?\n/).filter(Boolean);
  for (const line of listing) {
    const kind = line[0];
    if (kind !== '-' && kind !== 'd') {
      throw new Error('Archive contains a link or special filesystem entry; restore refused.');
    }
  }
}

function listRegularFiles(root, relative = '') {
  const files = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    const rel = relative ? relative + '/' + entry.name : entry.name;
    if (entry.isDirectory()) files.push(...listRegularFiles(full, rel));
    else if (entry.isFile()) files.push(rel);
    else throw new Error('Archive contains a non-regular filesystem entry: ' + rel);
  }
  return files;
}

function rejectSymlinks(root) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) throw new Error('Archive contains a symbolic link: ' + full);
    if (stat.isDirectory()) rejectSymlinks(full);
    else if (!stat.isFile()) throw new Error('Archive contains an unsupported filesystem entry: ' + full);
  }
}

function parseArg(name) {
  const prefix = '--' + name + '=';
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

function quoteIdentifier(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

function validateRestorePrefix(value) {
  if (!value || !safeRelativePath(value) || value.split('/').some((part) => !/^[A-Za-z0-9._-]+$/.test(part))) {
    throw new Error('A safe --restore-s3-prefix is required for cloud object restoration.');
  }
  return value.replace(/\/+$/, '');
}

async function restoreBundleToNewDirectory(bundlePath, targetPath, options = {}) {
  if (!bundlePath || !targetPath) throw new Error('Both --file and --to are required.');
  if (!fs.existsSync(bundlePath) || !fs.statSync(bundlePath).isFile()) throw new Error('Backup bundle not found.');
  const target = path.resolve(targetPath);
  if (fs.existsSync(target)) throw new Error('Restore target already exists; refusing to overwrite it.');
  const entries = runTar(['-tzf', bundlePath]).split(/\r?\n/).filter(Boolean);
  validateArchiveEntries(entries);
  validateArchiveTypes(bundlePath);

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-restore-bundle-'));
  const extracted = path.join(work, 'payload');
  fs.mkdirSync(extracted);
  try {
    runTar(['--no-same-owner', '--no-same-permissions', '-xzf', bundlePath, '-C', extracted]);
    rejectSymlinks(extracted);
    const manifestPath = path.join(extracted, 'manifest.json');
    if (!fs.existsSync(manifestPath)) throw new Error('Bundle manifest is missing.');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.format !== 'mmc-full-backup-v1' || !Array.isArray(manifest.files)) throw new Error('Unsupported backup bundle format.');

    const expectedPaths = new Set(['manifest.json']);
    for (const item of manifest.files) {
      if (!item || !safeRelativePath(item.path) || expectedPaths.has(item.path) ||
          !Number.isSafeInteger(item.bytes) || item.bytes < 0 ||
          !/^[a-f0-9]{64}$/.test(String(item.sha256 || ''))) {
        throw new Error('Unsafe or duplicate manifest entry.');
      }
      expectedPaths.add(item.path);
      const filePath = path.join(extracted, ...item.path.split('/'));
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) throw new Error('Missing bundle file: ' + item.path);
      const data = fs.readFileSync(filePath);
      if (data.length !== item.bytes || sha256(data) !== item.sha256) throw new Error('Bundle file integrity check failed: ' + item.path);
    }
    const actualPaths = listRegularFiles(extracted).sort();
    const expectedList = [...expectedPaths].sort();
    if (actualPaths.length !== expectedList.length ||
        actualPaths.some((file, index) => file !== expectedList[index])) {
      throw new Error('Archive contains missing or unmanifested files.');
    }

    const databaseEntry = manifest.files.find((item) => item.path === 'database/portal.db');
    if (!databaseEntry) throw new Error('Database snapshot is missing.');
    const databasePath = path.join(extracted, 'database', 'portal.db');
    const db = new Database(databasePath);
    const integrity = db.prepare('PRAGMA integrity_check').get();
    const integrityOk = (integrity.integrity_check || integrity['integrity_check']) === 'ok';
    const actualCounts = {};
    for (const table of Object.keys(manifest.database?.counts || {})) {
      try { actualCounts[table] = db.prepare('SELECT COUNT(*) AS n FROM "' + table.replace(/"/g, '""') + '"').get().n; }
      catch (_) { actualCounts[table] = null; }
    }
    if (!integrityOk) { db.close(); throw new Error('Restored SQLite integrity_check failed.'); }
    for (const [table, expected] of Object.entries(manifest.database?.counts || {})) {
      if (actualCounts[table] !== expected) { db.close(); throw new Error('Restored database row count mismatch: ' + table); }
    }

    const cloudReferences = (manifest.storageReferences || []).filter((item) => item.driver === 's3');
    let cloudObjectsRestored = 0;
    if (cloudReferences.length) {
      if (!options.restoreS3Prefix) {
        db.close();
        throw new Error('This bundle contains S3/R2 attachments. Supply a new --restore-s3-prefix to restore them.');
      }
      const prefix = validateRestorePrefix(options.restoreS3Prefix);
      const storage = options.storage || require('../src/lib/storage/s3');
      const plan = [];
      const seen = new Set();
      for (const item of cloudReferences) {
        if (!item || typeof item.table !== 'string' || typeof item.keyColumn !== 'string' ||
            typeof item.key !== 'string' || !safeRelativePath(item.key) ||
            item.archivePath !== 'storage-objects/s3/' + item.key ||
            !/^[a-f0-9]{64}$/.test(String(item.sha256 || '')) ||
            !Number.isSafeInteger(item.bytes) || item.bytes < 0) {
          db.close();
          throw new Error('Invalid cloud storage reference in bundle manifest.');
        }
        const identity = item.table + ':' + item.keyColumn + ':' + item.key;
        if (seen.has(identity)) continue;
        seen.add(identity);
        const columns = db.prepare('PRAGMA table_info(' + quoteIdentifier(item.table) + ')').all().map((column) => column.name);
        if (!columns.includes(item.keyColumn)) {
          db.close();
          throw new Error('Cloud storage reference column is missing: ' + item.table + '.' + item.keyColumn);
        }
        const driverColumn = item.keyColumn === 'storage_key' ? 'storage_driver' : item.keyColumn.replace(/_key$/, '_driver');
        const archivePath = path.join(extracted, ...item.archivePath.split('/'));
        const bytes = fs.readFileSync(archivePath);
        if (bytes.length !== item.bytes || sha256(bytes) !== item.sha256) {
          db.close();
          throw new Error('Cloud object payload failed verification: ' + item.key);
        }
        plan.push({ ...item, newKey: prefix + '/' + item.key, bytes, driverColumn: columns.includes(driverColumn) ? driverColumn : null });
      }

      const uniqueObjects = new Map();
      for (const item of plan) uniqueObjects.set(item.newKey, item);
      for (const item of uniqueObjects.values()) {
        if (await storage.exists(item.newKey)) {
          db.close();
          throw new Error('Restore destination object already exists; refusing to overwrite: ' + item.newKey);
        }
      }

      const createdKeys = [];
      const uploadedKeys = new Set();
      try {
        for (const item of plan) {
          if (!uploadedKeys.has(item.newKey)) {
            const uploaded = await storage.put(item.newKey, item.bytes, { mime: 'application/octet-stream', originalName: path.basename(item.key) });
            createdKeys.push(item.newKey);
            if (uploaded?.checksum && uploaded.checksum !== item.sha256) {
              throw new Error('Cloud restore upload checksum mismatch: ' + item.newKey);
            }
            const downloaded = await storage.get(item.newKey);
            if (sha256(downloaded) !== item.sha256) {
              throw new Error('Cloud restore read-back verification failed: ' + item.newKey);
            }
            uploadedKeys.add(item.newKey);
          }
          const assignments = [quoteIdentifier(item.keyColumn) + ' = ?'];
          const values = [item.newKey];
          if (item.driverColumn) {
            assignments.push(quoteIdentifier(item.driverColumn) + ' = ?');
            values.push('s3');
          }
          values.push(item.key);
          const update = db.prepare('UPDATE ' + quoteIdentifier(item.table) + ' SET ' + assignments.join(', ') + ' WHERE ' + quoteIdentifier(item.keyColumn) + ' = ?').run(...values);
          if (update.changes < 1) {
            throw new Error('No database rows matched cloud storage reference: ' + item.table + '.' + item.keyColumn);
          }
          cloudObjectsRestored++;
        }
      } catch (restoreError) {
        db.close();
        const cleanupFailures = [];
        for (const key of createdKeys.reverse()) {
          try { await storage.delete(key); }
          catch (cleanupError) { cleanupFailures.push(key + ': ' + cleanupError.message); }
        }
        if (cleanupFailures.length) {
          throw new Error(restoreError.message + '; cleanup failed for newly-created objects: ' + cleanupFailures.join('; '));
        }
        throw restoreError;
      }
    } else if (options.restoreS3Prefix) {
      db.close();
      throw new Error('A cloud restore prefix was supplied, but the bundle contains no cloud storage references.');
    }

    const finalIntegrity = db.prepare('PRAGMA integrity_check').get();
    const finalOk = (finalIntegrity.integrity_check || finalIntegrity['integrity_check']) === 'ok';
    db.close();
    if (!finalOk) throw new Error('Restored database integrity failed after storage reference remapping.');

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(extracted, target);
    return { ok: true, target, format: manifest.format, filesVerified: manifest.files.length, uploadFileCount: manifest.uploads?.fileCount ?? 0, databaseIntegrity: 'ok', databaseCounts: actualCounts, cloudObjectsRestored };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    restoreBundleToNewDirectory(parseArg('file'), parseArg('to'), {
      restoreS3Prefix: parseArg('restore-s3-prefix')
    }).then((result) => console.log(JSON.stringify(result, null, 2))).catch((error) => {
      console.error('Full bundle restore failed:', error.message);
      process.exitCode = 1;
    });
  } catch (error) {
    console.error('Full bundle restore failed:', error.message);
    process.exitCode = 1;
  }
}

module.exports = { restoreBundleToNewDirectory, validateRestorePrefix };
