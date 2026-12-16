'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pagePath = path.resolve(__dirname, '../../webpages/technical-proposal-kit_v5/tender-opportunities/index.html');
const html = fs.readFileSync(pagePath, 'utf8');

test('JONEPS authority card filters MMC results instead of opening the official site', () => {
  assert.ok(html.includes('<div class="authority-card" role="button" tabindex="0" aria-label="عرض عطاءات JONEPS داخل MMC" data-source-key="joneps"'));
  assert.ok(!html.includes('<a class="authority-card" href="https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do"'));
  assert.ok(html.includes("if(card.dataset.sourceKey==='joneps'){label.textContent='عرض عطاءات JONEPS داخل MMC';return;}"));
  assert.ok(html.includes('openSourceResults(card)'));
});

test('Each JONEPS result opens its individual official notice endpoint, not the public list', () => {
  assert.ok(html.includes("if(o.sourceKey==='joneps')"));
  assert.ok(html.includes("'/api/public/contractor/opportunities/'+encodeURIComponent(o.id)+'/official-source'"));
  assert.ok(html.includes('window.location.assign(payload.url)'));
  assert.ok(!html.includes("window.location.assign('https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do"));
});

test('Potash authority card markup and destination are not rewritten by the JONEPS-only fix', () => {
  const potash = html.match(/<a class="authority-card"[^>]*data-source-key="(?:potash|jpmc)"[^>]*>[\s\S]*?<\/a>/i);
  if (potash) assert.match(potash[0], /data-source-url=/);
  assert.doesNotMatch(html, /data-source-key="(?:potash|jpmc)"[^>]*role="button"/i);
});
