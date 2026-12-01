'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isAllowedPublicDocumentUrl,
  downloadPublicDocument
} = require('../src/lib/public-tender-documents');

test('MOMP document allowlist accepts only HTTPS on the official ministry domain', () => {
  assert.equal(isAllowedPublicDocumentUrl('egypt-momp', 'https://mpcis.momp.gov.eg/files/tender.pdf'), true);
  assert.equal(isAllowedPublicDocumentUrl('egypt-momp', 'https://www.momp.gov.eg/files/tender.pdf'), true);
  assert.equal(isAllowedPublicDocumentUrl('egypt-momp', 'http://mpcis.momp.gov.eg/files/tender.pdf'), false);
  assert.equal(isAllowedPublicDocumentUrl('egypt-momp', 'https://momp.gov.eg.evil.example/tender.pdf'), false);
  assert.equal(isAllowedPublicDocumentUrl('egypt-momp', 'https://evil.example/tender.pdf'), false);
  assert.equal(isAllowedPublicDocumentUrl('egypt-eoneps', 'https://mpcis.momp.gov.eg/files/tender.pdf'), false);
});

test('MOMP downloader accepts a PDF only when the response body has a PDF signature', async () => {
  const originalFetch = global.fetch;
  const bytes = Buffer.from('%PDF-1.7\\nMOMP public tender document');
  global.fetch = async (url, options) => {
    assert.equal(url, 'https://mpcis.momp.gov.eg/files/tender.pdf');
    assert.equal(options.redirect, 'manual');
    return new Response(bytes, {
      status: 200,
      headers: { 'content-type': 'application/pdf', 'content-length': String(bytes.length) }
    });
  };
  try {
    const result = await downloadPublicDocument('egypt-momp', 'https://mpcis.momp.gov.eg/files/tender.pdf');
    assert.deepEqual(result.buffer, bytes);
    assert.equal(result.mime, 'application/pdf');
    assert.equal(result.extension, '.pdf');
    assert.equal(result.finalUrl, 'https://mpcis.momp.gov.eg/files/tender.pdf');
  } finally {
    global.fetch = originalFetch;
  }
});

test('MOMP downloader rejects HTML/login responses even when the URL ends in PDF', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => new Response('<html><title>Login</title></html>', {
    status: 200,
    headers: { 'content-type': 'text/html' }
  });
  try {
    await assert.rejects(
      downloadPublicDocument('egypt-momp', 'https://mpcis.momp.gov.eg/login/tender.pdf'),
      error => error.code === 'UNSUPPORTED_MEDIA_TYPE'
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('MOMP downloader refuses redirects outside the ministry domain', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => new Response(null, {
    status: 302,
    headers: { location: 'https://evil.example/tender.pdf' }
  });
  try {
    await assert.rejects(
      downloadPublicDocument('egypt-momp', 'https://www.momp.gov.eg/files/tender.pdf'),
      error => error.code === 'DOCUMENT_REDIRECT_NOT_ALLOWED'
    );
  } finally {
    global.fetch = originalFetch;
  }
});
