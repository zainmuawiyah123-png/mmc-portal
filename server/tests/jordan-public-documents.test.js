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
const {syncOne,SOURCES}=require('../src/lib/jordan-public-sources-sync');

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

test.after(()=>{closeDB();fs.rmSync(TMP,{recursive:true,force:true});});
