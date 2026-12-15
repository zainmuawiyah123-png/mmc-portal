'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-gam-live-'));
process.env.NODE_ENV = 'test';
process.env.DB_PATH = path.join(TMP, 'test.db');
process.env.UPLOAD_DIR = path.join(TMP, 'uploads');
process.env.BACKUP_DIR = path.join(TMP, 'backups');
const { migrate } = require('../src/migrate');
const { getDB, closeDB } = require('../src/db');
migrate(process.env.DB_PATH);
const { parseGAMList, parseGAMDetail, fetchGAMNotices, persistGAMNotices, assertCompleteGAMFetch, isoDate } = require('../src/lib/gam-live-sync');

const listHtml = `<form><input type="hidden" id="__VIEWSTATE" value="VS" />
<input type="hidden" id="__VIEWSTATEGENERATOR" value="GEN" /><input type="hidden" id="__EVENTVALIDATION" value="EV" />
<table><tr><th>رقم المناقصة</th><th>المناقصة</th><th>كفالة الدخول</th><th>ثمن نسخة الدخول</th><th>التفاصيل</th></tr>
<tr><td>89/1/2026</td><td>توريد وتركيب تراخيص برامج ثلاثية الأبعاد</td><td>3%</td><td>200</td>
<td><a href="javascript:__doPostBack('GVtenders$ctl02$lnkdetails','')">التفاصيل...</a></td></tr></table></form>`;

const detailHtml = `<html><body><h1>تفاصيل المناقصة</h1>
<div>رقم المناقصة: 89/1/2026 نوع المناقصة: توريد ثمن نسخة المناقصة: 200 دينار كفالة الدخول: 3%
آخر موعد لبيع النسخ: 20/12/2026 آخر موعد لإيداع العروض: 28/12/2026 الساعة 12:00:00 ظهراً
تاريخ فتح العروض: 28/12/2026 آخر موعد للأستفسار: 23/12/2026
مؤهلات المناقص: سجل تجاري ورخصة مهن وان يكون مسجلا في نظام الفوترة الوطني الالكتروني
عدد المشاهدات: 29 تحميل وثيقة المناقصة</div>
<a class='link2' href='site_doc\\17519589-1-2026(2).pdf'>تحميل وثيقة المناقصة</a>
<a href='default.aspx'>الرئيسية</a><span>شارك هذا المناقصة:</span></body></html>`;

test('GAM date parser rejects impossible calendar dates', () => {\n  assert.equal(isoDate('31/02/2026'), null);\n  assert.equal(isoDate('29/02/2025'), null);\n  assert.equal(isoDate('29/02/2024'), '2024-02-29');\n});\n\ntest('GAM list rows expose the official ASP.NET detail postback and fees', () => {
  const parsed = parseGAMList(listHtml);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].number, '89/1/2026');
  assert.equal(parsed.rows[0].copyPrice, '200');
  assert.equal(parsed.rows[0].eventTarget, 'GVtenders$ctl02$lnkdetails');
  assert.equal(parsed.form.viewState, 'VS');
});

test('GAM detail page yields real closing date, fees, qualifications and official document', () => {
  const detail = parseGAMDetail(detailHtml, { number: '89/1/2026', externalId: '89/1/2026' });
  assert.equal(detail.closingAt, '2026-12-28T12:00:00+03:00');
  assert.equal(detail.details.purchaseDate, '2026-12-20');
  assert.equal(detail.details.copyPrice, '200 دينار');
  assert.equal(detail.details.bidBond, '3%');
  assert.match(detail.details.qualifications, /الفوترة الوطني/);
  assert.deepEqual(detail.documents.map(d => d.url), ['https://www.gamtenders.gov.jo/site_doc/17519589-1-2026(2).pdf']);
});

test('GAM processes all official list rows beyond the former 40-row cap', async () => {
  const rows = Array.from({ length: 41 }, (_, index) => {
    const number = (index + 1) + '/1/2026';
    return '<tr><td>' + number + '</td><td>عطاء اختبار ' + (index + 1) + '</td><td>3%</td><td>200</td>' +
      '<td><a href="javascript:__doPostBack(\'GVtenders$ctl' + String(index + 2).padStart(2, '0') + '$lnkdetails\', \'\')">التفاصيل</a></td></tr>';
  }).join('');
  const html = '<form><input type="hidden" id="__VIEWSTATE" value="VS" />' +
    '<input type="hidden" id="__VIEWSTATEGENERATOR" value="GEN" />' +
    '<input type="hidden" id="__EVENTVALIDATION" value="EV" />' + rows + '</form>';
  let detailRequests = 0;
  const fetched = await fetchGAMNotices({
    request: async (_url, options = {}) => {
      if (options.method === 'POST') detailRequests++;
      return { status: 200, body: options.method === 'POST' ? detailHtml : html };
    },
    now: new Date('2026-12-15T00:00:00Z'),
    delayMs: 0
  });
  assert.equal(detailRequests, 41);
  assert.equal(fetched.listed, 41);
  assert.equal(fetched.attempted, 41);
  assert.equal(fetched.notices.length, 41);
  assert.equal(fetched.warnings.length, 0);
});

test('GAM rejects incomplete refreshes before persistence', () => {
  assert.doesNotThrow(() => assertCompleteGAMFetch({ listed: 2, attempted: 2, warnings: [], notices: [{}, {}] }));
  assert.throws(() => assertCompleteGAMFetch({ listed: 3, attempted: 2, warnings: [], notices: [{}, {}] }), /غير مكتملة/);
  assert.throws(() => assertCompleteGAMFetch({ listed: 2, attempted: 2, warnings: ['detail failed'], notices: [{}] }), /غير مكتملة/);
});

test('GAM live notices upsert without duplicates and keep open/closed status', () => {
  const notice = {
    externalId: '89/1/2026', title: 'توريد تراخيص', authority: 'أمانة عمّان الكبرى', country: 'JO',
    sector: 'توريد', tenderNumber: '89/1/2026', summary: 'ملخص', publishedAt: null,
    closingAt: '2099-12-28T12:00:00+03:00', sourceUrl: 'https://www.gamtenders.gov.jo/adlocaltenders.aspx',
    applicationUrl: null, status: 'open', language: 'ar',
    details: parseGAMDetail(detailHtml, { number: '89/1/2026', externalId: '89/1/2026' }).details,
    documents: parseGAMDetail(detailHtml, { number: '89/1/2026', externalId: '89/1/2026' }).documents
  };
  const first = persistGAMNotices([notice]);
  const second = persistGAMNotices([{ ...notice, closingAt: '2020-01-02', status: 'closed' }]);
  assert.equal(first.added, 1);
  assert.equal(second.added, 0);
  assert.equal(second.updated, 1);
  const rows = getDB().prepare("SELECT closing_at,status,details_json FROM tender_opportunities WHERE source_key='amman'").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].closing_at, '2020-01-02');
  assert.equal(rows[0].status, 'closed');
  assert.match(rows[0].details_json, /official-live-detail/);
  const docs = getDB().prepare('SELECT document_url FROM tender_opportunity_public_documents').all();
  assert.equal(docs.length, 1);
});

test.after(() => { closeDB(); fs.rmSync(TMP, { recursive: true, force: true }); });
