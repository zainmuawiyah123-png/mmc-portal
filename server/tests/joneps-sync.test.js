'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parseJonepsDetailDocuments}=require('../src/lib/joneps-sync');

test('parses real JONEPS tender rows without inventing a detail endpoint',()=>{
 const {parseJonepsRows}=require('../src/lib/joneps-sync');
 const html='<table><tr><td>202600123-01</td><td><a href="/ep/invt/GoodsDetails.do?tendNo=202600123&tendSeq=01">توريد مواد</a></td><td>وزارة الأشغال</td><td>لوازم</td><td>01/12/2026</td><td>30/12/2026</td></tr></table>';
 const rows=parseJonepsRows(html);
 assert.equal(rows.length,1);
 assert.equal(rows[0].sourceUrl,'https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?tendNo=202600123&tendSeq=01');
});

test('accepts JONEPS list rows whose tender number has no hyphenated sequence',()=>{
 const {parseJonepsRows}=require('../src/lib/joneps-sync');
 const html='<table><tr><td>2026002370</td><td><a href="/ep/invt/GoodsDetails.do?tendNo=2026002370">توريد مستلزمات</a></td><td>وزارة الصحة</td><td>لوازم</td><td>26/03/2026</td><td>20/04/2026</td></tr></table>';
 const rows=parseJonepsRows(html);
 assert.equal(rows.length,1);
 assert.equal(rows[0].id,'2026002370');
 assert.equal(rows[0].sourceUrl,'https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?tendNo=2026002370');
});

test('does not invent a detail URL when a JONEPS row has no actual link',()=>{
 const {parseJonepsRows,LIST_URL}=require('../src/lib/joneps-sync');
 const html='<table><tr><td>2026002370</td><td>توريد مستلزمات</td><td>وزارة الصحة</td><td>لوازم</td><td>26/03/2026</td><td>20/04/2026</td></tr></table>';
 const rows=parseJonepsRows(html);
 assert.equal(rows.length,1);
 assert.equal(rows[0].sourceUrl,LIST_URL);
});

test('extracts public attachment download links from an official JONEPS detail page',()=>{
 const id='123e4567-e89b-12d3-a456-426614174000';
 const html='<a href="/um/attachment/'+id+'/download">وثائق العطاء</a>';
 const docs=parseJonepsDetailDocuments(html,'https://www.joneps.gov.jo/ep/invt/viewTender.do?id=1');
 assert.equal(docs.length,1);
 assert.equal(docs[0].url,'https://www.joneps.gov.jo/um/attachment/'+id+'/download');
 assert.equal(docs[0].availability,'public-source-link');
});

test('recognizes JONEPS fileDown.do attachment links when present in tender details',()=>{
 const url='https://www.joneps.gov.jo/ep/comn/fileDown.do?token=&unikey=EP0980202603261421273875848_1';
 const html='<a href="'+url+'">مستند التزام لقاح تسمم معوي.jpeg</a>';
 const docs=parseJonepsDetailDocuments(html,'https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?tendNo=2026000568&tendSeq=02');
 assert.equal(docs.length,1);
 assert.equal(docs[0].url,url);
});

test('deduplicates JONEPS attachment links and ignores non-attachment links',()=>{
 const id='123e4567-e89b-12d3-a456-426614174000';
 const html='<a href="/um/attachment/'+id+'/download">ملف 1</a><a href="/um/attachment/'+id+'/download">نسخة</a><a href="/ep/invt/selectListTendInvitAL.do">القائمة</a>';
 assert.equal(parseJonepsDetailDocuments(html,'https://www.joneps.gov.jo/ep/invt/viewTender.do').length,1);
});

test('rejects attachment links from untrusted hosts and non-official detail pages',()=>{
 const id='123e4567-e89b-12d3-a456-426614174000';
 const html='<a href="https://evil.example/um/attachment/'+id+'/download">file</a>';
 assert.deepEqual(parseJonepsDetailDocuments(html,'https://www.joneps.gov.jo/ep/invt/viewTender.do'),[]);
 assert.deepEqual(parseJonepsDetailDocuments('<a href="/um/attachment/'+id+'/download">file</a>','https://evil.example/detail'),[]);
});
