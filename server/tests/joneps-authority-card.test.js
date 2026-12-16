'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pagePath = path.resolve(__dirname, '../../webpages/technical-proposal-kit_v5/tender-opportunities/index.html');
const html = fs.readFileSync(pagePath, 'utf8');

test('JONEPS authority card opens the public official tender list directly', () => {
  const match = html.match(/<a class="authority-card" href="https:\/\/www\.joneps\.gov\.jo\/ep\/invt\/selectListTendInvitAL\.do" target="_blank" rel="noopener noreferrer" data-source-key="joneps" data-source-url="https:\/\/www\.joneps\.gov\.jo\/ep\/invt\/selectListTendInvitAL\.do">([\s\S]*?)<\/a>/);
  assert.ok(match, 'JONEPS card must be a direct public link to the official tender list');
  assert.match(match[1], /المصدر الرسمي/);
  assert.match(html, /if\(card\.matches\('a\[target="_blank"\]'\)\)return;/, 'direct official links must bypass MMC filter navigation');
  assert.match(html, /if\(card\.matches\('a\[target="_blank"\]'\)\)\{card\.rel='noopener noreferrer';return;\}/, 'do not create a nested link inside JONEPS card');
});

test('Potash authority card markup and destination are not rewritten by the JONEPS-only fix', () => {
  const potash = html.match(/<a class="authority-card"[^>]*data-source-key="(?:potash|jpmc)"[^>]*>[\s\S]*?<\/a>/i);
  if (potash) assert.match(potash[0], /data-source-url=/);
  assert.doesNotMatch(html, /data-source-key="(?:potash|jpmc)"[^>]*role="button"/i);
});
