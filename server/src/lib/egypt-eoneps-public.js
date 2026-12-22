'use strict';

// Public-list adapter for Egypt's EONEPS "List of announcement (for All)".
// It deliberately reads only the public listing; authenticated actions/documents
// are never requested. Detail pages are not guessed when the listing omits a URL.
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
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function cellText(html) {
  return decodeHtml(String(html || '')
    .replace(/<script\\b[^>]*>[\\s\\S]*?<\\/script>/gi, ' ')
    .replace(/<style\\b[^>]*>[\\s\\S]*?<\\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[\\u00a0\\s]+/g, ' ').trim();
}

function dateToIso(value) {
  const s = cellText(value);
  const m = s.match(/^(\\d{1,2})[/-](\\d{1,2})[/-](\\d{4})$/);
  if (!m) return null;
  const day = Number(m[1]), month = Number(m[2]), year = Number(m[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day) return null;
  return year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

function parseEgyptListing(html, listingUrl = LIST_URL) {
  const page = new URL(listingUrl);
  if (page.protocol !== 'https:' || !OFFICIAL_HOSTS.has(page.hostname)) {
    throw new Error('Blocked non-official EONEPS listing URL.');
  }
  if (typeof html !== 'string' || !html.trim()) throw new Error('EONEPS returned an empty listing.');
  const tables = html.match(/<table\\b[\\s\\S]*?<\\/table>/gi) || [];
  const rowsOut = [];
  for (const table of tables) {
    const rows = table.match(/<tr\\b[\\s\\S]*?<\\/tr>/gi) || [];
    if (rows.length < 2) continue;
    const headerCells = (rows[0].match(/<t[hd]\\b[\\s\\S]*?<\\/t[hd]>/gi) || []).map(cellText);
    const normalized = headerCells.map(x => x.toLowerCase().replace(/\\s+/g, ' ').trim());
    const idx = {};
    for (const [key, aliases] of Object.entries(HEADERS)) {
      idx[key] = normalized.findIndex(h => aliases.includes(h));
    }
    if (idx.name < 0 || idx.number < 0 || idx.published < 0 || idx.closing < 0 || idx.status < 0) continue;

    for (const tr of rows.slice(1)) {
      const cells = (tr.match(/<td\\b[\\s\\S]*?<\\/td>/gi) || []).map(cellText);
      if (!cells.length || Math.max(idx.name, idx.number, idx.published, idx.closing, idx.status) >= cells.length) continue;
      const status = cells[idx.status];
      if (!/^published$/i.test(status)) continue;
      const number = cells[idx.number].trim();
      const title = cells[idx.name].trim();
      if (!number || !title) continue;
      const publishedAt = dateToIso(cells[idx.published]);
      const closingAt = dateToIso(cells[idx.closing]);
      if (!publishedAt || !closingAt) continue;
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
        sourceUrl: LIST_URL,
        applicationUrl: null,
        language: /[\\u0600-\\u06ff]/.test(title) ? 'ar' : 'en'
      });
    }
  }
  const unique = [...new Map(rowsOut.map(r => [r.externalId, r])).values()];
  if (!unique.length) throw new Error('No verified published Egypt rows found; refusing to write empty results.');
  return unique;
}

async function fetchEgyptListing({ fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('Fetch API is unavailable.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(LIST_URL, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'Accept': 'text/html,application/xhtml+xml', 'User-Agent': 'MMC-Egypt-Public-Tender-Reader/1.0' },
      signal: controller.signal
    });
    const finalUrl = new URL(response.url || LIST_URL);
    if (!response.ok) throw new Error('EONEPS listing request failed with HTTP ' + response.status);
    if (finalUrl.protocol !== 'https:' || !OFFICIAL_HOSTS.has(finalUrl.hostname)) throw new Error('EONEPS redirected outside the official host.');
    const html = await response.text();
    if (html.length > 5 * 1024 * 1024) throw new Error('EONEPS listing exceeded the 5 MB safety limit.');
    return parseEgyptListing(html, finalUrl.toString());
  } finally {
    clearTimeout(timer);
  }
}

async function syncEgyptEoneps(options = {}) {
  const rows = await fetchEgyptListing(options);
  return persistEgyptRows(rows);
}

module.exports = { HEADERS, decodeHtml, cellText, dateToIso, parseEgyptListing, fetchEgyptListing, syncEgyptEoneps };
