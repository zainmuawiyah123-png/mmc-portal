'use strict';
// Read-only live diagnostic: fetch official listing/detail pages and parse notices.
// It never opens a database connection and never imports or modifies tender records.
const { SOURCES, discoverPaginationUrls, parseSource } = require('../server/src/lib/jordan-public-sources-sync');
const { fetchHtmlIPv4 } = require('../server/src/lib/ipv4-fetch');

const TARGET_KEYS = ['apc','jpmc','jprc','mpwh','ywc','mutah','just','moh','moj','mol','jrms','yu','hu','bau','ncc'];
const headers = {
  Accept: 'text/html,application/xhtml+xml',
  'User-Agent': 'MMC-public-tender-readonly-diagnostic/1.0 (+https://mmc-portal-1.onrender.com)'
};
function inspectUnparsedPage(html, baseUrl) {
  const raw = String(html || '');
  const title = (raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
  const body = (raw.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] || raw)
    .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/[\t ]+/g, ' ').replace(/\n\s*/g, '\n').trim();
  const links = [...raw.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .slice(0, 80).map(m => ({
      text: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140),
      href: (() => { try { return new URL(m[1], baseUrl).href; } catch { return null; } })()
    })).filter(x => x.href);
  const scripts = [...raw.matchAll(/<script\b[^>]*src=["']([^"']+)["']/gi)]
    .slice(0, 20).map(m => { try { return new URL(m[1], baseUrl).href; } catch { return m[1]; } });
  return { title, bodyText: body.slice(0, 7000), links, scripts, htmlLength: raw.length };
}
async function getHtml(url) {
  // Match the production connector: IPv4 first, then automatic DNS-family fallback.
  // A diagnostic that tests IPv4 only can falsely report a source as unreachable.
  const failures = [];
  for (const family of [4, null]) {
    try {
      const response = await fetchHtmlIPv4(url, { headers, timeoutMs: 30000, family });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return { html: await response.text(), status: response.status, finalUrl: url };
    } catch (error) {
      failures.push((family === null ? 'automatic-DNS' : 'IPv4') + ': ' + String(error.message || error).slice(0, 220));
    }
  }
  throw new Error('All production-equivalent network routes failed: ' + failures.join(' | '));
}
function inspectTenderRows(html, baseUrl) {
  return [...String(html || '').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)].slice(0, 16).map(match => {
    const row = match[0];
    const cells = [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map(cell => cell[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim().slice(0, 220));
    const links = [...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
      .map(link => ({ label: link[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100), href: (() => { try { return new URL(link[1], baseUrl).href; } catch { return null; } })() }))
      .filter(link => link.href).slice(0, 8);
    return { cells, links };
  }).filter(row => row.cells.length >= 3).slice(0, 10);
}
(async () => {
  let failed = false;
  for (const key of TARGET_KEYS) {
    const source = SOURCES.find(item => item.key === key);
    if (!source) { console.log(key + '_DIAGNOSTIC ' + JSON.stringify({ error: 'source key missing' })); failed = true; continue; }
    try {
      const first = await getHtml(source.url);
      const pages = [{ url: source.url, ...first }];
      const visited = new Set([source.url]);
      const queue = [];
      const maxPages = Math.max(1, Number(source.pagination?.maxPages) || 1);
      const addDiscovered = html => {
        for (const url of discoverPaginationUrls(html, source.url)) {
          if (!visited.has(url) && !queue.includes(url)) queue.push(url);
        }
      };
      if (source.pagination?.discoverLinks) addDiscovered(first.html);
      if (source.pagination?.queryParam) {
        const base = new URL(source.url);
        const start = Number(base.searchParams.get(source.pagination.queryParam) || 1);
        for (let page = start + 1; page <= maxPages; page++) {
          const next = new URL(source.url);
          next.searchParams.set(source.pagination.queryParam, String(page));
          queue.push(next.toString());
        }
      }
      while (queue.length && pages.length < maxPages) {
        const url = queue.shift();
        if (visited.has(url)) continue;
        visited.add(url);
        const result = await getHtml(url);
        if (!result.html || result.html.length < 200) throw new Error('empty/short pagination page: ' + url);
        pages.push({ url, ...result });
        if (source.pagination?.discoverLinks) addDiscovered(result.html);
      }
      const parsedById = new Map();
      const pageStats = pages.map(page => {
        const rows = parseSource(page.html, source);
        for (const row of rows) parsedById.set(String(row.id), row);
        return { url: page.url, http: page.status, parsed: rows.length };
      });
      const details = [...new Set([...parsedById.values()].map(row => row.sourceUrl).filter(url => url && url !== source.url))].slice(0, 3);
      const detailChecks = [];
      for (const url of details) {
        try {
          const result = await getHtml(url);
          detailChecks.push({ url, http: result.status, finalUrl: result.finalUrl });
        } catch (error) {
          detailChecks.push({ url, error: String(error.message || error).slice(0, 180) });
        }
      }
      const paginationIncomplete = queue.length > 0;
      if (paginationIncomplete || pages.length === 0) failed = true;
      console.log(key + '_DIAGNOSTIC ' + JSON.stringify({
        source: source.name, listingUrl: source.url, pagesFetched: pages.length,
        pageStats, uniqueParsedNotices: parsedById.size,
        sampleNotices: [...parsedById.values()].slice(0, 8).map(row => ({
          id: row.id || null,
          title: row.title || row.name || null,
          closingDate: row.closingAt || row.closingDate || row.deadline || null,
          sourceUrl: row.sourceUrl || null,
          summary: row.summary || null,
          documentLinks: Array.isArray(row.documents) ? row.documents.slice(0, 5).map(doc => ({ label: doc.label || null, url: doc.url || null })) : []
        })),
        listingState: parsedById.size > 0 ? 'notices_parsed' :
          /لا يوجد عطاءات حاليا|لا توجد عطاءات حالياً|لا يوجد عطاءات حالياً/i.test(first.html) ? 'official_page_says_no_current_tenders' : 'zero_parsed_unknown',
        unparsedPageSample: parsedById.size === 0 && ['just','yu'].includes(key) ? inspectUnparsedPage(first.html, source.url) : undefined,
        rowLinkSamples: ['hu','bau'].includes(key) ? inspectTenderRows(first.html, source.url) : undefined,
        detailUrlsChecked: detailChecks.length, detailChecks,
        paginationIncomplete, pendingPages: queue.length
      }));
    } catch (error) {
      failed = true;
      console.log(key + '_DIAGNOSTIC_ERROR ' + JSON.stringify({
        sourceUrl: source.url,
        error: String(error && error.stack || error).slice(0, 1600),
        causeCode: error && error.cause && (error.cause.code || error.cause.name) || null,
        causeMessage: error && error.cause && error.cause.message || null
      }));
    }
  }
  if (failed) process.exitCode = 1;
})();
