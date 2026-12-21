'use strict';
function up(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS erp_employee_compensation(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   currency TEXT NOT NULL CHECK(length(currency)=3),
   basic_salary REAL NOT NULL CHECK(basic_salary>=0),
   allowances REAL NOT NULL DEFAULT 0 CHECK(allowances>=0),
   deductions REAL NOT NULL DEFAULT 0 CHECK(deductions>=0),
   effective_from TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1,
   created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(org_id,user_id,effective_from)
  );
  CREATE INDEX IF NOT EXISTS idx_erp_compensation_org ON erp_employee_compensation(org_id,is_active,effective_from);
  CREATE TABLE IF NOT EXISTS erp_payroll_runs(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   period TEXT NOT NULL CHECK(period GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
   currency TEXT NOT NULL CHECK(length(currency)=3),
   status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted','void')),
   total_gross REAL NOT NULL DEFAULT 0 CHECK(total_gross>=0),
   total_deductions REAL NOT NULL DEFAULT 0 CHECK(total_deductions>=0),
   total_net REAL NOT NULL DEFAULT 0 CHECK(total_net>=0),
   journal_id TEXT REFERENCES erp_journals(id) ON DELETE RESTRICT,
   created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   posted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   posted_at INTEGER,created_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(org_id,period,currency)
  );
  CREATE TABLE IF NOT EXISTS erp_payroll_lines(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   run_id TEXT NOT NULL REFERENCES erp_payroll_runs(id) ON DELETE CASCADE,
   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
   basic_salary REAL NOT NULL CHECK(basic_salary>=0),
   allowances REAL NOT NULL CHECK(allowances>=0),
   deductions REAL NOT NULL CHECK(deductions>=0),
   net_salary REAL NOT NULL CHECK(net_salary>=0),
   UNIQUE(run_id,user_id)
  );
  CREATE TRIGGER IF NOT EXISTS erp_payroll_line_tenant_insert BEFORE INSERT ON erp_payroll_lines
   WHEN NOT EXISTS(SELECT 1 FROM erp_payroll_runs r JOIN org_members m ON m.org_id=r.org_id
    WHERE r.id=NEW.run_id AND r.org_id=NEW.org_id AND m.user_id=NEW.user_id)
   BEGIN SELECT RAISE(ABORT,'ERP payroll employee must belong to same organization'); END;
  CREATE TRIGGER IF NOT EXISTS erp_payroll_line_tenant_update BEFORE UPDATE OF org_id,run_id,user_id ON erp_payroll_lines
   WHEN NOT EXISTS(SELECT 1 FROM erp_payroll_runs r JOIN org_members m ON m.org_id=r.org_id
    WHERE r.id=NEW.run_id AND r.org_id=NEW.org_id AND m.user_id=NEW.user_id)
   BEGIN SELECT RAISE(ABORT,'ERP payroll employee must belong to same organization'); END;
  CREATE TRIGGER IF NOT EXISTS erp_payroll_posted_immutable BEFORE UPDATE ON erp_payroll_runs
   WHEN OLD.status='posted'
   BEGIN SELECT RAISE(ABORT,'Posted ERP payroll runs are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS erp_payroll_posted_delete BEFORE DELETE ON erp_payroll_runs
   WHEN OLD.status='posted'
   BEGIN SELECT RAISE(ABORT,'Posted ERP payroll runs cannot be deleted'); END;
  CREATE TRIGGER IF NOT EXISTS erp_payroll_lines_posted_insert BEFORE INSERT ON erp_payroll_lines
   WHEN EXISTS(SELECT 1 FROM erp_payroll_runs WHERE id=NEW.run_id AND status='posted')
   BEGIN SELECT RAISE(ABORT,'Posted ERP payroll lines are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS erp_payroll_lines_posted_update BEFORE UPDATE ON erp_payroll_lines
   WHEN EXISTS(SELECT 1 FROM erp_payroll_runs WHERE id=OLD.run_id AND status='posted')
   BEGIN SELECT RAISE(ABORT,'Posted ERP payroll lines are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS erp_payroll_lines_posted_delete BEFORE DELETE ON erp_payroll_lines
   WHEN EXISTS(SELECT 1 FROM erp_payroll_runs WHERE id=OLD.run_id AND status='posted')
   BEGIN SELECT RAISE(ABORT,'Posted ERP payroll lines are immutable'); END;
 `);
}
module.exports={name:'erp_payroll',up};
