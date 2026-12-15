'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseApcRows, parseApcDetail } = require('../src/lib/apc-sync');

test('APC parser decodes HTML-encoded ampersands in SharePoint document URLs', () => {
  const html = '<a href="https://arabpotash-my.sharepoint.com/:b:/s/team/AbCd?e=token&amp;download=1&amp;web=1">Download tender document</a>';
  const result = parseApcDetail(html, 'https://arabpotash.com/EN/TendersDetails?PID=123');
  assert.equal(result.documents.length, 1);
  const parsed = new URL(result.documents[0].url);
  assert.equal(parsed.searchParams.get('e'), 'token');
  assert.equal(parsed.searchParams.get('download'), '1');
  assert.equal(parsed.searchParams.get('web'), '1');
  assert.equal(result.documents[0].url.includes('&amp;'), false);
});

test('APC parser decodes decimal and hexadecimal ampersand entities in document URLs', () => {
  const html = '<a href="https://arabpotash-my.sharepoint.com/:b:/s/team/File?e=token&#38;download=1&#x26;web=1">Download attachment</a>';
  const result = parseApcDetail(html, 'https://arabpotash.com/EN/TendersDetails?PID=124');
  assert.equal(result.documents.length, 1);
  const parsed = new URL(result.documents[0].url);
  assert.equal(parsed.searchParams.get('e'), 'token');
  assert.equal(parsed.searchParams.get('download'), '1');
  assert.equal(parsed.searchParams.get('web'), '1');
});

test('APC listing does not mark a notice with a missing or invalid closing date as open', () => {
  const html = '<a href="/En/TendersDetails?PID=9001">Tender 9001 Purchase Date: 01/01/2026 Closing date: - Copy Price: 0 Bid Bond Value: 0 Vendor Qualifications: All Remarks: None</a>';
  const [row] = parseApcRows(html, '2026-12-15');
  assert.equal(row.closingAt, null);
  assert.equal(row.status, 'unknown');
});

test('APC listing preserves open status when the official closing date is valid and future', () => {
  const html = '<a href="/En/TendersDetails?PID=9002">Tender 9002 Purchase Date: 01/12/2026 Closing date: 31/12/2026 Copy Price: 0 Bid Bond Value: 0 Vendor Qualifications: All Remarks: None</a>';
  const [row] = parseApcRows(html, '2026-12-15');
  assert.equal(row.closingAt, '2026-12-31');
  assert.equal(row.status, 'open');
});
