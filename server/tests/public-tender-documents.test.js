'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SOURCE_HOSTS,
  isAllowedPublicDocumentUrl,
  fileInfo,
  downloadPublicDocument,
  safeDocumentFilename
} = require('../src/lib/public-tender-documents');

const ACTIVE_SOURCE_KEYS = [
  'gtd','gtd_results','gtd_referrals','gpd','aseza','adc','mpwh','mola','jrms',
  'apc','modee','ideco','ssc','moehrd','moa','freetender_jo','gam','amman',
  'jpmc','nepco','jepco','sepco','jprc','jppmc','jordan_bromine','memr','mwi',
  'emrc','unicef_jo','unhcr_jo','joneps','austender','vendorpanel-australia',
  'bahrain-tender-board','ted','findatender','contractsfinder','sell2wales',
  'pcs','iraq-itp','egypt-eoneps','ungm','worldbank'
];

test('every active tender source has an explicit official document host allowlist', () => {
  for (const sourceKey of ACTIVE_SOURCE_KEYS) {
    assert.ok(Array.isArray(SOURCE_HOSTS[sourceKey]) && SOURCE_HOSTS[sourceKey].length,
      'missing document host allowlist for source: ' + sourceKey);
    const host = SOURCE_HOSTS[sourceKey][0];
    assert.equal(isAllowedPublicDocumentUrl(sourceKey, 'https://' + host + '/public-document.pdf'), true,
      'official source host must be accepted for ' + sourceKey);
  }
});

test('source host allowlists reject lookalike hosts, non-HTTPS and unknown source keys', () => {
  assert.equal(isAllowedPublicDocumentUrl('apc', 'https://arabpotash.com.attacker.example/file.pdf'), false);
  assert.equal(isAllowedPublicDocumentUrl('apc', 'http://arabpotash.com/file.pdf'), false);
  assert.equal(isAllowedPublicDocumentUrl('apc', 'https://attacker.example/file.pdf'), false);
  assert.equal(isAllowedPublicDocumentUrl('unknown-source', 'https://arabpotash.com/file.pdf'), false);
});

test('extensionless generic-binary public PDF is identified from its real signature', () => {
  const pdf = Buffer.from('%PDF-1.7\\nMMC public tender fixture\\n%%EOF');
  assert.deepEqual(fileInfo('https://arabpotash.com/download?id=42', 'application/octet-stream', 'apc', pdf),
    { mime: 'application/pdf', ext: '.pdf' });
});

test('HTML/login response is rejected even when the URL ends in PDF', () => {
  assert.throws(
    () => fileInfo('https://arabpotash.com/download/notice.pdf', 'text/html', 'apc', Buffer.from('<html>login</html>')),
    error => error.status === 415 && error.code === 'UNSUPPORTED_MEDIA_TYPE'
  );
});

test('unknown extensionless binary payload is not mislabeled as a downloadable document', () => {
  assert.throws(
    () => fileInfo('https://arabpotash.com/download?id=42', 'application/octet-stream', 'apc', Buffer.from('not a file')),
    error => error.status === 415 && error.code === 'UNSUPPORTED_MEDIA_TYPE'
  );
});

test('safe filename retains a supported extension and removes unsafe path characters', () => {
  const name = safeDocumentFilename('Shareholder Announcement/../../notice', 'https://arabpotash.com/notice.pdf', 'application/pdf');
  assert.ok(name.endsWith('.pdf'));
  assert.ok(!name.includes('/'));
  assert.ok(!name.includes('..'), 'repeated dots must be normalized');
});


test('extensionless Office Open XML containers retain DOCX and XLSX types', () => {
  const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64), Buffer.from('word/document.xml')]);
  const xlsx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64), Buffer.from('xl/workbook.xml')]);
  assert.deepEqual(fileInfo('https://arabpotash.com/download?id=doc', 'application/octet-stream', 'apc', docx),
    { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: '.docx' });
  assert.deepEqual(fileInfo('https://arabpotash.com/download?id=xls', 'application/octet-stream', 'apc', xlsx),
    { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: '.xlsx' });
});


