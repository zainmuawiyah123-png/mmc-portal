'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { dateISO, resolveNoticeRefresh, parseYarmouk, parseEHS, parseMPWH, parseYWC, parseJRMS, parseDGMarket, hasExplicitNoCurrentTenders, normalizeOpportunityStatus, hasStructuredNoticeDetails, discoverPaginationUrls, syncOne, SOURCES } = require('../src/lib/jordan-public-sources-sync');

test('detail extraction diagnostics distinguish structured content from an HTML page with no tender details', () => {
  assert.equal(hasStructuredNoticeDetails({ description: 'A long page body with navigation only.', documents: [] }), false);
  assert.equal(hasStructuredNoticeDetails({ description: 'Tender page', bondAmount: '5%', documents: [] }), true);
  assert.equal(hasStructuredNoticeDetails({ documents: [{ label: 'Tender documents', url: 'https://example.gov.jo/tender.pdf' }] }), true);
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



test('official pagination discovery follows only numeric links on the same listing path',()=>{
 const html='<a href="?page=2">2</a><a href="?page=3">التالي</a><a href="/other?page=4">4</a><a href="https://evil.example/list?page=5">5</a><a href="?page=2">2</a><a href="?page=abc">Next results</a>';
 assert.deepEqual(discoverPaginationUrls(html,'https://www.moj.gov.jo/AR/List/%D8%A7%D9%84%D8%A7%D8%B9%D9%84%D8%A7%D9%86%D8%A7%D8%AA'),[
  'https://www.moj.gov.jo/AR/List/%D8%A7%D9%84%D8%A7%D8%B9%D9%84%D8%A7%D9%86%D8%A7%D8%AA?page=2',
  'https://www.moj.gov.jo/AR/List/%D8%A7%D9%84%D8%A7%D8%B9%D9%84%D8%A7%D9%86%D8%A7%D8%AA?page=3'
 ]);
});
test('pagination discovery ignores links whose path differs even on the same host',()=>{
 assert.deepEqual(discoverPaginationUrls('<a href="/AR/ListDetails/notice/2">2</a>','https://www.moj.gov.jo/AR/List/%D8%A7%D9%84%D8%A7%D8%B9%D9%84%D8%A7%D9%86%D8%A7%D8%AA'),[]);
});


test('YWC parser imports only numbered official tender rows with dated closing deadlines and official PDF links',()=>{
 const source={key:'ywc',authority:'شركة مياه اليرموك',url:'https://www.yw.com.jo/EN/Tenders.aspx'};
 const html='<table><tr><th>Tender number</th><th>Name of tender</th><th>Start date</th><th>Sale date</th><th>Inquiry</th><th>Reply</th><th>Last date for deposit</th><th>Price</th><th>Declaration</th><th>Appendices</th></tr>'+
 '<tr><td>C-T-G-2026-188</td><td>توريد مواسير تعليق 4 للآبار العاملة في شركة مياه اليرموك</td><td>30/11/2026</td><td>13/12/2026</td><td></td><td></td><td>14/12/2026</td><td>75</td><td><a href="/ImageUpload/188.pdf">عرض</a></td><td><a href="/ImageUpload/188-appendix.pdf">عرض</a></td></tr>'+
 '<tr><td>YWC-C-T-W-2026-092</td><td>Replacement of Three Pumps and Rehabilitation of Hofa Pump Station</td><td>08/12/2026</td><td>20/12/2026</td><td></td><td></td><td>28/12/2026</td><td>125</td><td><a href="/ImageUpload/092.pdf">View</a></td><td></td></tr></table>';
 const rows=parseYWC(html,source,'2026-12-17');
 assert.equal(rows.length,2);
 assert.equal(rows[0].tenderNumber,'C-T-G-2026-188');
 assert.equal(rows[0].closingAt,'2026-12-14');
 assert.equal(rows[0].status,'closed');
 assert.equal(rows[0].documents.length,2);
 assert.equal(rows[0].documents[0].url,'https://www.yw.com.jo/ImageUpload/188.pdf');
 assert.equal(rows[1].closingAt,'2026-12-28');
 assert.equal(rows[1].status,'open');
 assert.equal(rows[1].sourceUrl,'https://www.yw.com.jo/ImageUpload/092.pdf');
});
test('MPWH parser extracts current local tender number, title, deadline and official detail link',()=>{
 const source={key:'mpwh',authority:'وزارة الأشغال العامة والإسكان',url:'https://mpwh.gov.jo/AR/Modules/Tenders'};
 const html='<div class="tender-card"><h3>العطاء المحلي رقم (ش/2026/71) الخاص بصيانة جسر مدينة الملك عبد الله الثاني الصناعية / مدينة سحاب</h3><p>آخر موعد لتقديم العروض: 16/12/2026</p><a href="/AR/ListDetails/12345">اقرأ المزيد</a></div>';
 const rows=parseMPWH(html,source,'2026-12-17');
 assert.equal(rows.length,1);
 assert.equal(rows[0].tenderNumber,'ش/2026/71');
 assert.match(rows[0].title,/صيانة جسر/);
 assert.equal(rows[0].closingAt,'2026-12-16');
 assert.equal(rows[0].sourceUrl,'https://mpwh.gov.jo/AR/ListDetails/12345');
 assert.equal(normalizeOpportunityStatus(rows[0],source,'2026-12-17'),'closed');
});
test('MPWH parser rejects cards without a tender number and keeps links on official host only',()=>{
 const source={key:'mpwh',authority:'وزارة الأشغال العامة والإسكان',url:'https://mpwh.gov.jo/AR/Modules/Tenders'};
 const html='<div><h3>إعلان عام عن مشاريع الوزارة</h3><a href="https://example.org/fake">اقرأ المزيد</a></div>';
 assert.deepEqual(parseMPWH(html,source,'2026-12-17'),[]);
});


test('verified empty tender notice is distinguished from a failed or unrecognized page',()=>{
 assert.equal(hasExplicitNoCurrentTenders('<div>لا يوجد عطاءات مطروحة حالياً</div>'),true);
 assert.equal(hasExplicitNoCurrentTenders('<div>There are no current tenders</div>'),true);
 assert.equal(hasExplicitNoCurrentTenders('<div>حدث خطأ أثناء تحميل البيانات</div>'),false);
 assert.equal(hasExplicitNoCurrentTenders('<div>العطاء رقم 12/2026</div>'),false);
});
test('Royal Medical Services parser retains notices with an absent closing date as undated',()=>{
 const source={key:'jrms',authority:'الخدمات الطبية الملكية',url:'https://jrms.jaf.mil.jo/Tendersar.aspx'};
 const html='<table><tr><th>رقم العطاء</th><th>موضوع العطاء</th><th>آخر موعد</th></tr>'+
  '<tr><td>JRMS-2026-17</td><td>توريد مستلزمات طبية للمستشفيات</td><td></td><td><a href="/TenderDetails.aspx?id=17">تفاصيل</a></td></tr></table>';
 const rows=parseJRMS(html,source,'2026-12-17');
 assert.equal(rows.length,1);
 assert.equal(rows[0].tenderNumber,'JRMS-2026-17');
 assert.equal(rows[0].closingAt,null);
 assert.equal(rows[0].status,'undated');
 assert.equal(normalizeOpportunityStatus(rows[0],source,'2026-12-17'),'closed');
 assert.equal(rows[0].sourceUrl,'https://jrms.jaf.mil.jo/TenderDetails.aspx?id=17');
});

test('Jordan source refuses partial import when pagination exceeds the configured page limit', async () => {
  const source = { key: 'test-paged', authority: 'جهة اختبار', url: 'https://example.gov.jo/tenders', pagination: { discoverLinks: true, maxPages: 1 } };
  const html = '<html><body><a href="?page=2">2</a><table><tr><td>رقم</td><td>عنوان عطاء</td></tr><tr><td>1</td><td>عطاء تجريبي</td></tr></table></body></html>';
  await assert.rejects(
    () => syncOne(source, { fetchHtml: async () => html }),
    /pagination incomplete: reached maxPages=1/
  );
});

test('multi-page Jordan authorities are configured to discover official numbered listing pages', () => {
  const paged = new Set(['moj','moa','mpwh','mutah','just','moh','mol','jrms','yu','hu']);
  for (const key of paged) {
    const source = SOURCES.find(item => item.key === key);
    assert.ok(source, 'missing source '+key);
    assert.deepEqual(source.pagination, { discoverLinks: true, maxPages: key === 'moj' || key === 'moa' ? (key === 'moj' ? 40 : 20) : 30 });
  }
  const singlePage = SOURCES.find(item => item.key === 'jordan_bromine');
  assert.ok(singlePage);
  assert.equal(singlePage.pagination, undefined);
});

test('GAM is registered only through the dedicated live amman scheduler source', () => {
  assert.equal(SOURCES.some(source => source.key === 'gam'), false);
  assert.equal(SOURCES.some(source => source.key === 'amman'), false);
});


const { parseBAU, parseGTD, parseFreeTender } = require('../src/lib/jordan-public-sources-sync');

test('Royal Medical Services retains a titled notice when the official row has no closing date', () => {
  const source = { key: 'jrms', authority: 'الخدمات الطبية الملكية', url: 'https://jrms.jaf.mil.jo/Tendersar.aspx' };
  const rows = parseJRMS('<table><tr><td>رقم العطاء</td><td>الموضوع</td><td>آخر موعد</td></tr><tr><td>JRMS/12/2026</td><td>توريد مستلزمات طبية</td><td>غير محدد</td></tr></table>', source, '2026-12-16');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tenderNumber, 'JRMS/12/2026');
  assert.equal(rows[0].closingAt, null);
  assert.equal(normalizeOpportunityStatus(rows[0], source, '2026-12-16'), 'closed');
});


test('Balqa official six-column tender table extracts real notice fields and deadlines', () => {
  const source = { key: 'bau', authority: 'جامعة البلقاء التطبيقية', url: 'https://www.bau.edu.jo/bauar/Units/Tenders/Tender_Main.aspx' };
  const html = '<table><tr><th>رقم العطاء</th><th>موضوعه</th><th>ثمن النسخة</th><th>اخر موعد</th><th>تاريخ الفتح</th><th>الكفالة</th><th>المواصفات</th></tr>' +
    '<tr><td>61-2026</td><td>توريد وتركيب وتشغيل وصيانة أجهزة ومعدات ذكية للتدريب العملي</td><td>75 ديناراً</td><td>30-08-2026</td><td>31-08-2026</td><td>3 %</td><td></td></tr>' +
    '<tr><td>62-2026</td><td>توريد وتركيب وتشغيل وصيانة معدات وتجهيزات الحاضنة الرقمية</td><td>50 ديناراً</td><td>30-08-2026</td><td>31-08-2026</td><td>3 %</td><td></td></tr></table>';
  const rows = parseBAU(html, source, '2026-12-17');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].tenderNumber, '61-2026');
  assert.equal(rows[0].closingAt, '2026-08-30');
  assert.match(rows[0].summary, /75 ديناراً/);
  assert.match(rows[0].summary, /3 %/);
  assert.equal(normalizeOpportunityStatus(rows[0], source, '2026-12-17'), 'closed');
  assert.equal(rows[1].tenderNumber, '62-2026');
});

