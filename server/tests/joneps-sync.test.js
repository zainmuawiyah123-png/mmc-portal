'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'mmc-joneps-sync-'));
process.env.NODE_ENV='test';
process.env.DB_PATH=path.join(TMP,'test.db');
process.env.UPLOAD_DIR=path.join(TMP,'uploads');
process.env.BACKUP_DIR=path.join(TMP,'backups');
const {migrate}=require('../src/migrate');
const {getDB,closeDB}=require('../src/db');
migrate(process.env.DB_PATH);
const {syncJONEPS,LIST_URL,parseJonepsRows}=require('../src/lib/joneps-sync');

const listing='<table><tr><th>رقم العطاء</th><th>اسم العطاء</th><th>الجهة</th><th>القطاع</th><th>تاريخ الطرح</th><th>آخر موعد</th></tr>'+
 '<tr><td>2026-12345</td><td>توريد أجهزة حاسوب للمدارس</td><td>وزارة التربية والتعليم</td><td>توريدات</td><td>01/12/2026</td><td>31/12/2099</td></tr></table>';

test('JONEPS parser preserves official tender identity, authority and dates',()=>{
 const rows=parseJonepsRows(listing);
 assert.equal(rows.length,1);
 assert.equal(rows[0].id,'2026-12345');
 assert.equal(rows[0].title,'توريد أجهزة حاسوب للمدارس');
 assert.equal(rows[0].authority,'وزارة التربية والتعليم');
 assert.equal(rows[0].publishedAt,'2026-12-01');
 assert.equal(rows[0].closingAt,'2099-12-31');
 assert.equal(rows[0].status,'open');
});

test('JONEPS sync persists notices through injected fetch and leaves the public endpoint replaceable for tests',async()=>{
 const calls=[];
 const result=await syncJONEPS({maxPages:5,fetchPage:async url=>{calls.push(url);return listing;}});
 assert.deepEqual(calls,[LIST_URL]);
 assert.equal(result.received,1);
 assert.equal(result.normalized,1);
 assert.equal(result.added,1);
 const row=getDB().prepare("SELECT title,authority,closing_at,status FROM tender_opportunities WHERE source_key='joneps' AND external_id='2026-12345'").get();
 assert.ok(row);
 assert.equal(row.title,'توريد أجهزة حاسوب للمدارس');
 assert.equal(row.authority,'وزارة التربية والتعليم');
 assert.equal(row.closing_at,'2099-12-31');
 assert.equal(row.status,'open');
});

test.after(()=>{closeDB();fs.rmSync(TMP,{recursive:true,force:true});});
