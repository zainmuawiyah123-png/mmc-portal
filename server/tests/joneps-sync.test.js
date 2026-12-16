'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseJonepsRows,LIST_URL}=require('../src/lib/joneps-sync');

function row(number,detailControl){
 return '<table><tr><td>'+number+'</td><td>Road works</td><td>Authority</td><td>Works</td><td>15/12/2026</td><td>30/12/2026</td><td>'+detailControl+'</td></tr></table>';
}

test('extracts a verified individual JONEPS URL from onclick',()=>{
 const id='2026123401-02';
 const detail='/ep/supp/selectDetailTendInvitCommon.do?tendNo=2026123401&tendSeq=02';
 const html=row(id,'<button onclick="openTender(\''+detail+'\')">Open</button>');
 const [notice]=parseJonepsRows(html);
 assert.equal(notice.sourceUrl,new URL(detail,LIST_URL).href);
});

test('extracts a verified individual JONEPS URL from data-href',()=>{
 const id='2026123402-00';
 const detail='/ep/de-invt/selectDetailTendInvit.do?tendNo=2026123402&tendSeq=00';
 const [notice]=parseJonepsRows(row(id,'<button data-href="'+detail+'">Open</button>'));
 assert.equal(notice.sourceUrl,new URL(detail,LIST_URL).href);
});

test('does not treat the listing URL as an individual notice URL',()=>{
 const [notice]=parseJonepsRows(row('2026123403-00','<a href="/ep/invt/selectListTendInvitAL.do">Open</a>'));
 assert.equal(notice.sourceUrl,null);
});

test('rejects a detail URL whose tender number or sequence does not match the row',()=>{
 const detail='/ep/supp/selectDetailTendInvitCommon.do?tendNo=2026123499&tendSeq=02';
 const [notice]=parseJonepsRows(row('2026123404-02','<a href="'+detail+'">Open</a>'));
 assert.equal(notice.sourceUrl,null);
});
