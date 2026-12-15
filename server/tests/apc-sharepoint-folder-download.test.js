'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { downloadPublicDocument } = require('../src/lib/public-tender-documents');

test('APC SharePoint folder links are opened as folders and their actual file links are downloaded', async () => {
  const originalFetch = global.fetch;
  const folderUrl = 'https://arabpotash-my.sharepoint.com/:f:/p/team/Folder?e=folder-token';
  const fileUrl = 'https://arabpotash-my.sharepoint.com/:b:/p/team/Tender.pdf?e=file-token';
  const pdf = Buffer.from('%PDF-1.7\\nMMC APC folder test\\n%%EOF');
  const requested = [];
  global.fetch = async input => {
    const url = new URL(String(input));
    requested.push(url);
    if (url.pathname.startsWith('/:f:/')) {
      return new Response('<html><body><a href="' + fileUrl + '">Tender.pdf</a></body></html>', {
        status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }
      });
    }
    return new Response(pdf, { status: 200, headers: { 'content-type': 'application/pdf' } });
  };
  try {
    const result = await downloadPublicDocument('apc', folderUrl);
    assert.equal(result.extension, '.pdf');
    assert.ok(result.buffer.subarray(0, 5).equals(Buffer.from('%PDF-')));
    assert.equal(requested.length, 2);
    assert.equal(requested[0].searchParams.has('download'), false);
    assert.equal(requested[1].searchParams.get('download'), '1');
  } finally {
    global.fetch = originalFetch;
  }
});
