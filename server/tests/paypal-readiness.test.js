'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getPayPalReadiness } = require('../src/lib/paypal-readiness');

test('contractor PayPal readiness requires credentials, webhook and all three plan IDs', () => {
  const ready = getPayPalReadiness({
    mode: 'sandbox',
    clientId: 'sandbox-client-id',
    clientSecret: 'sandbox-client-secret',
    webhookId: 'sandbox-webhook-id',
    plans: {
      contractorStarter: 'P-STARTER',
      contractorPro: 'P-PRO',
      contractorEnterprise: 'P-ENTERPRISE'
    }
  });
  assert.equal(ready.mode, 'sandbox');
  assert.equal(ready.credentialsConfigured, true);
  assert.equal(ready.webhookConfigured, true);
  assert.deepEqual(ready.contractorPlans, { starter: true, pro: true, enterprise: true });
  assert.equal(ready.contractorCheckoutConfigured, true);
  assert.equal(Object.hasOwn(ready, 'clientSecret'), false);
});

test('missing contractor plan ID is reported individually and blocks all-plans readiness', () => {
  const ready = getPayPalReadiness({
    mode: 'live',
    clientId: 'id',
    clientSecret: 'secret',
    webhookId: 'webhook',
    plans: { contractorStarter: 'P-STARTER', contractorPro: '', contractorEnterprise: 'P-ENTERPRISE' }
  });
  assert.equal(ready.mode, 'live');
  assert.deepEqual(ready.contractorPlans, { starter: true, pro: false, enterprise: true });
  assert.equal(ready.contractorCheckoutConfigured, false);
});

test('missing credentials or webhook never reports checkout configured', () => {
  const ready = getPayPalReadiness({
    plans: { contractorStarter: 'S', contractorPro: 'P', contractorEnterprise: 'E' }
  });
  assert.equal(ready.credentialsConfigured, false);
  assert.equal(ready.webhookConfigured, false);
  assert.equal(ready.contractorCheckoutConfigured, false);
});