test('extensionless DWG and DXF files are detected from their actual file signatures', () => {
  const dwg = Buffer.from('AC1032' + ' '.repeat(80));
  const dxf = Buffer.from('SECTION\r\n  2\r\nHEADER\r\n');
  assert.deepEqual(fileInfo('https://arabpotash.com/download?id=cad1', 'application/octet-stream', 'apc', dwg),
    { mime: 'application/x-dwg', ext: '.dwg' });
  assert.deepEqual(fileInfo('https://arabpotash.com/download?id=cad2', 'application/octet-stream', 'apc', dxf),
    { mime: 'application/dxf', ext: '.dxf' });
});

test('extensionless PowerPoint and OpenDocument packages keep their real extensions', () => {
  const pptx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64), Buffer.from('ppt/presentation.xml')]);
  const odt = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(16), Buffer.from('mimetypeapplication/vnd.oasis.opendocument.text')]);
  assert.deepEqual(fileInfo('https://arabpotash.com/download?id=ppt', 'application/octet-stream', 'apc', pptx),
    { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: '.pptx' });
  assert.deepEqual(fileInfo('https://arabpotash.com/download?id=odt', 'application/octet-stream', 'apc', odt),
    { mime: 'application/vnd.oasis.opendocument.text', ext: '.odt' });
});

test('extensionless GIF and WebP images are identified without mislabeling', () => {
  const gif = Buffer.from('GIF89a' + 'x'.repeat(16));
  const webp = Buffer.from('RIFF' + 'xxxx' + 'WEBP' + 'x'.repeat(16));
  assert.deepEqual(fileInfo('https://arabpotash.com/download?id=gif', 'application/octet-stream', 'apc', gif),
    { mime: 'image/gif', ext: '.gif' });
  assert.deepEqual(fileInfo('https://arabpotash.com/download?id=webp', 'application/octet-stream', 'apc', webp),
    { mime: 'image/webp', ext: '.webp' });
});

test('explicit non-file HTML and unsupported MIME are rejected even for a file-looking URL', () => {
  for (const mime of ['text/html', 'application/xhtml+xml', 'application/json']) {
    assert.throws(
      () => fileInfo('https://arabpotash.com/download/document.pdf', mime, 'apc', Buffer.from('<html>')),
      error => error.status === 415 && error.code === 'UNSUPPORTED_MEDIA_TYPE'
    );
  }
});


test('upstream supplier-protected documents remain blocked instead of being bypassed', async () => {
  const original = global.fetch;
  global.fetch = async () => new Response('vendor login required', { status: 403, headers: { 'Content-Type': 'text/html' } });
  try {
    await assert.rejects(
      downloadPublicDocument('apc', 'https://arabpotash.com/private/tender-document'),
      error => error.status === 409 && error.code === 'DOCUMENT_REQUIRES_VENDOR_ACCESS'
    );
  } finally { global.fetch = original; }
});

test('official-source redirects to non-allowlisted hosts are blocked by the shared downloader', async () => {
  const original = global.fetch;
  global.fetch = async () => new Response(null, { status: 302, headers: { Location: 'https://attacker.example/document.pdf' } });
  try {
    await assert.rejects(
      downloadPublicDocument('apc', 'https://arabpotash.com/public/document.pdf'),
      error => error.status === 403 && error.code === 'DOCUMENT_REDIRECT_NOT_ALLOWED'
    );
  } finally { global.fetch = original; }
});



