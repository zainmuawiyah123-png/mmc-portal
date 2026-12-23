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

test('tender titles use a native server-validated official-source link', () => {
  assert.ok(html.includes("const sourceKey=String(o.sourceKey||'').toLowerCase()"));
  assert.ok(html.includes("const sourceCard=Array.from(document.querySelectorAll('.authority-card[data-source-key]'))"));
  assert.ok(html.includes('const fallbackUrl=sourceCard?.dataset.sourceUrl||'));
  assert.ok(html.includes("sourceKey==='joneps'"), 'JONEPS keeps its official listing workflow');
  assert.ok(html.includes('titleLink.href=officialSourceHref;'), 'official destination is a same-tab link through the server validator');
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
    ['egypt-eoneps','https://www.eps-gags.gov.eg/pt/anoncemt/selectPtOpNoticeList.do'],
    ['modee','https://modee.gov.jo/AR/Modules/AdvancedTenders'],
    ['ssc','https://www.ssc.gov.jo/إعلانات-وعطاءات/عطاءات/'],
    ['mutah','https://www.mutah.edu.jo/Lists/Tenders/Tenders.aspx'],
    ['yu','https://tendering.yu.edu.jo/tendering/'],
    ['moa','https://www.moa.gov.jo/ar/modules/tenders'],
    ['moj','https://www.moj.gov.jo/AR/List/%D8%A7%D9%84%D8%A7%D8%B9%D9%84%D8%A7%D9%86%D8%A7%D8%AA'],
    ['mol','https://www.mol.gov.jo/En/Modules/Tenders'],
    ['dgmarket_jo','https://www.dgmarket.in/NoticeList?country=jo']
  ]) {
    assert.ok(html.includes('data-source-key="'+key+'"'), 'missing source card: '+key);
    assert.ok(html.includes('data-source-url="'+url+'"'), 'missing fallback URL for '+key);
  }
});

test('Egypt EONEPS is listed as an MMC-synchronized international source', () => {
  const start = html.indexOf('<a class="authority-card" href="#opp-results" data-source-key="egypt-eoneps"');
  assert.ok(start >= 0, 'Egypt EONEPS source card must be present');
  const end = html.indexOf('</a>', start);
  assert.ok(end > start, 'Egypt EONEPS source card must close');
  const card = html.slice(start, end + 4);
  assert.ok(card.includes('data-source-url="https://www.eps-gags.gov.eg/pt/anoncemt/selectPtOpNoticeList.do"'));
  assert.ok(card.includes('مصر — بوابة التعاقدات الحكومية'));
  assert.ok(card.includes('Egypt’s e-procurement portal'));
  assert.ok(html.includes('id="international-sync-grid"'), 'Egypt card belongs in the international MMC sync group');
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
  assert.ok(html.includes('const copyTitleSynchronously=()=>'), 'the title click copies synchronously before navigation');
  assert.ok(html.includes("'/api/public/contractor/opportunities/'+encodeURIComponent(o.id)+'/official-source'"), 'the destination always passes through the server entitlement endpoint');
  assert.ok(html.includes('copyTitle.addEventListener(\'click\',async event=>'), 'the dedicated copy control checks access separately');
  assert.ok(html.includes('response.status===401||response.status===402||response.status===403'), 'the UI honors server entitlement failures');
  assert.ok(html.includes("titleLink.rel='noopener noreferrer'"));
  assert.ok(!html.includes("window.open(initialUrl||'about:blank','_blank')"), 'no delayed popup can bypass server validation');
});

test('public listing fallbacks are handled by the server redirect endpoint', () => {
  assert.ok(html.includes("sourceKey==='joneps'"));
  assert.ok(html.includes("titleCopyListingSources.includes(sourceKey)?'&listing=1':''"));
  assert.ok(html.includes("titleCopyListingSources=['joneps','mutah','modee','moa','yu','moj','mol']"));
  assert.ok(html.includes("officialSourceHref='/api/public/contractor/opportunities/'+encodeURIComponent(o.id)+'/official-source?redirect=1'"));
  assert.ok(html.includes("fallbackUrl?'&fallbackUrl='+encodeURIComponent(fallbackUrl)"));
  assert.ok(html.includes("titleLink.rel='noopener noreferrer'"));
});


test('JONEPS and Mutah retain public listing fallbacks through the server redirect route', () => {
  assert.ok(html.includes("'/api/public/contractor/opportunities/'+encodeURIComponent(o.id)+'/official-source?redirect=1'"));
  assert.ok(html.includes("fallbackUrl?'&fallbackUrl='+encodeURIComponent(fallbackUrl)"));
  assert.ok(html.includes("titleLink.target='_self'"));
});


test('title click prevents navigation until clipboard copy resolves', () => {
  const start = html.indexOf("titleLink.addEventListener('click',async event=>");
  const end = html.indexOf("titleHeading.textContent='';", start);
  assert.ok(start >= 0 && end > start, 'title click handler must be present');
  const handler = html.slice(start, end);
  assert.ok(handler.includes('event.preventDefault()'), 'native navigation must be stopped first');
  const copyIndex = handler.indexOf('await navigator.clipboard.writeText(title)');
  const navigateIndex = handler.indexOf('window.location.assign(titleLink.href)');
  assert.ok(copyIndex >= 0 && navigateIndex > copyIndex,
    'official navigation must occur only after the clipboard promise resolves');
  assert.ok(handler.includes('else if(!copyTitleSynchronously())'),
    'unsupported clipboard environments must use the synchronous fallback');
  assert.ok(handler.includes('if(copyTitleSynchronously()){'),
    'a rejected Clipboard API write must get the legacy fallback');
  assert.ok(handler.includes('copyStatus.textContent=en?\'Could not copy the title. The official page was not opened.\''),
    'do not navigate when both copy methods fail');
});