test('Balqa Applied University retains a valid tender row without a parsed deadline', () => {
  const source = { key: 'bau', authority: 'جامعة البلقاء التطبيقية', url: 'https://www.bau.edu.jo/bauar/Units/Tenders/Tender_Main.aspx' };
  const rows = parseBAU('<table><tr><th>رقم العطاء</th><th>موضوعه</th><th>الثمن</th><th>الإغلاق</th><th>الفتح</th><th>الكفالة</th></tr><tr><td>BAU/8/2026</td><td>صيانة مباني الجامعة</td><td>20 دينار</td><td>غير محدد</td><td>غير محدد</td><td>500 دينار</td></tr></table>', source, '2026-12-16');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tenderNumber, 'BAU/8/2026');
  assert.equal(rows[0].closingAt, null);
  assert.equal(normalizeOpportunityStatus(rows[0], source, '2026-12-16'), 'closed');
});

test('Government Tenders Department retains identified notices with an absent deadline', () => {
  const source = { key: 'gtd', authority: 'دائرة العطاءات الحكومية', url: 'https://gtd.gov.jo/AR/Modules/TendersUnderOffering' };
  const rows = parseGTD('<table><tr><th>رقم</th><th>الموضوع</th><th>الطرح</th><th>الإغلاق</th></tr><tr><td>45/2026</td><td>إنشاء مبنى خدمات</td><td>10/12/2026</td><td>غير محدد</td></tr></table>', source, '2026-12-16');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tenderNumber, '45/2026');
  assert.equal(rows[0].closingAt, null);
  assert.equal(normalizeOpportunityStatus(rows[0], source, '2026-12-16'), 'closed');
});


