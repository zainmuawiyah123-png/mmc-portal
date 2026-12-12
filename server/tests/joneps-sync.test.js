'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {extractPageUrls,parseJonepsRows,syncJONEPS,LIST_URL,LIST_URL_FALLBACK}=require('../src/lib/joneps-sync');

const fixture=`<table><tr><td>2026-001-123</td><td><a href="/ep/invt/tenderDetails.do?id=1">صيانة مبنى</a></td><td>وزارة الأشغال</td><td>إنشاءات</td><td>12/12/2026</td><td>30/12/2026</td></tr></table>`;

test('JONEPS parser extracts valid rows and pagination only on official hosts',()=>{
 const rows=parseJonepsRows(fixture);
 assert.equal(rows.length,1);
 assert.equal(rows[0].country,'JO');
 const pages=extractPageUrls('<a href="/ep/invt/selectListTendInvitAL.do?page=2">2</a><a href="https://evil.example/ep/invt/selectListTendInvitAL.do?page=3">3</a>');
 assert.equal(pages.length,2);
 assert.ok(pages.every(u=>new URL(u).hostname==='www.joneps.gov.jo'));
});

test('JONEPS tries the alternate official hostname after primary fetch failure',async()=>{
 const calls=[];
 const result=await syncJONEPS({maxPages:1,fetchImpl:async(url)=>{
  calls.push(url);
  if(url===LIST_URL)throw new Error('network unreachable');
  return {ok:true,status:200,url:LIST_URL_FALLBACK,text:async()=>fixture};
 }});
 assert.equal(result.received,1);
 assert.deepEqual(calls,[LIST_URL,LIST_URL_FALLBACK]);
});

test('JONEPS refuses redirects outside official hosts and leaves import untouched',async()=>{
 await assert.rejects(()=>syncJONEPS({maxPages:1,fetchImpl:async(url)=>({
  ok:true,status:200,url:'https://evil.example/tenders',text:async()=>fixture
 })}),/could not be reached|redirected outside/);
});
