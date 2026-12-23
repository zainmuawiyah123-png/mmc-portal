'use strict';

// Egypt-only adapter for the World Bank's public procurement notices API.
// Kept separate from the global World Bank feed to prevent country/source mixing.
const { getDB, uid } = require('../db');

const SOURCE_KEY = 'egypt-worldbank';
const API_URL = 'https://search.worldbank.org/api/v2/procnotices';
const DETAIL_URL = 'https://projects.worldbank.org/en/projects-operations/procurement-detail/';
const PROCUREMENT_TYPES = new Set([
  'Invitation for Bids',
  'Request for Bids',
  'Request for Quotations',
  'Request for Expression of Interest',
  'Invitation for Prequalification'
]);
const TRACKED_NOTICE_TYPES = new Set([...PROCUREMENT_TYPES, 'Contract Award', 'General Procurement Notice']);

function clean(value, max = 3000) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function isoDate(value) {
  const input = clean(value, 80);
  if (!input) return null;
  const parsed = new Date(input);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function isEgyptWorldBankNotice(row) {
  if (!row || typeof row !== 'object') return false;
  const code = clean(row.project_ctry_code || row.project_country_code, 12).toUpperCase();
  if (code) return code === 'EG';
  const name = clean(row.project_ctry_name || row.project_country_name, 120)
    .toLowerCase().replace(/[^a-z]/g, '');
  return name === 'egypt' || name === 'egyptarabrepublicof';
}

function normalizeEgyptWorldBankNotice(row, today = new Date().toISOString().slice(0, 10)) {
  if (!isEgyptWorldBankNotice(row)) return null;
  const id = clean(row.id || row.notice_id, 160);
  const title = clean(row.bid_description || row.notice_text_plain || row.notice_text || row.title || row.description, 300);
  const type = clean(row.notice_type, 100);
  const deadline = isoDate(row.submission_deadline_date || row.deadline_date || row.submission_date);
  if (!id || !title || !TRACKED_NOTICE_TYPES.has(type)) return null;
  const sourceStatus = clean(row.notice_status, 100);
  const isAward = type === 'Contract Award';
  const isGeneralNotice = type === 'General Procurement Notice';
  const isCancelled = /cancel|withdraw/i.test(sourceStatus);
  const isUnpublished = /^draft$/i.test(sourceStatus);
  const status = isCancelled ? 'cancelled' : (isAward || (deadline && deadline < today) ? 'closed' : (isUnpublished || isGeneralNotice || !deadline ? 'unknown' : 'open'));
  const publishedAt = isoDate(row.noticedate || row.publication_date || row.notice_date);
  const project = clean(row.project_name, 300);
  const reference = clean(row.bid_reference_no, 180);
  const organization = clean(row.contact_organization, 240) || 'World Bank financed project';
  const summary = [type, sourceStatus ? 'Source status: ' + sourceStatus : '', reference, project, clean(row.procurement_method_name, 120),
    !deadline ? 'No submission deadline published' : ''].filter(Boolean).join(' | ');
  return {
    country: 'EG',
    externalId: id,
    title,
    authority: organization,
    sector: clean(row.procurement_group, 100) || 'World Bank financed procurement',
    tenderNumber: reference || id,
    summary,
    publishedAt,
    closingAt: deadline,
    status,
    sourceUrl: DETAIL_URL + encodeURIComponent(id),
    applicationUrl: null,
    language: 'en'
  };
}

async function fetchEgyptWorldBankNotices({
  fetchImpl = globalThis.fetch,
  rows = 10,
  pages = 15,
  offset = 0,
  today = new Date().toISOString().slice(0, 10),
  timeoutMs = 45000
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('Fetch API is unavailable.');
  const pageSize = Math.min(100, Math.max(1, Number(rows) || 10));
  const pageLimit = Math.min(30, Math.max(1, Number(pages) || 15));
  const all = [];
  let total = 0;
  for (let page = 0; page < pageLimit; page += 1) {
    const params = new URLSearchParams({
      format: 'json',
      rows: String(pageSize),
      os: String(Math.max(0, Number(offset) || 0) + page * pageSize),
      srt: 'submission_date',
      order: 'desc',
      fl: 'id,notice_type,notice_status,noticedate,submission_deadline_date,submission_deadline_time,project_ctry_code,project_ctry_name,project_id,project_name,bid_reference_no,bid_description,procurement_group,procurement_method_code,procurement_method_name,contact_organization,notice_text_plain',
      project_ctry_code: 'EG'
    });
    const url = API_URL + '?' + params.toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'MMC-Egypt-Procurement-Adapter/1.0' },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) throw new Error('World Bank Egypt API returned HTTP ' + response.status);
    const payload = await response.json();
    total = Number(payload.total || total || 0);
    const source = payload.procnotices || [];
    const values = Array.isArray(source) ? source : Object.values(source).filter(value => value && typeof value === 'object');
    if (!values.length) break;
    all.push(...values);
    if (values.length < pageSize || (total && Number(offset) + all.length >= total)) break;
  }
  const unique = [...new Map(all.map(row => [clean(row.id || row.notice_id, 160), row]).filter(([id]) => id)).values()];
  // The API country parameter is not trusted as the sole isolation boundary:
  // enforce Egypt on every returned record before normalization/persistence.
  const egyptRows = unique.filter(isEgyptWorldBankNotice);
  const normalized = egyptRows.map(row => normalizeEgyptWorldBankNotice(row, today)).filter(Boolean);
  const normalizedStatusCounts = normalized.reduce((counts, row) => { counts[row.status] = (counts[row.status] || 0) + 1; return counts; }, {});
  const noticeTypes = {};
  const typeDeadlineCounts = {};
  const noticeStatuses = {};
  const missingDeadlineSamples = [];
  let withDeadline = 0, futureDeadline = 0, expiredDeadline = 0, missingDeadline = 0;
  for (const row of egyptRows) {
    const type = clean(row.notice_type, 100) || '(missing)';
    noticeTypes[type] = (noticeTypes[type] || 0) + 1;
    const status = clean(row.notice_status, 100) || '(missing)';
    noticeStatuses[status] = (noticeStatuses[status] || 0) + 1;
    const deadline = isoDate(row.submission_deadline_date || row.deadline_date || row.submission_date);
    const counts = typeDeadlineCounts[type] || (typeDeadlineCounts[type] = { total: 0, future: 0, expired: 0, missing: 0 });
    counts.total += 1;
    if (!deadline) {
      missingDeadline += 1;
      counts.missing += 1;
      if (missingDeadlineSamples.length < 12) missingDeadlineSamples.push({ id: clean(row.id, 40), type, status, title: clean(row.bid_description || row.notice_text_plain, 180), rawDeadline: clean(row.submission_deadline_date, 80) });
    } else if (deadline < today) { expiredDeadline += 1; counts.expired += 1; }
    else { withDeadline += 1; futureDeadline += 1; counts.future += 1; }
  }
  return { total, fetched: all.length, unique: unique.length, countryMatched: egyptRows.length, countryRejected: unique.length - egyptRows.length, rows: normalized,
    diagnostics: { today, sourceTotal: total, fetched: all.length, unique: unique.length, countryMatched: egyptRows.length, countryRejected: unique.length - egyptRows.length, noticeTypes, noticeStatuses, typeDeadlineCounts, normalizedStatusCounts, normalizedCount: normalized.length, withDeadline, futureDeadline, expiredDeadline, missingDeadline, missingDeadlineSamples,
      acceptedTypes: [...TRACKED_NOTICE_TYPES] } };
}

