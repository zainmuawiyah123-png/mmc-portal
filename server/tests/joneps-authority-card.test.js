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
  assert.ok(html.includes('تم نسخ اسم العطاء. الصقه في بحث موقع الجهة.'));
  assert.ok(!html.includes('data-copy-joneps-title'), 'copy action must not be JONEPS-only');
});

test('all tender cards try the individual official notice and fall back to their configured source page', () => {
  assert.ok(html.includes("const sourceKey=String(o.sourceKey||'')"));
  assert.ok(html.includes("const sourceCard=Array.from(document.querySelectorAll('.authority-card[data-source-key]'))"));
  assert.ok(html.includes('const fallbackUrl=sourceCard?.dataset.sourceUrl||'));
  assert.ok(html.includes("'/api/public/contractor/opportunities/'+encodeURIComponent(o.id)+'/official-source'"));
  assert.ok(html.includes('const useFallback=async(payloadError={})=>'));
  assert.ok(html.includes("window.location.assign(publicListingUrl)"), 'JONEPS and Mutah must navigate the current tab immediately');
  assert.ok(html.includes("const publicSourceKey=sourceKey.toLowerCase()"));
  assert.ok(html.includes("const tab=window.open(initialUrl||'about:blank','_blank')"), 'other sources retain their existing checked navigation flow');
  assert.ok(html.includes('tab.location.replace(targetUrl)'), 'fallback must navigate the already-open tab');
  assert.ok(html.includes('tab.location.replace(target.href)'), 'verified individual notices must navigate the already-open tab');
  assert.ok(html.includes("const initialUrl=sourceKey.toLowerCase()==='joneps'"), 'JONEPS must open its official listing immediately');
  assert.ok(html.includes('card.addEventListener(\'click\',event=>'));
  assert.ok(html.includes("if(event.key==='Enter'||event.key===' ')"));
  assert.ok(!html.includes('openDgMarketNotice'), 'DGMarket must use the shared navigation path');
  assert.ok(!html.includes("if(o.sourceKey==='joneps')"), 'JONEPS must not have a separate click workflow');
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
test('subscription and authentication denials never fall through to public-source navigation', () => {
  assert.ok(html.includes('if(access.status===402||access.status===401||access.status===403)'));
  assert.ok(html.includes('if(response.status===402||response.status===401||response.status===403)'));
  assert.ok(html.includes('Do not expose a protected notice.'), 'entitlement denials must never reveal individual notice URLs');
  assert.ok(html.includes("['INDIVIDUAL_NOTICE_UNAVAILABLE','OFFICIAL_NOTICE_UNAVAILABLE'].includes(payload.error?.code)"), 'both explicit unavailable-notice codes must use the configured source fallback');
  assert.ok(html.includes('if(![\'joneps\',\'mutah\'].includes(sourceKey.toLowerCase()))tab.close()'), 'non-public-source tabs close on entitlement denial');
  assert.ok(html.includes('const copyTitleForFallback=async()=>'));
  assert.ok(html.includes('copyTitleForFallback();'), 'clipboard write must not block fallback navigation');
  assert.ok(!html.includes('titleCopyPromise'), 'title must not be copied before entitlement is checked');
});


test('JONEPS and Mutah retain the public listing fallback when individual notice verification fails', () => {
  assert.ok(html.includes("if(['joneps','mutah'].includes(sourceKey.toLowerCase()))"));
  assert.ok(html.includes('const initialUrl=sourceKey.toLowerCase()===\'joneps\''), 'JONEPS opens its official listing before awaiting the API');
  assert.ok(html.includes('tab.location.replace(targetUrl)'), 'verification failures retain the official listing fallback');
  assert.ok(html.includes('useFallback();'));
});
