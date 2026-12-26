'use strict';
function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mmc_ai_demo_trials (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      started_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','expired')),
      created_at INTEGER NOT NULL DEFAULT(unixepoch()),
      CHECK(expires_at > started_at)
    );
    CREATE INDEX IF NOT EXISTS idx_mmc_ai_demo_trials_expiry
      ON mmc_ai_demo_trials(status, expires_at);
    CREATE TABLE IF NOT EXISTS mmc_ai_demo_events (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      email TEXT NOT NULL,
      event_type TEXT NOT NULL CHECK(event_type IN ('started','blocked_expired','blocked_unverified')),
      ip_hash TEXT,
      created_at INTEGER NOT NULL DEFAULT(unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_mmc_ai_demo_events_email
      ON mmc_ai_demo_events(email, created_at);
  `);
}
module.exports = { name: 'mmc_ai_demo_trial', up };
