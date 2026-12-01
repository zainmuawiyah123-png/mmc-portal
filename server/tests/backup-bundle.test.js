'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');
const { safeRelativePath, validateArchiveEntries, walkFiles, sha256, createBackupBundle, collectStorageReferences } = require('../scripts/backup-bundle');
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


test('restore verifies a full bundle and refuses to overwrite an existing target', async (t) => {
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
  const result = await restoreBundleToNewDirectory(bundle, target);
  assert.equal(result.ok, true);
  assert.equal(result.databaseIntegrity, 'ok');
  assert.equal(fs.readFileSync(path.join(target, 'uploads', 'nested', 'plan.txt'), 'utf8'), 'sample upload');
  await assert.rejects(() => restoreBundleToNewDirectory(bundle, target), /already exists/);

  fs.writeFileSync(path.join(stage, 'unlisted.txt'), 'not in manifest');
  const tamperedBundle = path.join(root, 'tampered.tar.gz');
  const tamperedTar = spawnSync('tar', ['-czf', tamperedBundle, '-C', stage, '.']);
  assert.equal(tamperedTar.status, 0, tamperedTar.stderr?.toString());
  await assert.rejects(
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
  const restored = await restoreBundleToNewDirectory(result.outputPath, restoredDir);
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


test('restore remaps cloud attachment references to a new isolated prefix with read-back verification', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-cloud-restore-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stage = path.join(root, 'stage');
  const cloudKey = 'private/contracts/plan.pdf';
  const cloudBytes = Buffer.from('cloud attachment payload');
  fs.mkdirSync(path.join(stage, 'database'), { recursive: true });
  fs.mkdirSync(path.join(stage, 'storage-objects', 's3', 'private', 'contracts'), { recursive: true });
  const dbPath = path.join(stage, 'database', 'portal.db');
  const db = new Database(dbPath);
  db.exec('CREATE TABLE files (id INTEGER PRIMARY KEY, storage_key TEXT NOT NULL, storage_driver TEXT NOT NULL)');
  db.exec('CREATE TABLE project_files (id INTEGER PRIMARY KEY, storage_key TEXT NOT NULL, storage_driver TEXT NOT NULL)');
  db.prepare('INSERT INTO files (storage_key, storage_driver) VALUES (?, ?)').run(cloudKey, 's3');
  db.prepare('INSERT INTO project_files (storage_key, storage_driver) VALUES (?, ?)').run(cloudKey, 's3');
  const counts = { files: 1, project_files: 1 };
  db.close();
  const archivedObject = path.join(stage, 'storage-objects', 's3', ...cloudKey.split('/'));
  fs.writeFileSync(archivedObject, cloudBytes);
  const entries = [
    { path: 'database/portal.db', bytes: fs.statSync(dbPath).size, sha256: sha256(fs.readFileSync(dbPath)) },
    { path: 'storage-objects/s3/' + cloudKey, bytes: cloudBytes.length, sha256: sha256(cloudBytes) }
  ];
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({
    format: 'mmc-full-backup-v1',
    database: { counts },
    uploads: { fileCount: 0 },
    storageReferences: [
      {
        table: 'files', keyColumn: 'storage_key', key: cloudKey, driver: 's3',
        archivePath: 'storage-objects/s3/' + cloudKey,
        bytes: cloudBytes.length, sha256: sha256(cloudBytes)
      },
      {
        table: 'project_files', keyColumn: 'storage_key', key: cloudKey, driver: 's3',
        archivePath: 'storage-objects/s3/' + cloudKey,
        bytes: cloudBytes.length, sha256: sha256(cloudBytes)
      }
    ],
    files: entries
  }));
  const bundle = path.join(root, 'cloud-bundle.tar.gz');
  const tar = spawnSync('tar', ['-czf', bundle, '-C', stage, '.']);
  assert.equal(tar.status, 0, tar.stderr?.toString());

  const objects = new Map();
  let putCount = 0;
  const storage = {
    async exists(key) { return objects.has(key); },
    async put(key, bytes) {
      assert.equal(objects.has(key), false);
      putCount++;
      objects.set(key, Buffer.from(bytes));
      return { checksum: sha256(bytes) };
    },
    async get(key) { return Buffer.from(objects.get(key)); }
  };
  const target = path.join(root, 'restored-cloud');
  const result = await restoreBundleToNewDirectory(bundle, target, {
    restoreS3Prefix: 'mmc-recovery-test/2026-12-01',
    storage
  });
  assert.equal(result.cloudObjectsRestored, 2);
  assert.equal(putCount, 1);
  const restoredKey = 'mmc-recovery-test/2026-12-01/' + cloudKey;
  assert.equal(sha256(objects.get(restoredKey)), sha256(cloudBytes));
  const restoredDb = new Database(path.join(target, 'database', 'portal.db'), { readonly: true });
  const row = restoredDb.prepare('SELECT storage_key, storage_driver FROM files').get();
  const projectRow = restoredDb.prepare('SELECT storage_key, storage_driver FROM project_files').get();
  restoredDb.close();
  assert.deepEqual(row, { storage_key: restoredKey, storage_driver: 's3' });
  assert.deepEqual(projectRow, { storage_key: restoredKey, storage_driver: 's3' });
});

test('restore refuses cloud objects without an explicit isolated destination prefix', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-cloud-prefix-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stage = path.join(root, 'stage');
  const key = 'docs/a.pdf';
  const bytes = Buffer.from('a');
  fs.mkdirSync(path.join(stage, 'database'), { recursive: true });
  fs.mkdirSync(path.join(stage, 'storage-objects', 's3', 'docs'), { recursive: true });
  const dbPath = path.join(stage, 'database', 'portal.db');
  const db = new Database(dbPath);
  db.exec('CREATE TABLE files (id INTEGER PRIMARY KEY, storage_key TEXT, storage_driver TEXT)');
  db.prepare('INSERT INTO files (storage_key, storage_driver) VALUES (?, ?)').run(key, 's3');
  db.close();
  fs.writeFileSync(path.join(stage, 'storage-objects', 's3', key), bytes);
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({
    format: 'mmc-full-backup-v1', database: { counts: { files: 1 } }, uploads: { fileCount: 0 },
    storageReferences: [{ table: 'files', keyColumn: 'storage_key', key, driver: 's3', archivePath: 'storage-objects/s3/' + key, bytes: 1, sha256: sha256(bytes) }],
    files: [
      { path: 'database/portal.db', bytes: fs.statSync(dbPath).size, sha256: sha256(fs.readFileSync(dbPath)) },
      { path: 'storage-objects/s3/' + key, bytes: 1, sha256: sha256(bytes) }
    ]
  }));
  const bundle = path.join(root, 'bundle.tar.gz');
  const tar = spawnSync('tar', ['-czf', bundle, '-C', stage, '.']);
  assert.equal(tar.status, 0, tar.stderr?.toString());
  await assert.rejects(
    () => restoreBundleToNewDirectory(bundle, path.join(root, 'restore')),
    /Supply a new --restore-s3-prefix/
  );
});


