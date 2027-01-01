'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeApifyDataset, officialNoticeUrl } = require('./apify-joneps-normalizer');

const valid = {
  tendNo: '2026005168', tendSeq: '03',
  url: 'https://www.joneps.gov.jo/ep/invt/ServiceDetails.do?tendNo=2026005168&tendSeq=03',
  title: 'توريد مواد',
  titleEnglish: 'Supply of materials',
  procuringEntity: 'Public Entity',
  publishedAt: '2026-12-20',
  closingAt: '2027-02-01',
  status: 'Open',
  documents: [{ name: 'Instructions', url: 'https://www.joneps.gov.jo/um/attachment/123e4567-e89b-12d3-a456-426614174000/download' }]
};

test('normalizes verified JONEPS record and document', () => {
  const out = normalizeApifyDataset([valid]);
  assert.equal(out.records.length, 1);
  assert.equal(out.records[0].externalId, '2026005168-03');
  assert.equal(out.records[0].sourceKey, 'joneps');
  assert.equal(out.records[0].documents.length, 1);
  assert.equal(out.rejected.length, 0);
});

test('rejects wrong host, mismatched tender sequence and detailIssue', () => {
  const wrongHost = { ...valid, url: valid.url.replace('www.joneps.gov.jo', 'evil.example') };
  const mismatch = { ...valid, url: valid.url.replace('tendSeq=03', 'tendSeq=04') };
  const issue = { ...valid, detailIssue: 'detail unavailable' };
  const out = normalizeApifyDataset([wrongHost, mismatch, issue]);
  assert.equal(out.records.length, 0);
  assert.deepEqual(out.rejected.map(x => x.reason), [
    'invalid_official_detail_url', 'invalid_official_detail_url', 'detail_issue'
  ]);
});

test('deduplicates export without discarding cancelled status', () => {
  const cancelled = { ...valid, status: 'Cancelled' };
  const out = normalizeApifyDataset([cancelled, cancelled]);
  assert.equal(out.records.length, 1);
  assert.equal(out.records[0].status, 'cancelled');
  assert.equal(out.rejected[0].reason, 'duplicate_in_export');
});

test('does not trust external attachment hosts', () => {
  const item = { ...valid, documents: [{ name: 'bad', url: 'https://evil.example/file.pdf' }] };
  const out = normalizeApifyDataset([item]);
  assert.equal(out.records[0].documents.length, 0);
});

test('requires JSON array input', () => {
  assert.throws(() => normalizeApifyDataset({ items: [valid] }), /JSON array/);
});
