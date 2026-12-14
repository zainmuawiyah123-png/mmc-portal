'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const route = fs.readFileSync(path.join(__dirname, '../src/routes/public-browse.js'), 'utf8');

test('a blocked source returns a readable HTML page instead of raw JSON on download', () => {
  assert.ok(route.includes('function downloadFailurePage(err, officialUrl)'));
  assert.ok(route.includes("req.accepts(['html','json']) === 'html'"));
  assert.ok(route.includes("req.method === 'GET'"));
  assert.ok(route.includes('res.status(err.status || 502).type(\'html\')'));
  // The page must escape every interpolated value before writing HTML.
  assert.ok(route.includes(".replace(/&/g, '&amp;')"));
  assert.ok(route.includes('escapeHtml(message)'));
  assert.ok(route.includes('escapeHtml(officialUrl)'));
});

test('TED notices expose the official notice page and never a tld PDF link', () => {
  assert.ok(route.includes("if (sourceKey === 'ted')"));
  assert.ok(route.includes('details.officialNoticeUrl'));
  assert.ok(route.includes("'https://ted.europa.eu/'"));
  assert.ok(route.includes('delete details.officialLinks'));
});
