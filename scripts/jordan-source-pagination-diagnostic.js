'use strict';
const targets = [
  ['APC', 'https://arabpotash.com/EN/Modules/Tenders'],
  ['JPRC', 'https://www.jopetrol.jo/AR/Modules/Tenders']
];
function matches(html, re, limit = 40) {
  return [...html.matchAll(re)].slice(0, limit).map(m => m[0].replace(/\s+/g, ' ').slice(0, 700));
}
(async () => {
  for (const [name, url] of targets) {
    console.log('\n===== ' + name + ' =====');
    const response = await fetch(url, {headers:{'user-agent':'Mozilla/5.0 MMC public pagination diagnostic'},signal:AbortSignal.timeout(25000)});
    const html = await response.text();
    const i = html.search(/(?:Page\s+1\s+of\s+\d+|صفحة\s+1\s+من\s+\d+)/i);
    console.log('HTTP',response.status,'bytes',Buffer.byteLength(html),'PAGE_CONTEXT',i>=0?html.slice(Math.max(0,i-1800),i+2200).replace(/\s+/g,' ').slice(0,4000):'not found');
    console.log('JAVASCRIPT_LINKS',JSON.stringify(matches(html,/<a\b[^>]*href=["']javascript:[^"']+["'][^>]*>/gi,80)));
    console.log('PAGER_INPUTS',JSON.stringify(matches(html,/<input\b[^>]*(?:page|pager|next|prev|ctl\d+)[^>]*>/gi,80)));
    console.log('BUTTONS',JSON.stringify(matches(html,/<button\b[^>]*>/gi,80)));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
