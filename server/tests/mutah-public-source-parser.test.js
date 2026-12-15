'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseMutah}=require('../src/lib/jordan-public-sources-sync');

test('Mutah parser maps SharePoint fields by header and normalizes US dates',()=>{
 const html='<table><tr><th>TenderNo</th><th>Year</th><th>TenderDate</th><th>ClosingDate</th><th>TenderName</th><th>TenderPrice</th></tr>'+
  '<tr><td>12/2026</td><td>2026</td><td>12/01/2026</td><td>12/31/2026</td><td>Maintenance works</td><td>25 JOD</td></tr></table>';
 const source={key:'mutah',authority:'Mutah University',url:'https://mutah.edu.jo/Lists/Tenders/AllItems.aspx'};
 const [item]=parseMutah(html,source,'2026-12-15');
 assert.equal(item.publishedAt,'2026-12-01');
 assert.equal(item.closingAt,'2026-12-31');
 assert.equal(item.status,'open');
 assert.match(item.summary,/آخر موعد لتقديم العروض: 2026-12-31/);
});

test('Mutah parser skips rows without a verifiable closing date',()=>{
 const html='<table><tr><th>TenderNo</th><th>TenderDate</th><th>ClosingDate</th><th>TenderName</th></tr>'+
  '<tr><td>1/2026</td><td>12/01/2026</td><td></td><td>Notice</td></tr></table>';
 const source={key:'mutah',authority:'Mutah University',url:'https://mutah.edu.jo/Lists/Tenders/AllItems.aspx'};
 assert.deepEqual(parseMutah(html,source,'2026-12-15'),[]);
});