function persistEgyptWorldBankRows(rows, db = getDB()) {
  if (!Array.isArray(rows) || !rows.length) {
    return { added: 0, updated: 0, received: 0, normalized: 0, source: SOURCE_KEY };
  }
  const upsert = db.prepare(`
    INSERT INTO tender_opportunities
      (id, source_key, external_id, title, authority, country, sector,
       tender_number, summary, published_at, closing_at, source_url,
       application_url, status, language)
    VALUES
      (@rowId, '${SOURCE_KEY}', @externalId, @title, @authority, 'EG', @sector,
       @tenderNumber, @summary, @publishedAt, @closingAt, @sourceUrl,
       @applicationUrl, @status, 'en')
    ON CONFLICT(source_key, external_id) DO UPDATE SET
      title=excluded.title, authority=excluded.authority, country='EG',
      sector=excluded.sector, tender_number=excluded.tender_number,
      summary=excluded.summary, published_at=excluded.published_at,
      closing_at=excluded.closing_at, source_url=excluded.source_url,
      application_url=excluded.application_url, status=excluded.status,
      language='en', updated_at=unixepoch()
    WHERE tender_opportunities.country='EG'
  `);
  const find = db.prepare('SELECT id, country FROM tender_opportunities WHERE source_key=? AND external_id=?');
  const tx = db.transaction(items => {
    let added = 0, updated = 0;
    for (const row of items) {
      if (!row || row.country !== 'EG' || !row.externalId || !row.title) {
        throw new Error('Egypt World Bank adapter rejected an invalid row; transaction rolled back.');
      }
      const existing = find.get(SOURCE_KEY, row.externalId);
      if (existing && existing.country !== 'EG') throw new Error('Egypt World Bank source-key collision; transaction rolled back.');
      upsert.run({
        rowId: existing ? existing.id : uid('opp_'),
        externalId: row.externalId,
        title: row.title,
        authority: row.authority,
        sector: row.sector,
        tenderNumber: row.tenderNumber,
        summary: row.summary,
        publishedAt: row.publishedAt,
        closingAt: row.closingAt,
        sourceUrl: row.sourceUrl,
        applicationUrl: row.applicationUrl,
        status: row.status
      });
      if (existing) updated += 1; else added += 1;
    }
    return { added, updated };
  });
  const counts = tx(rows);
  return { ...counts, received: rows.length, normalized: rows.length, source: SOURCE_KEY };
}

async function syncEgyptWorldBank(options = {}) {
  const result = await fetchEgyptWorldBankNotices(options);
  if (!result.rows.length) {
    return { added: 0, updated: 0, received: result.fetched, normalized: 0, total: result.total, countryMatched: result.countryMatched, countryRejected: result.countryRejected, diagnostics: result.diagnostics, source: SOURCE_KEY };
  }
  return { ...persistEgyptWorldBankRows(result.rows), total: result.total, fetched: result.fetched, unique: result.unique, countryMatched: result.countryMatched, countryRejected: result.countryRejected, diagnostics: result.diagnostics };
}

module.exports = {
  SOURCE_KEY, API_URL, PROCUREMENT_TYPES, isoDate, isEgyptWorldBankNotice,
  normalizeEgyptWorldBankNotice, fetchEgyptWorldBankNotices,
  persistEgyptWorldBankRows, syncEgyptWorldBank
};
