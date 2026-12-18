'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const TMP_DB=path.join(os.tmpdir(),'ecepp-'+process.pid+'-'+Date.now()+'.db');
process.env.DB_PATH=TMP_DB;
require('../src/migrate').migrate(TMP_DB);
const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeEceppUrl,parseEceppNotice,importEceppNotice,eceppDate}=require('../src/lib/ecepp-import');
const FIX=n=>fs.readFileSync(path.join(__dirname,'fixtures',n),'utf8');
const URL1='https://ecepp.ebrd.com/respond/724V773468';
test('URL validation only accepts ECEPP notice pages over HTTPS',()=>{
 assert.equal(normalizeEceppUrl(URL1+'?x=1').code,'724V773468');
 for(const bad of ['http://ecepp.ebrd.com/respond/724V773468','https://evil.com/respond/724V773468','https://ecepp.ebrd.com.evil.com/respond/724V773468','https://ecepp.ebrd.com/other/724V773468','https://ecepp.ebrd.com/respond/','not a url','https://169.254.169.254/respond/724V773468'])assert.throws(()=>normalizeEceppUrl(bad));
});
test('date parser reads dd/mm/yyyy and rejects impossible dates',()=>{
 assert.equal(eceppDate('30/05/2024 10:00'),'2024-05-30');assert.equal(eceppDate('31/02/2024'),null);assert.equal(eceppDate(''),null);
});
test('parses ECEPP notice fixture',()=>{
 const it=parseEceppNotice(FIX('ecepp-ain-ghazal.txt'),URL1,{now:Date.parse('2024-05-01T12:00:00Z')});
 assert.equal(it.externalId,'ecepp-21528934');assert.equal(it.title,'AIN GHAZAL WASTEWATER TREATMENT PLANT — Project Implementation Support');
 assert.equal(it.authority,'Water Authority Jordan (WAJ)');assert.equal(it.country,'JO');
 assert.equal(it.publishedAt,'2024-03-12');assert.equal(it.closingAt,'2024-05-30');assert.equal(it.status,'open');
 assert.equal(it.tenderNumber,'ECEPP 21528934');assert.match(it.summary,/EBRD Project ID: 51888/);
});
test('expired notice is closed and missing close date is draft',()=>{
 assert.equal(parseEceppNotice(FIX('ecepp-ain-ghazal.txt'),URL1,{now:Date.parse('2024-06-15T12:00:00Z')}).status,'closed');
 assert.equal(parseEceppNotice('Project Name: X\nProcurement Exercise Name: Y\nECEPP ID: 5',URL1).status,'draft');
});
test('heading fallback handles notices without exercise name',()=>{
 const it=parseEceppNotice(FIX('ecepp-zara-main.txt'),'https://ecepp.ebrd.com/respond/AN9W247P4W',{now:Date.parse('2021-03-01T00:00:00Z')});
 assert.equal(it.title,"Installation of a 1MWAC wheeling tracking PV Plant in Zara-Ma'in");
 assert.equal(it.closingAt,'2021-04-18');assert.equal(it.status,'open');
});
test('HTML labels in separate elements are parsed',()=>{
 const html='<div><span>Project Name:</span><span>TEST PLANT</span></div><div><span>Country:</span><span>Egypt</span></div><div><span>ECEPP ID:</span><span>99</span></div><div><span>Procurement Exercise Name:</span><span>Supply of pumps</span></div><div><span>Closing Date:</span><span>01/01/2030 10:00</span></div>';
 const it=parseEceppNotice(html,URL1,{now:Date.parse('2026-12-18T00:00:00Z')});assert.equal(it.country,'EG');assert.equal(it.title,'TEST PLANT — Supply of pumps');assert.equal(it.closingAt,'2030-01-01');
});
test('page without ECEPP fields is rejected',()=>assert.equal(parseEceppNotice('<html>Please enable JavaScript</html>',URL1),null));
test('import is idempotent',async()=>{
 const {getDB}=require('../src/db'),text=FIX('ecepp-ain-ghazal.txt');
 const a=await importEceppNotice({url:URL1,text}),b=await importEceppNotice({url:URL1,text});
 assert.equal(a.action,'added');assert.equal(b.action,'updated');
 assert.equal(getDB().prepare("SELECT COUNT(*) n FROM tender_opportunities WHERE source_key='ecepp'").get().n,1);
});
test.after(()=>{try{require('../src/db').closeDB();}catch(_){}for(const f of [TMP_DB,TMP_DB+'-wal',TMP_DB+'-shm'])try{fs.unlinkSync(f);}catch(_){}});
