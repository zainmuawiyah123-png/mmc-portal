'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');
const { safeRelativePath, validateArchiveEntries, walkFiles, sha256 } = require('../scripts/backup-bundle');
const { restoreBundleToNewDirectory } = require('../scripts/restore-bundle');

test('safeRelativePath accepts normal relative paths', () => {
  assert.equal(safeRelativePath('uploads/project/plan.pdf'), true);
  assert.equal(safeRelativePath('database/portal.db'), true);
});

test('safeRelativePath rejects traversal and absolute paths', () => {
  for (const value of ['../secret', 'uploads/../../secret', '/etc/passwd', 'C:\\\\secret', 'uploads\\\\secret', '']) {
    assert.equal(safeRelativePath(value), false, value);
  }
});

test('archive listing rejects traversal, dot segments and control characters', () => {
  assert.throws(() => validateArchiveEntries(['./manifest.json', '../outside']), /Unsafe archive path/);
  assert.throws(() => validateArchiveEntries(['./uploads/../outside']), /Unsafe archive path/);
  assert.throws(() => validateArchiveEntries(['./uploads/bad\\nname.pdf']), /Unsafe archive path/);
  assert.equal(validateArchiveEntries(['./manifest.json', './uploads/a.pdf']), true);
});

test('walkFiles inventories nested files with stable hashes and rejects symlinks', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-backup-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'nested'));
  fs.writeFileSync(path.join(root, 'nested', 'a.txt'), 'hello');
  const files = await walkFiles(root);
  assert.equal(files.length, 1);
  assert.equal(files[0].relative, 'nested/a.txt');
  assert.equal(files[0].sha256, sha256(Buffer.from('hello')));
  const outside = path.join(root, 'outside.txt');
  fs.writeFileSync(outside, 'outside');
  fs.symlinkSync(outside, path.join(root, 'link.txt'));
  await assert.rejects(() => walkFiles(root), /Symbolic links/);
});


test('restore verifies a full bundle and refuses to overwrite an existing target', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-restore-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stage = path.join(root, 'stage');
  fs.mkdirSync(path.join(stage, 'database'), { recursive: true });
  fs.mkdirSync(path.join(stage, 'uploads', 'nested'), { recursive: true });
  const dbPath = path.join(stage, 'database', 'portal.db');
  const db = new Database(dbPath);
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY); INSERT INTO users DEFAULT VALUES;');
  const counts = { users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n };
  db.close();
  fs.writeFileSync(path.join(stage, 'uploads', 'nested', 'plan.txt'), 'sample upload');
  const entries = [
    { path: 'database/portal.db', bytes: fs.statSync(dbPath).size, sha256: sha256(fs.readFileSync(dbPath)) },
    { path: 'uploads/nested/plan.txt', bytes: Buffer.byteLength('sample upload'), sha256: sha256(Buffer.from('sample upload')) }
  ];
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({
    format: 'mmc-full-backup-v1',
    database: { counts },
    uploads: { fileCount: 1 },
    files: entries
  }));
  const bundle = path.join(root, 'bundle.tar.gz');
  const tar = spawnSync('tar', ['-czf', bundle, '-C', stage, '.']);
  assert.equal(tar.status, 0, tar.stderr?.toString());
  const target = path.join(root, 'restored');
  const result = restoreBundleToNewDirectory(bundle, target);
  assert.equal(result.ok, true);
  assert.equal(result.databaseIntegrity, 'ok');
  assert.equal(fs.readFileSync(path.join(target, 'uploads', 'nested', 'plan.txt'), 'utf8'), 'sample upload');
  assert.throws(() => restoreBundleToNewDirectory(bundle, target), /already exists/);

  fs.writeFileSync(path.join(stage, 'unlisted.txt'), 'not in manifest');
  const tamperedBundle = path.join(root, 'tampered.tar.gz');
  const tamperedTar = spawnSync('tar', ['-czf', tamperedBundle, '-C', stage, '.']);
  assert.equal(tamperedTar.status, 0, tamperedTar.stderr?.toString());
  assert.throws(
    () => restoreBundleToNewDirectory(tamperedBundle, path.join(root, 'restored-tampered')),
    /unmanifested files/
  );
});
