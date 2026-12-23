'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEgyptListing, dateToIso, fetchEgyptListing } = require('../src/lib/egypt-eoneps-public');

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
