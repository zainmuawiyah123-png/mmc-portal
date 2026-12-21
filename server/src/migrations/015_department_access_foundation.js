'use strict';

/**
 * Department-scoped ERP access foundation.
 *
 * Additive only: preserves existing users, memberships, subscriptions and ERP records.
 * No legacy role is automatically promoted into a department membership.
 * Department entitlements are compatibility records for the included ERP modules,
 * not separately billed products. Runtime access is granted by an active department
 * membership assigned by the tenant manager; this migration does not alter legacy routes.
 */
function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS buyer_department_entitlements (
      org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      department_key TEXT NOT NULL CHECK(department_key IN ('requesting','procurement','finance','hr')),
      status TEXT NOT NULL DEFAULT 'inactive' CHECK(status IN ('inactive','pending','active','suspended','cancelled')),
      entitlement_ref TEXT,
      activated_at INTEGER,
      expires_at INTEGER,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY(org_id, department_key)
    );

    CREATE TABLE IF NOT EXISTS buyer_department_members (
      org_id TEXT NOT NULL,
      department_key TEXT NOT NULL CHECK(department_key IN ('requesting','procurement','finance','hr')),
      user_id TEXT NOT NULL,
      member_role TEXT NOT NULL CHECK(member_role IN ('department_admin','operator','viewer')),
      status TEXT NOT NULL DEFAULT 'invited' CHECK(status IN ('invited','active','suspended','revoked')),
      invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      activated_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY(org_id, department_key, user_id),
      FOREIGN KEY(org_id, user_id) REFERENCES org_members(org_id, user_id) ON DELETE CASCADE,
      FOREIGN KEY(org_id, department_key) REFERENCES buyer_department_entitlements(org_id, department_key) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_buyer_department_members_user
      ON buyer_department_members(user_id, status, department_key);

    CREATE TABLE IF NOT EXISTS contractor_department_entitlements (
      company_id TEXT NOT NULL REFERENCES contractor_companies(id) ON DELETE CASCADE,
      department_key TEXT NOT NULL CHECK(department_key IN ('tendering','accounting_inventory','hr','projects')),
      status TEXT NOT NULL DEFAULT 'inactive' CHECK(status IN ('inactive','pending','active','suspended','cancelled')),
      entitlement_ref TEXT,
      activated_at INTEGER,
      expires_at INTEGER,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY(company_id, department_key)
    );

    CREATE TABLE IF NOT EXISTS contractor_department_members (
      company_id TEXT NOT NULL,
      department_key TEXT NOT NULL CHECK(department_key IN ('tendering','accounting_inventory','hr','projects')),
      user_id TEXT NOT NULL,
      member_role TEXT NOT NULL CHECK(member_role IN ('department_admin','operator','viewer')),
      status TEXT NOT NULL DEFAULT 'invited' CHECK(status IN ('invited','active','suspended','revoked')),
      invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      activated_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY(company_id, department_key, user_id),
      FOREIGN KEY(company_id, user_id) REFERENCES contractor_company_members(company_id, user_id) ON DELETE CASCADE,
      FOREIGN KEY(company_id, department_key) REFERENCES contractor_department_entitlements(company_id, department_key) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_contractor_department_members_user
      ON contractor_department_members(user_id, status, department_key);
  `);
}
module.exports = { name: 'department_access_foundation', up };
