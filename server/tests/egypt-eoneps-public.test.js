'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEgyptListing, dateToIso, pageUrl, fetchEgyptListing, MAX_RECORDS, DEFAULT_LOOKBACK_DAYS } = require('../src/lib/egypt-eoneps-public');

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
  const rows = parseEgyptListing(fixture);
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
  assert.throws(() => parseEgyptListing('<html>login</html>'), /No verified published/);
});

test('parses date safely', () => {
  assert.equal(dateToIso('2/12/2026'), '2026-12-02');
  assert.equal(dateToIso('not a date'), null);
});

test('fetch validates final redirect host and parses public HTML', async () => {
  const rows = await fetchEgyptListing({
    fetchImpl: async () => ({ ok: true, status: 200, url: 'https://www.eps-gags.gov.eg/', text: async () => fixture })
  });
  assert.equal(rows.length, 2);
  await assert.rejects(() => fetchEgyptListing({
    fetchImpl: async () => ({ ok: true, status: 200, url: 'https://example.com/', text: async () => fixture })
  }), /redirected outside/);
});


test('uses the official page index and caps collection at 100 records', async () => {
  assert.equal(MAX_RECORDS, 100);
  assert.equal(DEFAULT_LOOKBACK_DAYS, 365);
  assert.match(pageUrl(2), /pageIndex=2/);

  const secondPage = fixture
    .replaceAll('PUT/13101900/2026/2027/000023-00', 'PUT/13101900/2026/2027/000123-00')
    .replaceAll('PUT/10600100/2026/2027/000002-00', 'PUT/10600100/2026/2027/000102-00');
  const requested = [];
  const rows = await fetchEgyptListing({
    maxRecords: 3,
    maxPages: 4,
    now: new Date('2026-12-03T00:00:00Z'),
    fetchImpl: async (url) => {
      requested.push(String(url));
      return { ok: true, status: 200, url: String(url), text: async () => requested.length === 1 ? fixture : secondPage };
    }
  });
  assert.equal(rows.length, 3);
  assert.equal(rows.pagesRead, 2);
  assert.match(requested[1], /pageIndex=2/);
  assert.match(rows[2].sourceUrl, /pageIndex=2/);
});

test('uses a wider configurable publication window and excludes older rows', () => {
  const rows = parseEgyptListing(fixture, undefined, {
    now: new Date('2026-12-03T00:00:00Z'),
    lookbackDays: 30
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].publishedAt, '2026-11-30');
});

test('stops safely when the server repeats a page or returns no matching rows', async () => {
  let calls = 0;
  const rows = await fetchEgyptListing({
    maxPages: 5,
    now: new Date('2026-12-03T00:00:00Z'),
    fetchImpl: async (url) => {
      calls += 1;
      return { ok: true, status: 200, url: String(url), text: async () => fixture };
    }
  });
  assert.equal(rows.length, 2);
  assert.equal(calls, 2);
  assert.equal(rows.pagesRead, 2);
});
