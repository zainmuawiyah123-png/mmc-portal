'use strict';
/**
 * موصل القراءة العامة للنافذة الإلكترونية الموحدة للإعلانات والمناقصات العراقية.
 * لا يستخدم تسجيل دخول ولا شراء وثائق ولا يحاول تجاوز أي حماية.
 */
const { getDB, uid } = require('../db');
const config = require('../config');

const SOURCE = Object.freeze({
  key: 'iraq-itp',
  name: 'النافذة الإلكترونية الموحدة للإعلانات والمناقصات العراقية',
  country: 'IQ',
  authority: 'وزارة التخطيط العراقية',
  pageUrl: 'https://itp.iq/BUSINESS/tenders',
  apiUrl: config.IRAQ_ITP_API_URL || 'https://api.itp.iq/api/bus/tenders/get'
});

function asDate(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function clean(value, max = 3000) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizeTender(row) {
  const id = clean(row.tenderId || row.id || row.tenderVersionId, 160);
  const title = clean(row.title || row.subject, 300);
  if (!id || !title) return null;
  const number = clean(row.number || row.tenderNumber, 120) || null;
  const authority = clean(row.organizationName || row.organization?.name || row.contractingAuthority || SOURCE.authority, 200);
  const tags = Array.isArray(row.tags) ? row.tags.map(t => clean(t?.name || t, 80)).filter(Boolean) : [];
  const statusRaw = clean(row.status, 40).toLowerCase();
  const closingAt = asDate(row.closingDate || row.closeDate || row.deadline || row.submissionDeadline);
  const publishedAt = asDate(row.publishDate || row.publishedAt || row.createdAt);
  const status = /cancel|ملغ/.test(statusRaw) ? 'cancelled' :
    (closingAt && closingAt < new Date().toISOString() ? 'closed' : 'open');
  const detailUrl = `https://itp.iq/BUSINESS/tenders/${encodeURIComponent(row.tenderId || id)}`;
  const details = {
    type: clean(row.type, 120) || null,
    subject: clean(row.subject, 180) || null,
    tags,
    documentPrice: row.documentPrice == null ? null : String(row.documentPrice),
    documentPriceCurrency: clean(row.documentPriceCurrencyCode, 12) || null,
    documentPurchasePlace: clean(row.documentPurchasePlace, 500) || null,
    estimatedCost: row.estimatedCost == null ? null : String(row.estimatedCost),
    currency: clean(row.currencyCode, 12) || null,
    officialStatus: clean(row.status, 80) || null,
    sourceRecordId: id
  };
  return {
    id: `iraq-itp:${id}`,
    externalId: id,
    title,
    authority,
    country: 'IQ',
    sector: tags[0] || clean(row.subject, 100) || null,
    tenderNumber: number,
    summary: clean([row.type, row.subject, row.description, tags.join('، ')].filter(Boolean).join(' | '), 3000),
    publishedAt,
    closingAt,
    sourceUrl: detailUrl,
    applicationUrl: SOURCE.pageUrl,
    status,
    language: /[\u0600-\u06FF]/.test(title) ? 'ar' : 'en',
    details
  };
}

async function fetchPage(page, limit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(SOURCE.apiUrl, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'MMC-Tender-Directory/1.0' },
      body: JSON.stringify({ page, limit }),
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`ITP HTTP ${response.status}`);
    const payload = await response.json();
    if (!Array.isArray(payload?.data)) throw new Error('ITP response did not contain a data array.');
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

function parsePayload(payload) {
  const rows = Array.isArray(payload) ? payload : payload?.data;
  if (!Array.isArray(rows)) throw new Error('ITP payload is not an array.');
  const normalized = rows.map(normalizeTender).filter(Boolean);
  if (!normalized.length) throw new Error('ITP official response was empty after validation; no database changes were made.');
  return normalized;
}

async function syncIraqITP(options = {}) {
  const limit = Math.min(Math.max(Number(options.limit) || config.IRAQ_ITP_PAGE_SIZE || 50, 1), 100);
  const maxPages = Math.min(Math.max(Number(options.pages) || config.IRAQ_ITP_MAX_PAGES || 3, 1), 20);
  const rows = [];
  for (let page = 0; page < maxPages; page += 1) {
    const payload = await fetchPage(page, limit);
    const batch = parsePayload(payload);
    rows.push(...batch);
    if (!payload.totalPages || page + 1 >= Number(payload.totalPages) || batch.length < limit) break;
  }
  const unique = [...new Map(rows.map(row => [row.externalId, row])).values()];
  if (!unique.length) throw new Error('ITP returned no validated tender records; no database changes were made.');
  const db = getDB();
  const upsert = db.prepare(`INSERT INTO tender_opportunities
    (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language,details_json)
    VALUES (@id,@sourceKey,@externalId,@title,@authority,@country,@sector,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,@applicationUrl,@status,@language,@detailsJson)
    ON CONFLICT(source_key,external_id) DO UPDATE SET title=excluded.title,authority=excluded.authority,country=excluded.country,sector=excluded.sector,tender_number=excluded.tender_number,summary=excluded.summary,published_at=COALESCE(excluded.published_at,tender_opportunities.published_at),closing_at=COALESCE(excluded.closing_at,tender_opportunities.closing_at),source_url=excluded.source_url,application_url=excluded.application_url,status=CASE WHEN tender_opportunities.status='cancelled' THEN 'cancelled' ELSE excluded.status END,language=excluded.language,details_json=excluded.details_json,updated_at=unixepoch()`);
  const tx = db.transaction(items => {
    let added = 0; let updated = 0;
    for (const row of items) {
      const old = db.prepare('SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?').get(SOURCE.key, row.externalId);
      upsert.run({ id: old?.id || uid('opp_'), sourceKey: SOURCE.key, externalId: row.externalId, title: row.title, authority: row.authority, country: row.country, sector: row.sector, tenderNumber: row.tenderNumber, summary: row.summary, publishedAt: row.publishedAt, closingAt: row.closingAt, sourceUrl: row.sourceUrl, applicationUrl: row.applicationUrl, status: row.status, language: row.language, detailsJson: JSON.stringify(row.details) });
      old ? updated++ : added++;
    }
    return { added, updated };
  });
  return { ...tx(unique), received: unique.length, normalized: unique.length, source: SOURCE.key, sourceUrl: SOURCE.pageUrl };
}

module.exports = { SOURCE, normalizeTender, parsePayload, syncIraqITP };
