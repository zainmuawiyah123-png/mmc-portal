'use strict';

// Live, read-only smoke test against the World Bank public API.
const assert = require('node:assert/strict');
const { fetchEgyptWorldBankNotices } = require('../src/lib/egypt-worldbank-sync');

(async () => {
  const result = await fetchEgyptWorldBankNotices({ rows: 100, pages: 15, timeoutMs: 45000 });
  assert.ok(result.total > 0, 'World Bank API returned no Egypt notices');
  assert.ok(result.fetched > 0, 'World Bank API returned no notice records');
  assert.ok(result.rows.length > 0, 'No current/open Egyptian procurement notices were normalized');
  assert.ok(result.rows.every(row => row.country === 'EG'), 'Non-Egypt notice escaped country filter');
  process.stdout.write(JSON.stringify({
    apiTotal: result.total,
    fetched: result.fetched,
    unique: result.unique,
    currentOpenEgyptNotices: result.rows.length,
    sample: result.rows.slice(0, 3).map(row => ({ id: row.externalId, title: row.title, deadline: row.closingAt }))
  }, null, 2) + '\\n');
})().catch(error => {
  process.stderr.write((error && error.stack) || String(error));
  process.exitCode = 1;
});
