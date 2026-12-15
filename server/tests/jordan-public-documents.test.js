'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-jordan-docs-'));
process.env.NODE_ENV='test';
process.env.DB_PATH=path.join(TMP,'test.db');
process.env.UPLOAD_DIR=path.join(TMP,'uploads');
process.env.BACKUP_DIR=path.join(TMP,'backups');
const {migrate}=require('../src/migrate');
const {getDB,closeDB}=require('../src/db');
migrate(process.env.DB_PATH);
const {syncOne,SOURCES,parseMODEE}=require('../src/lib/jordan-public-sources-sync');
const {syncNEPCO,LIST_URL:NEPCO_LIST_URL}=require('../src/lib/nepco-sync');

test('IDECO official document link is retained and persisted for in-platform download', async()=>{
 const source=SOURCES.find(x=>x.key==='ideco');
 const html='<h2>Tender No. 88-2026 - Supply of equipment</h2><p>Closing Date till 31 Dec 2099</p><a href="/uploads/tender-88.pdf">Download tender documents</a>';
 const result=await syncOne(source,{fetchDetails:false,fetchHtml:async()=>html});
 assert.equal(result.documentsAdded,1);
 const row=getDB().prepare("SELECT id FROM tender_opportunities WHERE source_key='ideco' AND external_id='ideco:88/2026'").get();
 assert.ok(row);
 const doc=getDB().prepare('SELECT document_url,availability FROM tender_opportunity_public_documents WHERE opportunity_id=?').get(row.id);
 assert.equal(new URL(doc.document_url).origin,new URL(source.url).origin);
 assert.equal(new URL(doc.document_url).pathname,'/uploads/tender-88.pdf');
 assert.equal(doc.availability,'public-source-link');
});

test('SSC official PDF in tender listing is retained and persisted', async()=>{
 const source=SOURCES.find(x=>x.key==='ssc');
 const html='<table><tr><th>No</th><th>Title</th><th>Publish</th><th>Purchase</th><th>Submission</th></tr><tr><td>SSC-88-2026</td><td><a href="/wp-content/uploads/ssc-88.pdf">توريد أجهزة - وثيقة العطاء PDF</a></td><td>01/12/2026</td><td>10/12/2026</td><td>31/12/2099</td></tr></table>';
 const result=await syncOne(source,{fetchDetails:false,fetchHtml:async()=>html});
 assert.equal(result.documentsAdded,1);
 const row=getDB().prepare("SELECT id FROM tender_opportunities WHERE source_key='ssc' AND external_id='ssc:SSC-88-2026'").get();
 assert.ok(row);
 const doc=getDB().prepare('SELECT document_url,availability FROM tender_opportunity_public_documents WHERE opportunity_id=?').get(row.id);
 assert.equal(doc.document_url,'https://www.ssc.gov.jo/wp-content/uploads/ssc-88.pdf');
 assert.equal(doc.availability,'public-source-link');
});



test('MoDEE canceled status is preserved instead of being relabeled closed',()=>{
 const source=SOURCES.find(x=>x.key==='modee');
 const html='<table><tr><td>35/ح ك/2026</td><td>تجديد اعتمادية الايزو 27001 وتقييم المخاطر</td><td>ملغي</td><td>2026/08/17</td><td>2026/08/17</td><td>2026/08/17</td><td><a href="/Ar/TendersAdvancedDetails/test-canceled">التفاصيل</a></td><td></td></tr></table>';
 const items=parseMODEE(html,source,'2026-12-13');
 assert.equal(items.length,1);
 assert.equal(items[0].status,'cancelled');
});

