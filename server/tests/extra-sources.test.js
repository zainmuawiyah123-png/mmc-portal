'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const TMP_DB=path.join(os.tmpdir(),'extra-'+process.pid+'-'+Date.now()+'.db');
process.env.DB_PATH=TMP_DB;
require('../src/migrate').migrate(TMP_DB);
const test=require('node:test'),assert=require('node:assert/strict');
const {loadSources,parseExtra,syncExtraSource,syncExtraSources}=require('../src/lib/extra-sources-sync');
const {getDB}=require('../src/db');
const SRC={key:'moin',name:'وزارة الاستثمار',authority:'Ministry of Investment',url:'https://moin.gov.jo/En/Modules/Tenders',country:'JO'};
const PAGE='<ul class="menu"><li><a href="/En/Modules/Tenders">Currently Offered Tenders</a></li><li><a href="/En/Home">Home</a></li></ul>'+
'<ul class="list"><li><span>2026/02/26 - 2026/03/19</span><a href="/En/Modules/TendersDetails/55">Ministry announces the tender for operating the fare collection system</a>'+
'<p>Invitation for Prequalification for the Fare Collection System Operator, tender no. MOIN-2026-04</p></li></ul>';
test('config loader rejects reserved, duplicate, non-https, disabled and malformed entries',()=>{
 const f=path.join(os.tmpdir(),'extra-cfg-'+process.pid+'.json');
 fs.writeFileSync(f,JSON.stringify({sources:[{key:'ted',name:'x',url:'https://ted.europa.eu/'},{key:'okone',name:'A',url:'https://a.example.jo/tenders'},{key:'okone',name:'dup',url:'https://b.example.jo/tenders'},{key:'plain',name:'B',url:'http://b.example.jo/tenders'},{key:'off',name:'C',url:'https://c.example.jo/t',enabled:false},{key:'Bad Key',name:'D',url:'https://d.example.jo/t'}]}));
 try{assert.deepEqual(loadSources(f).map(s=>s.key),['okone']);}finally{fs.unlinkSync(f);}
});
test('shipped config contains no reserved keys and keeps unverified feeds disabled',()=>{
 const keys=loadSources().map(s=>s.key);assert.ok(!keys.includes('ted')&&!keys.includes('modee'));
 assert.ok(!keys.includes('mop')&&!keys.includes('moa')&&!keys.includes('moin'));
});
test('dated source records are parsed while undated menu links are excluded',()=>{
 const items=parseExtra(PAGE,SRC,'2026-03-01');assert.equal(items.length,1);
 assert.equal(items[0].publishedAt,'2026-02-26');assert.equal(items[0].closingAt,'2026-03-19');
 assert.equal(items[0].status,'open');assert.equal(items[0].country,'JO');
});
test('undated tender links yield no records',()=>{
 const html='<ul><li><a href="/a">Tender documents and procedures for bidders</a></li><li><a href="/b">How to submit a tender bid</a></li></ul>';
 assert.equal(parseExtra(html,SRC).length,0);
});
test('unreadable page leaves database unchanged',async()=>{
 await assert.rejects(syncExtraSource(SRC,{html:'<html><body>Enable JavaScript</body></html>'}),/لم يُقرأ/);
 assert.equal(getDB().prepare("SELECT COUNT(*) n FROM tender_opportunities WHERE source_key='moin'").get().n,0);
});
test('sync is idempotent',async()=>{
 const a=await syncExtraSource(SRC,{html:PAGE}),b=await syncExtraSource(SRC,{html:PAGE});
 assert.equal(a.added,1);assert.equal(b.added,0);
 assert.equal(getDB().prepare("SELECT COUNT(*) n FROM tender_opportunities WHERE source_key='moin'").get().n,1);
});
test('one failing source does not stop other configured sources',async()=>{
 const f=path.join(os.tmpdir(),'extra-cfg2-'+process.pid+'.json');
 fs.writeFileSync(f,JSON.stringify({sources:[{key:'dead1',name:'Dead',url:'https://127.0.0.1:9/none'}]}));
 try{const r=await syncExtraSources({file:f});assert.equal(r.ok,false);assert.equal(r.failed,1);assert.equal(r.sources.dead1.ok,false);}
 finally{fs.unlinkSync(f);}
});
test.after(()=>{try{require('../src/db').closeDB();}catch(_){}for(const f of [TMP_DB,TMP_DB+'-wal',TMP_DB+'-shm'])try{fs.unlinkSync(f);}catch(_){}});
