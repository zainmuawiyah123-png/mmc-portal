'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pagePath = path.resolve(__dirname, '../../webpages/technical-proposal-kit_v5/tender-opportunities/index.html');
const html = fs.readFileSync(pagePath, 'utf8');

test('every synchronized tender card uses the shared title-copy control', () => {
  assert.ok(html.includes('data-copy-tender-title'));
  assert.ok(html.includes('data-copy-tender-status'));
  assert.ok(html.includes('navigator.clipboard.writeText(title)'));
  assert.ok(html.includes("en?'Tender title copied.':'تم نسخ اسم العطاء.'"));
  assert.ok(!html.includes('data-copy-joneps-title'), 'copy action must not be JONEPS-only');
});

test('copy button is independent from official navigation and remains entitlement-gated', () => {
  assert.ok(html.includes("const officialSourceApi='/api/public/contractor/opportunities/'+encodeURIComponent(o.id)+'/official-source'"));
  assert.ok(html.includes("copyTitle.addEventListener('click',async event=>"));
  assert.ok(html.includes('fetch(officialSourceApi'));
  assert.ok(html.includes('navigator.clipboard.writeText(title)'));
  assert.ok(html.includes('copyTitle.disabled=true'));
  assert.ok(html.includes('copyTitle.disabled=false'));
  assert.ok(html.includes("titleLink.href=officialSourceHref;"));
  assert.ok(html.includes("titleLink.href=officialSourceHref;"));
  assert.ok(html.includes("sourceKey==='joneps'?'&listing=1':''"));
  assert.ok(html.includes('data-source-key="moj"'));
  assert.ok(html.includes('<option value="moj"'));
});

test('tender titles use a native server-validated official-source link', () => {
  assert.ok(html.includes("const sourceKey=String(o.sourceKey||'').toLowerCase()"));
  assert.ok(html.includes("const sourceCard=Array.from(document.querySelectorAll('.authority-card[data-source-key]'))"));
  assert.ok(html.includes('const fallbackUrl=sourceCard?.dataset.sourceUrl||'));
  assert.ok(html.includes("sourceKey==='joneps'"), 'JONEPS keeps its official listing workflow');
  assert.ok(html.includes('titleLink.href=officialSourceHref;'), 'official destination is a native same-tab link to the server validator');
  assert.ok(html.includes("titleLink.target='_self'"), 'open in a browser-managed tab');
  assert.ok(html.includes('titleHeading.appendChild(titleLink)'), 'the tender title itself is clickable');
  assert.ok(!html.includes("window.open(initialUrl||'about:blank','_blank')"), 'do not rely on a delayed about:blank popup');
  assert.ok(!html.includes('const openNotice='), 'remove the legacy competing card navigation handler');
  assert.ok(html.includes("detailButton.addEventListener('click'"), 'the details action remains separate from official navigation');
  assert.ok(!html.includes('openDgMarketNotice'), 'DGMarket uses the shared navigation path');
});


test('JONEPS and Jordan authority cards expose their official source fallback destinations', () => {
  for (const [key, url] of [
    ['joneps','https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do'],
    ['modee','https://modee.gov.jo/AR/Modules/AdvancedTenders'],
    ['ssc','https://www.ssc.gov.jo/إعلانات-وعطاءات/عطاءات/'],
    ['mutah','https://www.mutah.edu.jo/Lists/Tenders/Tenders.aspx'],
    ['yu','https://tendering.yu.edu.jo/tendering/'],
    ['moa','https://www.moa.gov.jo/ar/modules/tenders'],
    ['dgmarket_jo','https://www.dgmarket.in/NoticeList?country=jo']
  ]) {
    assert.ok(html.includes('data-source-key="'+key+'"'), 'missing source card: '+key);
    assert.ok(html.includes('data-source-url="'+url+'"'), 'missing fallback URL for '+key);
  }
});

test('source-card navigation is separated by directory section', () => {
  assert.ok(html.includes("groupId==='mmc-synced-title'||groupId==='international-sync-title'"));
  assert.ok(html.includes("groupId==='official-sources-title'||groupId==='international-official-title'"));
  assert.ok(html.includes('if(!isSyncCard(card))return;'));
  assert.ok(html.includes('card.href=destination;'));
  assert.ok(html.includes("card.target='_blank';"));
  assert.ok(!html.includes("if(event.target.closest('small a'))return;"),
    'synced card body and labels must both filter MMC results');
  assert.ok(html.includes("label.setAttribute('data-en','View JONEPS tenders in MMC')"));
  assert.ok(html.includes("if(!source)return;"));
});
test('tender title click copies the title without bypassing the server entitlement check', () => {
  assert.ok(html.includes("titleLink.addEventListener('click'"), 'copy is bound to the title click');
  assert.ok(html.includes('navigator.clipboard.writeText(title)'), 'the title is copied when supported');
  assert.ok(html.includes("'/api/public/contractor/opportunities/'+encodeURIComponent(o.id)+'/official-source'"), 'the destination always passes through the server entitlement endpoint');
  assert.ok(html.includes("response.status===401||response.status===402||response.status===403"), 'the dedicated copy action honors server entitlement failures');
  assert.ok(html.includes("titleLink.rel='noopener noreferrer'"));
  assert.ok(!html.includes("window.open(initialUrl||'about:blank','_blank')"), 'no delayed popup can bypass server validation');
});

test('public listing fallbacks are handled by the server redirect endpoint', () => {
  assert.ok(html.includes("sourceKey==='joneps'"));
  assert.ok(html.includes("sourceKey==='joneps'?'&listing=1':''"));
  assert.ok(html.includes("fallbackUrl?'&fallbackUrl='+encodeURIComponent(fallbackUrl)"));
  assert.ok(html.includes("titleLink.rel='noopener noreferrer'"));
});


test('JONEPS and Mutah retain public listing fallbacks through the server redirect route', () => {
  assert.ok(html.includes("'/api/public/contractor/opportunities/'+encodeURIComponent(o.id)+'/official-source?redirect=1'"));
  assert.ok(html.includes("fallbackUrl?'&fallbackUrl='+encodeURIComponent(fallbackUrl)"));
  assert.ok(html.includes("titleLink.target='_self'"));
});
