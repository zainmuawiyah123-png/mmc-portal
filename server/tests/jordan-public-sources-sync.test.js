'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { dateISO, resolveNoticeRefresh, parseYarmouk, parseEHS, parseJONEPS, normalizeOpportunityStatus, SOURCES } = require('../src/lib/jordan-public-sources-sync');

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

test('EHS parses DD-MMM-YYYY dates and extracts official tender row', () => {
 const source=SOURCES.find(item=>item.key==='ehs'); assert.ok(source);
 assert.equal(dateISO('28-DEC-2026'),'2026-12-28');
 const html='<table><tr><th>No</th><th>Name</th><th>Cost</th><th>Bond</th><th>Purchase</th><th>Submission</th><th>PDF</th></tr><tr><td>RFP-EHS-PROC-17-2026</td><td>Dell EMC PowerScale Scale-Out NAS Solution Expansion for Hakeem MOH Main &amp; DR Datacenters</td><td>1,200</td><td>36,000</td><td>28-DEC-2026</td><td>10-JAN-2027</td><td><a href="/sites/default/files/2026-12/rfp.pdf">PDF</a></td></tr></table>';
 const rows=parseEHS(html,source,'2026-12-17');
 assert.equal(rows.length,1); assert.equal(rows[0].tenderNumber,'RFP-EHS-PROC-17-2026');
 assert.equal(rows[0].closingAt,'2027-01-10'); assert.equal(rows[0].documents[0].url,'https://ehs.com.jo/sites/default/files/2026-12/rfp.pdf');
});

test('JONEPS parses public invitation table and keeps closing dates', () => {
 const source=SOURCES.find(item=>item.key==='joneps'); assert.ok(source);
 const html='<table><tr><th>رقم العطاء</th><th>اسم العطاء</th><th>الجهة المشترية</th><th>نوع العطاء</th><th>تاريخ النشر</th><th>آخر موعد</th></tr>'+
 '<tr><td>2026005156-00</td><td>تنفيذ قاعة متعددة الاغراض بلدة عين</td><td>بلدية رحاب الجديدة</td><td>أشغال</td><td>09/12/2026</td><td>30/12/2026</td></tr>'+
 '<tr><td>2026004623-00</td><td>عطاء إنشاء وصيانة طرق</td><td>بلدية الحسينية</td><td>أشغال</td><td>09/12/2026</td><td>17/11/2026</td></tr></table>';
 const rows=parseJONEPS(html,source,'2026-12-17');
 assert.equal(rows.length,2); assert.equal(rows[0].tenderNumber,'2026005156-00');
 assert.equal(rows[0].publishedAt,'2026-12-09'); assert.equal(rows[0].closingAt,'2026-12-30');
 assert.equal(rows[0].status,'open'); assert.equal(rows[1].status,'closed');
});
