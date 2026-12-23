'use strict';

// Public EONEPS listing reader. The site is session-backed: obtain its CSRF
// token/cookie first, then submit currentPageNo for each public result page.
const { URL } = require('url');
const { LIST_URL, OFFICIAL_HOSTS, persistEgyptRows } = require('./egypt-eoneps-sync');

const HEADERS = {
  name: ['operation name'],
  number: ['operation no.', 'operation no', 'operation number'],
  procurement: ['procurement type'],
  type: ['operation type'],
  method: ['selection method'],
  published: ['publish date'],
  closing: ['submission deadline (auction date)', 'submission deadline'],
  status: ['status']
};

function decodeHtml(value) {
  return String(value || '')
    .replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function cellText(html) {
  return decodeHtml(String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[\u00a0\s]+/g, ' ').trim();
}

function dateToIso(value) {
  const s = cellText(value);
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (!m) return null;
  return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
}

function parseEgyptListing(html, listingUrl = LIST_URL, { today = new Date().toISOString().slice(0, 10), allowEmpty = false } = {}) {
  const page = new URL(listingUrl);
  if (page.protocol !== 'https:' || !OFFICIAL_HOSTS.has(page.hostname)) throw new Error('Blocked non-official EONEPS listing URL.');
  if (typeof html !== 'string' || !html.trim()) throw new Error('EONEPS returned an empty listing.');
  const tables = html.match(/<table\b[\s\S]*?<\/table>/gi) || [];
  const rowsOut = [];
  for (const table of tables) {
    const rows = table.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
    if (rows.length < 2) continue;
    const headerCells = (rows[0].match(/<t[hd]\b[\s\S]*?<\/t[hd]>/gi) || []).map(cellText);
    const normalized = headerCells.map(x => x.toLowerCase().replace(/\s+/g, ' ').trim());
    const idx = {};
    for (const [key, aliases] of Object.entries(HEADERS)) idx[key] = normalized.findIndex(h => aliases.includes(h));
    const hasRecognizedHeaders = idx.name >= 0 && idx.number >= 0 && idx.published >= 0 && idx.closing >= 0 && idx.status >= 0;
    // The live EONEPS public table currently omits a <thead>; its stable row
    // order is Name, Operation No., Procurement, Operation Type, Method,
    // Publish Date, Submission Deadline, Status. Detect by operation ID,
    // rather than assuming the first row is a header.
    const dataRows = hasRecognizedHeaders ? rows.slice(1) : rows;
    const columns = hasRecognizedHeaders ? idx : { name: 0, number: 1, procurement: 2, type: 3, method: 4, published: 5, closing: 6, status: 7 };
    for (const tr of dataRows) {
      const cells = (tr.match(/<td\b[\s\S]*?<\/td>/gi) || []).map(cellText);
      if (!cells.length || cells.length < 8) continue;
      if (!hasRecognizedHeaders && !/^[A-Z]{3}\/\d{8}\/\d{4}\/\d{4}\/\d{6}-\d{2}$/.test(cells[columns.number] || '')) continue;
      if (columns.status >= cells.length || !/^published$/i.test(cells[columns.status])) continue;
      const number = cells[columns.number].trim(), title = cells[columns.name].trim();
      if (!number || !title) continue;
      const publishedAt = dateToIso(cells[columns.published]), closingAt = dateToIso(cells[columns.closing]);
      if (!publishedAt || !closingAt || closingAt < today) continue;
      const operationType = columns.type >= 0 ? cells[columns.type] : '';
      const procurementType = columns.procurement >= 0 ? cells[columns.procurement] : '';
      const method = columns.method >= 0 ? cells[columns.method] : '';
      rowsOut.push({
        country: 'EG', externalId: number, tenderNumber: number, title,
        authority: 'Egyptian Government Entity',
        sector: operationType || procurementType || 'Government procurement',
        summary: [procurementType, operationType, method].filter(Boolean).join(' | '),
        publishedAt, closingAt, sourceUrl: LIST_URL, applicationUrl: null,
        language: /[\u0600-\u06ff]/.test(title) ? 'ar' : 'en'
      });
    }
  }
  const unique = [...new Map(rowsOut.map(r => [r.externalId, r])).values()];
  if (!unique.length && !allowEmpty) throw new Error('No verified open published Egypt rows found; refusing to write empty results.');
  return unique;
}

function readPageCount(html) {
  const text = cellText((html.match(/<div[^>]*class=["'][^"']*pg_info[^"']*["'][^>]*>[\s\S]*?<\/div>/i) || [])[0] || html);
  const match = text.match(/([\d,]+)\s+results\s*\(\s*\d+\s*\/\s*(\d+)\s*\)/i);
  return match ? Math.max(1, Math.min(20, Number(match[2]))) : 1;
}

function readCsrf(html) {
  const match = html.match(/<input\b[^>]*name=["']_csrf["'][^>]*value=["']([^"']+)["']/i) ||
    html.match(/<input\b[^>]*value=["']([^"']+)["'][^>]*name=["']_csrf["']/i);
  return match ? decodeHtml(match[1]) : '';
}

function collectCookies(response, jar) {
  let values = [];
  if (typeof response.headers?.getSetCookie === 'function') values = response.headers.getSetCookie();
  else {
    const value = response.headers?.get?.('set-cookie');
    if (value) values = value.split(/,(?=[^;,]+=)/);
  }
  for (const cookie of values) {
    const pair = String(cookie).split(';')[0], index = pair.indexOf('=');
    if (index > 0) jar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
  }
}

async function fetchEgyptListing({ fetchImpl = globalThis.fetch, timeoutMs = 600000, today = new Date().toISOString().slice(0, 10), maxPages = 20 } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('Fetch API is unavailable.');
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  const jar = new Map();
  const baseHeaders = { 'Accept': 'text/html,application/xhtml+xml', 'User-Agent': 'Mozilla/5.0 (compatible; MMC-Egypt-Public-Tender-Reader/1.1)', 'Accept-Language': 'en-US,en;q=0.9,ar;q=0.8' };
  const cookieValue = () => [...jar].map(([k, v]) => k + '=' + v).join('; ');
  const request = async (url, options, label) => {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try { return await fetchImpl(url, options); }
      catch (error) {
        lastError = error;
        if (controller.signal.aborted || attempt === 2) break;
        await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }
    throw new Error('EONEPS ' + label + ' request failed: ' + (lastError?.message || 'network error'));
  };
  try {
    const first = await request(LIST_URL, { method: 'GET', redirect: 'follow', headers: baseHeaders, signal: controller.signal }, 'initial listing');
    collectCookies(first, jar);
    const finalUrl = new URL(first.url || LIST_URL);
    if (!first.ok) throw new Error('EONEPS listing request failed with HTTP ' + first.status);
    if (finalUrl.protocol !== 'https:' || !OFFICIAL_HOSTS.has(finalUrl.hostname)) throw new Error('EONEPS redirected outside the official host.');
    let html = await first.text();
    if (html.length > 5 * 1024 * 1024) throw new Error('EONEPS listing exceeded the 5 MB safety limit.');
    const csrf = readCsrf(html);
    const maxPageLimit = Math.max(1, Math.min(20, Number(maxPages) || 20));
    const allHtml = [];
    // The site's initial GET is only a one-row preview (1/1). Its real result
    // count and pager are produced only after the public search POST for page 1.
    // Without a CSRF form, preserve single-page fixture compatibility.
    if (csrf) {
      const postPage = async (pageNo) => {
        const body = new URLSearchParams({ _csrf: csrf, currentPageNo: String(pageNo), searchConditions: '', recordCountPerPage: '100', srchSubmDlineFromDt: '', srchSubmDlineToDt: '' });
        const headers = { ...baseHeaders, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'Referer': finalUrl.toString(), 'Origin': finalUrl.origin };
        if (cookieValue()) headers.Cookie = cookieValue();
        const response = await request(finalUrl.origin + '/eb/operation/moveAnoncemtSuplrList.do', {
          method: 'POST', redirect: 'follow', headers, body: body.toString(), signal: controller.signal
        }, 'page ' + pageNo);
        collectCookies(response, jar);
        if (!response.ok) throw new Error('EONEPS page ' + pageNo + ' failed with HTTP ' + response.status);
        const pageHtml = await response.text();
        if (!pageHtml.trim() || pageHtml.length > 5 * 1024 * 1024) throw new Error('EONEPS page ' + pageNo + ' returned invalid content.');
        if (/login|session expired/i.test(cellText(pageHtml).slice(0, 500)) && !readCsrf(pageHtml)) throw new Error('EONEPS session expired during pagination.');
        return pageHtml;
      };
      const firstResultPage = await postPage(1);
      allHtml.push(firstResultPage);
      const pages = Math.min(readPageCount(firstResultPage), maxPageLimit);
      // EONEPS is session-backed. Fetch sequentially to avoid racing requests
      // against the same JSESSIONID; transient network failures are retried above.
      for (let pageNo = 2; pageNo <= pages; pageNo += 1) {
        allHtml.push(await postPage(pageNo));
      }
    } else {
      allHtml.push(html);
    }
    const rows = [];
    for (const pageHtml of allHtml) rows.push(...parseEgyptListing(pageHtml, finalUrl.toString(), { today, allowEmpty: true }));
    const unique = [...new Map(rows.map(row => [row.externalId, row])).values()];
    if (!unique.length) throw new Error('EONEPS returned no open published opportunities; no records changed.');
    return unique;
  } finally {
    clearTimeout(timer);
  }
}

async function syncEgyptEoneps(options = {}) {
  const rows = await fetchEgyptListing(options);
  return persistEgyptRows(rows);
}

module.exports = { HEADERS, decodeHtml, cellText, dateToIso, parseEgyptListing, readPageCount, readCsrf, fetchEgyptListing, syncEgyptEoneps };
