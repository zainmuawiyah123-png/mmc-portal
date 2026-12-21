'use strict';

// Real design deliverable register for verified consulting firms.
// Each record belongs to a contract and is tenant-scoped by firm_id.
function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS consultant_design_deliverables (
      id TEXT PRIMARY KEY,
      firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
      contract_id TEXT NOT NULL REFERENCES consulting_contracts(id) ON DELETE RESTRICT,
      title TEXT NOT NULL,
      deliverable_type TEXT NOT NULL CHECK(deliverable_type IN ('drawing','calculation','specification','model','report','other')),
      description TEXT NOT NULL,
      revision TEXT NOT NULL DEFAULT 'A',
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','in_progress','submitted','revision_required','approved')),
      created_by TEXT NOT NULL REFERENCES users(id),
      reviewed_by TEXT REFERENCES users(id),
      review_note TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_consultant_design_deliverables_firm
      ON consultant_design_deliverables(firm_id, contract_id, created_at DESC);
  `);
}
module.exports = { up };
