'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { downloadPublicDocument } = require('../src/lib/public-tender-documents');

// Live smoke tests exercise the same downloader used by the MMC attachment
// route. Paid or supplier-restricted tender packs are deliberately excluded.
test('APC official shareholder-announcement PDF downloads through MMC', async () => {
  const url = 'https://www.arabpotash.com/EBV4.0/Root_Storage/EN/EB_List_Page/ENGLISH_Invite.pdf';
  const result = await downloadPublicDocument('apc', url);
  assert.ok(result.buffer.length > 1000);
  assert.ok(result.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-')));
  assert.equal(result.extension, '.pdf');
  assert.equal(result.mime, 'application/pdf');
});

test('TED official notice PDF downloads through MMC when TED serves the document', async (t) => {
  const url = 'https://ted.europa.eu/en/notice/564613-2023/pdf';
  const probe = await fetch(url, {
    headers: { Accept: 'application/pdf,*/*;q=0.8', 'User-Agent': 'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)' }
  });
  if (probe.status === 202) {
    await probe.body?.cancel();
    t.skip('TED edge returned HTTP 202 with an empty HTML response from this CI network; download must be verified from the Render runtime');
    return;
  }
  await probe.body?.cancel();
  assert.equal(probe.status, 200, 'TED must serve the public notice, not a challenge or login page');
  const result = await downloadPublicDocument('ted', url);
  assert.ok(result.buffer.length > 1000);
  assert.ok(result.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-')));
  assert.equal(result.extension, '.pdf');
  assert.equal(result.mime, 'application/pdf');
});

test('TED official XML endpoint is available when TED serves XML', async (t) => {
  const url = 'https://ted.europa.eu/en/notice/564613-2023/xml';
  const response = await fetch(url, {
    headers: { Accept: 'application/xml,text/xml,*/*', 'User-Agent': 'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)' }
  });
  if (response.status === 202) {
    await response.body?.cancel();
    t.skip('TED edge returned HTTP 202 with an empty response from this CI network; XML availability remains unverified from Render');
    return;
  }
  const body = Buffer.from(await response.arrayBuffer());
  assert.equal(response.status, 200);
  assert.ok(body.length > 500);
  assert.match(body.subarray(0, 2048).toString('utf8'), /<\?xml|<[^>]+(?:TED|FORM|NOTICE|eForms)/i);
});

test('TED public Search API resolves official notice and format links', async () => {
  const body = {
    query: 'publication-number = 564613-2023',
    fields: ['publication-number'], // TED adds the format links to every search result
    limit: 1,
    page: 1,
    scope: 'ALL',
    paginationMode: 'PAGE_NUMBER'
  };
  const response = await fetch('https://api.ted.europa.eu/v3/notices/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'MMC-Tender-Directory/1.0' },
    body: JSON.stringify(body)
  });
  const raw = await response.text();
  assert.equal(response.status, 200, 'TED public Search API must remain anonymously accessible');
  const data = JSON.parse(raw);
  assert.ok(Array.isArray(data.notices));
  assert.equal(data.notices[0]?.['publication-number'], '564613-2023');
  assert.ok(data.notices[0]?.links?.pdf?.ENG);
  assert.match(data.notices[0].links.pdf.ENG, /^https:\/\/ted\.europa\.eu\//);
});
