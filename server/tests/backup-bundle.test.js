'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');
const { safeRelativePath, validateArchiveEntries, walkFiles, sha256, createBackupBundle } = require('../scripts/backup-bundle');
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


test('createBackupBundle snapshots SQLite and includes referenced local uploads', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-full-backup-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dbPath = path.join(root, 'source.db');
  const uploadDir = path.join(root, 'uploads');
  const outputDir = path.join(root, 'backups');
  const storedKey = 'users/7/tenders/11/plan.pdf';
  const storedPath = path.join(uploadDir, ...storedKey.split('/'));
  fs.mkdirSync(path.dirname(storedPath), { recursive: true });
  fs.writeFileSync(storedPath, 'verified local attachment');

  const db = new Database(dbPath);
  db.exec('CREATE TABLE files (id INTEGER PRIMARY KEY, storage_key TEXT NOT NULL, storage_driver TEXT NOT NULL, checksum_sha256 TEXT)');
  db.prepare('INSERT INTO files (storage_key, storage_driver, checksum_sha256) VALUES (?, ?, ?)')
    .run(storedKey, 'local', sha256(Buffer.from('verified local attachment')));
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY); INSERT INTO users DEFAULT VALUES;');
  db.close();

  const result = await createBackupBundle({ dbPath, uploadDir, outputDir });
  assert.equal(result.ok, true);
  assert.equal(result.uploadFileCount, 1);
  assert.equal(fs.existsSync(result.outputPath), true);

  const restoredDir = path.join(root, 'restored-bundle');
  const restored = restoreBundleToNewDirectory(result.outputPath, restoredDir);
  assert.equal(restored.ok, true);
  assert.equal(restored.databaseIntegrity, 'ok');
  assert.equal(
    fs.readFileSync(path.join(restoredDir, 'uploads', ...storedKey.split('/')), 'utf8'),
    'verified local attachment'
  );
  const restoredDb = new Database(path.join(restoredDir, 'database', 'portal.db'), { readonly: true });
  const fileRow = restoredDb.prepare('SELECT storage_key, storage_driver FROM files').get();
  restoredDb.close();
  assert.deepEqual(fileRow, { storage_key: storedKey, storage_driver: 'local' });
});
