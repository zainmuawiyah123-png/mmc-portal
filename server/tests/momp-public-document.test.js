'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SOURCE_HOSTS,
  isAllowedPublicDocumentUrl,
  fileInfo,
  downloadPublicDocument
} = require('../src/lib/public-tender-documents');

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF', 'ascii');

function withFetch(mock, fn) {
  const previous = global.fetch;
  global.fetch = mock;
  return Promise.resolve().then(fn).finally(() => { global.fetch = previous; });
}

test('MOMP host is narrowly allowlisted over HTTPS only', () => {
  assert.deepEqual(SOURCE_HOSTS['egypt-momp'], ['momp.gov.eg']);
  assert.equal(isAllowedPublicDocumentUrl('egypt-momp', 'https://www.momp.gov.eg/files/a.pdf'), true);
  assert.equal(isAllowedPublicDocumentUrl('egypt-momp', 'https://sub.momp.gov.eg/a.pdf'), true);
  assert.equal(isAllowedPublicDocumentUrl('egypt-momp', 'http://www.momp.gov.eg/a.pdf'), false);
  assert.equal(isAllowedPublicDocumentUrl('egypt-momp', 'https://momp.gov.eg.evil.example/a.pdf'), false);
  assert.equal(isAllowedPublicDocumentUrl('egypt-momp', 'https://example.com/a.pdf'), false);
});

test('PDF metadata is accepted only as a candidate; body signature is still required', () => {
  assert.equal(fileInfo('https://www.momp.gov.eg/files/spec.pdf', 'application/pdf', 'egypt-momp').ext, '.pdf');
});

test('downloads a real PDF-shaped response and verifies its signature', async () => {
  await withFetch(async () => new Response(PDF, {
    status: 200,
    headers: { 'content-type': 'application/pdf', 'content-length': String(PDF.length) }
  }), async () => {
    const result = await downloadPublicDocument('egypt-momp', 'https://www.momp.gov.eg/files/spec.pdf');
    assert.deepEqual(result.buffer, PDF);
    assert.equal(result.extension, '.pdf');
    assert.equal(result.mime, 'application/pdf');
    assert.match(result.finalUrl, /^https:\/\/www\.momp\.gov\.eg\//);
  });
});

test('rejects HTML/login pages even when the URL ends in .pdf', async () => {
  await withFetch(async () => new Response('<html>please login</html>', {
    status: 200,
    headers: { 'content-type': 'application/pdf' }
  }), async () => {
    await assert.rejects(
      () => downloadPublicDocument('egypt-momp', 'https://www.momp.gov.eg/files/spec.pdf'),
      err => err && err.code === 'UNSUPPORTED_MEDIA_TYPE'
    );
  });
});

test('rejects redirects to hosts outside the official MOMP domain', async () => {
  await withFetch(async () => new Response(null, {
    status: 302,
    headers: { location: 'https://evil.example/steal.pdf' }
  }), async () => {
    await assert.rejects(
      () => downloadPublicDocument('egypt-momp', 'https://www.momp.gov.eg/files/spec.pdf'),
      err => err && err.code === 'DOCUMENT_REDIRECT_NOT_ALLOWED'
    );
  });
});

test('rejects oversized documents from declared content length', async () => {
  const config = require('../src/config');
  const old = config.MAX_FILE_BYTES;
  config.MAX_FILE_BYTES = 8;
  try {
    await withFetch(async () => new Response(PDF, {
      status: 200,
      headers: { 'content-type': 'application/pdf', 'content-length': String(PDF.length) }
    }), async () => {
      await assert.rejects(
        () => downloadPublicDocument('egypt-momp', 'https://www.momp.gov.eg/files/spec.pdf'),
        err => err && err.code === 'DOCUMENT_TOO_LARGE'
      );
    });
  } finally {
    config.MAX_FILE_BYTES = old;
  }
});
