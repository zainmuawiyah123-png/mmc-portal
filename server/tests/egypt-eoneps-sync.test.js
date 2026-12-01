'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeEgyptRows, UPSERT_SQL, SOURCE_KEY } = require('../src/lib/egypt-eoneps-sync');

const sample = (overrides = {}) => ({
  externalId: 'EG-TEST-001',
  title: 'إنشاء مبنى خدمي',
  country: 'EG',
  authority: 'جهة حكومية مصرية',
  sourceUrl: 'https://www.eps-gags.gov.eg/pt/test/detail',
  ...overrides
});

test('Egypt importer accepts only explicitly Egypt-scoped records', () => {
  assert.equal(normalizeEgyptRows([sample()]).length, 1);
  assert.throws(() => normalizeEgyptRows([sample({ country: 'JO' })]), /country=EG/);
});

test('Egypt importer rejects non-official URLs', () => {
  assert.throws(() => normalizeEgyptRows([sample({ sourceUrl: 'https://example.com/tender' })]), /non-official/);
});

test('Egypt importer de-duplicates by stable external ID', () => {
  const rows = normalizeEgyptRows([sample(), sample({ title: 'نسخة مكررة' })]);
  assert.equal(rows.length, 1);
});

test('upsert never updates the status of an existing tender', () => {
  const updateClause = UPSERT_SQL.split('DO UPDATE SET')[1];
  assert.ok(updateClause);
  assert.doesNotMatch(updateClause, /status\s*=/i);
  assert.match(UPSERT_SQL, /ON CONFLICT\(source_key, external_id\)/);
  assert.equal(SOURCE_KEY, 'egypt-eoneps');
});
