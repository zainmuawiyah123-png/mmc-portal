'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeTender, parsePayload } = require('../src/lib/iraq-itp-sync');

test('normalizes an official ITP tender into MMC opportunity fields', () => {
  const row = {
    tenderId: 'abc-123',
    title: 'إنشاء طريق خدمنة - المرحلة الثانية',
    type: 'المناقصة العامة',
    subject: 'أشغال',
    number: '67/2024',
    status: 'Published',
    publishDate: '2026-12-01T21:00:00+00:00',
    tags: [{ name: 'مشاريع الطرق' }],
    documentPrice: '2500000',
    documentPriceCurrencyCode: 'IQD'
  };
  const item = normalizeTender(row);
  assert.equal(item.externalId, 'abc-123');
  assert.equal(item.country, 'IQ');
  assert.equal(item.tenderNumber, '67/2024');
  assert.equal(item.sector, 'مشاريع الطرق');
  assert.equal(item.status, 'open');
  assert.match(item.sourceUrl, /itp\.iq/);
});

test('rejects an empty official response instead of changing the database', () => {
  assert.throws(() => parsePayload({ data: [] }), /empty after validation/);
});
