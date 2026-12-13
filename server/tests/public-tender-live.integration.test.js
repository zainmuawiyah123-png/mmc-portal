'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { downloadPublicDocument } = require('../src/lib/public-tender-documents');

// Public, official TED notice used only as a live upstream download fixture.
// The test does not create an MMC user, alter a database, or access production.
test('PR122 live TED integration — downloads a real official PDF', { timeout: 60000 }, async () => {
  const url = 'https://ted.europa.eu/en/notice/564613-2023/pdf';
  const result = await downloadPublicDocument('ted', url);

  assert.equal(result.mime, 'application/pdf');
  assert.equal(result.extension, '.pdf');
  assert.ok(Buffer.isBuffer(result.buffer));
  assert.ok(result.buffer.length > 1000, 'TED returned a non-empty PDF document');
  assert.ok(
    result.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-')),
    'downloaded bytes contain a real PDF signature'
  );
  assert.match(result.finalUrl, /^https:\/\/ted\.europa\.eu\//);
});
