'use strict';

// Isolated entitlement regression test. It never opens the production database.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-demo-entitlement-'));
process.env.NODE_ENV = 'test';
process.env.DEMO_MODE = 'true';
process.env.DB_PATH = path.join(tmp, 'demo-entitlement.db');
process.env.JWT_SECRET = 'isolated-demo-entitlement-test-secret';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');

const { migrate } = require('../src/migrate');
const migrated = migrate(process.env.DB_PATH);
migrated.close();
const { getDB, closeDB } = require('../src/db');
const { planAndUsage } = require('../src/lib/auth');

const db = getDB();
const presenterEmail = 'samarzaro4@gmail.com';
const presenterId = 'demo_presenter_' + crypto.createHash('sha256')
  .update(presenterEmail).digest('hex').slice(0, 24);

function addUser(id, email, role) {
  db.prepare(`INSERT INTO users
    (id,email,password_hash,name,role,plan_key,account_status)
    VALUES (?,?,? ,?,?, 'free','active')`)
    .run(id, email, 'not-used-in-this-test', 'Entitlement test', role);
}

test('only the provisioned demo presenter gets unlimited tender and submission entitlements', () => {
  addUser(presenterId, presenterEmail, 'contractor');
  addUser('ordinary-free-contractor', 'ordinary@example.test', 'contractor');
  addUser('admin-account', 'admin@example.test', 'admin');

  const presenter = planAndUsage(presenterId);
  assert.equal(presenter.demoPresenter, true);
  assert.equal(presenter.plan.maxTenders, null);
  assert.equal(presenter.plan.maxSubmissions, null);
  assert.equal(presenter.usage.tendersMax, null);
  assert.equal(presenter.usage.submissionsMax, null);
  // Exemption is for tender/submission quotas, not technical storage limits.
  assert.notEqual(presenter.plan.maxBytes, null);

  const ordinary = planAndUsage('ordinary-free-contractor');
  assert.equal(ordinary.demoPresenter, false);
  assert.equal(ordinary.plan.maxTenders, 1);
  assert.equal(ordinary.plan.maxSubmissions, 2);

  const admin = planAndUsage('admin-account');
  assert.equal(admin.demoPresenter, false);
  assert.equal(admin.plan.maxTenders, 1);
  assert.equal(admin.plan.maxSubmissions, 2);
});

test.after(() => {
  closeDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});
