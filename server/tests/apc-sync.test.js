'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseApcDetail } = require('../src/lib/apc-sync');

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
