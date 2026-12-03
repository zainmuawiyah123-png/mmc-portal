'use strict';

// Public-list adapter for Egypt's EONEPS "List of announcement (for All)".
// Reads only public listing pages. It never signs in, submits bids, or guesses detail URLs.
const { URL } = require('url');
const { LIST_URL, OFFICIAL_HOSTS, persistEgyptRows } = require('./egypt-eoneps-sync');

const MAX_RECORDS = 100;
const DEFAULT_MAX_PAGES = 10;
const DEFAULT_LOOKBACK_DAYS = 365;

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
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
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
  let m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  let iso;
  if (m) {
    iso = m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  } else {
    m = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
    if (!m) return null;
    iso = m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  }
  const [year, month, day] = iso.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return iso;
}

function pageUrl(pageIndex, listingUrl = LIST_URL) {
  const url = new URL(listingUrl);
  if (url.protocol !== 'https:' || !OFFICIAL_HOSTS.has(url.hostname)) {
    throw new Error('Blocked non-official EONEPS listing URL.');
  }
  url.searchParams.set('pageIndex', String(Math.max(1, Math.floor(Number(pageIndex) || 1))));
  return url.toString();
}

function withinLookback(publishedAt, now, lookbackDays) {
  if (!publishedAt) return false;
  const current = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(current.getTime())) throw new Error('Invalid EONEPS date reference.');
  const cutoff = new Date(current.getTime() - lookbackDays * 86400000).toISOString().slice(0, 10);
  const today = current.toISOString().slice(0, 10);
  return publishedAt >= cutoff && publishedAt <= today;
}

function parseEgyptListing(html, listingUrl = LIST_URL, options = {}) {
  const page = new URL(listingUrl);
  if (page.protocol !== 'https:' || !OFFICIAL_HOSTS.has(page.hostname)) {
    throw new Error('Blocked non-official EONEPS listing URL.');
  }
  if (typeof html !== 'string' || !html.trim()) throw new Error('EONEPS returned an empty listing.');
  const lookbackDays = Math.max(1, Math.min(3650, Number(options.lookbackDays) || DEFAULT_LOOKBACK_DAYS));
  const now = options.now || new Date();
  const tables = html.match(/<table\b[\s\S]*?<\/table>/gi) || [];
  const rowsOut = [];
  for (const table of tables) {
    const rows = table.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
    if (rows.length < 2) continue;
    const headerCells = (rows[0].match(/<t[hd]\b[\s\S]*?<\/t[hd]>/gi) || []).map(cellText);
    const normalized = headerCells.map(x => x.toLowerCase().replace(/\s+/g, ' ').trim());
    const idx = {};
    for (const [key, aliases] of Object.entries(HEADERS)) {
      idx[key] = normalized.findIndex(h => aliases.includes(h));
    }
    if (idx.name < 0 || idx.number < 0 || idx.published < 0 || idx.closing < 0 || idx.status < 0) continue;

    for (const tr of rows.slice(1)) {
      const cells = (tr.match(/<td\b[\s\S]*?<\/td>/gi) || []).map(cellText);
      if (!cells.length || Math.max(idx.name, idx.number, idx.published, idx.closing, idx.status) >= cells.length) continue;
      if (!/^published$/i.test(cells[idx.status])) continue;
      const number = cells[idx.number].trim();
      const title = cells[idx.name].trim();
      if (!number || !title) continue;
      const publishedAt = dateToIso(cells[idx.published]);
      const closingAt = dateToIso(cells[idx.closing]);
      if (!publishedAt || !withinLookback(publishedAt, now, lookbackDays)) continue;
      const operationType = idx.type >= 0 ? cells[idx.type] : '';
      const procurementType = idx.procurement >= 0 ? cells[idx.procurement] : '';
      const method = idx.method >= 0 ? cells[idx.method] : '';
      rowsOut.push({
        country: 'EG',
        externalId: number,
        tenderNumber: number,
        title,
        authority: 'Egyptian Government Entity',
        sector: operationType || procurementType || 'Government procurement',
        summary: [procurementType, operationType, method].filter(Boolean).join(' | '),
        publishedAt,
        closingAt,
        sourceUrl: page.toString(),
        applicationUrl: null,
        language: /[\u0600-\u06ff]/.test(title) ? 'ar' : 'en'
      });
    }
  }
  const unique = [...new Map(rowsOut.map(r => [r.externalId, r])).values()];
  if (!unique.length && !options.allowEmpty) {
    throw new Error('No verified published Egypt rows found in the configured date range; refusing to write empty results.');
  }
  return unique;
}

