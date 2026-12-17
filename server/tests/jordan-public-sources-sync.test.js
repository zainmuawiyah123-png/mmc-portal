'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { dateISO, resolveNoticeRefresh, parseYarmouk, parseEHS, normalizeOpportunityStatus, SOURCES } = require('../src/lib/jordan-public-sources-sync');
const { isAllowedPublicDocumentUrl } = require('../src/lib/public-tender-documents');


test('EHS parses the current official 2026 RFP with verified deadline and official PDF link', () => {
  const html = '<table><tr><th>Tender No.</th><th>Tender Name</th><th>Tender Cost (JOD)</th><th>Bid Bond (JOD)</th><th>Last Purchase Date</th><th>Last Submitting Date</th><th>Download the tender file</th></tr>' +
    '<tr><td>RFP-EHS-PROC-17-2026</td><td>Dell EMC PowerScale Scale-Out NAS Solution Expansion for Hakeem MOH Main &amp; DR Datacenters</td><td>1,200.00</td><td>36,000.00</td><td>28-DEC-2026</td><td>10-JAN-2027</td><td><a href="https://ehs.com.jo/sites/default/files/2026-12/rfp-ehs-proc-17-2026.pdf">Download PDF</a></td></tr></table>';
  const source = SOURCES.find(item => item.key === 'ehs');
  assert.ok(source, 'EHS source must be registered');
  const rows = parseEHS(html, source, '2026-12-17');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tenderNumber, 'RFP-EHS-PROC-17-2026');
  assert.equal(rows[0].closingAt, '2027-01-10');
  assert.equal(rows[0].status, 'open');
  assert.match(rows[0].summary, /1,200.00/);
  assert.match(rows[0].summary, /36,000.00/);
  assert.equal(rows[0].documents.length, 1);
  assert.equal(isAllowedPublicDocumentUrl('ehs', rows[0].documents[0].url), true);
});

test('EHS date parser supports day-month-name-year format without guessing dates', () => {
  assert.equal(dateISO('28-DEC-2026'), '2026-12-28');
  assert.equal(dateISO('10-JAN-2027'), '2027-01-10');
  assert.equal(dateISO('31-FEB-2027'), null);
});

test('Jordan tender date parser rejects impossible calendar dates', () => {
  assert.equal(dateISO('31/02/2026'), null);
  assert.equal(dateISO('29/02/2025'), null);
  assert.equal(dateISO('29/02/2024'), '2024-02-29');
  assert.equal(dateISO('2026-12-30'), '2026-12-30');
  assert.equal(dateISO('30 Dec 2026'), '2026-12-30');
});

test('an incomplete refresh preserves prior open status, deadline, and public documents', () => {
  const result = resolveNoticeRefresh({ status: 'open', closing_at: '2026-12-30' },
    { status: 'closed', closingAt: null });
  assert.deepEqual(result, { status: 'open', closingAt: '2026-12-30', retireDocuments: false });
});

test('a verified expired deadline closes the notice and retires public links', () => {
  const result = resolveNoticeRefresh({ status: 'open', closing_at: '2026-12-30' },
    { status: 'closed', closingAt: '2026-12-10' });
  assert.deepEqual(result, { status: 'closed', closingAt: '2026-12-10', retireDocuments: true });
});

test('cancellation is preserved across later refreshes', () => {
  const result = resolveNoticeRefresh({ status: 'cancelled', closing_at: '2026-12-30' },
    { status: 'open', closingAt: '2027-01-10' });
  assert.deepEqual(result, { status: 'cancelled', closingAt: '2027-01-10', retireDocuments: true });
});

test('MoDEE may explicitly clear a missing deadline while other sources preserve prior verified data', () => {
  const modee = resolveNoticeRefresh({ status: 'open', closing_at: '2026-12-30' }, { status: 'open', closingAt: null }, false);
  assert.deepEqual(modee, { status: 'open', closingAt: null, retireDocuments: false });
  const other = resolveNoticeRefresh({ status: 'open', closing_at: '2026-12-30' }, { status: 'closed', closingAt: null }, true);
  assert.deepEqual(other, { status: 'open', closingAt: '2026-12-30', retireDocuments: false });
});

test('a new undated notice does not create a false open state', () => {
  const result = resolveNoticeRefresh(null, { status: 'closed', closingAt: null });
  assert.deepEqual(result, { status: 'closed', closingAt: null, retireDocuments: false });
});

test('Yarmouk imports official tender rows without a published closing date as undated', () => {
  const html = '<table><tr><th>رقم المناقصة</th><th>موضوع المناقصة</th><th>ثمن النسخة</th><th>آخر موعد للشراء</th><th>آخر موعد للتقديم</th><th>موعد الفتح</th></tr>' +
    '<tr><td>12/2026</td><td>توريد مواد مختبرية</td><td>25 دينار</td><td>10/12/2026</td><td></td><td>غير محدد</td></tr></table>';
  const rows = parseYarmouk(html, { key: 'yu', authority: 'جامعة اليرموك', url: 'https://tendering.yu.edu.jo/tendering/' }, '2026-12-16');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tenderNumber, '12/2026');
  assert.equal(rows[0].closingAt, null);
  assert.equal(rows[0].status, 'undated');
  assert.match(rows[0].summary, /غير منشور في الجدول/);
});

test('public tender status preserves undated notices without marking them open', () => {
  assert.equal(normalizeOpportunityStatus({ closingAt: null }, { archivedOnly: false }, '2026-12-16'), 'closed');
  assert.equal(normalizeOpportunityStatus({ closingAt: '2026-12-20' }, { archivedOnly: false }, '2026-12-16'), 'open');
  assert.equal(normalizeOpportunityStatus({ closingAt: '2026-12-10' }, { archivedOnly: false }, '2026-12-16'), 'closed');
  assert.equal(normalizeOpportunityStatus({ closingAt: null }, { archivedOnly: true }, '2026-12-16'), 'closed');
  assert.equal(normalizeOpportunityStatus({ status: 'cancelled', closingAt: null }, { archivedOnly: false }, '2026-12-16'), 'cancelled');
});

test('GAM is registered only through the dedicated live amman scheduler source', () => {
  assert.equal(SOURCES.some(source => source.key === 'gam'), false);
  assert.equal(SOURCES.some(source => source.key === 'amman'), false);
});
