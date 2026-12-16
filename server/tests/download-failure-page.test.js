'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const route = fs.readFileSync(path.join(__dirname, '../src/routes/public-browse.js'), 'utf8');
const subscriberRoute = fs.readFileSync(path.join(__dirname, '../src/routes/opportunities.js'), 'utf8');

test('a blocked source returns a readable HTML page instead of raw JSON on download', () => {
  assert.ok(route.includes('function downloadFailurePage(err, documentUrl, noticeUrl)'));
  assert.ok(route.includes("req.accepts(['html','json']) === 'html'"));
  assert.ok(route.includes("req.method === 'GET'"));
  assert.ok(route.includes("res.status(err.status || 502).type('html')"));
  // The page must escape every interpolated value before writing HTML.
  assert.ok(route.includes(".replace(/&/g, '&amp;')"));
  assert.ok(route.includes('escapeHtml(message)'));
  assert.ok(route.includes('escapeHtml(documentUrl)'));
});

test('TED notices expose the official notice page and never a tld PDF link', () => {
  assert.ok(route.includes("if (sourceKey === 'ted')"));
  assert.ok(route.includes('details.officialNoticeUrl'));
  assert.ok(route.includes("'https://ted.europa.eu/'"));
  assert.ok(route.includes('delete details.officialLinks'));
});

test('downloads never leave MMC for a blocked upstream source', () => {
  // TED answers server-side fetches with an AWS WAF challenge. The product
  // requirement is that downloads stay inside MMC, so neither the public nor
  // the subscriber path may hand the user over to the upstream TED URL.
  assert.ok(!route.includes('res.redirect(302, doc.document_url)'));
  assert.ok(!route.includes("String(doc.source_key).toLowerCase() === 'ted'"));
  // The subscriber route may redirect only the tightly validated APC
  // OneDrive folder URL; it must never redirect arbitrary upstream documents.
  assert.ok(subscriberRoute.includes('apcOneDriveFolderDownloadUrl'));
  assert.ok(subscriberRoute.includes('return res.redirect(302,apcBrowserDownload)'));
  assert.ok(!subscriberRoute.includes('res.redirect(302, doc.document_url)'));
  assert.ok(!subscriberRoute.includes('res.redirect(302, documentUrl)'));
  // The readable failure page still exposes the official document and notice.
  assert.ok(route.includes('downloadFailurePage(err, officialDocument, officialNotice)'));
  assert.ok(route.includes('isAllowedPublicDocumentUrl(doc.document_source_key||doc.source_key, doc.document_url) ? doc.document_url : null'));
});

test('contractor directory downloads never apply a free first-tender trial', () => {
  const getRouteAt = route.indexOf("router.get('/contractor/opportunities/:id/documents/:documentId/download'");
  const catchAt = route.indexOf('} catch(err) {', getRouteAt);
  const accessAt = route.indexOf('TrialAccess.hasDocumentAccess(trialContext)', getRouteAt);
  const fetchAt = route.indexOf('downloadPublicDocument(doc.document_source_key||doc.source_key, doc.document_url)', getRouteAt);
  assert.ok(getRouteAt > -1 && catchAt > getRouteAt);
  assert.ok(accessAt > getRouteAt && fetchAt > accessAt, 'subscription entitlement must be checked before fetching document bytes');
  const contractorDownload = route.slice(getRouteAt, catchAt);
  assert.ok(!contractorDownload.includes('reserveTrial'));
  assert.ok(!contractorDownload.includes('commitTrialOnResponse'));
});

test('HEAD preflight on both download paths is metadata-only', () => {
  for (const source of [route, subscriberRoute]) {
    const headAt = source.indexOf('router.head(');
    assert.ok(headAt > -1, 'missing HEAD handler');
    const getAt = source.indexOf('router.get(', headAt);
    const headBlock = source.slice(headAt, getAt > headAt ? getAt : undefined);
    // A preflight must not fetch, store, stream or audit anything.
    assert.ok(!headBlock.includes('downloadPublicDocument'));
    assert.ok(!headBlock.includes('storage.put'));
    assert.ok(!headBlock.includes('audit('));
    assert.ok(!headBlock.includes('commitTrialOnResponse'));
    assert.ok(!headBlock.includes('reserveTrial'));
    assert.ok(headBlock.includes('hasDocumentAccess'));
    assert.ok(headBlock.includes('Preflight'));
  }
});
