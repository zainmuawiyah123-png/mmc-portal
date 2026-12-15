'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseJPRCRows, dateToISO } = require('../src/lib/jprc-sync');
const { isAllowedPublicDocumentUrl } = require('../src/lib/public-tender-documents');

test('JPRC parser accepts the current official .jo host and preserves open tender dates', () => {
  const html = `
    <a href="https://www.jopetrol.jo/Ar/TendersDetails/IFB-252-2026">
      <span class="tender-number">252/2026</span>
      <span id="ctl00_ContentPlaceHolder1_lblTitle">تمديد مزاودة بيع شاحنات</span>
      <span id="ctl00_ContentPlaceHolder1_lblTender_PublishDate">2026/12/07</span>
      <span id="ctl00_ContentPlaceHolder1_lblTender_ExpiredhDate">2026/12/24</span>
      <span id="ctl00_ContentPlaceHolder1_Label8">مجاناً</span>
      <span id="ctl00_ContentPlaceHolder1_lblCategory">عطاءات مطروحة</span>
    </a>
    <a href="https://www.jopetrol.jo/ebv4.0/root_storage/ar/eb_tenders/brief.pdf">الشروط المرجعية.pdf</a>`;
  const rows = parseJPRCRows(html, '2026-12-15');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, '252/2026');
  assert.equal(rows[0].closingAt, '2026-12-24');
  assert.equal(rows[0].status, 'open');
  assert.equal(rows[0].documents.length, 1);
  assert.equal(new URL(rows[0].sourceUrl).hostname, 'www.jopetrol.jo');
});

test('JPRC date parser rejects impossible calendar dates', () => {
  assert.equal(dateToISO('2026/12/24'), '2026-12-24');
  assert.equal(dateToISO('2026/02/30'), null);
});

test('JPRC public-document allowlist includes current official domain only over HTTPS', () => {
  assert.equal(isAllowedPublicDocumentUrl('jprc', 'https://www.jopetrol.jo/file.pdf'), true);
  assert.equal(isAllowedPublicDocumentUrl('jprc', 'https://jopetrol.jo/file.pdf'), true);
  assert.equal(isAllowedPublicDocumentUrl('jprc', 'http://www.jopetrol.jo/file.pdf'), false);
  assert.equal(isAllowedPublicDocumentUrl('jprc', 'https://jopetrol.jo.evil.example/file.pdf'), false);
});
