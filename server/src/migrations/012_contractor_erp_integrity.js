'use strict';
function up(db){
 db.exec(`
 CREATE TRIGGER IF NOT EXISTS trg_contractor_posted_journal_update BEFORE UPDATE ON contractor_erp_journals WHEN OLD.status='posted' BEGIN SELECT RAISE(ABORT,'Posted contractor ERP journals are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS trg_contractor_posted_journal_delete BEFORE DELETE ON contractor_erp_journals WHEN OLD.status='posted' BEGIN SELECT RAISE(ABORT,'Posted contractor ERP journals cannot be deleted'); END;
 CREATE TRIGGER IF NOT EXISTS trg_contractor_posted_line_insert BEFORE INSERT ON contractor_erp_journal_lines WHEN EXISTS(SELECT 1 FROM contractor_erp_journals j WHERE j.id=NEW.journal_id AND j.company_id=NEW.company_id AND j.status='posted') BEGIN SELECT RAISE(ABORT,'Cannot add lines to posted contractor journals'); END;
 CREATE TRIGGER IF NOT EXISTS trg_contractor_posted_line_update BEFORE UPDATE ON contractor_erp_journal_lines WHEN EXISTS(SELECT 1 FROM contractor_erp_journals j WHERE j.id=OLD.journal_id AND j.company_id=OLD.company_id AND j.status='posted') OR EXISTS(SELECT 1 FROM contractor_erp_journals j WHERE j.id=NEW.journal_id AND j.company_id=NEW.company_id AND j.status='posted') BEGIN SELECT RAISE(ABORT,'Cannot edit posted contractor journal lines'); END;
 CREATE TRIGGER IF NOT EXISTS trg_contractor_posted_line_delete BEFORE DELETE ON contractor_erp_journal_lines WHEN EXISTS(SELECT 1 FROM contractor_erp_journals j WHERE j.id=OLD.journal_id AND j.company_id=OLD.company_id AND j.status='posted') BEGIN SELECT RAISE(ABORT,'Cannot delete posted contractor journal lines'); END;
 CREATE TRIGGER IF NOT EXISTS trg_contractor_posted_payroll_update BEFORE UPDATE ON contractor_payroll_runs WHEN OLD.status='posted' BEGIN SELECT RAISE(ABORT,'Posted contractor payroll runs are immutable'); END;
 CREATE TRIGGER IF NOT EXISTS trg_contractor_posted_payroll_delete BEFORE DELETE ON contractor_payroll_runs WHEN OLD.status='posted' BEGIN SELECT RAISE(ABORT,'Posted contractor payroll runs cannot be deleted'); END;
 CREATE TRIGGER IF NOT EXISTS trg_contractor_posted_payroll_line_insert BEFORE INSERT ON contractor_payroll_lines WHEN EXISTS(SELECT 1 FROM contractor_payroll_runs r WHERE r.id=NEW.run_id AND r.company_id=NEW.company_id AND r.status='posted') BEGIN SELECT RAISE(ABORT,'Cannot add lines to posted contractor payroll'); END;
 CREATE TRIGGER IF NOT EXISTS trg_contractor_posted_payroll_line_update BEFORE UPDATE ON contractor_payroll_lines WHEN EXISTS(SELECT 1 FROM contractor_payroll_runs r WHERE r.id=OLD.run_id AND r.company_id=OLD.company_id AND r.status='posted') OR EXISTS(SELECT 1 FROM contractor_payroll_runs r WHERE r.id=NEW.run_id AND r.company_id=NEW.company_id AND r.status='posted') BEGIN SELECT RAISE(ABORT,'Cannot edit posted contractor payroll lines'); END;
 CREATE TRIGGER IF NOT EXISTS trg_contractor_posted_payroll_line_delete BEFORE DELETE ON contractor_payroll_lines WHEN EXISTS(SELECT 1 FROM contractor_payroll_runs r WHERE r.id=OLD.run_id AND r.company_id=OLD.company_id AND r.status='posted') BEGIN SELECT RAISE(ABORT,'Cannot delete lines from posted contractor payroll'); END;
 `);
}
module.exports={name:'contractor_erp_integrity',up};