test('TED HTTP 202 challenge falls back only to another official TED PDF URL after bounded retries', async () => {
  const original = global.fetch;
  const requested = [];
  const pdf = Buffer.from('%PDF-1.7\\nOfficial TED fixture\\n%%EOF');
  global.fetch = async (url) => {
    const parsed = new URL(String(url));
    requested.push(parsed.pathname);
    if (parsed.pathname.endsWith('/pdf')) {
      return new Response('', { status: 202, headers: { 'content-type': 'text/html' } });
    }
    if (parsed.pathname.endsWith('/pdfs')) {
      return new Response(pdf, { status: 200, headers: { 'content-type': 'application/pdf' } });
    }
    throw new Error('Unexpected TED URL: ' + parsed.toString());
  };
  try {
    const result = await downloadPublicDocument('ted', 'https://ted.europa.eu/en/notice/564613-2023/pdf');
    assert.ok(result.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-')));
    assert.equal(result.mime, 'application/pdf');
    assert.ok(requested.includes('/en/notice/564613-2023/pdfs'));
    assert.ok(requested.every(path => path.startsWith('/en/notice/564613-2023/')),
      'fallback must remain on the official TED notice path');
  } finally {
    global.fetch = original;
  }
});


test('official TED HTML notice is downloadable only when the page identifies the requested notice', async () => {
  const original = global.fetch;
  const html = Buffer.from('<!doctype html><html><head><title>564613-2023</title></head><body><main>Official TED notice 564613-2023</main></body></html>');
  global.fetch = async (url) => {
    assert.equal(new URL(String(url)).pathname, '/en/notice/564613-2023/html');
    return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
  };
  try {
    const result = await downloadPublicDocument('ted', 'https://ted.europa.eu/en/notice/564613-2023/html');
    assert.equal(result.mime, 'text/html');
    assert.equal(result.extension, '.html');
    assert.ok(result.buffer.includes(Buffer.from('564613-2023')));
  } finally { global.fetch = original; }
});

test('TED HTML challenge pages are rejected instead of downloaded as notices', async () => {
  const original = global.fetch;
  global.fetch = async () => new Response('<!doctype html><html><body>Verification required - Cloudflare</body></html>', {
    status: 200, headers: { 'content-type': 'text/html' }
  });
  try {
    await assert.rejects(
      downloadPublicDocument('ted', 'https://ted.europa.eu/en/notice/564613-2023/html'),
      error => error.status === 415 && error.code === 'UNSUPPORTED_MEDIA_TYPE'
    );
  } finally { global.fetch = original; }
});

test('TED XML documents are recognized from official XML MIME and verified as XML content', () => {
  const xml = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><TED_EXPORT><NOTICE>MMC</NOTICE></TED_EXPORT>');
  assert.deepEqual(fileInfo('https://ted.europa.eu/en/notice/564613-2023/xml', 'application/xml', 'ted', xml),
    { mime: 'application/xml', ext: '.xml' });
  assert.deepEqual(fileInfo('https://ted.europa.eu/en/notice/564613-2023/xml', 'text/xml', 'ted', xml),
    { mime: 'text/xml', ext: '.xml' });
});

test('TED XML endpoint is identified from valid XML bytes when upstream uses generic binary MIME', () => {
  const xml = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><TED_EXPORT><NOTICE>MMC</NOTICE></TED_EXPORT>');
  assert.deepEqual(fileInfo('https://ted.europa.eu/en/notice/564613-2023/xml', 'application/octet-stream', 'ted', xml),
    { mime: 'application/xml', ext: '.xml' });
});

test('TED XML sniffing handles BOM and rejects plain HTML roots with generic binary MIME', () => {
  const bomXml = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<?xml version="1.0"?><TED_EXPORT><NOTICE>MMC</NOTICE></TED_EXPORT>')]);
  assert.deepEqual(fileInfo('https://ted.europa.eu/en/notice/564613-2023/xml', 'application/octet-stream', 'ted', bomXml),
    { mime: 'application/xml', ext: '.xml' });
  const html = Buffer.from('<html><body>Verification required</body></html>');
  assert.throws(
    () => fileInfo('https://ted.europa.eu/en/notice/564613-2023/xml', 'application/octet-stream', 'ted', html),
    error => error.status === 415 && error.code === 'UNSUPPORTED_MEDIA_TYPE'
  );
});

test('TED XML endpoint never treats an HTML challenge page as generic-binary XML', () => {
  const html = Buffer.from('<!doctype html><html><body>Verification required</body></html>');
  assert.throws(
    () => fileInfo('https://ted.europa.eu/en/notice/564613-2023/xml', 'application/octet-stream', 'ted', html),
    error => error.status === 415 && error.code === 'UNSUPPORTED_MEDIA_TYPE'
  );
});
