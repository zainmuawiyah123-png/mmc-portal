'use strict';
// Read-only probe of DGMarket's alternate public notice-list endpoint.
// No database connection and no tender writes.
const { fetchHtmlIPv4 } = require('../server/src/lib/ipv4-fetch');
const url = 'https://www.dgmarket.in/NoticeList?country=jo';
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
      const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const links = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
        .map(m => ({
          label: m[2].replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim().slice(0, 180),
          href: (() => { try { return new URL(m[1], url).href; } catch { return null; } })()
        })).filter(x => x.href).slice(0, 50);
      const clean = value => value.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&')
        .replace(/&#39;|&#x27;/gi, "'").replace(/&quot;/gi, '"').replace(/\s+/g, ' ').trim();
      const noticeRows = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
        .map(m => {
          const start = Math.max(0, m.index - 900);
          const end = Math.min(html.length, m.index + m[0].length + 900);
          const href = (() => { try { return new URL(m[1], url).href; } catch { return null; } })();
          return { label: clean(m[2]).slice(0, 180), href, context: clean(html.slice(start, end)).slice(0, 650) };
        })
        .filter(x => x.href && x.label && !/updateSearch|advanced-search|login|subscribe|signup/i.test(x.href))
        .filter(x => /Notice|Tender|Bid|Procurement|Invitation|Expression/i.test(x.label + ' ' + x.href))
        .slice(0, 40);
      const text = clean(html);
      const detailChecks = [];
      const detailCandidates = [...new Map(noticeRows
        .filter(row => /\\/Notice\\/\\d+/i.test(row.href))
        .map(row => [row.href, row])).values()].slice(0, 3);
      for (const row of detailCandidates) {
        try {
          const detailResponse = await fetchHtmlIPv4(row.href, { headers, timeoutMs: 30000, family });
          const detailHtml = await detailResponse.text();
          const detailTitle = (detailHtml.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i)?.[1] || '')
            .replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim();
          detailChecks.push({
            url: row.href, status: detailResponse.status,
            htmlLength: detailHtml.length, title: detailTitle || null,
            hasNoticeContent: /deadline|buyer|invitation for bids|procurement/i.test(clean(detailHtml))
          });
        } catch (error) {
          detailChecks.push({ url: row.href, error: String(error.message || error).slice(0, 200) });
        }
      }
      console.log('DGMARKET_ALTERNATE_ENDPOINT ' + JSON.stringify({
        endpoint: url, status: response.status, title, htmlLength: html.length,
        noticeRows, detailChecks, sampleText: text.slice(0, 2200)
      }));
      if (!detailChecks.length || detailChecks.some(item => item.status !== 200 || !item.hasNoticeContent)) {
        process.exitCode = 1;
      }
      return;
    } catch (error) {
      attempts.push({ family: family || 'auto', error: String(error.message || error).slice(0, 220) });
    }
  }
  console.error('DGMARKET_ALTERNATE_ENDPOINT_ERROR ' + JSON.stringify({ endpoint: url, attempts }));
  process.exitCode = 1;
})().catch(error => { console.error(String(error.stack || error)); process.exitCode = 1; });
