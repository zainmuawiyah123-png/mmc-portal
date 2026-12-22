'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const {
  normalizeEgyptRows, UPSERT_SQL, SOURCE_KEY, persistEgyptRows, egyptToday, isIsoDate
} = require('../src/lib/egypt-eoneps-sync');

const sample = (overrides = {}) => ({
  externalId: 'EG-TEST-001',
  title: 'إنشاء مبنى خدمي',
  country: 'EG',
  authority: 'جهة حكومية مصرية',
  sourceUrl: 'https://www.eps-gags.gov.eg/pt/test/detail',
  publishedAt: '2026-11-30',
  closingAt: '2026-12-29',
  ...overrides
});

function makeDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE tender_opportunities (
      id TEXT PRIMARY KEY, source_key TEXT NOT NULL, external_id TEXT NOT NULL,
      title TEXT NOT NULL, authority TEXT, country TEXT NOT NULL DEFAULT 'JO',
      sector TEXT, tender_number TEXT, summary TEXT, published_at TEXT,
      closing_at TEXT, source_url TEXT NOT NULL, application_url TEXT,
      status TEXT NOT NULL DEFAULT 'open', language TEXT NOT NULL DEFAULT 'ar',
      imported_at INTEGER DEFAULT (unixepoch()), updated_at INTEGER DEFAULT (unixepoch()),
      UNIQUE(source_key, external_id)
    );
  `);
  return db;
}

test('Egypt date helper uses Cairo calendar date and validates ISO calendar dates', () => {
  assert.equal(egyptToday(new Date('2026-12-22T22:30:00.000Z')), '2026-12-23');
  assert.equal(isIsoDate('2026-02-28'), true);
  assert.equal(isIsoDate('2026-02-31'), false);
  assert.equal(isIsoDate('2026-2-03'), false);
});

test('accepts only explicitly Egypt-scoped records', () => {
  assert.equal(normalizeEgyptRows([sample()], '2026-12-22').length, 1);
  assert.throws(() => normalizeEgyptRows([sample({ country: 'JO' })], '2026-12-22'), /country=EG/);
});

test('rejects non-official URLs', () => {
  assert.throws(() => normalizeEgyptRows([sample({ sourceUrl: 'https://example.com/tender' })], '2026-12-22'), /non-official/);
});

test('deduplicates repeated external IDs within one source response', () => {
  assert.equal(normalizeEgyptRows([sample(), sample({ title: 'نسخة مكررة' })], '2026-12-22').length, 1);
});

test('sets status from valid closing date and never leaves missing or invalid deadline open', () => {
  assert.equal(normalizeEgyptRows([sample()], '2026-12-22')[0].status, 'open');
  assert.equal(normalizeEgyptRows([sample()], '2026-12-29')[0].status, 'open');
  assert.equal(normalizeEgyptRows([sample()], '2026-12-30')[0].status, 'closed');
  assert.equal(normalizeEgyptRows([sample({ closingAt: null })], '2026-12-22')[0].status, 'closed');
  assert.equal(normalizeEgyptRows([sample({ closingAt: '2026-02-31' })], '2026-12-22')[0].status, 'closed');
});

test('upsert updates computed status but preserves a cancellation', () => {
  const updateClause = UPSERT_SQL.split('DO UPDATE SET')[1];
  assert.ok(updateClause);
  assert.match(updateClause, /status=CASE WHEN tender_opportunities\.status='cancelled'/);
  assert.match(UPSERT_SQL, /ON CONFLICT\(source_key, external_id\)/);
  assert.match(UPSERT_SQL, /WHERE tender_opportunities\.country='EG'/);
});

test('inserts Egypt rows and updates status from deadline without changing identity', () => {
  const db = makeDb();
  try {
    const first = persistEgyptRows([sample()], db, '2026-12-22');
    const id = db.prepare('SELECT id FROM tender_opportunities').get().id;
    db.prepare("UPDATE tender_opportunities SET status='open' WHERE id=?").run(id);
    const second = persistEgyptRows([sample({ title: 'عنوان محدث', closingAt: '2026-12-20' })], db, '2026-12-22');
    const row = db.prepare('SELECT * FROM tender_opportunities').get();
    assert.equal(first.added, 1);
    assert.equal(second.updated, 1);
    assert.equal(row.id, id);
    assert.equal(row.country, 'EG');
    assert.equal(row.title, 'عنوان محدث');
    assert.equal(row.status, 'closed');
    db.prepare("UPDATE tender_opportunities SET status='cancelled' WHERE id=?").run(id);
    persistEgyptRows([sample({ closingAt: '2027-01-10' })], db, '2026-12-22');
    assert.equal(db.prepare('SELECT status FROM tender_opportunities').get().status, 'cancelled');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM tender_opportunities').get().n, 1);
  } finally { db.close(); }
});

test('refuses source-key collision with a non-Egypt tender and rolls back', () => {
  const db = makeDb();
  try {
    db.prepare(`INSERT INTO tender_opportunities
      (id,source_key,external_id,title,country,source_url,status)
      VALUES ('foreign-1','egypt-eoneps','EG-TEST-001','Jordan tender','JO',
      'https://example.org','open')`).run();
    assert.throws(() => persistEgyptRows([sample()], db, '2026-12-22'), /non-Egypt record/);
    const row = db.prepare('SELECT country,title FROM tender_opportunities').get();
    assert.equal(row.country, 'JO');
    assert.equal(row.title, 'Jordan tender');
  } finally { db.close(); }
});
