'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { downloadPublicDocument } = require('../src/lib/public-tender-documents');

// Live smoke tests intentionally exercise the same downloader used by the
// MMC attachment route against public, official-source PDFs. They do not
// authenticate to supplier portals or retrieve paid tender packs.
test('APC official shareholder-announcement PDF downloads as a real PDF', async () => {
  const url = 'https://www.arabpotash.com/EBV4.0/Root_Storage/EN/EB_List_Page/ENGLISH_Invite.pdf';
  const result = await downloadPublicDocument('apc', url);
  assert.ok(result.buffer.length > 1000, 'APC response should contain a substantive document');
  assert.ok(result.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-')), 'APC response must contain a PDF signature');
  assert.equal(result.extension, '.pdf');
  assert.equal(result.mime, 'application/pdf');
});

test('TED official notice PDF downloads as a real PDF', async () => {
  const url = 'https://ted.europa.eu/en/notice/564613-2023/pdf';
  const result = await downloadPublicDocument('ted', url);
  assert.ok(result.buffer.length > 1000, 'TED response should contain a substantive document');
  assert.ok(result.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-')), 'TED response must contain a PDF signature');
  assert.equal(result.extension, '.pdf');
  assert.equal(result.mime, 'application/pdf');
});
test('TED direct endpoint response diagnostics', async () => {
  for (const userAgent of [
    'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
  ]) {
    const response = await fetch('https://ted.europa.eu/en/notice/564613-2023/pdf', {
      headers: { Accept: 'application/pdf,*/*;q=0.8', 'User-Agent': userAgent, 'Accept-Language': 'en-US,en;q=0.9', Referer: 'https://ted.europa.eu/' },
      redirect: 'manual'
    });
    const body = await response.text();
    console.log('[TED live diagnostic]', JSON.stringify({ userAgent: userAgent.slice(0,35), status: response.status, contentType: response.headers.get('content-type'), location: response.headers.get('location'), retryAfter: response.headers.get('retry-after'), body: body.slice(0,500) }));
  }
});

test('TED official XML notice endpoint returns the source notice as XML', async () => {
  const url = 'https://ted.europa.eu/en/notice/564613-2023/xml';
  const response = await fetch(url, { headers: { Accept: 'application/xml,text/xml,*/*', 'User-Agent': 'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)' } });
  const body = Buffer.from(await response.arrayBuffer());
  console.log('[TED XML live diagnostic]', JSON.stringify({ status: response.status, contentType: response.headers.get('content-type'), bytes: body.length, prefix: body.subarray(0,160).toString('utf8') }));
  assert.equal(response.status, 200);
  assert.ok(body.length > 500);
  assert.match(body.subarray(0,2048).toString('utf8'), /<\?xml|<[^>]+(?:TED|FORM|NOTICE|eForms)/i);
});

test('APC response headers diagnostic', async () => {
  const url = 'https://www.arabpotash.com/EBV4.0/Root_Storage/EN/EB_List_Page/ENGLISH_Invite.pdf';
  const response = await fetch(url, { headers: { Accept: 'application/pdf,*/*;q=0.8', 'User-Agent': 'Mozilla/5.0' }, redirect: 'follow' });
  const bytes = Buffer.from(await response.arrayBuffer());
  console.log('[APC live diagnostic]', JSON.stringify({ status: response.status, url: response.url, contentType: response.headers.get('content-type'), contentDisposition: response.headers.get('content-disposition'), bytes: bytes.length, prefix: bytes.subarray(0,80).toString('hex') }));
});

test('APC downloader transport headers diagnostic', async () => {
  let url = 'https://www.arabpotash.com/EBV4.0/Root_Storage/EN/EB_List_Page/ENGLISH_Invite.pdf';
  for (let i = 0; i < 4; i++) {
    const response = await fetch(url, { method: 'GET', redirect: 'manual', headers: {
      Accept: 'application/pdf,application/zip,application/msword,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.*,image/*,text/csv,text/plain,application/octet-stream;q=0.8',
      'User-Agent': 'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'
    }});
    console.log('[APC downloader transport]', JSON.stringify({status:response.status,url,contentType:response.headers.get('content-type'),location:response.headers.get('location'),contentLength:response.headers.get('content-length')}));
    if (![301,302,303,307,308].includes(response.status)) { await response.body?.cancel(); break; }
    const next=response.headers.get('location'); await response.body?.cancel(); if(!next)break; url=new URL(next,url).toString();
  }
});


test('TED public Search API resolves official notice and format links', async () => {
  const body = {
    query: 'publication-number = 564613-2023',
    fields: ['publication-number', 'notice-content', 'notice-type', 'title', 'links'],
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
  console.log('[TED Search API diagnostic]', JSON.stringify({ status: response.status, contentType: response.headers.get('content-type'), body: raw.slice(0,5000) }));
  assert.equal(response.status, 200);
  const data = JSON.parse(raw);
  assert.ok(Array.isArray(data.notices));
  assert.equal(data.notices[0]?.['publication-number'], '564613-2023');
  assert.ok(data.notices[0]?.links);
});
