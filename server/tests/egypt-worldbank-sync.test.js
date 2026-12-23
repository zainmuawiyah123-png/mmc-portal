'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const TEST_TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-egypt-wb-suite-'));
process.env.NODE_ENV = 'test';
process.env.DB_PATH = path.join(TEST_TEMP, 'test.db');
process.env.UPLOAD_DIR = path.join(TEST_TEMP, 'uploads');
process.env.BACKUP_DIR = path.join(TEST_TEMP, 'backups');
process.env.JWT_SECRET = 'egypt-worldbank-test-secret';
fs.mkdirSync(process.env.UPLOAD_DIR, { recursive: true });
fs.mkdirSync(process.env.BACKUP_DIR, { recursive: true });
const {
  SOURCE_KEY, isEgyptWorldBankNotice, normalizeEgyptWorldBankNotice, fetchEgyptWorldBankNotices,
  persistEgyptWorldBankRows, syncEgyptWorldBank
} = require('../src/lib/egypt-worldbank-sync');

const notice = (overrides = {}) => ({
  id: 'OP-1', bid_description: 'Construction of public wastewater treatment units',
  notice_type: 'Invitation for Bids', noticedate: '20-Dec-2026',
  submission_deadline_date: '2027-01-04T00:00:00Z', project_ctry_name: 'Egypt',
  project_name: 'Greater Cairo Project', bid_reference_no: 'EG-EEAA-522621-GO-RFB',
  procurement_group: 'Goods', procurement_method_name: 'Request for Bids',
  contact_organization: 'Egyptian Environmental Affairs Agency', ...overrides
});

test('enforces Egypt country isolation even when the API returns mixed-country records', async () => {
  assert.equal(isEgyptWorldBankNotice(notice()), true);
  assert.equal(isEgyptWorldBankNotice(notice({ project_ctry_name: 'Kenya' })), false);
  assert.equal(isEgyptWorldBankNotice(notice({ project_ctry_code: 'KE', project_ctry_name: 'Egypt' })), false);
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({
    total: 1470,
    procnotices: [
      notice(),
      notice({ id: 'NOT-EG', project_ctry_name: 'Kenya' }),
      notice({ id: 'NOT-EG-2', project_ctry_code: 'KE', project_ctry_name: 'Egypt' })
    ]
  }) });
  const result = await fetchEgyptWorldBankNotices({ fetchImpl, rows: 10, pages: 1, today: '2026-12-23' });
  assert.equal(result.total, 1470, 'raw API total remains separately identifiable');
  assert.equal(result.countryMatched, 1);
  assert.equal(result.countryRejected, 2);
  assert.deepEqual(result.rows.map(row => row.externalId), ['OP-1']);
});

test('normalizes Egyptian procurement notices and classifies open, closed, cancelled, and draft/unverified records', () => {
  const row = normalizeEgyptWorldBankNotice(notice(), '2026-12-23');
  assert.equal(row.country, 'EG');
  assert.equal(row.externalId, 'OP-1');
  assert.equal(row.closingAt, '2027-01-04');
  assert.equal(row.status, 'open');
  assert.match(row.sourceUrl, /procurement-detail/);
  assert.equal(normalizeEgyptWorldBankNotice(notice({ project_ctry_name: 'Kenya' }), '2026-12-23'), null);
  assert.equal(normalizeEgyptWorldBankNotice(notice({ notice_type: 'Contract Award' }), '2026-12-23').status, 'closed');
  assert.equal(normalizeEgyptWorldBankNotice(notice({ submission_deadline_date: '2026-12-22' }), '2026-12-23').status, 'closed');
  assert.equal(normalizeEgyptWorldBankNotice(notice({ submission_deadline_date: '' }), '2026-12-23').status, 'draft');
  assert.equal(normalizeEgyptWorldBankNotice(notice({ notice_status: 'Cancelled' }), '2026-12-23').status, 'cancelled');
  assert.equal(normalizeEgyptWorldBankNotice(notice({ notice_status: 'Draft' }), '2026-12-23').status, 'draft');
  assert.equal(normalizeEgyptWorldBankNotice(notice({ notice_type: 'General Procurement Notice', bid_description: '', notice_text_plain: 'Egypt project general procurement notice' }), '2026-12-23').status, 'draft');
  assert.equal(normalizeEgyptWorldBankNotice(notice({ notice_type: 'General Procurement Notice', bid_description: '', notice_text_plain: 'Egypt project general procurement notice' }), '2026-12-23').title, 'Egypt project general procurement notice');
});