async function fetchEgyptListing({
  fetchImpl = globalThis.fetch,
  timeoutMs = 20000,
  maxRecords = MAX_RECORDS,
  maxPages = DEFAULT_MAX_PAGES,
  lookbackDays = DEFAULT_LOOKBACK_DAYS,
  now = new Date()
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('Fetch API is unavailable.');
  const recordLimit = Math.max(1, Math.min(MAX_RECORDS, Math.floor(Number(maxRecords) || MAX_RECORDS)));
  const pageLimit = Math.max(1, Math.min(DEFAULT_MAX_PAGES, Math.floor(Number(maxPages) || DEFAULT_MAX_PAGES)));
  const rows = [];
  const seen = new Set();
  let pagesRead = 0;

  for (let pageIndex = 1; pageIndex <= pageLimit && rows.length < recordLimit; pageIndex += 1) {
    const url = pageUrl(pageIndex);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let html;
    let finalUrl;
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        headers: { 'Accept': 'text/html,application/xhtml+xml', 'User-Agent': 'MMC-Egypt-Public-Tender-Reader/1.1' },
        signal: controller.signal
      });
      finalUrl = new URL(response.url || url);
      if (!response.ok) throw new Error('EONEPS listing request failed with HTTP ' + response.status);
      if (finalUrl.protocol !== 'https:' || !OFFICIAL_HOSTS.has(finalUrl.hostname)) {
        throw new Error('EONEPS redirected outside the official host.');
      }
      html = await response.text();
      if (html.length > 5 * 1024 * 1024) throw new Error('EONEPS listing exceeded the 5 MB safety limit.');
      pagesRead += 1;
    } finally {
      clearTimeout(timer);
    }

    const pageRows = parseEgyptListing(html, finalUrl.toString(), { now, lookbackDays, allowEmpty: true });
    let addedOnPage = 0;
    for (const row of pageRows) {
      if (seen.has(row.externalId)) continue;
      seen.add(row.externalId);
      rows.push(row);
      addedOnPage += 1;
      if (rows.length >= recordLimit) break;
    }
    // Stop when the public site reaches an empty page or repeats a page;
    // this also protects against servers that silently ignore pageIndex.
    if (pageRows.length === 0 || addedOnPage === 0) break;
  }

  if (!rows.length) {
    throw new Error('No verified published Egypt rows found in the configured date range; refusing to write empty results.');
  }
  Object.defineProperties(rows, {
    pagesRead: { value: pagesRead, enumerable: false },
    lookbackDays: { value: lookbackDays, enumerable: false },
    requestedLimit: { value: recordLimit, enumerable: false }
  });
  return rows;
}

async function syncEgyptEoneps(options = {}) {
  const rows = await fetchEgyptListing(options);
  const result = persistEgyptRows(rows);
  return {
    ...result,
    pagesRead: rows.pagesRead || 1,
    requestedLimit: rows.requestedLimit || MAX_RECORDS,
    lookbackDays: rows.lookbackDays || DEFAULT_LOOKBACK_DAYS
  };
}

module.exports = {
  MAX_RECORDS, DEFAULT_MAX_PAGES, DEFAULT_LOOKBACK_DAYS,
  HEADERS, decodeHtml, cellText, dateToIso, pageUrl, withinLookback,
  parseEgyptListing, fetchEgyptListing, syncEgyptEoneps
};
