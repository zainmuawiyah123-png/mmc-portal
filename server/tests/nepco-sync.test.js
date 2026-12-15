'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseNEPCODetails, safeNepcoUrl } = require('../src/lib/nepco-sync');

test('NEPCO detail parser extracts official public attachments and commercial fields', () => {
  const html = '<html><h2>Supply of power transformers</h2><p>Closing Date 2099-12-30</p>' +
    '<p>Non-refundable fee: 25 JOD</p><p>Tender security: 500 JOD</p>' +
    '<h3>Attachments</h3><a href="/uploads/tender-88.pdf">Tender document PDF</a>' +
    '<a href="https://example.com/private.pdf">external copy</a></html>';
  const result = parseNEPCODetails(html, 'https://www.nepco.com.jo/en/TenderPage.aspx?id=88');
  assert.equal(result.title, 'Supply of power transformers');
  assert.equal(result.closingAt, '2099-12-30');
  assert.equal(result.documentFeeJod, 25);
  assert.equal(result.tenderSecurityJod, 500);
  assert.equal(result.documents.length, 1);
  assert.equal(result.documents[0].url, 'https://www.nepco.com.jo/uploads/tender-88.pdf');
  assert.equal(result.hasPublicAttachment, true);
});

test('NEPCO detail parser does not treat a purchase deadline as the submission deadline', () => {
  const html = '<p>Last date for purchase: 2099-12-20</p><p>Submission deadline: 2099-12-30</p>';
  const result = parseNEPCODetails(html, 'https://www.nepco.com.jo/en/TenderPage.aspx?id=89');
  assert.equal(result.closingAt, '2099-12-30');
});

test('NEPCO attachment URL validation rejects non-official hosts', () => {
  assert.equal(safeNepcoUrl('https://example.com/file.pdf'), null);
});

test('NEPCO detail parser accepts a named-month submission deadline', () => {
  const html = '<p>Last date for submission: 30 December 2099</p>';
  const result = parseNEPCODetails(html, 'https://www.nepco.com.jo/en/TenderPage.aspx?id=90');
  assert.equal(result.closingAt, '2099-12-30');
});

test('NEPCO listing parser preserves verified closing dates and marks expired notices closed', () => {
  const { parseNEPCORows } = require('../src/lib/nepco-sync');
  const card = (i, no, title, close) => `
    <div class="col-lg-6 tender-hover">
      <span id="ContentPlaceHolder1_tenders_tenderNo_${i}">${no}</span>
      <span id="ContentPlaceHolder1_tenders_tenderDesc_${i}">${title}</span>
      <span id="ContentPlaceHolder1_tenders_closeDate_${i}">${close}</span>
      <span id="ContentPlaceHolder1_tenders_copyPrice_${i}">75 JOD</span>
      <a href="/en/TenderPage.aspx?q=${i}">Details</a>
    </div>`;
  const html = card(1, '90/2026', 'Active transformer maintenance', '2099-12-30') +
    card(2, '12/2026', 'Old closed notice', '2026-09-01');
  const rows = parseNEPCORows(html, '2026-12-15');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].status, 'open');
  assert.equal(rows[0].closingAt, '2099-12-30');
  assert.equal(rows[1].status, 'closed');
  assert.equal(rows[1].closingAt, '2026-09-01');
});

