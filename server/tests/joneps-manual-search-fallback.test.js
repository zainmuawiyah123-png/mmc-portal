'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const routePath = path.resolve(__dirname, '../src/routes/public-browse.js');
const routeSource = fs.readFileSync(routePath, 'utf8');
const start = routeSource.indexOf("router.get('/contractor/opportunities/:id/official-source'");
const end = routeSource.indexOf("\n});", start);
const route = routeSource.slice(start, end + 4);
const uiPath = path.resolve(__dirname, '../../webpages/technical-proposal-kit_v5/tender-opportunities/index.html');
const ui = fs.readFileSync(uiPath, 'utf8');

test('JONEPS remains a title-copy then official-search workflow', () => {
  assert.ok(route.includes("sourceKey==='joneps'"));
  assert.ok(route.includes("https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do"));
  assert.ok(route.includes("tenderTitle:String(row.title||'').trim()"));
  assert.ok(ui.includes("sourceKey==='joneps'"));
  assert.ok(ui.includes('const copyTitleSynchronously=()=>'));
  assert.ok(ui.includes('navigator.clipboard.writeText(title)'));
  assert.ok(ui.includes('window.location.assign(destination)'));
  assert.ok(ui.includes('data-copy-tender-title'));
});

test('non-JONEPS authorities use verified individual notices and safe listing fallbacks', () => {
  assert.ok(route.includes('payload.url'));
  assert.ok(route.includes('safeFallback'));
  for (const key of ['mutah','moa','yu','modee','mol','moj']) {
    assert.ok(routeSource.includes(key+':'), key+' has a source-specific official listing fallback');
  }
});

test('copy-title action remains protected by the Tender Directory subscription gate', () => {
  assert.ok(route.includes('TrialAccess.hasDirectoryAccess(req)'));
  assert.ok(route.includes('TrialAccess.directorySubscriptionRequiredResponse(res)'));
  assert.ok(ui.includes('response.status===402') || ui.includes('response.status===401'));
});
