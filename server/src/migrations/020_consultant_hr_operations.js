'use strict';

// HR master records and leave requests for consulting firms.
function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS consultant_hr_records (
      id TEXT PRIMARY KEY,
      firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      employee_code TEXT NOT NULL,
      job_title TEXT NOT NULL,
      specialty TEXT,
      start_date TEXT,
      employment_status TEXT NOT NULL DEFAULT 'active' CHECK(employment_status IN ('active','on_leave','suspended','ended')),
      notes TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(firm_id,user_id),
      UNIQUE(firm_id,employee_code)
    );
    CREATE INDEX IF NOT EXISTS idx_consultant_hr_records_firm
      ON consultant_hr_records(firm_id,employment_status,created_at DESC);
    CREATE TABLE IF NOT EXISTS consultant_hr_leave_requests (
      id TEXT PRIMARY KEY,
      firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      leave_type TEXT NOT NULL CHECK(leave_type IN ('annual','sick','unpaid','other')),
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
      review_note TEXT,
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      CHECK(end_date >= start_date)
    );
    CREATE INDEX IF NOT EXISTS idx_consultant_hr_leave_firm
      ON consultant_hr_leave_requests(firm_id,status,start_date);
  `);
}
module.exports = { up };