test('MoDEE live listing columns and detail PDF/XLSX attachments are parsed for MMC download', async()=>{
 const source=SOURCES.find(x=>x.key==='modee');
 assert.ok(source);
 // Mirrors the official listing's real column order: number, title, status,
 // purchase deadline, submission deadline, opening date, details, subscription.
 const listing='<table><tr><th>رقم العطاء</th><th>اسم العطاء</th><th>الحالة</th><th>اخر موعد لشراء العطاء</th><th>اخر موعد لايداع العروض</th><th>موعد فتح العروض</th><th>التفاصيل</th><th>اشتراك</th></tr><tr><td>88/ح ك/2099</td><td>توريد أنظمة اختبار</td><td>مفتوح</td><td>2029/12/20</td><td>2029/12/30</td><td>2029/12/31</td><td><a href="/Ar/TendersAdvancedDetails/test-notice">التفاصيل</a></td><td></td></tr></table>';
 const detail='<h2>توريد أنظمة اختبار</h2><h3>المرفقات</h3><a href="/ebv4.0/root_storage/ar/eb_tenders/invitation.pdf">دعوة العطاء.pdf</a><a href="/ebv4.0/root_storage/ar/eb_tenders/schedule.xlsx">جدول الكميات.xlsx</a>';
 const result=await syncOne(source,{fetchHtml:async url=>url===source.url?listing:detail});
 assert.equal(result.received,1);
 assert.equal(result.documentsAdded,2);
 const row=getDB().prepare("SELECT id,published_at,closing_at FROM tender_opportunities WHERE source_key='modee' AND external_id='modee:88/حك/2099'").get();
 assert.ok(row);
 assert.equal(row.published_at,null);
 assert.equal(row.closing_at,'2029-12-30');
 const docs=getDB().prepare('SELECT document_url,availability FROM tender_opportunity_public_documents WHERE opportunity_id=? ORDER BY document_url').all(row.id);
 assert.equal(docs.length,2);
 assert.ok(docs.some(d=>d.document_url.endsWith('/invitation.pdf')));
 assert.ok(docs.some(d=>d.document_url.endsWith('/schedule.xlsx')));
 assert.ok(docs.every(d=>d.availability==='public-source-link'));
});


test('MoDEE explicitly open notice without a listed deadline is retained with its real attachments', async()=>{
 const source=SOURCES.find(x=>x.key==='modee');
 const listing='<table><tr><th>رقم العطاء</th><th>اسم العطاء</th><th>الحالة</th><th>اخر موعد لشراء العطاء</th><th>اخر موعد لايداع العروض</th><th>موعد فتح العروض</th><th>التفاصيل</th><th>اشتراك</th></tr><tr><td>58/ح ك/2022</td><td>اتفاقية إطارية مفتوحة لتنفيذ مشاريع التحول الرقمي</td><td>مفتوح</td><td>2022/08/17</td><td></td><td></td><td><a href="/Ar/TendersAdvancedDetails/test-58">التفاصيل</a></td><td></td></tr></table>';
 const detail='<h2>اتفاقية إطارية مفتوحة لتنفيذ مشاريع التحول الرقمي</h2><a href="/ebv4.0/root_storage/ar/eb_tenders/invitation.pdf">دعوة العطاء.pdf</a><a href="/ebv4.0/root_storage/ar/eb_tenders/schedule.xlsx">جدول الكميات.xlsx</a>';
 const result=await syncOne(source,{fetchHtml:async url=>url===source.url?listing:detail});
 assert.equal(result.received,1);
 assert.equal(result.documentsAdded,2);
 const row=getDB().prepare("SELECT id,status,closing_at FROM tender_opportunities WHERE source_key='modee' AND external_id='modee:58/حك/2022'").get();
 assert.ok(row);
 assert.equal(row.status,'open');
 assert.equal(row.closing_at,null);
 const docs=getDB().prepare('SELECT document_url,availability FROM tender_opportunity_public_documents WHERE opportunity_id=?').all(row.id);
 assert.equal(docs.length,2);
 assert.ok(docs.every(d=>d.availability==='public-source-link'));
});


