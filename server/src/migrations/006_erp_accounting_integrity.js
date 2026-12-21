'use strict';

/**
 * Follow-up ERP integrity rules: protect update paths and prevent over-allocation.
 * This is additive; previously applied migration files remain unchanged.
 */
function up(db) {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_erp_account_parent_org_insert
    BEFORE INSERT ON erp_accounts
    WHEN NEW.parent_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM erp_accounts p WHERE p.id=NEW.parent_id AND p.org_id=NEW.org_id
    )
    BEGIN SELECT RAISE(ABORT, 'ERP parent account must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_account_parent_org_update
    BEFORE UPDATE OF org_id,parent_id ON erp_accounts
    WHEN NEW.parent_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM erp_accounts p WHERE p.id=NEW.parent_id AND p.org_id=NEW.org_id
    )
    BEGIN SELECT RAISE(ABORT, 'ERP parent account must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_cash_org_update
    BEFORE UPDATE OF org_id,journal_id,cash_account_id,counterpart_account_id,partner_id,project_id ON erp_cash_documents
    WHEN NOT EXISTS (SELECT 1 FROM erp_journals j WHERE j.id=NEW.journal_id AND j.org_id=NEW.org_id)
      OR NOT EXISTS (SELECT 1 FROM erp_accounts a WHERE a.id=NEW.cash_account_id AND a.org_id=NEW.org_id)
      OR NOT EXISTS (SELECT 1 FROM erp_accounts a WHERE a.id=NEW.counterpart_account_id AND a.org_id=NEW.org_id)
      OR (NEW.partner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_partners p WHERE p.id=NEW.partner_id AND p.org_id=NEW.org_id))
      OR (NEW.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=NEW.project_id AND p.org_id=NEW.org_id))
    BEGIN SELECT RAISE(ABORT, 'ERP cash document references must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_trade_invoice_org_update
    BEFORE UPDATE OF org_id,partner_id,project_id,contract_id,journal_id ON erp_trade_invoices
    WHEN NOT EXISTS (SELECT 1 FROM erp_partners p WHERE p.id=NEW.partner_id AND p.org_id=NEW.org_id)
      OR (NEW.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=NEW.project_id AND p.org_id=NEW.org_id))
      OR (NEW.contract_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_contracts c WHERE c.id=NEW.contract_id AND c.org_id=NEW.org_id))
      OR (NEW.journal_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM erp_journals j WHERE j.id=NEW.journal_id AND j.org_id=NEW.org_id))
    BEGIN SELECT RAISE(ABORT, 'ERP invoice references must belong to the same organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_trade_invoice_line_org_update
    BEFORE UPDATE OF invoice_id,account_id ON erp_trade_invoice_lines
    WHEN NOT EXISTS (
      SELECT 1 FROM erp_trade_invoices i JOIN erp_accounts a ON a.org_id=i.org_id
      WHERE i.id=NEW.invoice_id AND a.id=NEW.account_id
    )
    BEGIN SELECT RAISE(ABORT, 'ERP invoice line account must belong to the invoice organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_payment_allocation_limit_insert
    BEFORE INSERT ON erp_trade_payment_allocations
    WHEN NOT EXISTS (
      SELECT 1 FROM erp_trade_payments p JOIN erp_trade_invoices i ON i.id=NEW.invoice_id
      WHERE p.id=NEW.payment_id AND p.org_id=i.org_id
        AND p.partner_id=i.partner_id AND p.currency=i.currency
        AND ((p.payment_type='receipt' AND i.invoice_type='sales') OR (p.payment_type='payment' AND i.invoice_type='purchase'))
        AND i.status='posted'
        AND COALESCE((SELECT SUM(x.amount) FROM erp_trade_payment_allocations x WHERE x.invoice_id=i.id),0)+NEW.amount<=i.subtotal+0.000001
        AND COALESCE((SELECT SUM(x.amount) FROM erp_trade_payment_allocations x WHERE x.payment_id=p.id),0)+NEW.amount<=p.amount+0.000001
    )
    BEGIN SELECT RAISE(ABORT, 'ERP payment allocation exceeds invoice or payment balance, or invoice is not posted'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_payment_allocation_limit_update
    BEFORE UPDATE OF payment_id,invoice_id,amount ON erp_trade_payment_allocations
    WHEN NOT EXISTS (
      SELECT 1 FROM erp_trade_payments p JOIN erp_trade_invoices i ON i.id=NEW.invoice_id
      WHERE p.id=NEW.payment_id AND p.org_id=i.org_id
        AND p.partner_id=i.partner_id AND p.currency=i.currency
        AND ((p.payment_type='receipt' AND i.invoice_type='sales') OR (p.payment_type='payment' AND i.invoice_type='purchase'))
        AND i.status='posted'
        AND COALESCE((SELECT SUM(x.amount) FROM erp_trade_payment_allocations x WHERE x.invoice_id=i.id AND x.id<>OLD.id),0)+NEW.amount<=i.subtotal+0.000001
        AND COALESCE((SELECT SUM(x.amount) FROM erp_trade_payment_allocations x WHERE x.payment_id=p.id AND x.id<>OLD.id),0)+NEW.amount<=p.amount+0.000001
    )
    BEGIN SELECT RAISE(ABORT, 'ERP payment allocation exceeds invoice or payment balance, or invoice is not posted'); END;
  `);
}
module.exports={name:'erp_accounting_integrity',up};