test('FreeTender retains a valid Jordan notice when its feed omits closing_date', () => {
  const source = { key: 'freetender_jo', authority: 'مصادر رسمية متعددة - الأردن', url: 'https://freetender.net/feed.json?country=JO', format: 'json' };
  const payload = { items: [{
    id: 'ft-jo-2026-17',
    url: 'https://freetender.net/tender/2026/17',
    title: 'توريد أجهزة مختبرية للجهات الحكومية',
    date_published: '2026-12-10',
    _tender: { country: 'JO', buyer: 'جهة حكومية', sector: 'Medical', closing_date: '' }
  }] };
  const rows = parseFreeTender(payload, source, '2026-12-16');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].closingAt, null);
  assert.equal(rows[0].status, 'closed');
  assert.match(rows[0].summary, /تاريخ الإغلاق غير منشور/);
});


const { parseJUST } = require('../src/lib/jordan-public-sources-sync');
test('JUST parser reads only New Tenders links and excludes Awarding Tenders',()=>{
 const source={key:'just',authority:'جامعة العلوم والتكنولوجيا الأردنية',url:'https://www.just.edu.jo/Units_and_offices/Units/IndependentUnits/CentralTendersDepartment/Pages/Tenders.aspx'};
 const html='<h2>New Tenders</h2><ul><li><a href="/Units_and_offices/Units/IndependentUnits/CentralTendersDepartment/Pages/TenderDetails.aspx?id=101">Supply of laboratory equipment for engineering labs</a></li><li><a href="https://evil.example/fake">Fake tender</a></li></ul><h2>Awarding Tenders</h2><a href="/award?id=99">Awarded construction contract</a>';
 const rows=parseJUST(html,source,'2026-12-17');
 assert.equal(rows.length,1);
 assert.match(rows[0].title,/laboratory equipment/);
 assert.equal(rows[0].sourceUrl,'https://www.just.edu.jo/Units_and_offices/Units/IndependentUnits/CentralTendersDepartment/Pages/TenderDetails.aspx?id=101');
 assert.equal(rows[0].closingAt,null);
 assert.equal(rows[0].status,'undated');
});
test('JUST parser returns no records when current tender section is absent',()=>{
 const source={key:'just',authority:'جامعة العلوم والتكنولوجيا الأردنية',url:'https://www.just.edu.jo/Units_and_offices/Units/IndependentUnits/CentralTendersDepartment/Pages/Tenders.aspx'};
 assert.deepEqual(parseJUST('<h2>Awarding Tenders</h2><a href="/award">Awarded tender</a>',source),[]);
});


