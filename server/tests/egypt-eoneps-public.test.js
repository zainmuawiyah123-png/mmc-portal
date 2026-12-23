'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEgyptListing, dateToIso, readPageCount, fetchEgyptListing } = require('../src/lib/egypt-eoneps-public');

const fixture = `
<table>
<thead><tr>
<th>Operation Name</th><th>Operation No.</th><th>Procurement Type</th><th>Operation Type</th>
<th>Selection method</th><th>Publish date</th><th>Submission deadline (Auction Date)</th><th>Status</th>
</tr></thead>
<tbody>
<tr><td>شراء اجهزة انذار - Noha Taher</td><td>PUT/13101900/2026/2027/000023-00</td>
<td>Purchase</td><td>Movable property(goods)</td><td>Public tender</td><td>30/11/2026</td><td>29/12/2026</td><td>Published</td></tr>
<tr><td>انشاء موقع الكتروني</td><td>PUT/10600100/2026/2027/000002-00</td>
<td>Purchase</td><td>Consultancy study</td><td>Public tender</td><td>15/10/2026</td><td>30/11/2026</td><td>Published</td></tr>
<tr><td>Old notice</td><td>OLD-001</td><td>Purchase</td><td>Goods</td><td>Public tender</td><td>01/10/2026</td><td>01/11/2026</td><td>Award</td></tr>
</tbody></table>`;

test('parses published Egypt rows with source IDs and dates', () => {
  const rows = parseEgyptListing(fixture, undefined, { today: '2026-10-01' });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].country, 'EG');
  assert.equal(rows[0].externalId, 'PUT/13101900/2026/2027/000023-00');
  assert.equal(rows[0].publishedAt, '2026-11-30');
  assert.equal(rows[0].closingAt, '2026-12-29');
  assert.equal(rows[0].language, 'ar');
});

test('does not accept a non-official listing host', () => {
  assert.throws(() => parseEgyptListing(fixture, 'https://example.com/'), /non-official/);
});

test('rejects empty or unrecognized pages rather than syncing zero rows', () => {
  assert.throws(() => parseEgyptListing('<html>login</html>'), /No verified open published/);
});

test('parses date safely', () => {
  assert.equal(dateToIso('2/12/2026'), '2026-12-02');
  assert.equal(dateToIso('not a date'), null);
});

test('fetch validates final redirect host and parses public HTML', async () => {
  const rows = await fetchEgyptListing({
    today: '2026-11-01',
    fetchImpl: async () => ({ ok: true, status: 200, url: 'https://www.eps-gags.gov.eg/', text: async () => fixture })
  });
  assert.equal(rows.length, 2);
  await assert.rejects(() => fetchEgyptListing({
    fetchImpl: async () => ({ ok: true, status: 200, url: 'https://example.com/', text: async () => fixture })
  }), /redirected outside/);
});


test('fetches every EONEPS page through the same CSRF session', async () => {
  const csrf = 'csrf-test-token';
  const firstGet = fixture.replace('<table>', '<input type="hidden" name="_csrf" value="' + csrf + '"><table>');
  const pageOne = fixture + '<div class="pg_info">2 results ( 1 /2 )</div>';
  const pageTwo = fixture.replace('PUT/13101900/2026/2027/000023-00', 'PUT/13101900/2026/2027/000024-00')
    .replace('شراء اجهزة انذار - Noha Taher', 'توريد معدات جديدة') + '<div class="pg_info">2 results ( 2 /2 )</div>';
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body || '', headers: options.headers || {} });
    const index = calls.length - 1;
    const body = index === 0 ? firstGet : index === 1 ? pageOne : pageTwo;
    return {
      ok: true, status: 200, url: 'https://www.eps-gags.gov.eg/eb/operation/moveAnoncemtSuplrList.do',
      headers: { getSetCookie: () => index === 0 ? ['JSESSIONID=session-test; Path=/'] : [] },
      text: async () => body
    };
  };
  const rows = await fetchEgyptListing({ fetchImpl, today: '2026-10-01' });
  assert.equal(calls.length, 3);
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[2].method, 'POST');
  assert.match(calls[1].body, /currentPageNo=1/);
  assert.match(calls[2].body, /currentPageNo=2/);
  assert.match(calls[1].body, /_csrf=csrf-test-token/);
  assert.match(calls[1].headers.Cookie, /JSESSIONID=session-test/);
  assert.equal(rows.length, 3);
  assert.ok(rows.some(row => row.externalId === 'PUT/13101900/2026/2027/000024-00'));
});

test('reads the real EONEPS paging block with nested spans and nbsp', () => {
  const html = '<div class="paging"><div class="pg_info"><span>1,162&nbsp;results</span>(<span class="fc_blue">1</span><span>/12</span>)</div></div>';
  assert.equal(readPageCount(html), 12);
});
