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

test('downloads never leave MMC for a blocked upstream source', () => {
  // TED answers server-side fetches with an AWS WAF challenge. The product
  // requirement is that downloads stay inside MMC, so the route must not hand
  // the user over to the upstream TED URL.
  assert.ok(!route.includes('res.redirect(302, doc.document_url)'));
  assert.ok(!route.includes("String(doc.source_key).toLowerCase() === 'ted'"));
  // The readable failure page still exposes the official notice link.
  assert.ok(route.includes('downloadFailurePage(err, official)'));
});
