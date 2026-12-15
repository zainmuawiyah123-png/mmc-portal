'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { dateISO, resolveNoticeRefresh } = require('../src/lib/jordan-public-sources-sync');

test('Jordan tender date parser rejects impossible calendar dates', () => {
  assert.equal(dateISO('31/02/2026'), null);
  assert.equal(dateISO('29/02/2025'), null);
  assert.equal(dateISO('29/02/2024'), '2024-02-29');
  assert.equal(dateISO('2026-12-30'), '2026-12-30');
  assert.equal(dateISO('30 Dec 2026'), '2026-12-30');
});

test('an incomplete refresh preserves prior open status, deadline, and public documents', () => {
  const result = resolveNoticeRefresh({ status: 'open', closing_at: '2026-12-30' },
    { status: 'closed', closingAt: null });
  assert.deepEqual(result, { status: 'open', closingAt: '2026-12-30', retireDocuments: false });
});

test('a verified expired deadline closes the notice and retires public links', () => {
  const result = resolveNoticeRefresh({ status: 'open', closing_at: '2026-12-30' },
    { status: 'closed', closingAt: '2026-12-10' });
  assert.deepEqual(result, { status: 'closed', closingAt: '2026-12-10', retireDocuments: true });
});

test('cancellation is preserved across later refreshes', () => {
  const result = resolveNoticeRefresh({ status: 'cancelled', closing_at: '2026-12-30' },
    { status: 'open', closingAt: '2027-01-10' });
  assert.deepEqual(result, { status: 'cancelled', closingAt: '2027-01-10', retireDocuments: true });
});

test('MoDEE may explicitly clear a missing deadline while other sources preserve prior verified data', () => {\n  const modee = resolveNoticeRefresh({ status: 'open', closing_at: '2026-12-30' }, { status: 'open', closingAt: null }, false);\n  assert.deepEqual(modee, { status: 'open', closingAt: null, retireDocuments: false });\n  const other = resolveNoticeRefresh({ status: 'open', closing_at: '2026-12-30' }, { status: 'closed', closingAt: null }, true);\n  assert.deepEqual(other, { status: 'open', closingAt: '2026-12-30', retireDocuments: false });\n});\n\ntest('a new undated notice does not create a false open state', () => {
  const result = resolveNoticeRefresh(null, { status: 'closed', closingAt: null });
  assert.deepEqual(result, { status: 'closed', closingAt: null, retireDocuments: false });
});