test('MoDEE refresh clears a previously stored closing date when the current open notice has no deadline', async()=>{
 const source=SOURCES.find(x=>x.key==='modee');
 const datedListing='<table><tr><th>رقم العطاء</th><th>اسم العطاء</th><th>الحالة</th><th>اخر موعد لشراء العطاء</th><th>اخر موعد لايداع العروض</th><th>موعد فتح العروض</th><th>التفاصيل</th><th>اشتراك</th></tr><tr><td>77/ح ك/2099</td><td>اختبار تحديث تاريخ الإغلاق</td><td>مفتوح</td><td>2099/12/20</td><td>2099/12/30</td><td>2099/12/31</td><td><a href="/Ar/TendersAdvancedDetails/test-77">التفاصيل</a></td><td></td></tr></table>';
 const undatedListing='<table><tr><th>رقم العطاء</th><th>اسم العطاء</th><th>الحالة</th><th>اخر موعد لشراء العطاء</th><th>اخر موعد لايداع العروض</th><th>موعد فتح العروض</th><th>التفاصيل</th><th>اشتراك</th></tr><tr><td>77/ح ك/2099</td><td>اختبار تحديث تاريخ الإغلاق</td><td>مفتوح</td><td>2099/12/20</td><td></td><td></td><td><a href="/Ar/TendersAdvancedDetails/test-77">التفاصيل</a></td><td></td></tr></table>';
 const detail='<h2>اختبار تحديث تاريخ الإغلاق</h2>';
 await syncOne(source,{fetchHtml:async url=>url===source.url?datedListing:detail});
 let row=getDB().prepare("SELECT id,closing_at,status FROM tender_opportunities WHERE source_key='modee' AND external_id='modee:77/حك/2099'").get();
 assert.ok(row);
 assert.equal(row.closing_at,'2099-12-30');
 await syncOne(source,{fetchHtml:async url=>url===source.url?undatedListing:detail});
 row=getDB().prepare("SELECT closing_at,status FROM tender_opportunities WHERE source_key='modee' AND external_id='modee:77/حك/2099'").get();
 assert.equal(row.status,'open');
 assert.equal(row.closing_at,null);
});


test('MOEHRD current tender listing imports metadata and public attachment links',async()=>{
 const source=SOURCES.find(x=>x.key==='moehrd');
 assert.ok(source);
 const html='<table><tr><th>رقم العطاء</th><th>اسم العطاء</th><th>ثمن النسخة</th><th>تاريخ الإعلان</th><th>آخر موعد</th><th>الوثائق</th></tr><tr><td>EDU-88/2099</td><td>صيانة مدارس حكومية</td><td>25 دينار</td><td>2026/12/01</td><td>2099/12/30</td><td><a href="/uploads/edu-88.pdf">تحميل وثائق العطاء</a></td></tr></table>';
 const result=await syncOne(source,{fetchDetails:false,fetchHtml:async()=>html});
 assert.equal(result.received,1);
 assert.equal(result.documentsAdded,1);
 const row=getDB().prepare("SELECT id,title,tender_number,closing_at FROM tender_opportunities WHERE source_key='moehrd' AND external_id='moehrd:EDU-88/2099'").get();
 assert.ok(row);
 assert.equal(row.title,'صيانة مدارس حكومية');
 assert.equal(row.closing_at,'2099-12-30');
 const doc=getDB().prepare('SELECT document_url,availability FROM tender_opportunity_public_documents WHERE opportunity_id=?').get(row.id);
 assert.equal(doc.document_url,'https://moehrd.gov.jo/uploads/edu-88.pdf');
 assert.equal(doc.availability,'public-source-link');
});

test('MOA official tender detail links import current notices into MMC',async()=>{
 const source=SOURCES.find(x=>x.key==='moa');
 assert.ok(source);
 const html='<div><a href="/Ar/TendersDetails/991">عطاء صيانة مباني وزارة الزراعة 15/12/2099</a></div>';
 const result=await syncOne(source,{fetchHtml:async()=>html});
 assert.equal(result.received,1);
 const row=getDB().prepare("SELECT id,title,closing_at FROM tender_opportunities WHERE source_key='moa' AND external_id='moa:991'").get();
 assert.ok(row);
 assert.match(row.title,/عطاء صيانة مباني وزارة الزراعة/);
 assert.equal(row.closing_at,'2099-12-15');
});

test('MOEHRD paginated listings import notices from all configured pages',async()=>{
 const source=SOURCES.find(x=>x.key==='moehrd');
 const row=n=>'<table><tr><th>رقم العطاء</th><th>اسم العطاء</th><th>ثمن النسخة</th><th>تاريخ الإعلان</th><th>آخر موعد</th><th>الوثائق</th></tr><tr><td>EDU-'+n+'/2099</td><td>صيانة مدارس حكومية '+n+'</td><td>25 دينار</td><td>2026/12/01</td><td>2099/12/30</td><td></td></tr></table>';
 const calls=[];
 const result=await syncOne(source,{fetchDetails:false,fetchHtml:async url=>{calls.push(url);return row(new URL(url).searchParams.get('page'));}});
 assert.equal(calls.length,10);
 assert.equal(result.received,10);
 assert.ok(getDB().prepare("SELECT id FROM tender_opportunities WHERE source_key='moehrd' AND external_id='moehrd:EDU-2/2099'").get());
});


