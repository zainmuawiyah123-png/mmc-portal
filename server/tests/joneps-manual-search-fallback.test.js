'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const routePath = path.resolve(__dirname, '../src/routes/public-browse.js');
const source = fs.readFileSync(routePath, 'utf8');
const start = source.indexOf("router.get('/contractor/opportunities/:id/official-source'");
const end = source.indexOf("\n});", start);
const route = source.slice(start, end + 4);

test('JONEPS without a verified individual notice opens the official manual-search screen', () => {
  assert.ok(route.includes("if(sourceKey==='joneps')"));
  assert.ok(route.includes("url:'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do'"));
  assert.ok(route.includes("fallback:'joneps-manual-search'"));
  assert.ok(route.includes("tenderNumber:String(row.tender_number||row.external_id||'').trim()"));
  assert.ok(!route.includes('searchTendNo'));
  assert.ok(!route.includes('searchTendNm'));
});

test('JONEPS manual-search fallback is scoped to JONEPS and preserves verified individual links', () => {
  assert.ok(route.includes('hasIndividualNotice=isAllowedPublicDocumentUrl'));
  assert.ok(route.includes("individualNoticePaths.has(parsedCandidate.pathname)"));
  assert.ok(route.includes("'/ep/invt/WorkDetails.do'"));
  assert.ok(route.includes("'/ep/invt/GoodsDetails.do'"));
  assert.ok(route.includes("if(!isAllowedPublicDocumentUrl(row.source_key,candidateUrl))"));
});

test('Non-JONEPS sources continue through their existing official URL path', () => {
  assert.ok(route.includes(": row.source_url"));
  assert.ok(route.includes("if(!isAllowedPublicDocumentUrl(row.source_key,candidateUrl))"));
});
