'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { persistJonepsNotices } = require('../src/lib/joneps-sync');

function fixtureDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE tender_opportunities (
      id TEXT PRIMARY KEY, source_key TEXT NOT NULL, external_id TEXT NOT NULL,
      title TEXT NOT NULL, authority TEXT, country TEXT NOT NULL DEFAULT 'JO',
      sector TEXT, tender_number TEXT, summary TEXT, published_at TEXT,
      closing_at TEXT, source_url TEXT NOT NULL, application_url TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed','cancelled','draft')),
      language TEXT NOT NULL DEFAULT 'ar', imported_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(source_key, external_id)
    );
  `);
  return db;
}
function notice(id, overrides = {}) {
  return { id, title: 'Tender ' + id, authority: 'Test authority', country: 'JO',
    sector: 'Works', tenderNumber: id, summary: 'Public notice', publishedAt: '2027-01-01',
    closingAt: '2027-02-01', sourceUrl: null, applicationUrl: null, status: 'open',
    language: 'ar', ...overrides };
}

test('JONEPS persistence inserts and updates only matching source records in isolated SQLite', () => {
  const db = fixtureDb();
  try {
    const ids = ['fixed-test-id'];
    const makeUid = () => ids.shift() || 'unexpected-id';
    const first = persistJonepsNotices(db, [notice('2027000001-00')], makeUid);
    assert.deepEqual(first, { added: 1, updated: 0 });
    const saved = db.prepare("SELECT * FROM tender_opportunities WHERE source_key='joneps' AND external_id=?").get('2027000001-00');
    assert.equal(saved.id, 'fixed-test-id');
    const second = persistJonepsNotices(db, [notice('2027000001-00', {
      title: 'Updated title', status: 'closed', closingAt: '2027-01-15'
    })], makeUid);
    assert.deepEqual(second, { added: 0, updated: 1 });
    const changed = db.prepare("SELECT * FROM tender_opportunities WHERE source_key='joneps' AND external_id=?").get('2027000001-00');
    assert.equal(changed.id, 'fixed-test-id');
    assert.equal(changed.title, 'Updated title');
    assert.equal(changed.status, 'closed');
    assert.equal(db.prepare("SELECT count(*) AS n FROM tender_opportunities").get().n, 1);
  } finally { db.close(); }
});

test('JONEPS refresh never deletes older records missing from the latest fetched batch', () => {
  const db = fixtureDb();
  try {
    db.prepare(`INSERT INTO tender_opportunities
      (id,source_key,external_id,title,source_url,status)
      VALUES ('keep-me','joneps','2026000001-00','Older record','', 'open')`).run();
    persistJonepsNotices(db, [notice('2027000002-00')], () => 'new-record');
    const retained = db.prepare("SELECT id FROM tender_opportunities WHERE source_key='joneps' AND external_id='2026000001-00'").get();
    assert.deepEqual(retained, { id: 'keep-me' });
    assert.equal(db.prepare("SELECT count(*) AS n FROM tender_opportunities WHERE source_key='joneps'").get().n, 2);
  } finally { db.close(); }
});
