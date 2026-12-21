'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-demo-sso-'));
process.env.NODE_ENV = 'test';
process.env.DB_PATH = path.join(tmp, 'demo.db');
process.env.JWT_SECRET = 'isolated-demo-sso-test-secret';
process.env.BCRYPT_ROUNDS = '4';
process.env.DEMO_MODE = 'true';
process.env.DEMO_PRESENTER_ACCESS_KEY = 'test-demo-presenter-key-at-least-32-bytes';
process.env.DEMO_SSO_SECRET = 'test-demo-sso-signing-secret-at-least-32-bytes';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');

const { migrate } = require('../src/migrate');
const { runMigrations } = require('../src/migrations/runner');
const { createApp } = require('../src/index');
const { closeDB } = require('../src/db');

let server;
let base;
let cookie = '';

async function call(route, method = 'GET', body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + route, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual'
  });
  const setCookie = response.headers.getSetCookie
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter(Boolean);
  for (const item of setCookie) {
    const first = item.split(';')[0];
    if (first.startsWith('tpkit_session=')) cookie = first;
  }
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : await response.text();
  return { status: response.status, data };
}

test.before(async () => {
  const db = migrate(process.env.DB_PATH);
  runMigrations(db, { backupDir: null, log: () => {} });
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
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('isolated demo presenter can switch procurement, consultant and contractor workspaces', async () => {
  const enabled = await call('/api/demo-sso/presenter-enabled');
  assert.equal(enabled.status, 200);
  assert.equal(enabled.data.enabled, true);

  const loginPage = await call('/api/demo-sso/presenter-login');
  assert.equal(loginPage.status, 200);
  assert.match(loginPage.data, /Demo access key/);

  const denied = await call('/api/demo-sso/presenter-login', 'POST', { accessKey: 'wrong-demo-key' });
  assert.equal(denied.status, 401);

  const login = await call('/api/demo-sso/presenter-login', 'POST', {
    accessKey: process.env.DEMO_PRESENTER_ACCESS_KEY
  });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  assert.equal(login.data.demo, true);
  assert.ok(cookie.startsWith('tpkit_session='));

  const workspace = await call('/api/demo-sso/presenter-workspace');
  assert.equal(workspace.status, 200);
  assert.match(workspace.data, /Contractor Portal/);
  assert.match(workspace.data, /Procurement Portal/);
  assert.match(workspace.data, /Consultant Office/);

  const procurement = await call('/api/demo-sso/switch-procurement', 'POST', {});
  assert.equal(procurement.status, 200, JSON.stringify(procurement.data));
  assert.equal(procurement.data.redirect, '/procurement/');
  const procurementStatus = await call('/api/demo-sso/presenter-status');
  assert.equal(procurementStatus.status, 200);
  assert.equal(procurementStatus.data.role, 'buyer');
  const procurementPage = await call('/procurement/');
  assert.equal(procurementPage.status, 200);

  const consultant = await call('/api/demo-sso/switch-consultant', 'POST', {});
  assert.equal(consultant.status, 200, JSON.stringify(consultant.data));
  assert.equal(consultant.data.redirect, '/consulting/');
  const consultantStatus = await call('/api/demo-sso/presenter-status');
  assert.equal(consultantStatus.status, 200);
  assert.equal(consultantStatus.data.role, 'consultant');
  const consultantPage = await call('/consulting/');
  assert.equal(consultantPage.status, 200);

  const contractor = await call('/api/demo-sso/switch-contractor', 'POST', {});
  assert.equal(contractor.status, 200, JSON.stringify(contractor.data));
  assert.equal(contractor.data.redirect, '/contractor-erp/workspace.html');
  const contractorStatus = await call('/api/demo-sso/presenter-status');
  assert.equal(contractorStatus.status, 200);
  assert.equal(contractorStatus.data.role, 'contractor');
  const contractorPage = await call('/contractor-erp/workspace.html');
  assert.equal(contractorPage.status, 200);
});
