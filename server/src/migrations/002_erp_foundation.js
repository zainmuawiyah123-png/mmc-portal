'use strict';
const crypto=require('crypto');
function hasCol(db,t,c){return db.prepare(`PRAGMA table_info(${t})`).all().some(x=>x.name===c);}
function up(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS erp_departments(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   name TEXT NOT NULL,name_en TEXT,code TEXT,manager_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
   is_active INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL DEFAULT(unixepoch()),
   updated_at INTEGER NOT NULL DEFAULT(unixepoch()),UNIQUE(org_id,name),UNIQUE(org_id,code)
  );
  CREATE INDEX IF NOT EXISTS idx_erp_departments_org ON erp_departments(org_id,is_active);
  CREATE TABLE IF NOT EXISTS erp_employee_profiles(
   user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
   org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   employee_number TEXT,department_id TEXT REFERENCES erp_departments(id) ON DELETE SET NULL,
   job_title TEXT,job_title_en TEXT,employment_type TEXT NOT NULL DEFAULT 'employee',
   start_date TEXT,phone TEXT,manager_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
   status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','on_leave','suspended','ended')),
   notes TEXT,created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(org_id,employee_number)
  );
  CREATE INDEX IF NOT EXISTS idx_erp_employees_org ON erp_employee_profiles(org_id,status,department_id);
  CREATE TABLE IF NOT EXISTS erp_partners(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   partner_type TEXT NOT NULL CHECK(partner_type IN ('customer','supplier','consultant','subcontractor','other')),
   legal_name TEXT NOT NULL,legal_name_en TEXT,trade_name TEXT,registration_number TEXT,
   tax_number TEXT,country TEXT,address TEXT,website TEXT,email TEXT,phone TEXT,
   currency TEXT,credit_limit REAL,notes TEXT,status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive','blocked')),
   created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch())
  );
  CREATE INDEX IF NOT EXISTS idx_erp_partners_org_type ON erp_partners(org_id,partner_type,status);
  CREATE INDEX IF NOT EXISTS idx_erp_partners_name ON erp_partners(org_id,legal_name);
  CREATE TABLE IF NOT EXISTS erp_partner_contacts(
   id TEXT PRIMARY KEY,partner_id TEXT NOT NULL REFERENCES erp_partners(id) ON DELETE CASCADE,
   name TEXT NOT NULL,job_title TEXT,email TEXT,phone TEXT,is_primary INTEGER NOT NULL DEFAULT 0,
   notes TEXT,created_at INTEGER NOT NULL DEFAULT(unixepoch())
  );
  CREATE INDEX IF NOT EXISTS idx_erp_partner_contacts ON erp_partner_contacts(partner_id);
  CREATE TABLE IF NOT EXISTS erp_contracts(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
   partner_id TEXT REFERENCES erp_partners(id) ON DELETE SET NULL,
   award_id TEXT REFERENCES project_awards(id) ON DELETE SET NULL,
   contract_number TEXT NOT NULL,title TEXT NOT NULL,title_en TEXT,
   contract_type TEXT NOT NULL DEFAULT 'works',
   status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','under_review','active','suspended','completed','terminated','expired')),
   currency TEXT,contract_value REAL,start_date TEXT,end_date TEXT,
   payment_terms TEXT,retention_percent REAL NOT NULL DEFAULT 0,
   document_key TEXT,notes TEXT,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(org_id,contract_number)
  );
  CREATE INDEX IF NOT EXISTS idx_erp_contracts_org_status ON erp_contracts(org_id,status,end_date);
  CREATE INDEX IF NOT EXISTS idx_erp_contracts_project ON erp_contracts(project_id);
 `);
}
module.exports={name:'erp_foundation',up};