test('GAM tender rows retain public attachment links for MMC downloads',()=>{
 const source=SOURCES.find(x=>x.key==='gam');
 assert.ok(source);
 const html='<table><tr><th>رقم المناقصة</th><th>اسم المناقصة</th><th>كفالة الدخول</th><th>ثمن النسخة</th></tr><tr><td>1325/2/2026</td><td>إبرام عقد سنوي لطباعة وتركيب لوحات إعلانات</td><td>حسب الشروط</td><td>25 دينار</td><td><a href="/uploads/1325-notice.pdf">تنزيل الإعلان</a><a href="/uploads/1325-docs.zip">وثائق العطاء</a></td></tr></table>';
 const {parseGAM}=require('../src/lib/jordan-public-sources-sync');
 const items=parseGAM(html,source);
 assert.equal(items.length,1);
 assert.equal(items[0].documents.length,2);
 assert.equal(items[0].documents[0].url,'https://gamtenders.gov.jo/uploads/1325-notice.pdf');
 assert.equal(items[0].documents[1].url,'https://gamtenders.gov.jo/uploads/1325-docs.zip');
});


test('FreeTender aggregator feed never scrapes its homepage into per-notice attachments',async()=>{
 const source=SOURCES.find(x=>x.key==='freetender_jo');
 assert.ok(source);
 const payload={items:[{id:'https://freetender.net/tender/123',title:'Public tender notice with a future deadline',date_published:'2026-12-01',_tender:{country:'JO',closing_date:'2099-12-31',buyer:'Public authority'}}]};
 const result=await syncOne(source,{fetchHtml:async()=>JSON.stringify(payload)});
 assert.equal(result.received,1);
 assert.equal(result.detailsReceived,0);
 assert.equal(result.documentsAdded,0);
 const row=getDB().prepare("SELECT id,details_json FROM tender_opportunities WHERE source_key='freetender_jo' AND external_id LIKE '%123'").get();
 assert.ok(row);
 assert.equal(row.details_json,null);
 const insertStale=getDB().prepare('INSERT INTO tender_opportunity_public_documents (id,opportunity_id,label,document_url,availability) VALUES (?,?,?,?,?)');
 insertStale.run('stale-freetender-doc',row.id,'Unverified homepage link','https://freetender.net/files/unrelated.pdf','public-source-link');
 const refreshed=await syncOne(source,{fetchHtml:async()=>JSON.stringify(payload)});
 assert.equal(refreshed.documentsAdded,0);
 const docs=getDB().prepare('SELECT COUNT(*) n FROM tender_opportunity_public_documents WHERE opportunity_id=?').get(row.id);
 assert.equal(docs.n,0);
});


test('NEPCO follows official tender detail links and stores only allowlisted attachment URLs', async()=>{
 const listing='<div class="col-lg-6 tender-hover"><span id="ContentPlaceHolder1_tenders_tenderNo_1">88/2099</span><span id="ContentPlaceHolder1_tenders_tenderDesc_1">توريد معدات كهربائية</span><span id="ContentPlaceHolder1_tenders_closeDate_1">2099-12-30</span><span id="ContentPlaceHolder1_tenders_copyPrice_1">25 JOD</span><a href="/en/TenderPage.aspx?q=signed-query&sig=signed-token">Details</a></div>';
 const detail='<h2>توريد معدات كهربائية</h2><h3>Attachments</h3><a href="/store/DOCS/88-2099.pdf">Attachment No: 1</a><a href="https://evil.example/private.pdf">Attachment No: 2</a>';
 const result=await syncNEPCO({fetchHtml:async url=>url===NEPCO_LIST_URL?listing:detail});
 assert.equal(result.received,1); assert.equal(result.detailsReceived,1); assert.equal(result.documentsAdded,1);
 const row=getDB().prepare("SELECT id,details_json FROM tender_opportunities WHERE source_key='nepco' AND external_id='88/2099'").get();
 assert.ok(row); assert.equal(JSON.parse(row.details_json).hasPublicAttachment,true);
 const docs=getDB().prepare('SELECT document_url,availability FROM tender_opportunity_public_documents WHERE opportunity_id=?').all(row.id);
 assert.equal(docs.length,1); assert.equal(docs[0].document_url,'https://www.nepco.com.jo/store/DOCS/88-2099.pdf');
 assert.equal(docs[0].availability,'public-source-link');
});

test.after(()=>{closeDB();fs.rmSync(TMP,{recursive:true,force:true});});