test('EHS official parser keeps a notice open by its submission deadline, not the PDF transmittal date', () => {
  const source = SOURCES.find(item => item.key === 'ehs');
  assert.ok(source);
  const html = '<table><tr><th>No</th><th>Title</th><th>Fee</th><th>Bond</th><th>Purchase deadline</th><th>Submission deadline</th><th>PDF</th></tr>' +
    '<tr><td>RFP-EHS-PROC-17-2026</td><td>Dell EMC PowerScale Scale-Out NAS Solution Expansion for Hakeem MOH Main &amp; DR Datacenters</td><td>1,200</td><td>36,000</td><td>28-DEC-2026</td><td>10-JAN-2027</td><td><a href="/sites/default/files/2026-12/rfp.pdf">PDF</a></td></tr></table>';
  const rows = parseEHS(html, source, '2026-12-17');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tenderNumber, 'RFP-EHS-PROC-17-2026');
  assert.equal(rows[0].closingAt, '2027-01-10');
  assert.equal(rows[0].status, 'open');
  assert.match(rows[0].summary, /2026-12-28/);
  assert.equal(normalizeOpportunityStatus(rows[0], source, '2026-12-17'), 'open');
  assert.equal(normalizeOpportunityStatus(rows[0], source, '2026-12-21'), 'open');
  assert.equal(rows[0].applicationUrl, 'https://ehs.com.jo/sites/default/files/2026-12/rfp.pdf');
  assert.deepEqual(rows[0].documents, [{
    label: 'PDF',
    url: 'https://ehs.com.jo/sites/default/files/2026-12/rfp.pdf',
    availability: 'public-source-link'
  }]);
  const withoutPdf = html.replace('<a href="/sites/default/files/2026-12/rfp.pdf">PDF</a>', 'No file published');
  assert.deepEqual(parseEHS(withoutPdf, source, '2026-12-17'), []);
});

