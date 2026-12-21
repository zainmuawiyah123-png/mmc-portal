'use strict';

/**
 * Tenant-integrity constraints for ERP relationships.
 * API handlers already scope lookups by org_id; these triggers make the
 * database reject cross-organization references even if a future route
 * accidentally omits that check.
 */
function up(db) {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_erp_employee_org_insert
    BEFORE INSERT ON erp_employee_profiles
    WHEN NOT EXISTS (SELECT 1 FROM org_members m WHERE m.org_id=NEW.org_id AND m.user_id=NEW.user_id)
      OR (NEW.department_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_departments d WHERE d.id=NEW.department_id AND d.org_id=NEW.org_id))
      OR (NEW.manager_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM org_members m WHERE m.org_id=NEW.org_id AND m.user_id=NEW.manager_user_id))
    BEGIN SELECT RAISE(ABORT, 'ERP employee references must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_employee_org_update
    BEFORE UPDATE OF org_id,user_id,department_id,manager_user_id ON erp_employee_profiles
    WHEN NOT EXISTS (SELECT 1 FROM org_members m WHERE m.org_id=NEW.org_id AND m.user_id=NEW.user_id)
      OR (NEW.department_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_departments d WHERE d.id=NEW.department_id AND d.org_id=NEW.org_id))
      OR (NEW.manager_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM org_members m WHERE m.org_id=NEW.org_id AND m.user_id=NEW.manager_user_id))
    BEGIN SELECT RAISE(ABORT, 'ERP employee references must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_department_manager_insert
    BEFORE INSERT ON erp_departments
    WHEN NEW.manager_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM org_members m WHERE m.org_id=NEW.org_id AND m.user_id=NEW.manager_user_id
    )
    BEGIN SELECT RAISE(ABORT, 'ERP department manager must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_department_manager_update
    BEFORE UPDATE OF org_id,manager_user_id ON erp_departments
    WHEN NEW.manager_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM org_members m WHERE m.org_id=NEW.org_id AND m.user_id=NEW.manager_user_id
    )
    BEGIN SELECT RAISE(ABORT, 'ERP department manager must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_contract_org_insert
    BEFORE INSERT ON erp_contracts
    WHEN (NEW.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=NEW.project_id AND p.org_id=NEW.org_id))
      OR (NEW.partner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_partners p WHERE p.id=NEW.partner_id AND p.org_id=NEW.org_id))
      OR (NEW.award_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_awards a WHERE a.id=NEW.award_id AND a.org_id=NEW.org_id))
    BEGIN SELECT RAISE(ABORT, 'ERP contract references must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_contract_org_update
    BEFORE UPDATE OF org_id,project_id,partner_id,award_id ON erp_contracts
    WHEN (NEW.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=NEW.project_id AND p.org_id=NEW.org_id))
      OR (NEW.partner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_partners p WHERE p.id=NEW.partner_id AND p.org_id=NEW.org_id))
      OR (NEW.award_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_awards a WHERE a.id=NEW.award_id AND a.org_id=NEW.org_id))
    BEGIN SELECT RAISE(ABORT, 'ERP contract references must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_journal_line_org_insert
    BEFORE INSERT ON erp_journal_lines
    WHEN NOT EXISTS (SELECT 1 FROM erp_journals j WHERE j.id=NEW.journal_id AND j.org_id=NEW.org_id)
      OR NOT EXISTS (SELECT 1 FROM erp_accounts a WHERE a.id=NEW.account_id AND a.org_id=NEW.org_id)
      OR (NEW.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=NEW.project_id AND p.org_id=NEW.org_id))
      OR (NEW.partner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_partners p WHERE p.id=NEW.partner_id AND p.org_id=NEW.org_id))
    BEGIN SELECT RAISE(ABORT, 'ERP journal line references must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_journal_line_org_update
    BEFORE UPDATE OF org_id,journal_id,account_id,project_id,partner_id ON erp_journal_lines
    WHEN NOT EXISTS (SELECT 1 FROM erp_journals j WHERE j.id=NEW.journal_id AND j.org_id=NEW.org_id)
      OR NOT EXISTS (SELECT 1 FROM erp_accounts a WHERE a.id=NEW.account_id AND a.org_id=NEW.org_id)
      OR (NEW.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=NEW.project_id AND p.org_id=NEW.org_id))
      OR (NEW.partner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_partners p WHERE p.id=NEW.partner_id AND p.org_id=NEW.org_id))
    BEGIN SELECT RAISE(ABORT, 'ERP journal line references must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_cash_org_insert
    BEFORE INSERT ON erp_cash_documents
    WHEN NOT EXISTS (SELECT 1 FROM erp_journals j WHERE j.id=NEW.journal_id AND j.org_id=NEW.org_id)
      OR NOT EXISTS (SELECT 1 FROM erp_accounts a WHERE a.id=NEW.cash_account_id AND a.org_id=NEW.org_id)
      OR NOT EXISTS (SELECT 1 FROM erp_accounts a WHERE a.id=NEW.counterpart_account_id AND a.org_id=NEW.org_id)
      OR (NEW.partner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_partners p WHERE p.id=NEW.partner_id AND p.org_id=NEW.org_id))
      OR (NEW.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=NEW.project_id AND p.org_id=NEW.org_id))
    BEGIN SELECT RAISE(ABORT, 'ERP cash document references must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_trade_invoice_org_insert
    BEFORE INSERT ON erp_trade_invoices
    WHEN NOT EXISTS (SELECT 1 FROM erp_partners p WHERE p.id=NEW.partner_id AND p.org_id=NEW.org_id)
      OR (NEW.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=NEW.project_id AND p.org_id=NEW.org_id))
      OR (NEW.contract_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_contracts c WHERE c.id=NEW.contract_id AND c.org_id=NEW.org_id))
      OR (NEW.journal_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_journals j WHERE j.id=NEW.journal_id AND j.org_id=NEW.org_id))
    BEGIN SELECT RAISE(ABORT, 'ERP invoice references must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_trade_invoice_line_org_insert
    BEFORE INSERT ON erp_trade_invoice_lines
    WHEN NOT EXISTS (
      SELECT 1 FROM erp_trade_invoices i JOIN erp_accounts a ON a.org_id=i.org_id
      WHERE i.id=NEW.invoice_id AND a.id=NEW.account_id
    )
    BEGIN SELECT RAISE(ABORT, 'ERP invoice line account must belong to the invoice organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_trade_payment_org_insert
    BEFORE INSERT ON erp_trade_payments
    WHEN NOT EXISTS (SELECT 1 FROM erp_partners p WHERE p.id=NEW.partner_id AND p.org_id=NEW.org_id)
      OR NOT EXISTS (SELECT 1 FROM erp_accounts a WHERE a.id=NEW.cash_account_id AND a.org_id=NEW.org_id)
      OR NOT EXISTS (SELECT 1 FROM erp_journals j WHERE j.id=NEW.journal_id AND j.org_id=NEW.org_id)
    BEGIN SELECT RAISE(ABORT, 'ERP payment references must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_payment_allocation_org_insert
    BEFORE INSERT ON erp_trade_payment_allocations
    WHEN NOT EXISTS (
      SELECT 1 FROM erp_trade_payments p JOIN erp_trade_invoices i ON i.id=NEW.invoice_id
      WHERE p.id=NEW.payment_id AND p.org_id=i.org_id
        AND p.partner_id=i.partner_id AND p.currency=i.currency
        AND ((p.payment_type='receipt' AND i.invoice_type='sales') OR (p.payment_type='payment' AND i.invoice_type='purchase'))
    )
    BEGIN SELECT RAISE(ABORT, 'ERP payment allocation must match invoice organization, partner, currency and type'); END;
  `);
}
module.exports={name:'erp_tenant_integrity',up};
