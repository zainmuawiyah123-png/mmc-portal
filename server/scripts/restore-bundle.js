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
const { safeRelativePath, validateArchiveEntries, sha256 } = require('./backup-bundle');

function runTar(args) {
  const result = spawnSync('tar', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('tar failed: ' + (result.stderr || result.stdout || result.status));
  return result.stdout || '';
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

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-restore-bundle-'));
  const extracted = path.join(work, 'payload');
  fs.mkdirSync(extracted);
  try {
    runTar(['--no-same-owner', '--no-same-permissions', '-xzf', bundlePath, '-C', extracted]);
    const manifestPath = path.join(extracted, 'manifest.json');
    if (!fs.existsSync(manifestPath)) throw new Error('Bundle manifest is missing.');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.format !== 'mmc-full-backup-v1' || !Array.isArray(manifest.files)) throw new Error('Unsupported backup bundle format.');

    for (const item of manifest.files) {
      if (!item || !safeRelativePath(item.path)) throw new Error('Unsafe manifest path.');
      const filePath = path.join(extracted, ...item.path.split('/'));
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) throw new Error('Missing bundle file: ' + item.path);
      const data = fs.readFileSync(filePath);
      if (data.length !== item.bytes || sha256(data) !== item.sha256) throw new Error('Bundle file integrity check failed: ' + item.path);
    }
    if (!manifest.files.some((item) => item.path === 'database/portal.db')) throw new Error('Database snapshot is missing.');

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(extracted, target);
    return { ok: true, target, format: manifest.format, filesVerified: manifest.files.length, uploadFileCount: manifest.uploads?.fileCount ?? 0 };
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
