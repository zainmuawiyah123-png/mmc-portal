'use strict';

/**
 * Run versioned ERP migrations explicitly after a verified backup and isolated-DB check.
 * This script is intentionally NOT invoked by the web-server startup path.
 */
const config = require('../src/config');
const { migrate } = require('../src/migrate');
const { runMigrations } = require('../src/migrations/runner');

function main() {
  const db = migrate(config.DB_PATH);
  try {
    const result = runMigrations(db, {
      backupDir: config.DB_PATH === ':memory:' ? null : config.BACKUP_DIR,
      log: (message) => console.log('[erp-migrate]', message)
    });
    console.log('[erp-migrate] completed:', JSON.stringify(result || { ok: true }));
  } finally {
    db.close();
  }
}

if (require.main === module) {
  try { main(); }
  catch (error) {
    console.error('[erp-migrate] FAILED:', error && error.stack || error);
    process.exitCode = 1;
  }
}

module.exports = { main };
