'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parseJonepsDetailDocuments}=require('../src/lib/joneps-sync');

test('extracts public attachment download links from an official JONEPS detail page',()=>{
 const id='123e4567-e89b-12d3-a456-426614174000';
 const html='<a href="/um/attachment/'+id+'/download">وثائق العطاء</a>';
 const docs=parseJonepsDetailDocuments(html,'https://www.joneps.gov.jo/ep/invt/viewTender.do?id=1');
 assert.equal(docs.length,1);
 assert.equal(docs[0].url,'https://www.joneps.gov.jo/um/attachment/'+id+'/download');
 assert.equal(docs[0].availability,'public-source-link');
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
