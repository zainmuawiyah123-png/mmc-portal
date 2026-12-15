'use strict';
// Proves the HEAD preflight on both tender-download paths is metadata-only:
// it must answer entitlement without fetching the upstream file, without writing
// to storage, and without logging a download for a file that was never served.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-head-preflight-'));
process.env.NODE_ENV = 'test';
process.env.DB_PATH = path.join(TMP, 'test.db');
process.env.UPLOAD_DIR = path.join(TMP, 'uploads');
process.env.JWT_SECRET = 'head-preflight-test-secret';
process.env.BCRYPT_ROUNDS = '4';
process.env.DEMO_MODE = 'false';

const { migrate } = require('../src/migrate');
const { getDB, closeDB } = require('../src/db');
const { signToken } = require('../src/lib/auth');
const { createApp } = require('../src/index');

const PDF = Buffer.from('%PDF-1.4\nMMC HEAD preflight fixture\n%%EOF');
const OPP = 'opp_head_preflight';
const DOC = 'tdoc_head_preflight';
const USER = 'usr_head_preflight';
const SOURCE_URL = 'https://arabpotash.com/Documents/head-preflight.pdf';
const EXTENSIONLESS_OPP = 'opp_head_preflight_extensionless';
const EXTENSIONLESS_DOC = 'tdoc_head_preflight_extensionless';
const EXTENSIONLESS_URL = 'https://arabpotash.com/document/download?id=42';
const TED_OPP = 'opp_ted_waf_preflight';
const TED_DOC = 'tdoc_ted_waf_preflight';
const TED_DOCUMENT_URL = 'https://ted.europa.eu/en/notice/123456-2026/pdf';
const TED_NOTICE_URL = 'https://ted.europa.eu/en/notice/-/detail/123456-2026';

let server, base, upstreamCalls = 0, token = '';
const originalFetch = global.fetch;

function countAuditRows() {
  return getDB().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='opportunity_document_download'").get().n;
}
function storedFiles() {
  const dir = process.env.UPLOAD_DIR;
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile());
}
function documentStorageState(id) {
  return getDB().prepare(`SELECT storage_key,storage_driver,content_type,file_size,checksum_sha256,downloaded_at
    FROM tender_opportunity_public_documents WHERE id=?`).get(id);
}

test.before(async () => {
  migrate(process.env.DB_PATH);
  const db = getDB();
  db.prepare(`INSERT INTO tender_opportunities (id,source_key,external_id,title,source_url,status,details_json)
    VALUES (?, 'apc', 'head-1', 'HEAD preflight tender', 'https://arabpotash.com/EN/Modules/Tenders', 'open', '{}')`).run(OPP);
  db.prepare(`INSERT INTO tender_opportunity_public_documents (id,opportunity_id,label,document_url,availability)
    VALUES (?, ?, 'إعلان العطاء', ?, 'public-source-link')`).run(DOC, OPP, SOURCE_URL);
  db.prepare(`INSERT INTO tender_opportunities (id,source_key,external_id,title,source_url,status,details_json)
    VALUES (?, 'apc', 'head-extensionless-1', 'Extensionless document fixture', 'https://arabpotash.com/EN/Modules/Tenders', 'open', '{}')`).run(EXTENSIONLESS_OPP);
  db.prepare(`INSERT INTO tender_opportunity_public_documents (id,opportunity_id,label,document_url,availability)
    VALUES (?, ?, 'وثيقة عطاء', ?, 'public-source-link')`).run(EXTENSIONLESS_DOC, EXTENSIONLESS_OPP, EXTENSIONLESS_URL);
  db.prepare(`INSERT INTO tender_opportunities (id,source_key,external_id,title,source_url,status,details_json)
    VALUES (?, 'ted', 'ted-waf-1', 'TED WAF fixture', ?, 'open', '{}')`).run(TED_OPP, TED_NOTICE_URL);
  db.prepare(`INSERT INTO tender_opportunity_public_documents (id,opportunity_id,label,document_url,availability)
    VALUES (?, ?, 'TED notice PDF', ?, 'public-source-link')`).run(TED_DOC, TED_OPP, TED_DOCUMENT_URL);
  db.prepare(`INSERT INTO users (id,email,password_hash,name,role) VALUES (?, ?, 'x', 'Paid Subscriber', 'contractor')`)
    .run(USER, 'head-preflight@example.test');
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`INSERT INTO subscriptions (id,user_id,plan_key,status,source,started_at,ends_at)
    VALUES ('sub_head_preflight', ?, 'tenders_10', 'active', 'manual', ?, ?)`).run(USER, now, now + 30 * 86400);
  token = signToken({ id: USER, email: 'head-preflight@example.test' });

  global.fetch = async (input, options) => {
    const url = String(input);
    if (url.startsWith(SOURCE_URL)) {
      upstreamCalls += 1;
      return new Response(PDF, { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(PDF.length) } });
    }
    if (url.startsWith(EXTENSIONLESS_URL)) {
      upstreamCalls += 1;
      return new Response(PDF, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(PDF.length) } });
    }
    if (url.startsWith(TED_DOCUMENT_URL)) {
      upstreamCalls += 1;
      return new Response('<!doctype html><html><body>AWS WAF challenge</body></html>', {
        status: 200, headers: { 'Content-Type': 'text/html' }
      });
    }
    return originalFetch(input, options);
  };

  const app = createApp();
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', () => { base = 'http://127.0.0.1:' + server.address().port; resolve(); }); });
});

