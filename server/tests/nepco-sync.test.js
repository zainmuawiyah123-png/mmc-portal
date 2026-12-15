'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseNEPCODetails, safeNepcoUrl } = require('../src/lib/nepco-sync');

test('NEPCO detail parser extracts official public attachments and commercial fields', () => {
  const html = '<html><h2>Supply of power transformers</h2><p>Closing Date 2099-12-30</p>' +
    '<p>Non-refundable fee: 25 JOD</p><p>Tender security: 500 JOD</p>' +
    '<h3>Attachments</h3><a href="/uploads/tender-88.pdf">Tender document PDF</a>' +
    '<a href="https://example.com/private.pdf">external copy</a></html>';
  const result = parseNEPCODetails(html, 'https://www.nepco.com.jo/en/TenderPage.aspx?id=88');
  assert.equal(result.title, 'Supply of power transformers');
  assert.equal(result.closingAt, '2099-12-30');
  assert.equal(result.documentFeeJod, 25);
  assert.equal(result.tenderSecurityJod, 500);
  assert.equal(result.documents.length, 1);
  assert.equal(result.documents[0].url, 'https://www.nepco.com.jo/uploads/tender-88.pdf');
  assert.equal(result.hasPublicAttachment, true);
});

test('NEPCO detail parser does not treat a purchase deadline as the submission deadline', () => {
  const html = '<p>Last date for purchase: 2099-12-20</p><p>Submission deadline: 2099-12-30</p>';
  const result = parseNEPCODetails(html, 'https://www.nepco.com.jo/en/TenderPage.aspx?id=89');
  assert.equal(result.closingAt, '2099-12-30');
});

test('NEPCO attachment URL validation rejects non-official hosts', () => {
  assert.equal(safeNepcoUrl('https://example.com/file.pdf'), null);
});

test('NEPCO detail parser accepts a named-month submission deadline', () => {
  const html = '<p>Last date for submission: 30 December 2099</p>';
  const result = parseNEPCODetails(html, 'https://www.nepco.com.jo/en/TenderPage.aspx?id=90');
  assert.equal(result.closingAt, '2099-12-30');
});
