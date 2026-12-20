'use strict';
/**
 * Contractor ERP tenant foundation.
 * This is deliberately separate from buyer organizations and buyer ERP tables.
 */
function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS contractor_companies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'JO',
      created_by TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS contractor_company_members (
      company_id TEXT NOT NULL REFERENCES contractor_companies(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('manager','finance','hr','employee')),
      joined_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY(company_id,user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_contractor_members_company ON contractor_company_members(company_id,role);

    CREATE TABLE IF NOT EXISTS contractor_erp_departments (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES contractor_companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT,
      manager_user_id TEXT,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(company_id,id),
      UNIQUE(company_id,name),
      UNIQUE(company_id,code),
      FOREIGN KEY(company_id,manager_user_id) REFERENCES contractor_company_members(company_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS contractor_erp_employees (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES contractor_companies(id) ON DELETE CASCADE,
      user_id TEXT,
      employee_number TEXT,
      full_name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      department_id TEXT,
      job_title TEXT,
      employment_type TEXT NOT NULL DEFAULT 'employee',
      start_date TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','on_leave','suspended','ended')),
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(company_id,id),
      UNIQUE(company_id,employee_number),
      FOREIGN KEY(company_id,department_id) REFERENCES contractor_erp_departments(company_id,id),
      FOREIGN KEY(company_id,user_id) REFERENCES contractor_company_members(company_id,user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_contractor_employees_company ON contractor_erp_employees(company_id,status,full_name);

    CREATE TABLE IF NOT EXISTS contractor_erp_accounts (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES contractor_companies(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL CHECK(account_type IN ('asset','liability','equity','revenue','expense')),
      is_system INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(company_id,id),
      UNIQUE(company_id,code)
    );
    CREATE TABLE IF NOT EXISTS contractor_erp_journals (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES contractor_companies(id) ON DELETE CASCADE,
      journal_number TEXT NOT NULL,
      journal_date TEXT NOT NULL,
      description TEXT NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted')),
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(company_id,id),
      UNIQUE(company_id,journal_number)
    );
    CREATE TABLE IF NOT EXISTS contractor_erp_journal_lines (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      journal_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      description TEXT,
      debit REAL NOT NULL DEFAULT 0 CHECK(debit>=0),
      credit REAL NOT NULL DEFAULT 0 CHECK(credit>=0),
      FOREIGN KEY(company_id,journal_id) REFERENCES contractor_erp_journals(company_id,id) ON DELETE CASCADE,
      FOREIGN KEY(company_id,account_id) REFERENCES contractor_erp_accounts(company_id,id),
      CHECK((debit>0 AND credit=0) OR (credit>0 AND debit=0))
    );
    CREATE INDEX IF NOT EXISTS idx_contractor_journals_company ON contractor_erp_journals(company_id,journal_date DESC);
    CREATE INDEX IF NOT EXISTS idx_contractor_journal_lines_company ON contractor_erp_journal_lines(company_id,journal_id);

    CREATE TABLE IF NOT EXISTS contractor_payroll_compensation (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      currency TEXT NOT NULL,
      basic_salary REAL NOT NULL CHECK(basic_salary>0),
      allowances REAL NOT NULL DEFAULT 0 CHECK(allowances>=0),
      deductions REAL NOT NULL DEFAULT 0 CHECK(deductions>=0),
      effective_from TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT REFERENCES users(id),
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(company_id,employee_id,effective_from),
      FOREIGN KEY(company_id,employee_id) REFERENCES contractor_erp_employees(company_id,id)
    );
    CREATE TABLE IF NOT EXISTS contractor_payroll_runs (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES contractor_companies(id) ON DELETE CASCADE,
      period TEXT NOT NULL,
      currency TEXT NOT NULL,
      total_gross REAL NOT NULL DEFAULT 0,
      total_deductions REAL NOT NULL DEFAULT 0,
      total_net REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted')),
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(company_id,period,currency),
      UNIQUE(company_id,id)
    );
    CREATE TABLE IF NOT EXISTS contractor_payroll_lines (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      basic_salary REAL NOT NULL,
      allowances REAL NOT NULL DEFAULT 0,
      deductions REAL NOT NULL DEFAULT 0,
      net_salary REAL NOT NULL,
      FOREIGN KEY(company_id,run_id) REFERENCES contractor_payroll_runs(company_id,id) ON DELETE CASCADE,
      FOREIGN KEY(company_id,employee_id) REFERENCES contractor_erp_employees(company_id,id),
      UNIQUE(run_id,employee_id)
    );
    CREATE INDEX IF NOT EXISTS idx_contractor_payroll_company ON contractor_payroll_runs(company_id,period DESC);
  `);
}
module.exports={up};
