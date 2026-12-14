'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {syncJordanPublicSources, SOURCES, parseFreeTender, parseSSC, parseIDECO, fetchHtml} = require('../src/lib/jordan-public-sources-sync');

test('Jordan public source group reports partial failures instead of false success', async () => {
  const attempted = [];
  const fetchHtml = async (url) => {
    attempted.push(String(url));
    throw Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('Connect Timeout Error'), {code:'UND_ERR_CONNECT_TIMEOUT'})
    });
  };
  const selectedKeys = ['jepco','jordan_bromine'];
  const result = await syncJordanPublicSources({includeKeys:selectedKeys, fetchHtml});
  for (const key of selectedKeys) {
    const source = SOURCES.find((entry) => entry.key === key);
    assert.ok(attempted.includes(source.url), 'listing request attempted for ' + key);
    assert.equal(result.sources[key].ok, false);
  }
  assert.equal(attempted.length, selectedKeys.length);
  assert.equal(result.ok, false);
  assert.equal(result.partial, true);
  assert.equal(result.failed, 2);
  assert.equal(result.succeeded, 0);
});

test('FreeTender parser imports only Jordan notices with verified closing dates', () => {
  const source = SOURCES.find((entry) => entry.key === 'freetender_jo');
  const raw = JSON.stringify({items:[
    {id:'https://freetender.net/tender/jordan-test-1',url:'https://freetender.net/tender/jordan-test-1',title:'Jordan road maintenance',date_published:'2026-12-10',_tender:{country:'JO',buyer:'Jordan authority',sector:'construction',closing_date:'2026-12-20T12:00:00+03:00'}},
    {id:'https://freetender.net/tender/other-country',url:'https://freetender.net/tender/other-country',title:'Other country',_tender:{country:'SA',closing_date:'2026-12-20'}},
    {id:'https://freetender.net/tender/no-deadline',url:'https://freetender.net/tender/no-deadline',title:'No deadline',_tender:{country:'JO'}}
  ]});
  const items = parseFreeTender(raw, source, '2026-12-13');
  assert.equal(items.length, 1);
  assert.equal(items[0].country, 'JO');
  assert.equal(items[0].closingAt, '2026-12-20');
  assert.equal(items[0].status, 'open');
  assert.match(items[0].summary, /FreeTender/);
});


test('SSC parser extracts only rows with a verifiable submission deadline', () => {
  const source = SOURCES.find((entry) => entry.key === 'ssc');
  const html = '<table><tr><th>رقم العطاء</th><th>اسم العطاء</th><th>تاريخ الطرح</th><th>آخر موعد للشراء</th><th>آخر موعد للتقديم</th></tr>' +
    '<tr><td>ع.21.ل/فرعية/2026</td><td>صيانة تطبيقات مايكروسوفت</td><td>2026/11/30</td><td>2026/12/07</td><td>2026/12/14</td></tr>' +
    '<tr><td>ع.19.ل/فرعية/2026</td><td>أجهزة قارئ الشيكات</td><td>2026/11/23</td><td>2026/11/30</td><td>2026/12/07</td></tr></table>';
  const items = parseSSC(html, source, '2026-12-13');
  assert.equal(items.length, 2);
  assert.equal(items[0].closingAt, '2026-12-14');
  assert.equal(items[0].status, 'open');
  assert.equal(items[1].status, 'closed');
});

test('IDECO parser extracts tender title, number and closing date from official listing cards', () => {
  const source = SOURCES.find((entry) => entry.key === 'ideco');
  const html = '<section><h3>Tender No. 110-2026 - Integrated GRC Platform</h3><p>Closing Date Till 23 Dec 2026</p>' +
    '<a href="/files/tender.pdf">Download Tender Copy</a></section>' +
    '<section><h3>RFI No. 107-2026 - Sovereign Enterprise AI Platform</h3><p>Closing Date Till 7 Jan 2027</p></section>';
  const items = parseIDECO(html, source, '2026-12-13');
  assert.equal(items.length, 2);
  assert.equal(items[0].tenderNumber, '110/2026');
  assert.equal(items[0].closingAt, '2026-12-23');
  assert.equal(items[1].closingAt, '2027-01-07');
});


test('Jordan transport falls back from IPv4 to automatic routing after a TCP timeout', async () => {
  const attempts=[];
  const result=await fetchHtml('https://example.gov.jo/tenders',{fetchImpl:async(_url,options)=>{
    attempts.push(options.family);
    if(options.family===4) throw Object.assign(new Error('TCP connection timed out'),{code:'ETIMEDOUT'});
    return {ok:true,status:200,text:async()=>'official tender page'};
  }});
  assert.deepEqual(attempts,[4,null]);
  assert.equal(result,'official tender page');
});

test('Jordan transport stops after bounded IPv4 and automatic-route timeouts', async () => {
  const attempts=[];
  await assert.rejects(()=>fetchHtml('https://example.gov.jo/tenders',{fetchImpl:async(_url,options)=>{
    attempts.push(options.family);
    throw Object.assign(new Error('TCP connection timed out'),{code:'ETIMEDOUT'});
  }}),/route=auto/);
  assert.deepEqual(attempts,[4,null]);
});
