'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { createPreflightBackup } = require('../src/migrate');

test('pre-startup backup is a readable, integrity-checked SQLite snapshot including WAL data', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-preflight-backup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dbPath = path.join(root, 'portal.db');
  const backupDir = path.join(root, 'backups');
  const db = new Database(dbPath);
  t.after(() => db.close());
  db.pragma('journal_mode = WAL');
  db.exec('CREATE TABLE records (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
  db.prepare('INSERT INTO records(value) VALUES (?)').run('before-startup-change');

  const snapshotPath = createPreflightBackup(db, dbPath, backupDir);
  assert.ok(snapshotPath);
  assert.ok(fs.statSync(snapshotPath).size > 0);

  const snapshot = new Database(snapshotPath, { readonly: true, fileMustExist: true });
  try {
    assert.deepEqual(snapshot.pragma('integrity_check'), [{ integrity_check: 'ok' }]);
    assert.deepEqual(snapshot.prepare('SELECT id, value FROM records').all(), [
      { id: 1, value: 'before-startup-change' }
    ]);
  } finally {
    snapshot.close();
  }
});

test('pre-startup backup skips a missing database and an in-memory database', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-preflight-skip-'));
  try {
    const db = new Database(':memory:');
    try {
      assert.equal(createPreflightBackup(db, ':memory:', path.join(root, 'backups')), null);
    } finally {
      db.close();
    }
    assert.equal(createPreflightBackup(null, path.join(root, 'missing.db'), path.join(root, 'backups')), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
