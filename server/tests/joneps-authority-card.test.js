'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pagePath = path.resolve(__dirname, '../../webpages/technical-proposal-kit_v5/tender-opportunities/index.html');
const html = fs.readFileSync(pagePath, 'utf8');

test('Tender Directory has no fixed authority cards; source filter is populated from verified tender records', () => {
  assert.ok(html.includes('<select id="opp-source"'));
  assert.ok(html.includes('rebuildFacetSelect(source,facets.sources'));
  assert.ok(!html.includes('class="authority-card" data-source-key='));
  assert.ok(!html.includes("const cards=document.querySelectorAll('.authority-card[data-source-key]')"));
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
