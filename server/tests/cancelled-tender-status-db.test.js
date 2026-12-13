'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-cancelled-upsert-'));
process.env.NODE_ENV = 'test';
process.env.DB_PATH = path.join(tmp, 'test.sqlite');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.BACKUP_DIR = path.join(tmp, 'backups');
process.env.JWT_SECRET = 'isolated-test-secret';
const { getDB, closeDB } = require('../src/db');

test('APC live upsert updates an existing cancelled tender without reopening it', async () => {
  const db = getDB();
  db.exec(`
    CREATE TABLE tender_opportunities (
      id TEXT PRIMARY KEY,
      source_key TEXT NOT NULL,
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      authority TEXT,
      country TEXT,
      sector TEXT,
      tender_number TEXT,
      summary TEXT,
      published_at TEXT,
      closing_at TEXT,
      source_url TEXT,
      application_url TEXT,
      status TEXT NOT NULL,
      language TEXT,
      details_json TEXT,
      updated_at INTEGER,
      UNIQUE(source_key, external_id)
    );
    CREATE TABLE tender_opportunity_public_documents (
      id TEXT PRIMARY KEY,
      opportunity_id TEXT NOT NULL,
      label TEXT NOT NULL,
      document_url TEXT NOT NULL,
      availability TEXT,
      UNIQUE(opportunity_id, document_url)
    );
  `);
  db.prepare(`
    INSERT INTO tender_opportunities
      (id,source_key,external_id,title,country,status,language)
    VALUES ('existing-apc-1','apc','2310','Old tender title','JO','cancelled','en')
  `).run();

  const html = '<a href="https://arabpotash.com/En/TendersDetails?PID=2310">IFB NO. 202612310/NA - Updated official tender title Purchase Date: 01/12/2026 Closing date: 31/12/2099 Copy Price: JOD 100 Bid Bond Value: JOD 1,000 Vendor Qualifications: Contractors Remarks: Updated listing Read More</a>';
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => html
  });
  try {
    const { syncAPC } = require('../src/lib/apc-sync');
    const result = await syncAPC();
    assert.equal(result.added, 0);
    assert.equal(result.updated, 1);
    const row = db.prepare(
      "SELECT id,title,status FROM tender_opportunities WHERE source_key='apc' AND external_id='2310'"
    ).get();
    assert.equal(row.id, 'existing-apc-1', 'upsert must retain the existing primary key');
    assert.match(row.title, /Updated official tender title/);
    assert.equal(row.status, 'cancelled', 'a live refresh must not reopen a cancelled tender');
  } finally {
    global.fetch = originalFetch;
  }
});

test.after(() => {
  closeDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});
