'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pagePath = path.resolve(__dirname, '../../webpages/technical-proposal-kit_v5/tender-opportunities/index.html');
const html = fs.readFileSync(pagePath, 'utf8');

test('JONEPS authority card filters MMC results instead of opening the official site', () => {
  const match = html.match(/<div class="authority-card"[^>]*data-source-key="joneps"[^>]*>([\\s\\S]*?)<\\/div>/);
  assert.ok(match, 'JONEPS card must be an in-page MMC filter, not an external anchor');
  assert.doesNotMatch(html, /<a class="authority-card"[^>]*data-source-key="joneps"/);
  assert.match(html, /card\.dataset\.sourceKey==='joneps'\)\{label\.textContent='عرض عطاءات JONEPS داخل MMC';return;\}/);
  assert.match(html, /openSourceResults\(card\)/);
});

test('Each JONEPS result opens its own official notice, never the public list page', () => {
  assert.match(html, /o\.sourceKey==='joneps'[\\s\\S]*?openOfficialNotice/);
  assert.match(html, /opportunities\/\x27\+encodeURIComponent\(o\.id\)\+\x27\/official-source/);
  assert.match(html, /window\.location\.assign\(payload\.url\)/);
  assert.doesNotMatch(html, /window\.location\.assign\(['"]https:\/\/www\.joneps\.gov\.jo\/ep\/invt\/selectListTendInvitAL\.do/);
});

test('Potash authority card markup and destination are not rewritten by the JONEPS-only fix', () => {
  const potash = html.match(/<a class="authority-card"[^>]*data-source-key="(?:potash|jpmc)"[^>]*>[\\s\\S]*?<\\/a>/i);
  if (potash) assert.match(potash[0], /data-source-url=/);
  assert.doesNotMatch(html, /data-source-key="(?:potash|jpmc)"[^>]*role="button"/i);
});
