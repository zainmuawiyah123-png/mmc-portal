'use strict';
// DGMarket-only live diagnostic. Read-only: no database connection or tender writes.
const { SOURCES, discoverPaginationUrls, parseSource } = require('../server/src/lib/jordan-public-sources-sync');
const { fetchHtmlIPv4 } = require('../server/src/lib/ipv4-fetch');

const source = SOURCES.find(item => item.key === 'dgmarket_jo');
if (!source) throw new Error('dgmarket_jo source is missing from registry');
const headers = {
  Accept: 'text/html,application/xhtml+xml',
  'User-Agent': 'MMC-DGMarket-readonly-diagnostic/1.0 (+https://mmc-portal-1.onrender.com)'
};
async function getHtml(url) {
  const failures = [];
  for (const family of [4, null]) {
    try {
      const response = await fetchHtmlIPv4(url, { headers, timeoutMs: 30000, family });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return { html: await response.text(), status: response.status, finalUrl: url };
    } catch (error) {
      failures.push((family === null ? 'automatic-DNS' : 'IPv4') + ': ' + String(error.message || error).slice(0, 200));
    }
  }
  throw new Error(failures.join(' | '));
}
(async () => {
  const maxPages = 3; // bounded live sample; full pagination is tested separately
  const first = await getHtml(source.url);
  const pages = [{ url: source.url, ...first }];
  const visited = new Set([source.url]);
  const queue = source.pagination?.discoverLinks ? discoverPaginationUrls(first.html, source.url) : [];
  while (queue.length && pages.length < maxPages) {
    const url = queue.shift();
    if (visited.has(url)) continue;
    visited.add(url);
    const page = await getHtml(url);
    if (!page.html || page.html.length < 200) throw new Error('Pagination page is empty or too short: ' + url);
    pages.push({ url, ...page });
    if (source.pagination?.discoverLinks) {
      for (const next of discoverPaginationUrls(page.html, source.url)) {
        if (!visited.has(next) && !queue.includes(next)) queue.push(next);
      }
    }
  }
  const notices = new Map();
  const pageStats = [];
  for (const page of pages) {
    const parsed = parseSource(page.html, source);
    pageStats.push({ url: page.url, http: page.status, htmlLength: page.html.length, parsed: parsed.length });
    for (const item of parsed) notices.set(String(item.id || item.sourceUrl), item);
  }
  const samples = [...notices.values()].slice(0, 8);
  const detailUrls = [...new Set(samples.map(item => item.sourceUrl).filter(url => url && url !== source.url))].slice(0, 3);
  const detailChecks = [];
  for (const url of detailUrls) {
    try {
      const result = await getHtml(url);
      detailChecks.push({ url, http: result.status, htmlLength: result.html.length, finalUrl: result.finalUrl });
    } catch (error) {
      detailChecks.push({ url, error: String(error.message || error).slice(0, 220) });
    }
  }
  const report = {
    source: source.name, listingUrl: source.url, pagesFetched: pages.length,
    pageStats, uniqueParsedNotices: notices.size,
    sampleNotices: samples.map(item => ({
      id: item.id || null, title: item.title || null,
      closingAt: item.closingAt || item.closingDate || item.deadline || null,
      sourceUrl: item.sourceUrl || null,
      documents: Array.isArray(item.documents) ? item.documents.slice(0, 5).map(doc => ({ label: doc.label || null, url: doc.url || null })) : []
    })),
    detailChecks, pendingDiscoveredPages: queue.length,
    result: notices.size ? 'live_notices_parsed_read_only' : 'zero_notices_parsed'
  };
  console.log('DGMARKET_LIVE_DIAGNOSTIC ' + JSON.stringify(report));
  if (!notices.size || detailChecks.some(item => item.error)) process.exitCode = 1;
})().catch(error => {
  console.error('DGMARKET_LIVE_DIAGNOSTIC_ERROR ' + String(error && error.stack || error).slice(0, 1800));
  process.exitCode = 1;
});