test('DGMarket Jordan parser imports dated bid notices only and preserves official notice links',()=>{
 const source=SOURCES.find(item=>item.key==='dgmarket_jo');
 assert.ok(source);
 assert.equal(new URL(source.url).hostname,'www.dgmarket.in');
 assert.equal(new URL(source.url).pathname,'/NoticeList');
 const html='<div><a href="https://www.dgmarket.in/Notice/119193296">Provision for Management Engine System Development Contract</a>'+
 ' Buyer : Ministry of Digital Economy Create/Change Date : 2026-12-15 08:25:26 Countries : [Jordan] Deadline : 2026-12-27 00:00:00 Type : Invitation for Bids Original Language : Arabic</div>'+
 '<div><a href="https://www.dgmarket.in/Notice/119193297">Contract award for medical supply</a> Buyer : Ministry of Health Deadline : 2026-12-28 00:00:00 Type : Contract Award</div>'+
 '<div><a href="https://evil.example/Notice/119193298">Fake notice</a> Buyer : Fake Deadline : 2026-12-30 Type : Invitation for Bids</div>'+
 '<div><a href="https://ar.dgmarket.com/Notice/119193299">Undated notice</a> Buyer : Buyer X Type : Invitation for Bids</div>';
 const rows=parseDGMarket(html,source,'2026-12-17');
 assert.equal(rows.length,1);
 assert.equal(rows[0].id,'dgmarket_jo:119193296');
 assert.equal(rows[0].authority,'Ministry of Digital Economy');
 assert.equal(rows[0].closingAt,'2026-12-27');
 assert.equal(rows[0].status,'open');
 assert.equal(rows[0].sourceUrl,'https://www.dgmarket.in/Notice/119193296');
 assert.match(rows[0].summary,/مصدر تجميعي/);
});
test('DGMarket expired dated bid notices are imported as closed',()=>{
 const source=SOURCES.find(item=>item.key==='dgmarket_jo');
 const html='<a href="/Notice/119193300">Road rehabilitation works</a> Buyer : Municipality Deadline : 2026-12-10 00:00:00 Type : Invitation for Bids';
 const rows=parseDGMarket(html,source,'2026-12-17');
 assert.equal(rows.length,1);
 assert.equal(rows[0].status,'closed');
});

test('DGMarket parser uses the configured Gulf country rather than hardcoding Jordan',()=>{
 const source=SOURCES.find(item=>item.key==='dgmarket_qa');
 assert.ok(source);
 const html='<div><a href="https://ar.dgmarket.com/Notice/119193401">Road and infrastructure development works in Doha</a>'+
 ' Buyer : Public Works Authority Deadline : 2027-01-12 00:00:00 Type : Request for Proposals Original Language : English</div>';
 const rows=parseDGMarket(html,source,'2026-12-17');
 assert.equal(rows.length,1);
 assert.equal(rows[0].country,'QA');
 assert.match(rows[0].summary,/QA/);
});
test('DGMarket source registry includes all GCC country codes as separate sources',()=>{
 for(const key of ['dgmarket_jo','dgmarket_sa','dgmarket_qa','dgmarket_kw','dgmarket_om','dgmarket_bh']){
  assert.ok(SOURCES.some(source=>source.key===key),key+' source missing');
 }
});
