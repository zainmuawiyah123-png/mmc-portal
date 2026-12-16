'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pagePath = path.resolve(__dirname, '../../webpages/technical-proposal-kit_v5/tender-opportunities/index.html');
const html = fs.readFileSync(pagePath, 'utf8');

test('JONEPS official website link is a standalone public link, not nested in the filter card anchor', () => {
  const match = html.match(/<div class="authority-card" role="button" tabindex="0" data-source-key="joneps" data-source-url="https:\/\/www\.joneps\.gov\.jo\/ep\/invt\/selectListTendInvitAL\.do">([\s\S]*?)<\/div>/);
  assert.ok(match, 'JONEPS card must be a non-anchor interactive container');
  assert.match(match[1], /<small[^>]*>[\s\S]*?المصدر الرسمي/);
  assert.doesNotMatch(match[1], /<a\b/, 'the original card must not contain nested anchor markup');
  assert.match(html, /link\.href=destination;[\s\S]*?link\.target='_blank';[\s\S]*?link\.addEventListener\('click',event=>event\.stopPropagation\(\)\)/);
  assert.match(html, /jonepsCard\.addEventListener\('keydown'/, 'keyboard activation remains available');
});

test('Potash authority card markup and destination are not rewritten by the JONEPS-only fix', () => {
  const potash = html.match(/<a class="authority-card"[^>]*data-source-key="(?:potash|jpmc)"[^>]*>[\s\S]*?<\/a>/i);
  if (potash) assert.match(potash[0], /data-source-url=/);
  assert.doesNotMatch(html, /data-source-key="(?:potash|jpmc)"[^>]*role="button"/i);
});
