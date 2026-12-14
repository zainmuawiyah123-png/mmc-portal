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
  const url = 'https://ted.europa.eu/en/notice/806685-2026/pdf';
  const result = await downloadPublicDocument('ted', url);
  assert.ok(result.buffer.length > 1000, 'TED response should contain a substantive document');
  assert.ok(result.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-')), 'TED response must contain a PDF signature');
  assert.equal(result.extension, '.pdf');
  assert.equal(result.mime, 'application/pdf');
});
