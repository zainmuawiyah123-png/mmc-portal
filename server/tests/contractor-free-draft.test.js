'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-free-draft-'));
process.env.NODE_ENV = 'test';
process.env.MAIL_HOST = 'json';
process.env.DB_PATH = path.join(TMP, 'test.db');
process.env.REQUIRE_ORG_VERIFICATION = 'false';
process.env.UPLOAD_DIR = path.join(TMP, 'uploads');
process.env.JWT_SECRET = 'free-draft-test-secret';
process.env.BCRYPT_ROUNDS = '4';

const { migrate } = require('../src/migrate');
const { createApp } = require('../src/index');
const { getDB, closeDB } = require('../src/db');
const local = require('../src/lib/storage/local');

let server;
let base;
const cookies = {};
const session = 'free-draft-contractor';
const uniq = () => Math.random().toString(36).slice(2, 10);

async function call(name, method, route, { body, form } = {}) {
  const headers = {};
  if (cookies[name]) headers.Cookie = cookies[name];
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    if (route === '/api/auth/register' && !Object.hasOwn(body, 'company')) body = { ...body, company: 'Free draft test company' };
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  const response = await fetch(base + route, { method, headers, body: payload, redirect: 'manual' });
  for (const value of (response.headers.getSetCookie?.() || [response.headers.get('set-cookie')].filter(Boolean))) {
    const first = value.split(';')[0];
    if (first.startsWith('tpkit_session=')) {
      const token = first.split('=').slice(1).join('=');
      if (!token || /Max-Age=0/i.test(value)) delete cookies[name];
      else cookies[name] = first;
    }
  }
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : await response.text();

  if (route === '/api/auth/register' && response.status === 201 && body?.email) {
    const user = getDB().prepare('SELECT id FROM users WHERE email=?').get(body.email);
    const now = Math.floor(Date.now() / 1000);
    getDB().prepare('UPDATE email_verifications SET verified_at=? WHERE user_id=?').run(now, user.id);
    getDB().prepare("UPDATE users SET account_status='active' WHERE id=?").run(user.id);
    const login = await call(name, 'POST', '/api/auth/login', { body: { email: body.email, password: body.password } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const me = await call(name, 'GET', '/api/auth/me');
    assert.equal(me.status, 200, JSON.stringify(me.data));
    return { status: response.status, data: { ...data, user: me.data.user } };
  }
  return { status: response.status, data };
}

test.before(async () => {
  migrate(process.env.DB_PATH);
  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = 'http://127.0.0.1:' + server.address().port;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  closeDB();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('free contractor is limited to one editable draft, with no file/request access or legacy data exposure', async () => {
  const email = session + '-' + uniq() + '@free-draft.example';
  const registration = await call(session, 'POST', '/api/auth/register', {
    body: { name: 'Free Draft Test', email, password: 'Password123', role: 'contractor', company: 'Free draft test company' }
  });
  assert.equal(registration.status, 201, JSON.stringify(registration.data));
  const userId = registration.data.user.id;

  const created = await call(session, 'POST', '/api/tenders', {
    body: { name: 'One free draft', authority: 'Test authority', notes: 'Draft only' }
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const tenderId = created.data.tender.id;

  const second = await call(session, 'POST', '/api/tenders', {
    body: { name: 'Second draft', authority: 'Test authority' }
  });
  assert.equal(second.status, 402);
  assert.equal(second.data.error.code, 'PLAN_LIMIT');

  const edited = await call(session, 'PATCH', '/api/tenders/' + tenderId, { body: { notes: 'Edited free draft' } });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  const transition = await call(session, 'PATCH', '/api/tenders/' + tenderId, { body: { status: 'ready' } });
  assert.equal(transition.status, 403);
  const removeDraft = await call(session, 'DELETE', '/api/tenders/' + tenderId);
  assert.equal(removeDraft.status, 403);

  const fileId = 'file_legacy_' + uniq();
  const requestId = 'request_legacy_' + uniq();
  const fileKey = 'users/' + userId + '/tenders/' + tenderId + '/legacy.pdf';
  const db = getDB();
  db.prepare(`INSERT INTO files
    (id,tender_id,user_id,name,stored_name,rel_path,category,size,mime,storage_key,storage_driver)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(fileId, tenderId, userId, 'legacy.pdf', 'legacy.pdf', fileKey, 'tender', 12, 'application/pdf', fileKey, 'local');
  db.prepare('INSERT INTO requests (id,tender_id,user_id,kind,text) VALUES (?,?,?,?,?)')
    .run(requestId, tenderId, userId, 'note', 'Legacy request');

  const list = await call(session, 'GET', '/api/tenders');
  assert.equal(list.status, 200);
  assert.equal(list.data.freeDraftOnly, true);
  assert.equal(list.data.tenders[0].fileCount, 0);
  assert.equal(list.data.tenders[0].bytes, 0);

  const detail = await call(session, 'GET', '/api/tenders/' + tenderId);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.freeDraftOnly, true);
  assert.equal(detail.data.tender.status, 'new');
  assert.deepEqual(detail.data.files, []);
  assert.deepEqual(detail.data.requests, []);

  const fileList = await call(session, 'GET', '/api/tenders/' + tenderId + '/files');
  assert.equal(fileList.status, 403);
  const form = new FormData();
  form.append('files', new Blob(['test'], { type: 'application/pdf' }), 'test.pdf');
  const upload = await call(session, 'POST', '/api/tenders/' + tenderId + '/files', { form });
  assert.equal(upload.status, 403);
  assert.match(upload.data.error.message, /مسودة|اشتراك/);

  const download = await call(session, 'GET', '/api/files/' + fileId + '/download');
  assert.equal(download.status, 403);
  const signed = await local.signedUrl(fileKey, { expiresIn: 300 });
  const signedPath = new URL(signed.url, base);
  const signedDownload = await call(session, 'GET', signedPath.pathname + signedPath.search);
  assert.equal(signedDownload.status, 403);
  assert.equal(signedDownload.data.error.code, 'SUBSCRIPTION_REQUIRED');

  const listRequests = await call(session, 'GET', '/api/tenders/' + tenderId + '/requests');
  assert.equal(listRequests.status, 403);
  const createRequest = await call(session, 'POST', '/api/tenders/' + tenderId + '/requests', { body: { kind: 'note', text: 'No free request' } });
  assert.equal(createRequest.status, 403);
  const deleteRequest = await call(session, 'DELETE', '/api/requests/' + requestId);
  assert.equal(deleteRequest.status, 403);

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM files WHERE id=?').get(fileId).n, 1,
    'legacy file data must remain stored while access is locked');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM requests WHERE id=?').get(requestId).n, 1,
    'legacy request data must remain stored while access is locked');
});