test.after(async () => {
  global.fetch = originalFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
  closeDB();
});

test('HEAD on the public route checks entitlement without touching the source', async () => {
  const before = upstreamCalls;
  const res = await fetch(`${base}/api/public/contractor/opportunities/${OPP}/documents/${DOC}/download`, {
    method: 'HEAD', headers: { Authorization: 'Bearer ' + token }, redirect: 'manual'
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-mmc-document-preflight'), 'metadata-only');
  assert.equal(await res.text(), '');
  assert.equal(upstreamCalls, before, 'HEAD must not fetch the upstream document');
  assert.equal(getDB().prepare('SELECT COUNT(*) AS n FROM public_tender_download_trials').get().n, 0);
});

test('HEAD preflight accepts an extensionless public document and lets GET verify its actual bytes', async () => {
  const before = upstreamCalls;
  const url = `${base}/api/public/contractor/opportunities/${EXTENSIONLESS_OPP}/documents/${EXTENSIONLESS_DOC}/download`;
  const head = await fetch(url, {
    method: 'HEAD', headers: { Authorization: 'Bearer ' + token }, redirect: 'manual'
  });
  assert.equal(head.status, 200, 'metadata-only HEAD must not reject an unknown extension');
  assert.equal(head.headers.get('x-mmc-document-preflight'), 'metadata-only');
  assert.equal(upstreamCalls, before, 'HEAD must not fetch the upstream document');

  const get = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'manual'
  });
  assert.equal(get.status, 200, 'GET should perform the actual source fetch and signature check');
  assert.ok(String(get.headers.get('content-type') || '').toLowerCase().startsWith('application/pdf'), 'GET must advertise PDF after signature validation');
  const body = Buffer.from(await get.arrayBuffer());
  assert.equal(body.subarray(0, 5).toString(), '%PDF-');
  assert.equal(body.length, PDF.length);
  assert.equal(upstreamCalls, before + 1);
});

test('HEAD on the subscriber route is metadata-only: no fetch, no storage, no audit', async () => {
  const beforeCalls = upstreamCalls;
  const beforeAudit = countAuditRows();
  const beforeFiles = storedFiles();
  const res = await fetch(`${base}/api/opportunities/${OPP}/documents/${DOC}/download`, {
    method: 'HEAD', headers: { Authorization: 'Bearer ' + token }, redirect: 'manual'
  });
  assert.equal(res.status, 200, 'subscriber preflight should succeed');
  // Same header as PR #215 so both branches stay identical.
  assert.equal(res.headers.get('x-mmc-download-preflight'), 'authorized');
  assert.equal(await res.text(), '');
  assert.equal(upstreamCalls, beforeCalls, 'HEAD must not fetch the upstream document');
  assert.deepEqual(storedFiles(), beforeFiles, 'HEAD must not write the document to storage');
  assert.equal(countAuditRows(), beforeAudit, 'HEAD must not log a download');
});

test('an anonymous HEAD is refused with 402 and still no upstream fetch', async () => {
  const before = upstreamCalls;
  const res = await fetch(`${base}/api/public/contractor/opportunities/${OPP}/documents/${DOC}/download`, {
    method: 'HEAD', redirect: 'manual'
  });
  assert.equal(res.status, 402);
  assert.equal(upstreamCalls, before);
});

