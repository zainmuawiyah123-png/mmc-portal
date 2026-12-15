'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fileInfo, downloadPublicDocument, isAllowedPublicDocumentUrl } = require('../src/lib/public-tender-documents');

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


test('APC SharePoint file and folder links request download representation only on its official tenant', async () => {
  const originalFetch = global.fetch;
  const pdf = Buffer.from('%PDF-1.7\\nMMC APC test\\n%%EOF');
  const requested = [];
  global.fetch = async input => {
    requested.push(String(input));
    return new Response(pdf, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
  };
  try {
    for (const path of ['/:b:/p/team/file', '/:f:/p/team/folder', '/:x:/r/sites/team/book']) {
      const url = 'https://arabpotash-my.sharepoint.com' + path + '?e=abcd';
      const result = await downloadPublicDocument('apc', url);
      assert.equal(result.extension, '.pdf');
      assert.equal(new URL(requested.at(-1)).searchParams.get('download'), '1');
    }
    assert.equal(requested.length, 3);
  } finally {
    global.fetch = originalFetch;
  }
});

test('APC OneDrive onedrive.aspx folder URL resolves to a browser download URL with folder id preserved', () => {
  const { apcOneDriveFolderDownloadUrl } = require('../src/lib/public-tender-documents');
  const folderUrl = 'https://arabpotash-my.sharepoint.com/personal/ehab_bt_arabpotash_com/_layouts/15/onedrive.aspx?id=%2Fpersonal%2Fehab%5Fbt_arabpotash%5Fcom%2FDocuments%2FDesktop%2FTenders%20Announcements%2FArwa%2FIFB%20202603498%2FTender%20Docs&ga=1';
  const result = apcOneDriveFolderDownloadUrl('apc', folderUrl);
  assert.ok(result);
  const parsed = new URL(result);
  assert.equal(parsed.pathname, new URL(folderUrl).pathname);
  assert.equal(parsed.searchParams.get('id'), new URL(folderUrl).searchParams.get('id'));
  assert.equal(parsed.searchParams.get('ga'), '1');
  assert.equal(parsed.searchParams.get('download'), '1');
});

test('APC OneDrive folder URL is handed to the browser only for the official tenant', () => {
  const { apcOneDriveFolderDownloadUrl } = require('../src/lib/public-tender-documents');
  const raw = 'https://arabpotash-my.sharepoint.com/personal/ehab_bt_arabpotash_com/_layouts/15/onedrive.aspx?id=%2Fpersonal%2Fehab%5Fbt_arabpotash%5Fcom%2FDocuments%2FTender%20Docs&ga=1';
  const result = apcOneDriveFolderDownloadUrl('apc', raw);
  assert.ok(result);
  const parsed = new URL(result);
  assert.equal(parsed.searchParams.get('id'), new URL(raw).searchParams.get('id'));
  assert.equal(parsed.searchParams.get('ga'), '1');
  assert.equal(parsed.searchParams.get('download'), '1');
  assert.ok(apcOneDriveFolderDownloadUrl('legacy-apc-alias', raw));
  assert.equal(apcOneDriveFolderDownloadUrl('apc', 'https://evil.example/personal/a/_layouts/15/onedrive.aspx?id=x'), null);
  assert.equal(apcOneDriveFolderDownloadUrl('apc', 'https://arabpotash-my.sharepoint.com/_layouts/15/onedrive.aspx'), null);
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


test('APC SharePoint download follows a legitimate chain longer than three redirects', async () => {
  const originalFetch = global.fetch;
  const pdf = Buffer.from('%PDF-1.7\\nMMC APC redirect-chain fixture\\n%%EOF');
  const requested = [];
  global.fetch = async input => {
    const url = new URL(String(input));
    requested.push(url.toString());
    const step = Number(url.searchParams.get('step') || 0);
    if (step < 5) {
      return new Response(null, { status: 302, headers: {
        location: 'https://arabpotash-my.sharepoint.com/:b:/p/team/file?step=' + (step + 1)
      }});
    }
    return new Response(pdf, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
  };
  try {
    const result = await downloadPublicDocument('apc', 'https://arabpotash-my.sharepoint.com/:b:/p/team/file?step=0');
    assert.equal(result.extension, '.pdf');
    assert.deepEqual(result.buffer, pdf);
    assert.equal(requested.length, 6);
  } finally {
    global.fetch = originalFetch;
  }
});

test('APC SharePoint redirect loop is stopped without fetching the same URL twice', async () => {
  const originalFetch = global.fetch;
  const requested = [];
  global.fetch = async input => {
    const url = String(input);
    requested.push(url);
    return new Response(null, { status: 302, headers: { location: url } });
  };
  try {
    await assert.rejects(
      downloadPublicDocument('apc', 'https://arabpotash-my.sharepoint.com/:b:/p/team/loop'),
      error => error.code === 'DOCUMENT_REDIRECT_LOOP'
    );
    assert.equal(requested.length, 1);
  } finally {
    global.fetch = originalFetch;
  }
});


test('APC accepts only official Microsoft SharePoint and OneDrive redirect domains', () => {
  for (const url of [
    'https://arabpotash-my.sharepoint.com/:b:/file',
    'https://tenant.sharepoint.com/download/file',
    'https://tenant.sharepointonline.com/download/file',
    'https://redirect.svc.ms/file',
    'https://download.files.1drv.com/file'
  ]) assert.equal(isAllowedPublicDocumentUrl('apc', url), true, url);
  for (const url of [
    'https://evil.example/file',
    'https://sharepoint.com.evil.example/file',
    'http://tenant.sharepoint.com/file',
    'https://tenant.sharepoint.com.evil.example/file'
  ]) assert.equal(isAllowedPublicDocumentUrl('apc', url), false, url);
});

test('APC importer ignores OneDrive folder UI links even when the label says tender documents', () => {
  const { parseApcDetail } = require('../src/lib/apc-sync');
  const html = '<a href="https://arabpotash-my.sharepoint.com/personal/team/_layouts/15/onedrive.aspx?id=%2FDocuments%2FTender%20Docs">Tender Documents</a>' +
    '<a href="https://arabpotash-my.sharepoint.com/personal/team/Documents/Forms/All.aspx?ga=1&FolderCTID=0x012000&id=%2Fpersonal%2Fteam%2FDocuments%2FTender%20Docs">Tender Docs - All files</a>' +
    '<a href="https://arabpotash.com/files/specification.pdf">Download PDF</a>';
  const result = parseApcDetail(html, 'https://arabpotash.com/En/TendersDetails?PID=123');
  assert.equal(result.documents.length, 1);
  assert.equal(result.documents[0].url, 'https://arabpotash.com/files/specification.pdf');
});


test('APC direct SharePoint files stay on the MMC download path; only folder UI hands off', () => {
  const { apcOneDriveFolderDownloadUrl } = require('../src/lib/public-tender-documents');
  const directFile = 'https://arabpotash-my.sharepoint.com/personal/team/Documents/specification.pdf';
  const shareFile = 'https://arabpotash-my.sharepoint.com/:b:/p/team/file?e=abcd';
  const folderUi = 'https://arabpotash-my.sharepoint.com/personal/team/_layouts/15/onedrive.aspx?id=%2FDocuments%2FTender%20Docs';
  assert.equal(apcOneDriveFolderDownloadUrl('apc', directFile), null);
  assert.equal(apcOneDriveFolderDownloadUrl('apc', shareFile), null);
  assert.ok(apcOneDriveFolderDownloadUrl('apc', folderUi));
});
