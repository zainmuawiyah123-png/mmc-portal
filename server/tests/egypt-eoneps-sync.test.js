'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const {
  normalizeEgyptRows, UPSERT_SQL, SOURCE_KEY, persistEgyptRows
} = require('../src/lib/egypt-eoneps-sync');

const sample = (overrides = {}) => ({
  externalId: 'EG-TEST-001',
  title: 'إنشاء مبنى خدمي',
  country: 'EG',
  authority: 'جهة حكومية مصرية',
  sourceUrl: 'https://www.eps-gags.gov.eg/pt/test/detail',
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

test('accepts only explicitly Egypt-scoped records', () => {
  assert.equal(normalizeEgyptRows([sample()]).length, 1);
  assert.throws(() => normalizeEgyptRows([sample({ country: 'JO' })]), /country=EG/);
});

test('rejects non-official URLs', () => {
  assert.throws(() => normalizeEgyptRows([sample({ sourceUrl: 'https://example.com/tender' })]), /non-official/);
});

test('deduplicates repeated external IDs within one source response', () => {
  assert.equal(normalizeEgyptRows([sample(), sample({ title: 'نسخة مكررة' })]).length, 1);
});

test('upsert never changes an existing record status', () => {
  const updateClause = UPSERT_SQL.split('DO UPDATE SET')[1];
  assert.ok(updateClause);
  assert.doesNotMatch(updateClause, /status\\s*=/i);
  assert.match(UPSERT_SQL, /ON CONFLICT\\(source_key, external_id\\)/);
  assert.match(UPSERT_SQL, /WHERE tender_opportunities\\.country='EG'/);
});

test('inserts Egypt rows and updates the same row without changing its status', () => {
  const db = makeDb();
  try {
    const first = persistEgyptRows([sample()], db);
    const id = db.prepare('SELECT id FROM tender_opportunities').get().id;
    db.prepare("UPDATE tender_opportunities SET status='closed' WHERE id=?").run(id);
    const second = persistEgyptRows([sample({ title: 'عنوان محدث' })], db);
    const row = db.prepare('SELECT * FROM tender_opportunities').get();
    assert.equal(first.added, 1);
    assert.equal(second.updated, 1);
    assert.equal(row.id, id);
    assert.equal(row.country, 'EG');
    assert.equal(row.title, 'عنوان محدث');
    assert.equal(row.status, 'closed');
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
    assert.throws(() => persistEgyptRows([sample()], db), /non-Egypt record/);
    const row = db.prepare('SELECT country,title FROM tender_opportunities').get();
    assert.equal(row.country, 'JO');
    assert.equal(row.title, 'Jordan tender');
  } finally { db.close(); }
});
