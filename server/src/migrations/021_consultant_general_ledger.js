'use strict';

// Independent double-entry general ledger for each verified consulting firm.
function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS consultant_gl_accounts (
      id TEXT PRIMARY KEY,
      firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL CHECK(account_type IN ('asset','liability','equity','revenue','expense')),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(firm_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_consultant_gl_accounts_firm
      ON consultant_gl_accounts(firm_id, account_type, code);
    CREATE TABLE IF NOT EXISTS consultant_gl_journals (
      id TEXT PRIMARY KEY,
      firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
      journal_number TEXT NOT NULL,
      journal_date TEXT NOT NULL,
      description TEXT NOT NULL,
      currency TEXT NOT NULL CHECK(currency IN ('USD','JOD','SAR','AED')),
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted')),
      created_by TEXT NOT NULL REFERENCES users(id),
      posted_by TEXT REFERENCES users(id),
      posted_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(firm_id, journal_number)
    );
    CREATE INDEX IF NOT EXISTS idx_consultant_gl_journals_firm
      ON consultant_gl_journals(firm_id, journal_date DESC, created_at DESC);
    CREATE TABLE IF NOT EXISTS consultant_gl_lines (
      id TEXT PRIMARY KEY,
      firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
      journal_id TEXT NOT NULL REFERENCES consultant_gl_journals(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES consultant_gl_accounts(id) ON DELETE RESTRICT,
      line_description TEXT,
      debit REAL NOT NULL DEFAULT 0 CHECK(debit >= 0),
      credit REAL NOT NULL DEFAULT 0 CHECK(credit >= 0),
      CHECK((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
    );
    CREATE INDEX IF NOT EXISTS idx_consultant_gl_lines_journal
      ON consultant_gl_lines(firm_id, journal_id);
    CREATE INDEX IF NOT EXISTS idx_consultant_gl_lines_account
      ON consultant_gl_lines(firm_id, account_id);
  `);
}
module.exports = { up };
