'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { dateISO, resolveNoticeRefresh, parseYarmouk, parseMutah, parseDGMarket, extractNoticeDetails, extractMEMRDetails, extractLTRCDetails, parseMEMR, parseLTRC, normalizeOpportunityStatus, parseSource, SOURCES } = require('../src/lib/jordan-public-sources-sync');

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

test('DGMarket Jordan parser imports only dated Jordan bid notices with verified notice URLs',()=>{
 const source=SOURCES.find(item=>item.key==='dgmarket_jo');assert.ok(source);
 const html='<div><a href="https://www.dgmarket.in/Notice/119334089">Purchase of chronic disease medications</a> Buyer : SEMA Create/Change Date : 2026-12-15 Countries : [Jordan] Deadline : 2026-12-21 00:00:00 Type : Invitation for Bids Original Language : English</div>'+
 '<div><a href="https://www.dgmarket.in/Notice/119334103">CIP Lounge management at Aqaba Airport</a> Buyer : Aqaba Airports Company Countries : [Jordan] Deadline : 2027-01-06 00:00:00 Type : Invitation for Bids</div>'+
 '<div><a href="https://www.dgmarket.in/Notice/119334104">Procurement plan for future works</a> Buyer : Buyer X Countries : [Jordan] Deadline : 2027-01-20 Type : Procurement Plan</div>'+
 '<div><a href="https://www.dgmarket.in/Notice/119334105">Awarded construction contract</a> Buyer : Buyer X Countries : [Jordan] Deadline : 2027-01-20 Type : Contract Award</div>'+
 '<div><a href="https://www.dgmarket.in/Notice/119334106">Foreign country tender</a> Buyer : Buyer Y Countries : [Saudi Arabia] Deadline : 2027-01-20 Type : Invitation for Bids</div>'+
 '<div><a href="https://www.dgmarket.in/Notice/119334107">Undated invitation to bid</a> Buyer : Buyer Z Countries : [Jordan] Type : Invitation for Bids</div>'+'<div><a href="https://www.dgmarket.in/Notice/119334108">Request for proposals - design services</a> Buyer : Buyer A Countries : [Jordan] Deadline : 2027-01-20 Type : Request for Proposals</div>'+'<div><a href="https://www.dgmarket.in/Notice/119334109">Request for quotations - supplies</a> Buyer : Buyer B Countries : [Jordan] Deadline : 2027-01-20 Type : Request for Quotations</div>'+'<div><a href="https://www.dgmarket.in/Notice/119334110">Expression of interest - consultant</a> Buyer : Buyer C Countries : [Jordan] Deadline : 2027-01-20 Type : Expression of Interest</div>';
 const rows=parseDGMarket(html,source,'2026-12-17');
 assert.equal(rows.length,2);
 assert.equal(rows[0].id,'dgmarket_jo:119334089');
 assert.equal(rows[0].authority,'SEMA');
 assert.equal(rows[0].closingAt,'2026-12-21');
 assert.equal(rows[0].status,'open');
 assert.equal(rows[1].sourceUrl,'https://www.dgmarket.in/Notice/119334103');
 assert.equal(rows[1].closingAt,'2027-01-06');
});



test('DGMarket parser is country-configurable and rejects cross-country notices for all GCC feeds',()=>{
 const countries=[
  ['dgmarket_sa','SA','Saudi Arabia','sa'],
  ['dgmarket_ae','AE','United Arab Emirates','ae'],
  ['dgmarket_kw','KW','Kuwait','kw'],
  ['dgmarket_bh','BH','Bahrain','bh'],
  ['dgmarket_qa','QA','Qatar','qa'],
  ['dgmarket_om','OM','Oman','om']
 ];
 for(const [key,country,countryName,code] of countries){
  const source=SOURCES.find(item=>item.key===key);
  assert.ok(source,'missing source '+key);
  assert.equal(source.country,country);
  assert.equal(source.countryName,countryName);
  assert.match(source.url,new RegExp('country='+code));
  const html='<div><a href="https://www.dgmarket.in/Notice/119900001">Construction of public infrastructure package</a> Buyer : Public Works Authority Countries : ['+countryName+'] Deadline : 2027-02-15 00:00:00 Type : Invitation for Bids</div>'+
   '<div><a href="https://www.dgmarket.in/Notice/119900002">Foreign country construction tender</a> Buyer : Buyer X Countries : [Jordan] Deadline : 2027-02-15 00:00:00 Type : Invitation for Bids</div>';
  const rows=parseDGMarket(html,source,'2026-12-17');
  assert.equal(rows.length,1,key+' must import only its own country');
  assert.equal(rows[0].country,country);
  assert.equal(rows[0].authority,'Public Works Authority');
  assert.equal(rows[0].closingAt,'2027-02-15');
  assert.equal(rows[0].status,'open');
  assert.equal(rows[0].id,key+':119900001');
 }
});

