'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fileInfo, downloadPublicDocument } = require('../src/lib/public-tender-documents');

test('verified signature overrides a misleading filename extension', () => {
  const pdf = Buffer.from('%PDF-1.7\nMMC fixture\n%%EOF');
  const result = fileInfo('https://gtd.gov.jo/files/attachment.docx', 'application/octet-stream', 'gtd', pdf);
  assert.equal(result.ext, '.pdf');
  assert.equal(result.mime, 'application/pdf');
});

test('extensionless public binary PDF is identified by its signature', () => {
  const pdf = Buffer.from('%PDF-1.7\nMMC fixture\n%%EOF');
  assert.deepEqual(fileInfo('https://arabpotash.com/download?id=42', 'application/octet-stream', 'apc', pdf),
    { mime: 'application/pdf', ext: '.pdf' });
});

test('extensionless DOCX and XLSX are identified from ZIP package members', () => {
  const docx = Buffer.concat([Buffer.from([0x50,0x4b,0x03,0x04]), Buffer.alloc(32), Buffer.from('word/document.xml')]);
  const xlsx = Buffer.concat([Buffer.from([0x50,0x4b,0x03,0x04]), Buffer.alloc(32), Buffer.from('xl/workbook.xml')]);
  assert.equal(fileInfo('https://nepco.com.jo/file?id=1', 'application/octet-stream', 'nepco', docx).ext, '.docx');
  assert.equal(fileInfo('https://jpmc.com.jo/file?id=2', 'application/octet-stream', 'jpmc', xlsx).ext, '.xlsx');
});

test('Office Open XML served as application/zip is identified by its package member', () => {
  const docx = Buffer.concat([Buffer.from([0x50,0x4b,0x03,0x04]), Buffer.alloc(32), Buffer.from('word/document.xml')]);
  assert.equal(fileInfo('https://nepco.com.jo/download?id=office', 'application/zip', 'nepco', docx).ext, '.docx');
});

test('extensionless DWG and DXF are identified by signatures', () => {
  const dwg = Buffer.from('AC1032' + ' '.repeat(40));
  const dxf = Buffer.from('SECTION\r\n  2\r\nHEADER\r\n');
  assert.equal(fileInfo('https://jopetrol.com.jo/file?id=3', 'application/octet-stream', 'jprc', dwg).ext, '.dwg');
  assert.equal(fileInfo('https://jppmc.jo/file?id=4', 'application/octet-stream', 'jppmc', dxf).ext, '.dxf');
});

test('extensionless HTML/login responses are rejected', () => {
  assert.throws(() => fileInfo('https://arabpotash.com/download?id=42', 'application/octet-stream', 'apc',
    Buffer.from('<!doctype html><html><form>login</form></html>')),
    error => error.status === 415 && error.code === 'UNSUPPORTED_MEDIA_TYPE');
});

test('unknown extensionless binary is rejected, not mislabeled', () => {
  assert.throws(() => fileInfo('https://arabpotash.com/download?id=42', 'application/octet-stream', 'apc',
    Buffer.from('not a document')), error => error.status === 415);
});


test('downloadPublicDocument fetches an extensionless official PDF and returns verified bytes', async () => {
  const { downloadPublicDocument } = require('../src/lib/public-tender-documents');
  const originalFetch = global.fetch;
  const pdf = Buffer.from('%PDF-1.7\\nMMC live-download fixture\\n%%EOF');
  global.fetch = async () => new Response(pdf, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
  try {
    const result = await downloadPublicDocument('apc', 'https://arabpotash.com/download?id=integration-test');
    assert.equal(result.extension, '.pdf');
    assert.equal(result.mime, 'application/pdf');
    assert.deepEqual(result.buffer, pdf);
  } finally {
    global.fetch = originalFetch;
  }
});

test('TED uses the configured Frankfurt relay and verifies the returned PDF bytes', async () => {
  const oldUrl = process.env.TED_RELAY_URL;
  const oldToken = process.env.TED_RELAY_TOKEN;
  const originalFetch = global.fetch;
  const bytes = Buffer.from('%PDF-1.7\\n1 0 obj\\n<<>>\\nendobj\\n');
  process.env.TED_RELAY_URL = 'https://relay.example.test/api/ted/download';
  process.env.TED_RELAY_TOKEN = 'test-relay-token';
  global.fetch = async (url, options) => {
    assert.equal(String(url), process.env.TED_RELAY_URL);
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer test-relay-token');
    assert.equal(options.headers.Accept, 'application/pdf');
    assert.deepEqual(JSON.parse(options.body), { url: 'https://ted.europa.eu/en/notice/806685-2026/pdf' });
    return new Response(bytes, { status: 200, headers: { 'content-type': 'application/pdf', 'content-length': String(bytes.length) } });
  };
  try {
    const result = await downloadPublicDocument('ted', 'https://ted.europa.eu/en/notice/806685-2026/pdf');
    assert.deepEqual(result.buffer, bytes);
    assert.equal(result.mime, 'application/pdf');
    assert.equal(result.extension, '.pdf');
    assert.equal(result.finalUrl, 'https://ted.europa.eu/en/notice/806685-2026/pdf');
  } finally {
    global.fetch = originalFetch;
    if (oldUrl == null) delete process.env.TED_RELAY_URL; else process.env.TED_RELAY_URL = oldUrl;
    if (oldToken == null) delete process.env.TED_RELAY_TOKEN; else process.env.TED_RELAY_TOKEN = oldToken;
  }
});

test('TED relay rejects HTML challenges and never returns them as documents', async () => {
  const oldUrl = process.env.TED_RELAY_URL;
  const oldToken = process.env.TED_RELAY_TOKEN;
  const originalFetch = global.fetch;
  process.env.TED_RELAY_URL = 'https://relay.example.test/api/ted/download';
  process.env.TED_RELAY_TOKEN = 'test-relay-token';
  global.fetch = async () => new Response('<html>challenge</html>', { status: 200, headers: { 'content-type': 'text/html' } });
  try {
    await assert.rejects(
      downloadPublicDocument('ted', 'https://ted.europa.eu/en/notice/806685-2026/pdf'),
      error => error.code === 'TED_RELAY_INVALID_PDF' && error.status === 415
    );
  } finally {
    global.fetch = originalFetch;
    if (oldUrl == null) delete process.env.TED_RELAY_URL; else process.env.TED_RELAY_URL = oldUrl;
    if (oldToken == null) delete process.env.TED_RELAY_TOKEN; else process.env.TED_RELAY_TOKEN = oldToken;
  }
});

test('downloadPublicDocument refuses an official URL that responds with a login page', async () => {
  const { downloadPublicDocument } = require('../src/lib/public-tender-documents');
  const originalFetch = global.fetch;
  global.fetch = async () => new Response('<!doctype html><html><form>login</form></html>', {
    status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }
  });
  try {
    await assert.rejects(
      downloadPublicDocument('apc', 'https://arabpotash.com/download?id=login-test'),
      error => error.status === 415 && error.code === 'UNSUPPORTED_MEDIA_TYPE'
    );
  } finally {
    global.fetch = originalFetch;
  }
});


test('verified PDF signature overrides an upstream text/plain MIME header', () => {
  const pdf = Buffer.from('%PDF-1.7\\nMMC verified signature fixture\\n%%EOF');
  const result = fileInfo('https://arabpotash.com/download?id=plain-text-pdf', 'text/plain; charset=utf-8', 'apc', pdf);
  assert.equal(result.ext, '.pdf');
  assert.equal(result.mime, 'application/pdf');
});