test('fetches offset pages, deduplicates IDs, and retains historical Egypt notices with correct statuses', async () => {
  const calls = [];
  const fetchImpl = async url => {
    const offset = Number(new URL(url).searchParams.get('os'));
    calls.push(offset);
    const rows = offset === 0
      ? [notice(), notice({ id: 'OP-2', notice_type: 'Contract Award' })]
      : [notice(), notice({ id: 'OP-3', submission_deadline_date: '2026-12-22' }), notice({ id: 'OP-4', submission_deadline_date: '2027-02-01' })];
    return { ok: true, status: 200, json: async () => ({ total: 4, procnotices: rows }) };
  };
  const result = await fetchEgyptWorldBankNotices({ fetchImpl, rows: 2, pages: 2, today: '2026-12-23' });
  assert.deepEqual(calls, [0, 2]);
  assert.equal(result.total, 4);
  assert.equal(result.fetched, 5);
  assert.equal(result.unique, 4);
  assert.deepEqual(result.rows.map(row => row.externalId), ['OP-1', 'OP-2', 'OP-3', 'OP-4']);
  assert.deepEqual(result.rows.map(row => row.status), ['open', 'closed', 'closed', 'open']);
});

function makeDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE tender_opportunities (
      id TEXT PRIMARY KEY, source_key TEXT NOT NULL, external_id TEXT NOT NULL,
      title TEXT NOT NULL, authority TEXT, country TEXT NOT NULL DEFAULT 'JO',
      sector TEXT, tender_number TEXT, summary TEXT, published_at TEXT,
      closing_at TEXT, source_url TEXT NOT NULL, application_url TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed','cancelled','draft')), language TEXT NOT NULL DEFAULT 'ar',
      imported_at INTEGER DEFAULT (unixepoch()), updated_at INTEGER DEFAULT (unixepoch()),
      UNIQUE(source_key, external_id)
    );
  `);
  return db;
}

test('persists Egypt notices under an isolated source key without duplicates', () => {
  const db = makeDb();
  const row = normalizeEgyptWorldBankNotice(notice(), '2026-12-23');
  try {
    const draftRow = normalizeEgyptWorldBankNotice(notice({ id: 'OP-DRAFT', notice_type: 'Request for Expression of Interest', submission_deadline_date: '' }), '2026-12-23');
    const first = persistEgyptWorldBankRows([row, draftRow], db);
    const second = persistEgyptWorldBankRows([row, draftRow], db);
    const saved = db.prepare('SELECT * FROM tender_opportunities ORDER BY external_id').all();
    assert.equal(first.added, 2);
    assert.equal(second.updated, 2);
    assert.equal(saved.length, 2);
    assert.equal(saved[0].source_key, SOURCE_KEY);
    assert.equal(saved[0].country, 'EG');
    assert.equal(saved[0].external_id, 'OP-1');
    assert.equal(saved[1].external_id, 'OP-DRAFT');
    assert.equal(saved[1].status, 'draft');
  } finally { db.close(); }
});

test('syncEgyptWorldBank fetches and persists Egypt-only notices through the real schema', async () => {
  const { migrate } = require('../src/migrate');
  const { getDB, closeDB } = require('../src/db');
  migrate(process.env.DB_PATH);
  try {
    const fetchImpl = async url => {
      const offset = Number(new URL(url).searchParams.get('os'));
      const rows = offset === 0 ? [notice(), notice({ id: 'OP-DRAFT', notice_type: 'Request for Expression of Interest', submission_deadline_date: '' })] : [];
      return { ok: true, status: 200, json: async () => ({ total: 2, procnotices: rows }) };
    };
    const first = await syncEgyptWorldBank({ fetchImpl, rows: 10, pages: 2, today: '2026-12-23' });
    const second = await syncEgyptWorldBank({ fetchImpl, rows: 10, pages: 2, today: '2026-12-23' });
    const saved = getDB().prepare("SELECT * FROM tender_opportunities WHERE source_key=?").all(SOURCE_KEY);
    assert.equal(first.added, 2);
    assert.equal(second.updated, 2);
    assert.equal(saved.length, 2);
    assert.equal(saved[0].country, 'EG');
    assert.equal(saved.find(row => row.external_id === 'OP-1').status, 'open');
    assert.equal(saved.find(row => row.external_id === 'OP-DRAFT').status, 'draft');
  } finally {
    closeDB();
    fs.rmSync(TEST_TEMP, { recursive: true, force: true });
  }
});