test('DGMarket notice details extraction retains the public detail text and deadline',()=>{
 const source=SOURCES.find(item=>item.key==='dgmarket_jo');
 const item={title:'Purchase of electrical systems',sourceUrl:'https://www.dgmarket.in/Notice/119334106',closingAt:'2026-12-31',tenderNumber:null,publishedAt:null};
 const html='<html><body><h1>Purchase of electrical systems</h1><p>Scope of Work: Supply and commissioning of electrical power systems for the facility.</p><p>Submission method: Electronic tender submission.</p></body></html>';
 const details=extractNoticeDetails(html,source,item);
 assert.equal(details.closingAt,'2026-12-31');
 assert.equal(details.detailSourceUrl,item.sourceUrl);
 assert.match(details.fullText,/Supply and commissioning of electrical power systems/);
 assert.match(details.submissionMethod,/Electronic tender submission/);
});

test('DGMarket and JPMC run first as independent live Jordan sync sources',()=>{
 const schedulerPath=path.join(__dirname,'../src/lib/scheduler.js');
 const scheduler=fs.readFileSync(schedulerPath,'utf8');
 const dg=scheduler.indexOf("await runSource('dgmarket_jo'");
 const jpmc=scheduler.indexOf("await runSource('jpmc'");
 const modee=scheduler.indexOf("await runSource('modee'");
 assert.ok(dg>=0,'DGMarket must be explicitly scheduled');
 assert.ok(jpmc>dg,'JPMC must run immediately after DGMarket');
 assert.ok(modee>jpmc,'priority Jordan feeds must run before unrelated sources');
 for(const key of ['dgmarket_sa','dgmarket_ae','dgmarket_kw','dgmarket_bh','dgmarket_qa','dgmarket_om']){
  const index=scheduler.indexOf("await runSource('"+key+"'");
  assert.ok(index>jpmc&&index<modee,key+' must run after Jordan and before unrelated sources');
 }
 assert.match(scheduler,/includeKeys:\s*\[key\]/);
 assert.match(scheduler,/fetchDetails:\s*true/);
});


test('DGMarket rejects notices with missing or non-Jordan country metadata',()=>{
 const source=SOURCES.find(item=>item.key==='dgmarket_jo');assert.ok(source);
 const missingCountry='<div><a href="https://www.dgmarket.in/Notice/119334201">Invitation for Jordan road works</a> Buyer : Buyer A Deadline : 2027-01-20 Type : Invitation for Bids</div>';
 const ambiguousCountry='<div><a href="https://www.dgmarket.in/Notice/119334202">Invitation for regional road works</a> Buyer : Buyer B Countries : [Kenya] Deadline : 2027-01-20 Type : Invitation for Bids</div>';
 assert.deepEqual(parseDGMarket(missingCountry,source,'2026-12-17'),[]);
 assert.deepEqual(parseDGMarket(ambiguousCountry,source,'2026-12-17'),[]);
});


test('Mutah parser reads month/day/year dates and official detail links',()=>{
 const source=SOURCES.find(item=>item.key==='mutah');assert.ok(source);assert.equal(source.disabled,true,'Mutah is deferred and must not run in the active source sync');
 const html='<table><tr><th>TenderNo</th><th>Type</th><th>OpenDate</th><th>CloseDate</th><th>TenderName</th><th>Price</th></tr><tr><td>75/ت/2026</td><td>Public</td><td>12/1/2026</td><td>12/30/2026</td><td>تشغيل عربات الغولف</td><td>25 JD</td><td><a href="Disp_Form.aspx?ID=750">تفاصيل</a></td></tr><tr><td>74/ت/2026</td><td>Public</td><td>11/1/2026</td><td>11/30/2026</td><td>توريد مواد</td><td>20 JD</td></tr></table>';
 const rows=parseMutah(html,source,'2026-12-17');assert.equal(rows.length,2);assert.equal(rows[0].closingAt,'2026-12-30');assert.equal(rows[0].status,'open');assert.match(rows[0].sourceUrl,/Disp_Form\.aspx\?ID=750/);assert.equal(rows[1].status,'closed');
});

test('JPMC parser extracts only individually linked tender cards with verified closing dates',()=>{
 const source=SOURCES.find(item=>item.key==='jpmc');assert.ok(source);assert.equal(source.disabled,undefined,'Jordan Phosphate must remain an active source');
 const html='<div class="ads-card"><div class="ads-card-content"><h3>اعلان طرح العطاء رقم (T2026/55 SH) OPEN-PIT MINING WORKS</h3><a href="/ar/tender/tender-announcement-no-t202655-sh">اقرأ المزيد</a></div><span>تاريخ بدء العطاء: 13-12-2026</span><span>تاريخ انتهاء العطاء: 31-01-2027</span></div></div>'+'<div class="ads-card"><div class="ads-card-content"><h3>اعلان تمديد العطاء رقم (T2026/51 SH)</h3><a href="/ar/tender/extension-tender-51">اقرأ المزيد</a></div><span>تاريخ بدء العطاء: 13-12-2026</span><span>تاريخ انتهاء العطاء: 28-12-2026</span></div></div>'+'<div class="ads-card"><div class="ads-card-content"><h3>عطاء منتهي رقم (T2026/50 SH)</h3><a href="/ar/tender/old">اقرأ المزيد</a></div><span>تاريخ انتهاء العطاء: 10-12-2026</span></div></div>';
 const rows=parseSource(html,source,'2026-12-17');assert.equal(rows.length,3);assert.equal(rows[0].tenderNumber,'T2026/55 SH');assert.equal(rows[0].closingAt,'2027-01-31');assert.equal(rows[0].status,'open');assert.equal(rows[1].closingAt,'2026-12-28');assert.equal(rows[2].status,'closed');assert.match(rows[0].sourceUrl,/tender-announcement-no-t202655-sh/);
});

