'use strict';
function up(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS consulting_firm_purchase_orders(
   id TEXT PRIMARY KEY,firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
   contract_id TEXT REFERENCES consulting_contracts(id) ON DELETE SET NULL,
   reference TEXT NOT NULL,description TEXT NOT NULL,currency TEXT NOT NULL CHECK(length(currency)=3),
   amount REAL NOT NULL CHECK(amount>0),status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','issued','closed','cancelled')),
   created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(firm_id,reference)
  );
  CREATE INDEX IF NOT EXISTS idx_consulting_po_firm ON consulting_firm_purchase_orders(firm_id,created_at);
  CREATE TABLE IF NOT EXISTS consulting_firm_invoices(
   id TEXT PRIMARY KEY,firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
   contract_id TEXT REFERENCES consulting_contracts(id) ON DELETE SET NULL,
   purchase_order_id TEXT REFERENCES consulting_firm_purchase_orders(id) ON DELETE SET NULL,
   reference TEXT NOT NULL,description TEXT NOT NULL,currency TEXT NOT NULL CHECK(length(currency)=3),
   amount REAL NOT NULL CHECK(amount>0),status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','under_review','approved','rejected','partially_paid','paid','cancelled')),
   invoice_date TEXT,submitted_by TEXT REFERENCES users(id) ON DELETE SET NULL,reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,review_note TEXT,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),UNIQUE(firm_id,reference)
  );
  CREATE INDEX IF NOT EXISTS idx_consulting_invoice_firm ON consulting_firm_invoices(firm_id,created_at);
  CREATE TABLE IF NOT EXISTS consulting_firm_payments(
   id TEXT PRIMARY KEY,firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
   invoice_id TEXT NOT NULL REFERENCES consulting_firm_invoices(id) ON DELETE RESTRICT,
   reference TEXT NOT NULL,currency TEXT NOT NULL CHECK(length(currency)=3),amount REAL NOT NULL CHECK(amount>0),
   payment_date TEXT NOT NULL,method TEXT NOT NULL,notes TEXT,recorded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),UNIQUE(firm_id,reference)
  );
  CREATE INDEX IF NOT EXISTS idx_consulting_payment_invoice ON consulting_firm_payments(firm_id,invoice_id,created_at);
 `);
}
module.exports={name:'consulting_firm_finance',up};
