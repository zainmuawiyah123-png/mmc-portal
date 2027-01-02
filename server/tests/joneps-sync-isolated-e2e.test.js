'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { syncJONEPS, LIST_URL } = require('../src/lib/joneps-sync');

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

const page = (number, title, deadline='01/02/2027') => `
<table><tr><td>${number}</td><td>${title}</td><td>Test Authority</td><td>Works</td><td>01/01/2027</td><td>${deadline}</td></tr></table>
`;

test('JONEPS sync fetches, parses and persists into injected in-memory SQLite only', async () => {
  const db = fixtureDb();
  const fetched = [];
  try {
    const result = await syncJONEPS({
      db,
      maxPages: 1,
      fetchPage: async url => {
        fetched.push(url);
        return page('2027000001-00', 'Isolated end-to-end tender');
      }
    });
    assert.deepEqual(fetched, [LIST_URL]);
    assert.deepEqual(
      { added: result.added, updated: result.updated, received: result.received, normalized: result.normalized, source: result.source },
      { added: 1, updated: 0, received: 1, normalized: 1, source: 'joneps' }
    );
    const saved = db.prepare("SELECT * FROM tender_opportunities WHERE source_key='joneps' AND external_id=?").get('2027000001-00');
    assert.equal(saved.title, 'Isolated end-to-end tender');
    assert.equal(saved.tender_number, '2027000001-00');
    assert.equal(saved.status, 'open');
    assert.equal(db.prepare('SELECT count(*) AS n FROM tender_opportunities').get().n, 1);
  } finally { db.close(); }
});

test('JONEPS sync rejects an unrecognized page without writing to the injected database', async () => {
  const db = fixtureDb();
  try {
    await assert.rejects(
      syncJONEPS({ db, maxPages: 1, fetchPage: async () => '<html><body>No tender rows</body></html>' }),
      /no recognizable tender rows/
    );
    assert.equal(db.prepare('SELECT count(*) AS n FROM tender_opportunities').get().n, 0);
  } finally { db.close(); }
});
