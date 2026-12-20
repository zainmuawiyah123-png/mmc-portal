'use strict';
function up(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS erp_accounts(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   code TEXT NOT NULL,name TEXT NOT NULL,name_en TEXT,account_type TEXT NOT NULL CHECK(account_type IN ('asset','liability','equity','revenue','expense')),
   parent_id TEXT REFERENCES erp_accounts(id) ON DELETE RESTRICT,
   is_system INTEGER NOT NULL DEFAULT 0,is_active INTEGER NOT NULL DEFAULT 1,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(org_id,code)
  );
  CREATE INDEX IF NOT EXISTS idx_erp_accounts_org_type ON erp_accounts(org_id,account_type,is_active);
  CREATE TABLE IF NOT EXISTS erp_journals(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   journal_number TEXT NOT NULL,journal_date TEXT NOT NULL,description TEXT NOT NULL,
   reference TEXT,currency TEXT NOT NULL CHECK(length(currency)=3),
   status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted','void')),
   created_by TEXT REFERENCES users(id) ON DELETE SET NULL,posted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   posted_at INTEGER,created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(org_id,journal_number)
  );
  CREATE INDEX IF NOT EXISTS idx_erp_journals_org_date ON erp_journals(org_id,journal_date,status);
  CREATE TABLE IF NOT EXISTS erp_journal_lines(
   id TEXT PRIMARY KEY,journal_id TEXT NOT NULL REFERENCES erp_journals(id) ON DELETE CASCADE,
   org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   account_id TEXT NOT NULL REFERENCES erp_accounts(id) ON DELETE RESTRICT,
   description TEXT,debit REAL NOT NULL DEFAULT 0 CHECK(debit>=0),
   credit REAL NOT NULL DEFAULT 0 CHECK(credit>=0),
   project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
   partner_id TEXT REFERENCES erp_partners(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),
   CHECK((debit>0 AND credit=0) OR (credit>0 AND debit=0))
  );
  CREATE INDEX IF NOT EXISTS idx_erp_journal_lines_account ON erp_journal_lines(org_id,account_id,journal_id);
  CREATE INDEX IF NOT EXISTS idx_erp_journal_lines_project ON erp_journal_lines(project_id);
 `);
}
module.exports={name:'erp_accounting',up};
