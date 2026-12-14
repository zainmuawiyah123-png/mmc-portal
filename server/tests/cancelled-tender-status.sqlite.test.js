'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

test('SQLite UPSERT preserves cancelled status but refreshes non-cancelled status', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE tender_opportunities (
        id TEXT PRIMARY KEY,
        source_key TEXT NOT NULL,
        external_id TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at INTEGER,
        UNIQUE(source_key, external_id)
      );
    `);
    const upsert = db.prepare(`
      INSERT INTO tender_opportunities (id, source_key, external_id, status)
      VALUES (@id, @source, @externalId, @status)
      ON CONFLICT(source_key, external_id) DO UPDATE SET
        status = CASE
          WHEN tender_opportunities.status = 'cancelled' THEN 'cancelled'
          ELSE excluded.status
        END,
        updated_at = unixepoch()
    `);
    upsert.run({ id: 'a', source: 'ted', externalId: 'cancelled-1', status: 'cancelled' });
    upsert.run({ id: 'b', source: 'ted', externalId: 'open-1', status: 'open' });
    upsert.run({ id: 'a2', source: 'ted', externalId: 'cancelled-1', status: 'open' });
    upsert.run({ id: 'b2', source: 'ted', externalId: 'open-1', status: 'closed' });
    assert.equal(db.prepare('SELECT status FROM tender_opportunities WHERE source_key=? AND external_id=?').get('ted', 'cancelled-1').status, 'cancelled');
    assert.equal(db.prepare('SELECT status FROM tender_opportunities WHERE source_key=? AND external_id=?').get('ted', 'open-1').status, 'closed');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tender_opportunities').get().n, 2);
  } finally { db.close(); }
});
