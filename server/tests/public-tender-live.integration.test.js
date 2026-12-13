'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { downloadPublicDocument } = require('../src/lib/public-tender-documents');

// TED documents these as public direct PDF links. Each attempt is read-only:
// no MMC account, payment, database, or production service is involved.
test('PR122 live TED integration — downloads a real official PDF', { timeout: 90000 }, async () => {
  const publications = ['564613-2023', '735065-2022'];
  const failures = [];

  for (const publication of publications) {
    try {
      const result = await downloadPublicDocument(
        'ted',
        'https://ted.europa.eu/en/notice/' + publication + '/pdf'
      );
      assert.equal(result.mime, 'application/pdf');
      assert.equal(result.extension, '.pdf');
      assert.ok(Buffer.isBuffer(result.buffer));
      assert.ok(result.buffer.length > 1000, 'TED returned a non-empty PDF document');
      assert.ok(
        result.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-')),
        'downloaded bytes contain a real PDF signature'
      );
      assert.match(result.finalUrl, /^https:\/\/ted\.europa\.eu\//);
      return;
    } catch (error) {
      failures.push(publication + ': ' + (error.code || error.message));
    }
  }

  assert.fail('No tested official TED direct-PDF link returned a PDF: ' + failures.join(' | '));
});
