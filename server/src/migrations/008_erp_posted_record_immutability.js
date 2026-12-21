'use strict';

/**
 * Posted accounting records are immutable: corrections must use a reversal
 * or a new adjusting entry, never rewrite the historical source document.
 */
function up(db) {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_erp_posted_journal_immutable_update
    BEFORE UPDATE ON erp_journals
    WHEN OLD.status='posted'
    BEGIN SELECT RAISE(ABORT, 'Posted ERP journals are immutable; create a reversal entry'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_posted_journal_immutable_delete
    BEFORE DELETE ON erp_journals
    WHEN OLD.status='posted'
    BEGIN SELECT RAISE(ABORT, 'Posted ERP journals cannot be deleted; create a reversal entry'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_posted_journal_line_immutable_insert
    BEFORE INSERT ON erp_journal_lines
    WHEN EXISTS (SELECT 1 FROM erp_journals j WHERE j.id=NEW.journal_id AND j.status='posted')
    BEGIN SELECT RAISE(ABORT, 'Cannot add lines to a posted ERP journal'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_posted_journal_line_immutable_update
    BEFORE UPDATE ON erp_journal_lines
    WHEN EXISTS (SELECT 1 FROM erp_journals j WHERE j.id=OLD.journal_id AND j.status='posted')
      OR EXISTS (SELECT 1 FROM erp_journals j WHERE j.id=NEW.journal_id AND j.status='posted')
    BEGIN SELECT RAISE(ABORT, 'Cannot edit lines of a posted ERP journal'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_posted_journal_line_immutable_delete
    BEFORE DELETE ON erp_journal_lines
    WHEN EXISTS (SELECT 1 FROM erp_journals j WHERE j.id=OLD.journal_id AND j.status='posted')
    BEGIN SELECT RAISE(ABORT, 'Cannot delete lines of a posted ERP journal'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_posted_invoice_immutable_update
    BEFORE UPDATE ON erp_trade_invoices
    WHEN OLD.status='posted' AND (
      NEW.org_id IS NOT OLD.org_id OR NEW.invoice_type IS NOT OLD.invoice_type
      OR NEW.partner_id IS NOT OLD.partner_id OR NEW.project_id IS NOT OLD.project_id
      OR NEW.contract_id IS NOT OLD.contract_id OR NEW.currency IS NOT OLD.currency
      OR NEW.subtotal IS NOT OLD.subtotal OR NEW.journal_id IS NOT OLD.journal_id
      OR NEW.status IS NOT OLD.status
    )
    BEGIN SELECT RAISE(ABORT, 'Posted ERP invoices are immutable; create a credit note or reversal'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_posted_invoice_immutable_delete
    BEFORE DELETE ON erp_trade_invoices
    WHEN OLD.status='posted'
    BEGIN SELECT RAISE(ABORT, 'Posted ERP invoices cannot be deleted; create a credit note or reversal'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_posted_invoice_line_immutable_insert
    BEFORE INSERT ON erp_trade_invoice_lines
    WHEN EXISTS (SELECT 1 FROM erp_trade_invoices i WHERE i.id=NEW.invoice_id AND i.status='posted')
    BEGIN SELECT RAISE(ABORT, 'Cannot add lines to a posted ERP invoice'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_posted_invoice_line_immutable_update
    BEFORE UPDATE ON erp_trade_invoice_lines
    WHEN EXISTS (SELECT 1 FROM erp_trade_invoices i WHERE i.id=OLD.invoice_id AND i.status='posted')
      OR EXISTS (SELECT 1 FROM erp_trade_invoices i WHERE i.id=NEW.invoice_id AND i.status='posted')
    BEGIN SELECT RAISE(ABORT, 'Cannot edit lines of a posted ERP invoice'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_posted_invoice_line_immutable_delete
    BEFORE DELETE ON erp_trade_invoice_lines
    WHEN EXISTS (SELECT 1 FROM erp_trade_invoices i WHERE i.id=OLD.invoice_id AND i.status='posted')
    BEGIN SELECT RAISE(ABORT, 'Cannot delete lines of a posted ERP invoice'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_allocated_payment_immutable_delete
    BEFORE DELETE ON erp_trade_payments
    WHEN EXISTS (SELECT 1 FROM erp_trade_payment_allocations x WHERE x.payment_id=OLD.id)
    BEGIN SELECT RAISE(ABORT, 'Allocated ERP payments cannot be deleted; reverse the payment first'); END;
  `);
}
module.exports={name:'erp_posted_record_immutability',up};
