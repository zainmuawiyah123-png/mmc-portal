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
const uiPath = path.resolve(__dirname, '../../webpages/technical-proposal-kit_v5/tender-opportunities/index.html');
const ui = fs.readFileSync(uiPath, 'utf8');
const cardHandlerStart = ui.indexOf("const openOfficialNotice=async()=>");
const cardHandlerEnd = ui.indexOf("\n      };", cardHandlerStart);
const cardHandler = ui.slice(cardHandlerStart, cardHandlerEnd + 9);

test('Every JONEPS tender opens the official search page and returns its published number', () => {
  assert.ok(route.includes("if(sourceKey!=='joneps')"));
  assert.ok(route.includes("url:'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do'"));
  assert.ok(route.includes("fallback:'joneps-manual-search'"));
  assert.ok(route.includes("tenderNumber:String(row.tender_number||'').trim()"));
  assert.ok(!route.includes('row.tender_number||row.external_id'), 'never substitute an internal/external record ID for the published tender number');
  assert.ok(!route.includes('getVerifiedJonepsNoticeUrl'));
  assert.ok(!route.includes('searchTendNo'));
  assert.ok(!route.includes('searchTendNm'));
});

test('MMC keeps the complete JONEPS tender card and adds an inline copy-number button', () => {
  assert.ok(ui.includes("'<h3>'+esc(o.title)+'</h3>'"));
  assert.ok(ui.includes("esc(o.authority||(en?'Unspecified authority':'الجهة غير محددة'))"));
  assert.ok(ui.includes("esc(o.sector||(en?'General':'عام'))"));
  assert.ok(ui.includes('data-copy-joneps-number'));
  assert.ok(ui.includes("esc(o.tenderNumber||(en?'Unavailable':'غير متوفر'))"));
  assert.ok(ui.includes("!o.tenderNumber?'disabled':''"));
  assert.ok(ui.includes('background:#f59e0b!important;border:2px solid #8a3f00!important'));
  assert.ok(ui.includes('color:#241300!important'));
  assert.ok(ui.includes("en?'Copy number':'نسخ الرقم'"));
  assert.ok(cardHandler.includes("navigator.clipboard.writeText(number)"));
  assert.ok(cardHandler.includes("window.location.assign(payload.url)"));
  assert.ok(cardHandler.includes("event.stopPropagation()"));
  assert.ok(cardHandler.includes("data-copy-joneps-number"));
  assert.ok(cardHandler.includes("response.status===402"),'copy-number action must show the subscription prompt to viewers');
  assert.ok(cardHandler.includes("payload.tenderNumber"),'copy must use the server-verified tender number');
  assert.ok(cardHandler.includes("await fetch('/api/public/contractor/opportunities/'+encodeURIComponent(o.id)+'/official-source'"),'copy must verify entitlement through the protected server endpoint');
  assert.ok(cardHandler.indexOf("response.status===402") < cardHandler.indexOf("navigator.clipboard.writeText(number)"),'the subscription check must happen before copying');
});

test('Non-JONEPS sources are not changed by the JONEPS route', () => {
  assert.ok(route.includes("if(sourceKey!=='joneps')"));
  assert.ok(route.includes("return res.status(404)"));
});
