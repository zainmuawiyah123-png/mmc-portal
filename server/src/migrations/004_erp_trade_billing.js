'use strict';
function up(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS erp_trade_invoices(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   invoice_number TEXT NOT NULL,invoice_type TEXT NOT NULL CHECK(invoice_type IN ('sales','purchase')),
   partner_id TEXT NOT NULL REFERENCES erp_partners(id) ON DELETE RESTRICT,
   project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
   contract_id TEXT REFERENCES erp_contracts(id) ON DELETE SET NULL,
   invoice_date TEXT NOT NULL,due_date TEXT,currency TEXT NOT NULL CHECK(length(currency)=3),
   subtotal REAL NOT NULL CHECK(subtotal>0),description TEXT,reference TEXT,
   status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted','void')),
   journal_id TEXT REFERENCES erp_journals(id) ON DELETE RESTRICT,
   created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(org_id,invoice_number)
  );
  CREATE INDEX IF NOT EXISTS idx_erp_trade_invoices_partner ON erp_trade_invoices(org_id,partner_id,invoice_date);
  CREATE INDEX IF NOT EXISTS idx_erp_trade_invoices_due ON erp_trade_invoices(org_id,status,due_date);
  CREATE TABLE IF NOT EXISTS erp_trade_invoice_lines(
   id TEXT PRIMARY KEY,invoice_id TEXT NOT NULL REFERENCES erp_trade_invoices(id) ON DELETE CASCADE,
   account_id TEXT NOT NULL REFERENCES erp_accounts(id) ON DELETE RESTRICT,
   description TEXT NOT NULL,quantity REAL NOT NULL CHECK(quantity>0),
   unit_price REAL NOT NULL CHECK(unit_price>=0),line_total REAL NOT NULL CHECK(line_total>0)
  );
  CREATE INDEX IF NOT EXISTS idx_erp_trade_invoice_lines_invoice ON erp_trade_invoice_lines(invoice_id);
  CREATE TABLE IF NOT EXISTS erp_trade_payments(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   payment_number TEXT NOT NULL,payment_type TEXT NOT NULL CHECK(payment_type IN ('receipt','payment')),
   partner_id TEXT NOT NULL REFERENCES erp_partners(id) ON DELETE RESTRICT,
   payment_date TEXT NOT NULL,currency TEXT NOT NULL CHECK(length(currency)=3),
   amount REAL NOT NULL CHECK(amount>0),cash_account_id TEXT NOT NULL REFERENCES erp_accounts(id) ON DELETE RESTRICT,
   journal_id TEXT NOT NULL REFERENCES erp_journals(id) ON DELETE RESTRICT,
   reference TEXT,description TEXT,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),UNIQUE(org_id,payment_number)
  );
  CREATE TABLE IF NOT EXISTS erp_trade_payment_allocations(
   id TEXT PRIMARY KEY,payment_id TEXT NOT NULL REFERENCES erp_trade_payments(id) ON DELETE CASCADE,
   invoice_id TEXT NOT NULL REFERENCES erp_trade_invoices(id) ON DELETE RESTRICT,
   amount REAL NOT NULL CHECK(amount>0),UNIQUE(payment_id,invoice_id)
  );
  CREATE INDEX IF NOT EXISTS idx_erp_trade_payments_partner ON erp_trade_payments(org_id,partner_id,payment_date);
 `);
}
module.exports={name:'erp_trade_billing',up};
