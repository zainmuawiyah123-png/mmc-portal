'use strict';

/**
 * Egypt EONEPS connector (isolated rollout).
 *
 * Safety contract:
 * - Only records explicitly marked country=EG are accepted.
 * - A source-scoped unique key (source_key, external_id) prevents duplicates.
 * - Existing rows have descriptive fields refreshed, but their status is NEVER
 *   overwritten by an import run.
 * - Missing source rows are never deleted or closed.
 * - The connector is intentionally not scheduled until the public list/detail
 *   response format has been verified against a live official response.
 */
const { getDB, uid } = require('../db');

const SOURCE_KEY = 'egypt-eoneps';
const OFFICIAL_HOSTS = new Set(['eps-gags.gov.eg', 'www.eps-gags.gov.eg']);
const LIST_URL = 'https://www.eps-gags.gov.eg/';

const UPSERT_SQL = `
  INSERT INTO tender_opportunities
    (id, source_key, external_id, title, authority, country, sector,
     tender_number, summary, published_at, closing_at, source_url,
     application_url, status, language)
  VALUES
    (@rowId, '${SOURCE_KEY}', @externalId, @title, @authority, 'EG', @sector,
     @tenderNumber, @summary, @publishedAt, @closingAt, @sourceUrl,
     @applicationUrl, 'open', @language)
  ON CONFLICT(source_key, external_id) DO UPDATE SET
    title=excluded.title,
    authority=excluded.authority,
    country='EG',
    sector=excluded.sector,
    tender_number=excluded.tender_number,
    summary=excluded.summary,
    published_at=excluded.published_at,
    closing_at=excluded.closing_at,
    source_url=excluded.source_url,
    application_url=excluded.application_url,
    language=excluded.language,
    updated_at=unixepoch()
`;

function assertOfficialUrl(value) {
  let url;
  try { url = new URL(String(value || '')); } catch (_) {
    throw new Error('Egypt source URL is invalid; no records changed.');
  }
  if (url.protocol !== 'https:' || !OFFICIAL_HOSTS.has(url.hostname)) {
    throw new Error('Egypt connector blocked a non-official URL; no records changed.');
  }
  return url.toString();
}

function normalizeEgyptRows(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    throw new Error('Egypt source returned no verified rows; no records changed.');
  }
  const seen = new Set();
  return rows.map((row) => {
    if (!row || row.country !== 'EG') {
      throw new Error('Egypt connector rejected a row without explicit country=EG.');
    }
    const externalId = String(row.externalId || '').trim();
    const title = String(row.title || '').trim();
    if (!externalId || !title) throw new Error('Egypt row is missing its stable ID or title.');
    if (seen.has(externalId)) return null;
    seen.add(externalId);
    return {
      externalId,
      title: title.slice(0, 300),
      authority: String(row.authority || 'Egyptian Government Entity').trim().slice(0, 240),
      sector: String(row.sector || 'Government procurement').trim().slice(0, 100),
      tenderNumber: String(row.tenderNumber || externalId).trim().slice(0, 180),
      summary: String(row.summary || '').trim().slice(0, 3000),
      publishedAt: row.publishedAt || null,
      closingAt: row.closingAt || null,
      sourceUrl: assertOfficialUrl(row.sourceUrl),
      applicationUrl: row.applicationUrl ? assertOfficialUrl(row.applicationUrl) : null,
      language: row.language === 'en' ? 'en' : 'ar'
    };
  }).filter(Boolean);
}

function persistEgyptRows(rows, db = getDB()) {
  const normalized = normalizeEgyptRows(rows);
  const findExisting = db.prepare(
    "SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?"
  );
  const upsert = db.prepare(UPSERT_SQL);
  const tx = db.transaction((items) => {
    let added = 0;
    let updated = 0;
    for (const row of items) {
      const existing = findExisting.get(SOURCE_KEY, row.externalId);
      upsert.run({
        rowId: existing ? existing.id : uid('opp_'),
        ...row
      });
      if (existing) updated += 1;
      else added += 1;
    }
    return { added, updated };
  });
  return {
    ...tx(normalized),
    received: normalized.length,
    normalized: normalized.length,
    source: SOURCE_KEY,
    sourceUrl: LIST_URL
  };
}

module.exports = {
  SOURCE_KEY,
  LIST_URL,
  OFFICIAL_HOSTS,
  UPSERT_SQL,
  assertOfficialUrl,
  normalizeEgyptRows,
  persistEgyptRows
};
