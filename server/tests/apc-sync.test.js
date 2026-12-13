'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseApcRows, parseApcDetail } = require('../src/lib/apc-sync');

test('APC list parser captures official tender dates and stable source IDs', () => {
  const html = '<a href="/En/TendersDetails?PID=98765">Road rehabilitation IFB No: 123456<br>'
    + 'Purchase Date: 01/12/2026 Closing date: 31/12/2026 Copy Price: 50 Bid Bond Value: 100</a>';
  const [row] = parseApcRows(html, '2026-12-13');
  assert.ok(row);
  assert.equal(row.id, '98765');
  assert.equal(row.publishedAt, '2026-12-01');
  assert.equal(row.closingAt, '2026-12-31');
  assert.equal(row.status, 'open');
});

test('APC detail parser returns a refreshed closing date only when explicitly present', () => {
  const html = '<div>Purchase Date: 01/12/2026 Closing date: 25/12/2026 Copy Price: 50 Bid Bond Value: 100</div>';
  const parsed = parseApcDetail(html, 'https://arabpotash.com/En/TendersDetails?PID=98765');
  assert.equal(parsed.details.closingDate, '2026-12-25');
  const noDate = parseApcDetail('<div>Purchase Date: 01/12/2026 Copy Price: 50</div>', 'https://arabpotash.com/En/TendersDetails?PID=98765');
  assert.equal(noDate.details.closingDate, null);
});