test('backup inventory preserves one shared storage key referenced by multiple tables', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-shared-storage-ref-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const uploadDir = path.join(root, 'uploads');
  const stage = path.join(root, 'stage');
  fs.mkdirSync(uploadDir);
  fs.mkdirSync(stage);
  const key = 'shared/contract.pdf';
  fs.mkdirSync(path.dirname(path.join(uploadDir, key)), { recursive: true });
  fs.writeFileSync(path.join(uploadDir, key), 'same file');
  const dbPath = path.join(root, 'db.sqlite');
  const db = new Database(dbPath);
  db.exec('CREATE TABLE tender_files (id INTEGER PRIMARY KEY, storage_key TEXT, storage_driver TEXT)');
  db.exec('CREATE TABLE project_files (id INTEGER PRIMARY KEY, storage_key TEXT, storage_driver TEXT)');
  db.prepare('INSERT INTO tender_files (storage_key, storage_driver) VALUES (?, ?)').run(key, 'local');
  db.prepare('INSERT INTO project_files (storage_key, storage_driver) VALUES (?, ?)').run(key, 'local');
  const inventory = await collectStorageReferences(db, uploadDir, stage);
  db.close();
  assert.equal(inventory.references.length, 2);
  assert.deepEqual(inventory.references.map((item) => item.table).sort(), ['project_files', 'tender_files']);
  assert.equal(inventory.references[0].archivePath, 'uploads/' + key);
});


test('cloud restore rolls back only newly uploaded destination objects when verification fails', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-cloud-rollback-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stage = path.join(root, 'stage');
  fs.mkdirSync(path.join(stage, 'database'), { recursive: true });
  fs.mkdirSync(path.join(stage, 'storage-objects', 's3', 'docs'), { recursive: true });
  const dbPath = path.join(stage, 'database', 'portal.db');
  const db = new Database(dbPath);
  db.exec('CREATE TABLE files (id INTEGER PRIMARY KEY, storage_key TEXT, storage_driver TEXT)');
  const sourceA = 'docs/a.pdf';
  const sourceB = 'docs/b.pdf';
  db.prepare('INSERT INTO files (storage_key, storage_driver) VALUES (?, ?)').run(sourceA, 's3');
  db.prepare('INSERT INTO files (storage_key, storage_driver) VALUES (?, ?)').run(sourceB, 's3');
  db.close();

  const entries = [{ path: 'database/portal.db', bytes: fs.statSync(dbPath).size, sha256: sha256(fs.readFileSync(dbPath)) }];
  const refs = [];
  for (const [key, payload] of [[sourceA, Buffer.from('a')], [sourceB, Buffer.from('b')]]) {
    const archivePath = 'storage-objects/s3/' + key;
    const fullPath = path.join(stage, ...archivePath.split('/'));
    fs.writeFileSync(fullPath, payload);
    const item = { path: archivePath, bytes: payload.length, sha256: sha256(payload) };
    entries.push(item);
    refs.push({ table: 'files', keyColumn: 'storage_key', key, driver: 's3', archivePath, bytes: item.bytes, sha256: item.sha256 });
  }
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({
    format: 'mmc-full-backup-v1', database: { counts: { files: 2 } },
    uploads: { fileCount: 0 }, storageReferences: refs, files: entries
  }));
  const bundle = path.join(root, 'rollback.tar.gz');
  const tar = spawnSync('tar', ['-czf', bundle, '-C', stage, '.']);
  assert.equal(tar.status, 0, tar.stderr?.toString());

  const objects = new Map();
  const deleted = [];
  const storage = {
    async exists(key) { return objects.has(key); },
    async put(key, bytes) { objects.set(key, Buffer.from(bytes)); return {}; },
    async get(key) {
      const value = objects.get(key);
      return key.endsWith('/docs/b.pdf') ? Buffer.from('corrupted') : Buffer.from(value);
    },
    async delete(key) { deleted.push(key); objects.delete(key); }
  };
  await assert.rejects(
    () => restoreBundleToNewDirectory(bundle, path.join(root, 'restore'), {
      restoreS3Prefix: 'mmc-recovery-test/rollback',
      storage
    }),
    /read-back verification failed/
  );
  assert.equal(objects.size, 0);
  assert.equal(deleted.length, 2);
  assert.ok(deleted.every((key) => key.startsWith('mmc-recovery-test/rollback/')));
});
