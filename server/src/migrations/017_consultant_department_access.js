'use strict';

// Independent department grants for verified consulting firms.
// Firm membership is the tenant boundary; no buyer or contractor records are reused.
function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS consultant_department_entitlements (
      firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
      department_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','revoked')),
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (firm_id, department_key)
    );

    CREATE TABLE IF NOT EXISTS consultant_department_members (
      id TEXT PRIMARY KEY,
      firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
      department_key TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      member_role TEXT NOT NULL CHECK(member_role IN ('department_admin','operator','viewer')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','revoked')),
      invited_by TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      activated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE (firm_id, department_key, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_consultant_dept_members_user
      ON consultant_department_members(user_id, status, department_key);
    CREATE INDEX IF NOT EXISTS idx_consultant_dept_members_firm
      ON consultant_department_members(firm_id, department_key, status);
  `);
}
module.exports = { up };
