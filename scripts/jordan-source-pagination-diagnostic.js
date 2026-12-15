'use strict';
const targets = [
  ['APC', 'https://arabpotash.com/EN/Modules/Tenders'],
  ['JPRC', 'https://www.jopetrol.jo/AR/Modules/Tenders']
];
function matches(html, re, limit = 20) {
  return [...html.matchAll(re)].slice(0, limit).map(m => m[0].replace(/\s+/g, ' ').slice(0, 500));
}
(async () => {
  for (const [name, url] of targets) {
    console.log('\\n===== ' + name + ' ' + url + ' =====');
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; MMC-public-pagination-diagnostic/1.0)', accept: 'text/html' },
        signal: AbortSignal.timeout(25000)
      });
      const html = await response.text();
      console.log('HTTP', response.status, 'finalURL', response.url, 'bytes', Buffer.byteLength(html));
      console.log('FORMS', JSON.stringify(matches(html, /<form\\b[^>]*>/gi, 10)));
      console.log('HIDDEN_INPUTS', JSON.stringify(matches(html, /<input\\b(?=[^>]*type=["']?hidden)[^>]*>/gi, 20)));
      console.log('PAGER_MARKUP', JSON.stringify(matches(html, /<(?:a|button|input)[^>]*(?:page|pager|next|prev|pagination)[^>]*>/gi, 40)));
      console.log('POSTBACK_CALLS', JSON.stringify([...new Set((html.match(/__doPostBack\\s*\\(\\s*['"][^'"]+['"]\\s*,\\s*['"][^'"]*['"]/gi) || []))].slice(0, 30)));
      console.log('PAGER_SCRIPT_SNIPPETS', JSON.stringify(matches(html, /<script\\b[^>]*>[\\s\\S]*?(?:__doPostBack|Page \\d+ of|pagination|pager)[\\s\\S]*?<\\/script>/gi, 10)));
      console.log('SCRIPT_URLS', JSON.stringify([...new Set([...html.matchAll(/<script\\b[^>]*src=["']([^"']+)["']/gi)].map(m => new URL(m[1], response.url).toString()))].slice(0, 30)));
      console.log('PAGER_TEXT', JSON.stringify(matches(html, /(?:Page\\s+\\d+\\s+of\\s+\\d+|صفحة\\s+\\d+\\s+من\\s+\\d+)/gi, 10)));
    } catch (error) {
      console.log('FETCH_ERROR', error.name, error.message);
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
