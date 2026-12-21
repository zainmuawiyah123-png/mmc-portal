'use strict';

/**
 * Keep posted invoice/payment allocations valid when their parent records
 * are edited directly or by future API routes.
 */
function up(db) {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_erp_trade_payment_allocations_parent_update
    BEFORE UPDATE OF org_id,payment_type,partner_id,currency,amount,cash_account_id,journal_id
    ON erp_trade_payments
    WHEN NOT EXISTS (
      SELECT 1 FROM erp_accounts a
      WHERE a.id=NEW.cash_account_id AND a.org_id=NEW.org_id
    ) OR NOT EXISTS (
      SELECT 1 FROM erp_journals j
      WHERE j.id=NEW.journal_id AND j.org_id=NEW.org_id
    ) OR EXISTS (
      SELECT 1
      FROM erp_trade_payment_allocations x
      JOIN erp_trade_invoices i ON i.id=x.invoice_id
      WHERE x.payment_id=NEW.id
        AND (
          i.org_id<>NEW.org_id
          OR i.partner_id<>NEW.partner_id
          OR i.currency<>NEW.currency
          OR i.status<>'posted'
          OR (NEW.payment_type='receipt' AND i.invoice_type<>'sales')
          OR (NEW.payment_type='payment' AND i.invoice_type<>'purchase')
        )
    ) OR COALESCE((
      SELECT SUM(x.amount) FROM erp_trade_payment_allocations x
      WHERE x.payment_id=NEW.id
    ),0)>NEW.amount+0.000001
    BEGIN SELECT RAISE(ABORT, 'ERP payment update conflicts with existing allocations or organization'); END;

    CREATE TRIGGER IF NOT EXISTS trg_erp_trade_invoice_allocations_parent_update
    BEFORE UPDATE OF org_id,invoice_type,partner_id,currency,subtotal,status
    ON erp_trade_invoices
    WHEN EXISTS (
      SELECT 1
      FROM erp_trade_payment_allocations x
      JOIN erp_trade_payments p ON p.id=x.payment_id
      WHERE x.invoice_id=NEW.id
        AND (
          NEW.status<>'posted'
          OR p.org_id<>NEW.org_id
          OR p.partner_id<>NEW.partner_id
          OR p.currency<>NEW.currency
          OR (p.payment_type='receipt' AND NEW.invoice_type<>'sales')
          OR (p.payment_type='payment' AND NEW.invoice_type<>'purchase')
        )
    ) OR COALESCE((
      SELECT SUM(x.amount) FROM erp_trade_payment_allocations x
      WHERE x.invoice_id=NEW.id
    ),0)>NEW.subtotal+0.000001
    BEGIN SELECT RAISE(ABORT, 'ERP invoice update conflicts with existing payment allocations'); END;
  `);
}
module.exports={name:'erp_allocation_parent_integrity',up};
