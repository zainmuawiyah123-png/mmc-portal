'use strict';

const ALLOWED_HOSTS = new Set(['www.joneps.gov.jo', 'joneps.gov.jo']);

function isoDate(value) {
  if (value == null || value === '') return null;
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(s)) {
    const d = new Date(s.slice(0, 10) + 'T00:00:00Z');
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s.slice(0, 10)) return null;
    return s.slice(0, 10);
  }
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const d = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
    if (d.getUTCFullYear() !== Number(m[3]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[1])) return null;
    return d.toISOString().slice(0, 10);
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function officialNoticeUrl(item) {
  const no = String(item.tendNo || '').trim();
  const seq = String(item.tendSeq || '').trim();
  if (!/^\d{4,}$/.test(no) || !/^\d{1,6}$/.test(seq)) return null;
  const raw = item.url || item.detailUrl || '';
  let u;
  try { u = new URL(raw); } catch (_) { return null; }
  if (u.protocol !== 'https:' || !ALLOWED_HOSTS.has(u.hostname.toLowerCase()) ||
      u.username || u.password || (u.port && u.port !== '443') ||
      u.pathname !== '/ep/invt/ServiceDetails.do' ||
      u.searchParams.get('tendNo') !== no ||
      u.searchParams.get('tendSeq') !== seq) return null;
  return u.toString();
}

function mapStatus(item) {
  const raw = [item.status, item.stage].filter(Boolean).join(' ').toLowerCase();
  if (/cancel|لغ|ملغ/.test(raw)) return 'cancelled';
  const closing = isoDate(item.closingAt);
  if (closing && closing < new Date().toISOString().slice(0, 10)) return 'closed';
  if (/closed|close|مغلق|منتهي|انته/.test(raw)) return 'closed';
  return 'open';
}

function normalizeApifyItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false, reason: 'not_object' };
  if (item.detailIssue) return { ok: false, reason: 'detail_issue' };
  const sourceUrl = officialNoticeUrl(item);
  if (!sourceUrl) return { ok: false, reason: 'invalid_official_detail_url' };
  const no = String(item.tendNo).trim();
  const seq = String(item.tendSeq).trim();
  const externalId = no + '-' + seq;
  const title = String(item.title || item.titleEnglish || '').trim();
  if (!title) return { ok: false, reason: 'missing_title' };
  const documents = [];
  for (const doc of Array.isArray(item.documents) ? item.documents : []) {
    if (!doc || typeof doc.url !== 'string') continue;
    try {
      const u = new URL(doc.url);
      if (u.protocol === 'https:' && ALLOWED_HOSTS.has(u.hostname.toLowerCase()) &&
          !u.username && !u.password && (!u.port || u.port === '443') &&
          /^\/um\/attachment\/[A-Za-z0-9-]+\/download$/.test(u.pathname)) {
        documents.push({ label: String(doc.name || 'Tender document').slice(0, 240), url: u.toString() });
      }
    } catch (_) {}
    if (documents.length >= 30) break;
  }
  const description = String(item.description || '').trim();
  return {
    ok: true,
    record: {
      sourceKey: 'joneps',
      externalId,
      title: title.slice(0, 500),
      authority: String(item.procuringEntity || 'جهة حكومية أردنية').slice(0, 300),
      country: 'JO',
      sector: item.tenderType ? String(item.tenderType).slice(0, 120) : null,
      tenderNumber: String(item.tenderNumber || externalId).slice(0, 160),
      summary: description.slice(0, 5000) || ('إعلان عطاء منشور على نظام الشراء الإلكتروني الأردني JONEPS.'),
      publishedAt: isoDate(item.publishedAt),
      closingAt: isoDate(item.closingAt),
      sourceUrl,
      applicationUrl: null,
      status: mapStatus(item),
      language: /[ء-ي]/.test(title) ? 'ar' : 'en',
      details: {
        titleEnglish: item.titleEnglish || null,
        procuringEntityCode: item.procuringEntityCode || null,
        buyerAddress: item.buyerAddress || null,
        questionsDeadline: isoDate(item.questionsDeadline),
        openingAt: isoDate(item.openingAt),
        tenderType: item.tenderType || null,
        tenderSubType: item.tenderSubType || null,
        procurementMethod: item.procurementMethod || null,
        estimatedValue: item.estimatedValue ?? null,
        currency: item.currency || null,
        scrapedAt: item.scrapedAt || null,
        source: 'Apify JONEPS export'
      },
      documents
    }
  };
}

function normalizeApifyDataset(items) {
  if (!Array.isArray(items)) throw new Error('Apify dataset must be a JSON array.');
  const seen = new Set();
  const records = [];
  const rejected = [];
  for (let i = 0; i < items.length; i++) {
    const result = normalizeApifyItem(items[i]);
    if (!result.ok) { rejected.push({ index: i, reason: result.reason }); continue; }
    if (seen.has(result.record.externalId)) { rejected.push({ index: i, reason: 'duplicate_in_export' }); continue; }
    seen.add(result.record.externalId);
    records.push(result.record);
  }
  return { records, rejected };
}

module.exports = { isoDate, officialNoticeUrl, normalizeApifyItem, normalizeApifyDataset };
