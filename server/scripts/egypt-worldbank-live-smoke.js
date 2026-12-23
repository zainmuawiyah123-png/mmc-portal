'use strict';

// Live, read-only World Bank fetch followed by isolated SQLite persistence smoke test.
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { fetchEgyptWorldBankNotices, persistEgyptWorldBankRows } = require('../src/lib/egypt-worldbank-sync');

(async () => {
  const result = await fetchEgyptWorldBankNotices({ rows: 100, pages: 15, timeoutMs: 45000 });
  assert.ok(result.total > 0, 'World Bank API returned no Egypt notices');
  assert.ok(result.fetched > 0, 'World Bank API returned no notice records');
  assert.ok(result.rows.length > 0, 'No Egyptian procurement notices were normalized');
  assert.ok(result.rows.every(row => row.country === 'EG'), 'Non-Egypt notice escaped country filter');

  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE tender_opportunities (
      id TEXT PRIMARY KEY, source_key TEXT NOT NULL, external_id TEXT NOT NULL,
      title TEXT NOT NULL, authority TEXT, country TEXT NOT NULL DEFAULT 'JO',
      sector TEXT, tender_number TEXT, summary TEXT, published_at TEXT,
      closing_at TEXT, source_url TEXT NOT NULL, application_url TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed','cancelled','draft')), language TEXT NOT NULL DEFAULT 'ar',
      imported_at INTEGER DEFAULT (unixepoch()), updated_at INTEGER DEFAULT (unixepoch()),
      UNIQUE(source_key, external_id)
    );
  `);
  const persisted = persistEgyptWorldBankRows(result.rows, db);
  const stored = db.prepare("SELECT id,external_id,title,country,closing_at,status,source_key FROM tender_opportunities ORDER BY closing_at").all();
  assert.equal(persisted.added, result.rows.length, 'Not all live rows persisted into isolated SQLite');
  assert.equal(stored.length, result.rows.length, 'Persisted row count does not match normalized row count');
  assert.ok(stored.every(row => row.country === 'EG' && ['open', 'closed', 'cancelled', 'draft'].includes(row.status) && row.source_key === 'egypt-worldbank'), 'Persisted rows failed Egypt/source/status isolation');
  assert.ok(stored.some(row => row.status === 'open'), 'No open Egypt procurement notices were persisted');
  const persistedStatusCounts = stored.reduce((counts, row) => { counts[row.status] = (counts[row.status] || 0) + 1; return counts; }, {});

  process.stdout.write(JSON.stringify({
    apiTotal: result.total,
    fetched: result.fetched,
    unique: result.unique,
    normalizedEgyptNotices: result.rows.length,
    openProcurementOpportunities: result.rows.filter(row => row.status === 'open').length,
    filterDiagnostics: result.diagnostics,
    persistedIntoIsolatedSQLite: stored.length,
    persistedStatusCounts,
    persistence: persisted,
    sample: stored.slice(0, 3).map(row => ({ id: row.external_id, title: row.title, deadline: row.closing_at }))
  }, null, 2) + '\\n');
  db.close();
})().catch(error => {
  process.stderr.write((error && error.stack) || String(error));
  process.exitCode = 1;
});
