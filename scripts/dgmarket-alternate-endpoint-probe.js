'use strict';
// Read-only probe of DGMarket's alternate public notice-list endpoint.
// No database connection and no tender writes.
const { fetchHtmlIPv4 } = require('../server/src/lib/ipv4-fetch');
const url = 'https://www2.dgmarket.com/NoticeList?country=jo';
const headers = {
  Accept: 'text/html,application/xhtml+xml',
  'User-Agent': 'MMC-DGMarket-readonly-diagnostic/1.0 (+https://mmc-portal-1.onrender.com)'
};
(async () => {
  const attempts = [];
  for (const family of [4, null]) {
    try {
      const response = await fetchHtmlIPv4(url, { headers, timeoutMs: 30000, family });
      const html = await response.text();
      attempts.push({ family: family || 'auto', status: response.status, htmlLength: html.length, finalUrl: url });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const title = (html.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i)?.[1] || '').replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim();
      const links = [...html.matchAll(/<a\\b[^>]*href=["']([^"']+)["'][^>]*>([\\s\\S]*?)<\\/a>/gi)]
        .map(m => ({
          label: m[2].replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/\\s+/g, ' ').trim().slice(0, 180),
          href: (() => { try { return new URL(m[1], url).href; } catch { return null; } })()
        })).filter(x => x.href).slice(0, 50);
      const text = html.replace(/<(script|style|noscript)\\b[^>]*>[\\s\\S]*?<\\/\\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/\\s+/g, ' ').trim();
      console.log('DGMARKET_ALTERNATE_ENDPOINT ' + JSON.stringify({
        endpoint: url, status: response.status, title, htmlLength: html.length,
        noticeLikeLinks: links.filter(x => /notice|detail|view|tender/i.test(x.href + ' ' + x.label)).slice(0, 25),
        sampleText: text.slice(0, 5000)
      }));
      return;
    } catch (error) {
      attempts.push({ family: family || 'auto', error: String(error.message || error).slice(0, 220) });
    }
  }
  console.error('DGMARKET_ALTERNATE_ENDPOINT_ERROR ' + JSON.stringify({ endpoint: url, attempts }));
  process.exitCode = 1;
})().catch(error => { console.error(String(error.stack || error)); process.exitCode = 1; });
