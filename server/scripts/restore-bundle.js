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

function restoreBundleToNewDirectory(bundlePath, targetPath) {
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
    const db = new Database(databasePath, { readonly: true });
    const integrity = db.prepare('PRAGMA integrity_check').get();
    const integrityOk = (integrity.integrity_check || integrity['integrity_check']) === 'ok';
    const actualCounts = {};
    for (const table of Object.keys(manifest.database?.counts || {})) {
      try { actualCounts[table] = db.prepare('SELECT COUNT(*) AS n FROM "' + table.replace(/"/g, '""') + '"').get().n; }
      catch (_) { actualCounts[table] = null; }
    }
    db.close();
    if (!integrityOk) throw new Error('Restored SQLite integrity_check failed.');
    for (const [table, expected] of Object.entries(manifest.database?.counts || {})) {
      if (actualCounts[table] !== expected) throw new Error('Restored database row count mismatch: ' + table);
    }

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(extracted, target);
    return { ok: true, target, format: manifest.format, filesVerified: manifest.files.length, uploadFileCount: manifest.uploads?.fileCount ?? 0, databaseIntegrity: 'ok', databaseCounts: actualCounts };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    const result = restoreBundleToNewDirectory(parseArg('file'), parseArg('to'));
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error('Full bundle restore failed:', error.message);
    process.exitCode = 1;
  }
}

module.exports = { restoreBundleToNewDirectory };
