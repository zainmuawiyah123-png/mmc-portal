'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isCorporateEmail, isPrivileged, accessFor, catalog } = require('../src/routes/mmc-ai-access');

test('MMC AI catalog exposes view-only free, $30 standard and $50 professional', () => {
  const plans = catalog().plans;
  assert.deepEqual(plans.map(p => [p.key, p.priceMonth]), [
    ['free', 0], ['mmc_ai_standard', 30], ['mmc_ai_professional', 50]
  ]);
});

test('MMC AI registration accepts company email and rejects common personal providers', () => {
  assert.equal(isCorporateEmail('engineer@company.example'), true);
  for (const email of ['person@gmail.com', 'person@outlook.com', 'person@yahoo.com', 'not-an-email']) {
    assert.equal(isCorporateEmail(email), false, email);
  }
});

test('Free AI account can view services but cannot use workspace', () => {
  const access = accessFor({ id: 'aiusr_free', email: 'a@firm.example', role: 'ai_user', plan_key: 'free', account_status: 'active' });
  assert.equal(access.canViewServices, true);
  assert.equal(access.canUseWorkspace, false);
  assert.equal(access.canReadDrawings, false);
  assert.equal(access.canTakeoff, false);
  assert.equal(access.canUseBim, false);
});

test('Standard AI account can use core workspace but not drawings, takeoff or BIM', () => {
  const access = accessFor({ id: 'aiusr_standard', email: 'a@firm.example', role: 'ai_user', plan_key: 'mmc_ai_standard', account_status: 'active' });
  assert.equal(access.canUseWorkspace, true);
  assert.equal(access.canReadDrawings, false);
  assert.equal(access.canTakeoff, false);
  assert.equal(access.canUseBim, false);
});

test('Professional AI account can use every entitlement', () => {
  const access = accessFor({ id: 'aiusr_pro', email: 'a@firm.example', role: 'ai_user', plan_key: 'mmc_ai_professional', account_status: 'active' });
  assert.equal(access.canUseWorkspace, true);
  assert.equal(access.canReadDrawings, true);
  assert.equal(access.canTakeoff, true);
  assert.equal(access.canUseBim, true);
});

test('Pending AI account receives no workspace access even with a paid plan key', () => {
  const access = accessFor({ id: 'aiusr_pending', email: 'a@firm.example', role: 'ai_user', plan_key: 'mmc_ai_professional', account_status: 'pending' });
  assert.equal(access.approved, false);
  assert.equal(access.canUseWorkspace, false);
  assert.equal(access.canReadDrawings, false);
});

test('Admin and the actual MMC demo presenter retain full access', () => {
  const admin = accessFor({ id: 'admin_1', email: 'admin@mmc.example', role: 'admin', plan_key: 'free', account_status: 'active' });
  const demo = accessFor({ id: 'demo_ai_presenter_abc', email: 'samarzaro4@gmail.com', role: 'contractor', plan_key: 'free', account_status: 'active' });
  for (const access of [admin, demo]) {
    assert.equal(access.canUseWorkspace, true);
    assert.equal(access.canReadDrawings, true);
    assert.equal(access.canTakeoff, true);
    assert.equal(access.canUseBim, true);
  }
  assert.equal(isPrivileged({ id: 'demo_ai_presenter_abc', email: 'samarzaro4@gmail.com', role: 'contractor' }), true);
  assert.equal(isPrivileged({ id: 'demo_ai_presenter_abc', email: 'someone-else@example.com', role: 'contractor' }), false);
});

test('Contractor, consultant and buyer accounts do not inherit MMC AI entitlements', () => {
  for (const role of ['contractor', 'consultant', 'buyer']) {
    const access = accessFor({ id: 'usr_' + role, email: role + '@company.example', role, plan_key: 'pro', account_status: 'active' });
    assert.equal(access.tier, 'unentitled', role);
    assert.equal(access.canViewServices, true, role);
    assert.equal(access.canUseWorkspace, false, role);
    assert.equal(access.canReadDrawings, false, role);
    assert.equal(access.canTakeoff, false, role);
    assert.equal(access.canUseBim, false, role);
  }
});

test('Unknown MMC AI plan keys fail closed', () => {
  const access = accessFor({ id: 'aiusr_unknown', email: 'a@firm.example', role: 'ai_user', plan_key: 'starter', account_status: 'active' });
  assert.equal(access.canUseWorkspace, false);
  assert.equal(access.canReadDrawings, false);
});
