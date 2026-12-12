'use strict';
/**
 * Focused regression tests for manual subscription-invoice approval.
 * Runs in its own isolated SQLite database and HTTP server.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-invoice-activation-'));
process.env.NODE_ENV = 'test';
process.env.MAIL_HOST = 'json';
process.env.DB_PATH = path.join(TMP, 'test.db');
process.env.REQUIRE_ORG_VERIFICATION = 'false';
process.env.UPLOAD_DIR = path.join(TMP, 'uploads');
process.env.JWT_SECRET = 'invoice-activation-test-secret';
process.env.BCRYPT_ROUNDS = '4';

const { migrate } = require('../src/migrate');
const { createApp } = require('../src/index');
const { getDB, closeDB } = require('../src/db');

let server;
let base;
const cookies = {};
const uniq = () => Math.random().toString(36).slice(2, 10);

function cookieFor(session) {
  return cookies[session] ? { Cookie: cookies[session] } : {};
}

async function call(session, method, route, { body, form } = {}) {
  const headers = cookieFor(session);
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    if (route === '/api/auth/register' && body && !Object.hasOwn(body, 'company')) {
      body = { ...body, company: 'Invoice activation test company' };
    }
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const response = await fetch(base + route, { method, headers, body: payload });
  for (const value of (response.headers.getSetCookie?.() || [response.headers.get('set-cookie')].filter(Boolean))) {
    const first = value.split(';')[0];
    if (first.startsWith('tpkit_session=')) {
      const token = first.split('=').slice(1).join('=');
      if (!token || /Max-Age=0/i.test(value)) delete cookies[session];
      else cookies[session] = first;
    }
  }
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : await response.text();

  if (route === '/api/auth/register' && response.status === 201 && body?.email) {
    const db = getDB();
    const user = db.prepare('SELECT id FROM users WHERE email=?').get(body.email);
    const now = Math.floor(Date.now() / 1000);
    db.prepare('UPDATE email_verifications SET verified_at=? WHERE user_id=?').run(now, user.id);
    db.prepare("UPDATE users SET account_status='active' WHERE id=?").run(user.id);
    const login = await call(session, 'POST', '/api/auth/login', {
      body: { email: body.email, password: body.password }
    });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    return { status: response.status, data: { ...data, user: (await call(session, 'GET', '/api/auth/me')).data.user } };
  }
  return { status: response.status, data };
}

async function register(session, role) {
  const email = session + '-' + uniq() + '@invoice-test.example';
  const result = await call(session, 'POST', '/api/auth/register', {
    body: { name: session, email, password: 'Password123', role }
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return { email, userId: result.data.user.id };
}

async function makeAdmin() {
  const admin = await register('invoice-admin', 'buyer');
  getDB().prepare("UPDATE users SET role='admin' WHERE id=?").run(admin.userId);
  const login = await call('invoice-admin', 'POST', '/api/auth/login', {
    body: { email: admin.email, password: 'Password123' }
  });
  assert.equal(login.status, 200, JSON.stringify(login.data));
}

async function makeInvoice(session) {
  const invoice = await call(session, 'POST', '/api/billing/invoices', {
    body: { planKey: 'starter', billingCycle: 'monthly', currency: 'USD' }
  });
  assert.equal(invoice.status, 201, JSON.stringify(invoice.data));
  const form = new FormData();
  form.append('receipt', new Blob(['%PDF-1.4 MMC payment receipt'], { type: 'application/pdf' }), 'receipt.pdf');
  form.append('transferReference', 'INV-REF-' + uniq());
  form.append('transferDate', '2026-12-12');
  const uploaded = await call(session, 'POST', '/api/billing/invoices/' + invoice.data.invoice.id + '/receipt', { form });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  return invoice.data.invoice.id;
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

test('manual invoice approval requires account approval and a receipt, then creates exactly one entitlement', async () => {
  await makeAdmin();
  const customer = await register('invoice-customer', 'contractor');
  const invoiceId = await makeInvoice('invoice-customer');
  const db = getDB();

  assert.equal(db.prepare('SELECT status FROM invoices WHERE id=?').get(invoiceId).status, 'pending');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE user_id=? AND plan_key='starter'").get(customer.userId).n, 0,
    'creating an invoice and uploading a receipt must not activate the service');

  // Payment receipt alone cannot activate an account that is still awaiting MMC approval.
  db.prepare("UPDATE users SET account_status='pending' WHERE id=?").run(customer.userId);
  const blockedPending = await call('invoice-admin', 'POST', '/api/billing/admin/invoices/' + invoiceId + '/approve', { body: {} });
  assert.equal(blockedPending.status, 409);
  assert.equal(db.prepare('SELECT status FROM invoices WHERE id=?').get(invoiceId).status, 'pending');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE user_id=? AND plan_key='starter'").get(customer.userId).n, 0);

  db.prepare("UPDATE users SET account_status='active' WHERE id=?").run(customer.userId);
  const attempts = await Promise.all([1, 2].map(() =>
    call('invoice-admin', 'POST', '/api/billing/admin/invoices/' + invoiceId + '/approve', { body: {} })
  ));
  assert.deepEqual(attempts.map((result) => result.status).sort(), [200, 409],
    'only one concurrent admin approval may claim the invoice');

  assert.equal(db.prepare('SELECT status FROM invoices WHERE id=?').get(invoiceId).status, 'paid');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE user_id=? AND plan_key='starter' AND status='active'").get(customer.userId).n, 1);

  const duplicate = await call('invoice-admin', 'POST', '/api/billing/admin/invoices/' + invoiceId + '/approve', { body: {} });
  assert.equal(duplicate.status, 409);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE user_id=? AND plan_key='starter'").get(customer.userId).n, 1);
});

test('manual invoice approval cannot activate a paid invoice without its stored receipt', async () => {
  await makeAdmin();
  const customer = await register('invoice-no-receipt', 'contractor');
  const created = await call('invoice-no-receipt', 'POST', '/api/billing/invoices', {
    body: { planKey: 'starter', billingCycle: 'monthly', currency: 'USD' }
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const invoiceId = created.data.invoice.id;
  const result = await call('invoice-admin', 'POST', '/api/billing/admin/invoices/' + invoiceId + '/approve', { body: {} });
  assert.equal(result.status, 409);
  assert.equal(getDB().prepare('SELECT status FROM invoices WHERE id=?').get(invoiceId).status, 'pending');
  assert.equal(getDB().prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE user_id=? AND plan_key='starter'").get(customer.userId).n, 0);
});

test('cancelled and refunded invoices cannot be manually approved', async () => {
  await makeAdmin();
  const customer = await register('invoice-closed-states', 'contractor');
  const db = getDB();

  for (const status of ['cancelled', 'refunded']) {
    const invoiceId = await makeInvoice('invoice-closed-states');
    db.prepare('UPDATE invoices SET status=? WHERE id=?').run(status, invoiceId);
    const result = await call('invoice-admin', 'POST', '/api/billing/admin/invoices/' + invoiceId + '/approve', { body: {} });
    assert.equal(result.status, 409, status + ' invoices must not be approvable');
    assert.equal(db.prepare('SELECT status FROM invoices WHERE id=?').get(invoiceId).status, status);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE user_id=? AND plan_key='starter'").get(customer.userId).n, 0);
  }
});
