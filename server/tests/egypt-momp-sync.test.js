'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-egypt-momp-'));
process.env.NODE_ENV = 'test';
process.env.DB_PATH = path.join(TMP, 'test.db');
process.env.UPLOAD_DIR = path.join(TMP, 'uploads');
process.env.BACKUP_DIR = path.join(TMP, 'backups');
process.env.JWT_SECRET = 'egypt-momp-test-secret-not-production';
const { migrate } = require('../src/migrate');
const { getDB, closeDB } = require('../src/db');
migrate(process.env.DB_PATH);
const { normalizeMompRows, persistMompRows } = require('../src/lib/egypt-momp-sync');

const sample = (overrides = {}) => ({
  country: 'EG',
  externalId: 'MOMP-TEST-001',
  tenderNumber: '67/2026/2027',
  title: 'توريد معدات صناعية',
  authority: 'وزارة الإنتاج الحربي المصرية',
  sourceUrl: 'https://mpcis.momp.gov.eg/Tenders/Details/123',
  publishedAt: '2026-11-20',
  closingAt: '2026-12-09',
  language: 'ar',
  documents: [{
    label: 'كراسة الشروط',
    url: 'https://mpcis.momp.gov.eg/files/conditions.pdf'
  }],
  ...overrides
});

test('MOMP normalizer requires Egypt country, stable identity and official tender/document URLs', () => {
  assert.equal(normalizeMompRows([sample()]).length, 1);
  assert.throws(() => normalizeMompRows([sample({ country: 'JO' })]), /country=EG/);
  assert.throws(() => normalizeMompRows([sample({ sourceUrl: 'https://evil.example/tender' })]), /non-official/);
  assert.throws(() => normalizeMompRows([sample({ documents: [{ url: 'https://evil.example/file.pdf' }] })]), /document URL/);
});

test('MOMP persistence inserts tender and public document, then updates without duplicating either', () => {
  const db = getDB();
  const first = persistMompRows([sample()], db);
  const tender = db.prepare("SELECT * FROM tender_opportunities WHERE source_key='egypt-momp' AND external_id='MOMP-TEST-001'").get();
  const docCount = db.prepare('SELECT COUNT(*) AS n FROM tender_opportunity_public_documents WHERE opportunity_id=?').get(tender.id).n;
  assert.equal(first.added, 1);
  assert.equal(first.documentsFound, 1);
  assert.equal(tender.country, 'EG');
  assert.equal(docCount, 1);
  db.prepare("UPDATE tender_opportunities SET status='closed' WHERE id=?").run(tender.id);
  const second = persistMompRows([sample({ title: 'توريد معدات صناعية - تحديث' })], db);
  const updated = db.prepare('SELECT * FROM tender_opportunities WHERE id=?').get(tender.id);
  assert.equal(second.updated, 1);
  assert.equal(updated.title, 'توريد معدات صناعية - تحديث');
  assert.equal(updated.status, 'closed');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tender_opportunity_public_documents WHERE opportunity_id=?').get(tender.id).n, 1);
});

test('MOMP importer refuses an empty result set before writing', () => {
  assert.throws(() => persistMompRows([], getDB()), /no verified tender rows/);
});

test('MOMP source-key collision with a non-Egypt record is rejected', () => {
  const db = getDB();
  db.prepare(\`INSERT INTO tender_opportunities
    (id,source_key,external_id,title,country,source_url,status,language)
    VALUES ('foreign-momp-test','egypt-momp','MOMP-COLLISION','Foreign record','JO',
    'https://example.org','open','en')\`).run();
  assert.throws(() => persistMompRows([sample({ externalId: 'MOMP-COLLISION' })], db), /non-Egypt record/);
  assert.equal(db.prepare("SELECT country FROM tender_opportunities WHERE id='foreign-momp-test'").get().country, 'JO');
});

test('MOMP test database closes cleanly', () => {
  closeDB();
});
