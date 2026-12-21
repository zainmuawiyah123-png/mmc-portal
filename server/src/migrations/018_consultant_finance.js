'use strict';

// Internal finance records for consulting firms. These are accounting records,
// not payment collection or gateway settlement.
function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS consultant_finance_orders (
      id TEXT PRIMARY KEY,
      firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
      contract_id TEXT NOT NULL REFERENCES consulting_contracts(id) ON DELETE RESTRICT,
      order_number TEXT NOT NULL,
      description TEXT NOT NULL,
      currency TEXT NOT NULL CHECK(currency IN ('USD','JOD','SAR','AED')),
      amount REAL NOT NULL CHECK(amount > 0),
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','cancelled')),
      created_by TEXT NOT NULL REFERENCES users(id),
      approved_by TEXT REFERENCES users(id),
      approved_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(firm_id, order_number)
    );
    CREATE INDEX IF NOT EXISTS idx_consultant_finance_orders_firm
      ON consultant_finance_orders(firm_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS consultant_finance_invoices (
      id TEXT PRIMARY KEY,
      firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
      contract_id TEXT NOT NULL REFERENCES consulting_contracts(id) ON DELETE RESTRICT,
      order_id TEXT REFERENCES consultant_finance_orders(id) ON DELETE RESTRICT,
      invoice_number TEXT NOT NULL,
      invoice_date TEXT NOT NULL,
      due_date TEXT,
      currency TEXT NOT NULL CHECK(currency IN ('USD','JOD','SAR','AED')),
      amount REAL NOT NULL CHECK(amount > 0),
      status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','approved','rejected','partially_paid','paid')),
      notes TEXT,
      review_note TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(firm_id, invoice_number)
    );
    CREATE INDEX IF NOT EXISTS idx_consultant_finance_invoices_firm
      ON consultant_finance_invoices(firm_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_consultant_finance_invoices_order
      ON consultant_finance_invoices(order_id, status);

    CREATE TABLE IF NOT EXISTS consultant_finance_payments (
      id TEXT PRIMARY KEY,
      firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
      invoice_id TEXT NOT NULL REFERENCES consultant_finance_invoices(id) ON DELETE RESTRICT,
      payment_reference TEXT NOT NULL,
      payment_date TEXT NOT NULL,
      currency TEXT NOT NULL CHECK(currency IN ('USD','JOD','SAR','AED')),
      amount REAL NOT NULL CHECK(amount > 0),
      method TEXT NOT NULL CHECK(method IN ('bank_transfer','cash','cheque','other')),
      notes TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(firm_id, payment_reference)
    );
    CREATE INDEX IF NOT EXISTS idx_consultant_finance_payments_invoice
      ON consultant_finance_payments(invoice_id, payment_date, created_at);
  `);
}
module.exports = { up };