test('authenticated TED document downloads use the shared relay and stream verified PDF bytes', async () => {
  const oldUrl = process.env.TED_RELAY_URL;
  const oldToken = process.env.TED_RELAY_TOKEN;
  const previousFetch = global.fetch;
  const beforeAudit = countAuditRows();
  const bytes = Buffer.from('%PDF-1.7\\n1 0 obj\\n<<>>\\nendobj\\n');
  process.env.TED_RELAY_URL = 'https://relay.example.test/api/ted/download';
  process.env.TED_RELAY_TOKEN = 'test-relay-token';
  global.fetch = async (input, options) => {
    if (String(input) === process.env.TED_RELAY_URL) {
      assert.equal(options.headers.Authorization, 'Bearer test-relay-token');
      assert.deepEqual(JSON.parse(options.body), { url: TED_DOCUMENT_URL });
      return new Response(bytes, { status: 200, headers: { 'content-type': 'application/pdf', 'content-length': String(bytes.length) } });
    }
    return previousFetch(input, options);
  };
  try {
    const res = await fetch(`${base}/api/opportunities/${TED_OPP}/documents/${TED_DOC}/download`, {
      headers: { Authorization: 'Bearer ' + token }, redirect: 'manual'
    });
    assert.equal(res.status, 200);
    assert.ok(String(res.headers.get('content-type') || '').toLowerCase().startsWith('application/pdf'));
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
    assert.equal(countAuditRows(), beforeAudit + 1, 'only a verified PDF is recorded as a download');
  } finally {
    global.fetch = previousFetch;
    if (oldUrl == null) delete process.env.TED_RELAY_URL; else process.env.TED_RELAY_URL = oldUrl;
    if (oldToken == null) delete process.env.TED_RELAY_TOKEN; else process.env.TED_RELAY_TOKEN = oldToken;
  }
});

test('a TED WAF challenge on the authenticated subscriber route returns MMC HTML without storage or audit', async () => {
  const beforeCalls = upstreamCalls;
  const beforeAudit = countAuditRows();
  const beforeFiles = storedFiles();
  const beforeTrials = getDB().prepare('SELECT COUNT(*) AS n FROM public_tender_download_trials').get().n;
  const beforeDocumentState = documentStorageState(TED_DOC);
  const res = await fetch(`${base}/api/opportunities/${TED_OPP}/documents/${TED_DOC}/download`, {
    headers: { Authorization: 'Bearer ' + token, Accept: 'text/html' }, redirect: 'manual'
  });
  assert.equal(res.status, 415);
  assert.match(res.headers.get('content-type') || '', /text\/html/i);
  const html = await res.text();
  assert.match(html, /تعذر تنزيل الوثيقة عبر MMC/);
  assert.ok(html.includes(TED_DOCUMENT_URL), 'failure page should link the official TED document');
  assert.ok(html.includes(TED_NOTICE_URL), 'failure page should link the official TED notice');
  assert.equal(res.headers.get('location'), null, 'MMC must not redirect to TED');
  assert.ok(upstreamCalls > beforeCalls, 'TED downloader may try its documented alternate public PDF URL');
  assert.deepEqual(storedFiles(), beforeFiles, 'a WAF challenge must never be stored as a tender document');
  assert.equal(countAuditRows(), beforeAudit, 'a failed TED relay must not create a download audit row');
  assert.equal(getDB().prepare('SELECT COUNT(*) AS n FROM public_tender_download_trials').get().n, beforeTrials);
  assert.deepEqual(documentStorageState(TED_DOC), beforeDocumentState,
    'a WAF challenge must not change any cached-document metadata');
});

test('GET still streams bytes through MMC and only then counts as a download', async () => {
  const beforeAudit = countAuditRows();
  const beforeDocumentState = documentStorageState(DOC);
  const res = await fetch(`${base}/api/opportunities/${OPP}/documents/${DOC}/download`, {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'manual'
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /^application\/pdf\b/i,
    'the successful response must advertise the actual PDF MIME type');
  const body = Buffer.from(await res.arrayBuffer());
  assert.equal(body.subarray(0, 5).toString(), '%PDF-');
  assert.equal(body.length, PDF.length);
  assert.equal(countAuditRows(), beforeAudit + 1, 'a served document is audited once');
  const afterDocumentState = documentStorageState(DOC);
  assert.ok(afterDocumentState.storage_key, 'a verified document should be cached');
  assert.equal(afterDocumentState.content_type, 'application/pdf');
  assert.equal(afterDocumentState.file_size, PDF.length);
  assert.ok(afterDocumentState.checksum_sha256);
  assert.ok(afterDocumentState.downloaded_at);
  assert.notDeepEqual(afterDocumentState, beforeDocumentState,
    'cache metadata should change only after valid document bytes are fetched');
});