test('NEPCO closed notices do not trigger detail-page fetches', async () => {
  const { syncNEPCO } = require('../src/lib/nepco-sync');
  let db;
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nepco-test-'));
  process.env.NODE_ENV = 'test';
  process.env.DB_PATH = path.join(dir, 'test.sqlite');
  process.env.UPLOAD_DIR = path.join(dir, 'uploads');
  process.env.BACKUP_DIR = path.join(dir, 'backups');
  try {
    db = require('../src/migrate').migrate(process.env.DB_PATH);
    const today = '2026-12-15';
    const listing = '<div class="col-lg-6 tender-hover">' +
      '<span id="ContentPlaceHolder1_tenders_tenderNo_1">OLD/2026</span>' +
      '<span id="ContentPlaceHolder1_tenders_tenderDesc_1">Expired transformer tender</span>' +
      '<span id="ContentPlaceHolder1_tenders_closeDate_1">2026-09-01</span>' +
      '<span id="ContentPlaceHolder1_tenders_copyPrice_1">10 JD</span>' +
      '<a href="/en/TenderPage.aspx?id=old">Details</a></div>';
    const calls = [];
    await syncNEPCO({ db, fetchHtml: async url => { calls.push(url); return listing; } });
    assert.equal(calls.length, 1);
    assert.equal(calls[0], 'https://www.nepco.com.jo/en/Tenders.aspx');
    const row = db.prepare("SELECT status FROM tender_opportunities WHERE source_key='nepco'").get();
    assert.equal(row.status, 'closed');
  } finally {
    if (db) db.close();
    fs.rmSync(dir, { recursive: true, force: true });
    delete process.env.DB_PATH;
  }
});

test('NEPCO date parser validates numeric and named-month formats without rollover', () => {
  const { parseNEPCODate } = require('../src/lib/nepco-sync');
  assert.equal(parseNEPCODate('30/12/2099'), '2099-12-30');
  assert.equal(parseNEPCODate('30 December 2099'), '2099-12-30');
  assert.equal(parseNEPCODate('2099-02-30'), null);
});
test('NEPCO detail parser accepts extensionless official links only when labeled as downloads', () => {
  const html = '<a href="/downloadTender?id=77">Download tender documents</a>' +
    '<a href="/account/profile">My account</a>';
  const result = parseNEPCODetails(html, 'https://www.nepco.com.jo/en/TenderPage.aspx?id=77');
  assert.equal(result.documents.length, 1);
  assert.equal(result.documents[0].url, 'https://www.nepco.com.jo/downloadTender?id=77');
});

test('NEPCO sync stores current notice details and only its official public document links', async () => {
  const { syncNEPCO } = require('../src/lib/nepco-sync');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nepco-live-sync-test-'));
  let db;
  try {
    db = require('../src/migrate').migrate(path.join(dir, 'portal.sqlite'));
    const listing = '<div class="col-lg-6 tender-hover">' +
      '<span id="ContentPlaceHolder1_tenders_tenderNo_1">LIVE/2099</span>' +
      '<span id="ContentPlaceHolder1_tenders_tenderDesc_1">Supply of electrical transformers</span>' +
      '<span id="ContentPlaceHolder1_tenders_closeDate_1">2099-12-30</span>' +
      '<span id="ContentPlaceHolder1_tenders_copyPrice_1">25 JD</span>' +
      '<a href="/en/TenderPage.aspx?id=live">Details</a></div>';
    const detail = '<h2>Supply of electrical transformers</h2>' +
      '<p>Submission deadline: 2099-12-30</p>' +
      '<p>Non-refundable fee: 25 JOD</p><p>Tender security: 500 JOD</p>' +
      '<a href="/files/live-tender.pdf">Download tender document</a>' +
      '<a href="https://outside.example/private.pdf">Private file</a>';
    const result = await syncNEPCO({
      db,
      fetchHtml: async url => url.endsWith('/Tenders.aspx') ? listing : detail
    });
    assert.equal(result.received, 1);
    assert.equal(result.added, 1);
    assert.equal(result.detailsReceived, 1);
    assert.equal(result.documentsAdded, 1);
    const row = db.prepare("SELECT status,closing_at,details_json FROM tender_opportunities WHERE source_key='nepco'").get();
    assert.equal(row.status, 'open');
    assert.equal(row.closing_at, '2099-12-30');
    const details = JSON.parse(row.details_json);
    assert.equal(details.documentFeeJod, 25);
    assert.equal(details.tenderSecurityJod, 500);
    const doc = db.prepare('SELECT document_url,availability FROM tender_opportunity_public_documents WHERE opportunity_id=(SELECT id FROM tender_opportunities WHERE source_key=?)').get('nepco');
    assert.equal(doc.document_url, 'https://www.nepco.com.jo/files/live-tender.pdf');
    assert.equal(doc.availability, 'public-source-link');
  } finally {
    if (db) db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