test('GTD remains disabled until its live listing is reachable and verified', () => {
 const source=SOURCES.find(item=>item.key==='gtd');
 assert.ok(source);
 assert.equal(source.disabled,true);
 assert.match(source.url,/\/AR\/modules\/tendersunderoffering$/);
});


test('MEMR parser uses official detail links and explicit deadline phrases only',()=>{
 const source=SOURCES.find(item=>item.key==='memr');assert.ok(source);
 const html='<div><a href="/Ar/TendersDetails/2026121701">تمديد الإيداع للعروض المالية والفنية للعطاء رقم 18-م-اشغال-2026</a><span>17/12/2026 - 23/12/2026</span></div>';
 const rows=parseMEMR(html,source,'2026-12-22');
 assert.equal(rows.length,1);assert.equal(rows[0].tenderNumber,'18-م-اشغال-2026');
 assert.equal(rows[0].closingAt,null);assert.match(rows[0].sourceUrl,/2026121701/);
 assert.equal(rows[0].relatedNotices.length,1);
 const withAnnex=parseMEMR(html+'<div><a href="/Ar/TendersDetails/2026121602">ملحق إجابة استفسارات عطاء رقم 18/م/اشغال/2026</a><span>17/12/2026 - 24/12/2026</span></div>',source,'2026-12-22');
 assert.equal(withAnnex.length,1,'extension and annex for the same tender must be grouped');
 assert.equal(withAnnex[0].relatedNotices.length,2);
 assert.match(withAnnex[0].summary,/2026121602/);
 const details=extractMEMRDetails('<p>يصبح الموعد النهائي لإيداع العروض يوم الأربعاء 23/12/2026 الساعة 12:00 ظهراً</p>',source,rows[0]);
 assert.equal(details.closingAt,'2026-12-23');
});
test('MEMR amendments without verified bid deadline cannot become open',()=>{
 const source=SOURCES.find(item=>item.key==='memr');
 const rows=parseMEMR('<div><a href="/Ar/TendersDetails/2026121601">ملحق الاستفسارات للعطاء رقم 25/ع/لوازم/2026</a><span>16/12/2026 - 31/12/2026</span></div>',source,'2026-12-22');
 assert.equal(rows.length,1);assert.equal(normalizeOpportunityStatus(rows[0],source,'2026-12-22'),'closed');
});
test('LTRC detail extractor reads only the bid-submission deadline, not sale or inquiry dates',()=>{
 const source=SOURCES.find(item=>item.key==='ltrc_archive');
 const item={title:'عطاء رقم 3-2026',tenderNumber:'3-2026',publishedAt:null,closingAt:null,sourceUrl:'https://www.ltrc.gov.jo/Ar/ArchivedTendersDetails/notice-3'};
 const html='<table><tr><td>تاريخ بيع النسخ</td><td>2026/07/20</td></tr><tr><td>آخر موعد للاستفسارات</td><td>2026/07/25</td></tr><tr><td>آخر موعد لتقديم العروض</td><td>2026/08/02</td></tr></table>';
 const detail=extractLTRCDetails(html,source,item);
 assert.equal(detail.closingAt,'2026-08-02');
});
test('LTRC detail extractor does not treat unrelated dates as bid deadlines',()=>{
 const source=SOURCES.find(item=>item.key==='ltrc_archive');
 const item={title:'عطاء رقم 3-2026',tenderNumber:'3-2026',publishedAt:null,closingAt:null,sourceUrl:'https://www.ltrc.gov.jo/Ar/ArchivedTendersDetails/notice-3'};
 const html='<table><tr><td>تاريخ بيع النسخ</td><td>2026/07/20</td></tr><tr><td>آخر موعد للاستفسارات</td><td>2026/07/25</td></tr></table>';
 assert.equal(extractLTRCDetails(html,source,item).closingAt,null);
});
test('LTRC archive parser keeps records closed and normalizes tender number 3-2026',()=>{
 const source=SOURCES.find(item=>item.key==='ltrc_archive');assert.ok(source);assert.equal(source.archivedOnly,true);
 const html='<div><a href="/Ar/ArchivedTendersDetails/notice-3">عطاء رقم 3-2026- لوازم شراء اجهزة حاسوب مكتبي</a><span>2026/07/26 - 2026/09/05</span></div>';
 const rows=parseLTRC(html,source,'2026-12-22');
 assert.equal(rows.length,1);assert.equal(rows[0].tenderNumber,'3-2026');assert.equal(rows[0].status,'closed');
 assert.equal(rows[0].closingAt,null,'archive list dates are not verified bid deadlines');assert.match(rows[0].sourceUrl,/ArchivedTendersDetails/);
});
