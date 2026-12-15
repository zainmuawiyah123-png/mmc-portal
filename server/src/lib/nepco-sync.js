'use strict';
/**
 * Read-only NEPCO connector. Imports only public notice metadata and files
 * explicitly linked from the official detail page on an approved host.
 * Paid/JONEPS documents remain subject to the official purchase workflow.
 */
const { getDB, uid } = require('../db');
const { isAllowedPublicDocumentUrl } = require('./public-tender-documents');

const LIST_URL = 'https://www.nepco.com.jo/en/Tenders.aspx';
const HEADERS = { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)' };

function htmlText(value, limit = 3000) {
  return String(value || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ').trim().slice(0, limit);
}
function spanById(html, id) {
  const escaped = id.replace(/[.*+?^$()|[\]{}]/g, '\\$&');
  const pattern = '<span\\b[^>]*id=["\']' + escaped + '["\'][^>]*>([\\s\\S]*?)<\\/span>';
  const match = String(html || '').match(new RegExp(pattern, 'i'));
  return match ? htmlText(match[1], 1800) : '';
}
function safeNepcoUrl(raw, base = LIST_URL) {
  try {
    const url = new URL(raw, base);
    return isAllowedPublicDocumentUrl('nepco', url.toString()) ? url.toString() : null;
  } catch (_) { return null; }
}
function ammanToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
function parseNEPCODate(raw) {
  const value = String(raw || '').trim();
  let year, month, day, match;
  if ((match = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/))) {
    [, year, month, day] = match.map(Number);
  } else if ((match = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/))) {
    [, day, month, year] = match.map(Number);
  } else if ((match = value.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})$/))) {
    day = Number(match[1]); year = Number(match[3]);
    month = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(match[2].slice(0,3).toLowerCase()) + 1;
  } else return null;
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return [year, String(month).padStart(2,'0'), String(day).padStart(2,'0')].join('-');
}
function parseNEPCORows(html, today = ammanToday()) {
  const source = String(html || ''), rows = [], seen = new Set();
  const refs = [...source.matchAll(/<span\b[^>]*id=["']ContentPlaceHolder1_tenders_tenderNo_(\d+)["'][^>]*>/gi)];
  for (const ref of refs) {
    const index = ref[1];
    const start = source.lastIndexOf('<div class="col-lg-6 tender-hover"', ref.index);
    const next = source.indexOf('<div class="col-lg-6 tender-hover"', ref.index + ref[0].length);
    const block = source.slice(start >= 0 ? start : ref.index, next >= 0 ? next : source.length);
    const externalId = spanById(block, 'ContentPlaceHolder1_tenders_tenderNo_' + index);
    const title = spanById(block, 'ContentPlaceHolder1_tenders_tenderDesc_' + index);
    const close = spanById(block, 'ContentPlaceHolder1_tenders_closeDate_' + index);
    const copyPrice = spanById(block, 'ContentPlaceHolder1_tenders_copyPrice_' + index);
    const link = block.match(/<a\b[^>]*href=["']([^"']*TenderPage\.aspx\?[^"']+)["'][^>]*>/i);
    const sourceUrl = link ? safeNepcoUrl(link[1], LIST_URL) : null;
    const closingAt = parseNEPCODate(close);
    if (!externalId || !title || !closingAt || !sourceUrl || seen.has(externalId)) continue;
    seen.add(externalId);
    const jonepsNotice = /JONEPS|نظام الشراء الإلكتروني الموحد/i.test(title);
    const accessNotes = jonepsNotice
      ? 'الشروط والرسوم عبر JONEPS وeFAWATEERcom؛ تقديم العرض إلكتروني على JONEPS، وتسليم كفالة الدخول لدى NEPCO.'
      : 'تحقق من صفحة التفاصيل الرسمية لشروط شراء الوثائق والتقديم؛ لا يتجاوز MMC التسجيل أو رسوم النسخ.';
    const summary = ['سعر نسخة الوثائق: ' + (copyPrice || 'غير مذكور'), accessNotes].join(' · ');
    rows.push({
      id: externalId, title: title.slice(0, 300), authority: 'شركة الكهرباء الوطنية (NEPCO)', country: 'JO',
      sector: 'الكهرباء والطاقة', tenderNumber: externalId, summary: summary.slice(0, 3000),
      publishedAt: null, closingAt, sourceUrl, applicationUrl: null,
      status: closingAt < today ? 'closed' : 'open', language: /[\u0600-\u06FF]/.test(title) ? 'ar' : 'en',
      details: { copyPrice: copyPrice || null, accessNotes, hasPublicAttachment: false }
    });
  }
  return rows;
}
function parseNEPCODetails(html, baseUrl) {
  const source = String(html || ''), text = htmlText(source, 16000);
  const titleMatch = source.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
  const title = titleMatch ? htmlText(titleMatch[1], 500) : '';
  const dateMatch = text.match(/(?:last\s+date\s+for\s+submission|submission\s+deadline|closing\s+date)[^0-9]{0,140}(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\s+20\d{2})/i);
  let closingAt = null;
  if (dateMatch) {
    const raw = dateMatch[1];
    let year, month, day;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) [year, month, day] = raw.split('-').map(Number);
    else if (raw.includes('/')) [day, month, year] = raw.split('/').map(Number);
    else {
      const parsed = new Date(raw);
      if (Number.isFinite(parsed.getTime())) { year = parsed.getUTCFullYear(); month = parsed.getUTCMonth() + 1; day = parsed.getUTCDate(); }
    }
    if (year && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const d = new Date(Date.UTC(year, month - 1, day));
      if (d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) {
        closingAt = [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
      }
    }
  }
  const feeMatch = text.match(/(?:non-refundable fee|tender document value|copy price)[^0-9]{0,80}([\d,]+(?:\.\d{1,2})?)\s*(?:JOD|JD)/i);
  const securityMatch = text.match(/(?:tender security|bid security)[^0-9]{0,120}([\d,]+(?:\.\d{1,2})?)\s*(?:JOD|JD)/i);
  const joneps = /JONEPS|eFAWATEERcom|إي فواتيركم/i.test(text);
  const documents = [];
  for (const match of source.matchAll(/<a\b([^>]*?)href=["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const url = safeNepcoUrl(match[2], baseUrl);
    if (!url) continue;
    const label = htmlText(match[4], 240) || '';
    const hasFileExtension = /\.(?:pdf|docx?|xlsx?|zip)(?:[?#]|$)/i.test(url);
    const explicitDownload = /download|attachment|document|tender\s+file|تحميل|تنزيل|مرفق|وثيقة|كراسة/i.test(label + ' ' + url);
    if (!hasFileExtension && !explicitDownload) continue;
    if (!documents.some(doc => doc.url === url)) documents.push({ url, label: label || 'NEPCO tender attachment' });
  }
  const accessNotes = joneps
    ? 'تُشترى الوثائق وتُدفع الرسوم عبر JONEPS/eFAWATEERcom؛ لا ينزّل MMC وثائق تتطلب حساباً أو دفعاً خارج التفويض.'
    : 'تُعرض الملفات العامة المباشرة فقط. إذا كانت الوثائق مدفوعة أو تتطلب شراءً/تسجيل مورد، يجب إتمام ذلك لدى NEPCO.';
  return {
    title: title || null, closingAt,
    documentFeeJod: feeMatch ? Number(feeMatch[1].replace(/,/g, '')) : null,
    tenderSecurityJod: securityMatch ? Number(securityMatch[1].replace(/,/g, '')) : null,
    joneps, attachmentsVisible: /Attachments|المرفقات/i.test(text),
    documents, accessNotes, hasPublicAttachment: documents.length > 0
  };
}
async function fetchNepcoHtml(url, timeoutMs = 20000) {
  const safeUrl = safeNepcoUrl(url);
  if (!safeUrl) throw new Error('NEPCO URL is outside the approved official host.');
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(safeUrl, { headers: HEADERS, signal: controller.signal, redirect: 'manual' });
    if (!response.ok) throw new Error('NEPCO returned HTTP ' + response.status);
    if (response.url && !safeNepcoUrl(response.url, safeUrl)) throw new Error('NEPCO detail redirected outside its official domain.');
    const html = await response.text();
    if (html.length > 4_000_000) throw new Error('NEPCO page exceeded the 4 MB safety limit.');
    return html;
  } finally { clearTimeout(timer); }
}
async function syncNEPCO(options = {}) {
  const fetchHtml = options.fetchHtml || fetchNepcoHtml;
  const rows = parseNEPCORows(await fetchHtml(LIST_URL));
  if (!rows.length) throw new Error('NEPCO loaded but no recognizable tender cards were found; existing records were left unchanged.');
  const enriched = [];
  // Fetch details in small bounded batches; a serial 20-second timeout per
  // notice would make a full NEPCO cycle unreasonably long.
  for (let offset = 0; offset < rows.length; offset += 4) {
    const batch = await Promise.all(rows.slice(offset, offset + 4).map(async row => {
      let details = row.details;
      // Closed notices remain historical metadata only; do not spend requests
      // fetching their attachments or refreshing their document links.
      if (row.status !== 'open') {
        row.details = { ...details, detailFetchSkipped: 'notice is not currently open' };
        return row;
      }
      try {
        const parsed = parseNEPCODetails(await fetchHtml(row.sourceUrl), row.sourceUrl);
        details = { ...details, ...parsed };
        if (parsed.closingAt) row.closingAt = parsed.closingAt;
        if (parsed.title) row.title = parsed.title;
        if (parsed.documentFeeJod != null) row.summary = (row.summary + ' · قيمة الوثائق: ' + parsed.documentFeeJod + ' JOD').slice(0, 3000);
        if (parsed.tenderSecurityJod != null) row.summary = (row.summary + ' · كفالة الدخول: ' + parsed.tenderSecurityJod + ' JOD').slice(0, 3000);
        row.status = row.closingAt < ammanToday() ? 'closed' : 'open';
      } catch (error) {
        details = { ...details, detailFetchError: String(error.message || error).slice(0, 180) };
      }
      row.details = details;
      return row;
    }));
    enriched.push(...batch);
  }
  const db = options.db || getDB();
  const upsert = db.prepare(`INSERT INTO tender_opportunities
    (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language,details_json)
    VALUES (@rowId,'nepco',@externalId,@title,@authority,@country,@sector,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,@applicationUrl,@status,@language,@detailsJson)
    ON CONFLICT(source_key,external_id) DO UPDATE SET title=excluded.title,authority=excluded.authority,country=excluded.country,
    sector=excluded.sector,tender_number=excluded.tender_number,summary=excluded.summary,published_at=excluded.published_at,
    closing_at=excluded.closing_at,source_url=excluded.source_url,status=excluded.status,language=excluded.language,
    details_json=excluded.details_json,updated_at=unixepoch()`);
  const insertDoc = db.prepare(`INSERT OR IGNORE INTO tender_opportunity_public_documents
    (id,opportunity_id,label,document_url,availability) VALUES (?,?,?,?,?)`);
  const tx = db.transaction(items => {
    let added = 0, updated = 0, detailsReceived = 0, documentsAdded = 0;
    for (const row of items) {
      const old = db.prepare('SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?').get('nepco', row.id);
      const opportunityId = old ? old.id : uid('opp_');
      upsert.run({ rowId: opportunityId, externalId: row.id, title: row.title, authority: row.authority,
        country: row.country, sector: row.sector, tenderNumber: row.tenderNumber, summary: row.summary,
        publishedAt: row.publishedAt, closingAt: row.closingAt, sourceUrl: row.sourceUrl,
        applicationUrl: row.applicationUrl, status: row.status, language: row.language, detailsJson: JSON.stringify(row.details) });
      if (!row.details.detailFetchError && !row.details.detailFetchSkipped) {
        detailsReceived++;
        // Remove stale public links only after the official detail page was
        // fetched successfully. Failed detail fetches never erase known files.
        db.prepare("DELETE FROM tender_opportunity_public_documents WHERE opportunity_id=? AND availability='public-source-link'").run(opportunityId);
      }
      for (const doc of row.details.documents || []) {
        if (!safeNepcoUrl(doc.url, row.sourceUrl)) continue;
        const result = insertDoc.run(uid('oppdoc_'), opportunityId, String(doc.label || 'وثيقة NEPCO').slice(0, 240), doc.url, 'public-source-link');
        documentsAdded += Number(result.changes || 0);
      }
      if (old) updated++; else added++;
    }
    return { added, updated, detailsReceived, documentsAdded };
  });
  return { ...tx(enriched), received: enriched.length, normalized: enriched.length, source: 'nepco', sourceUrl: LIST_URL };
}
module.exports = { LIST_URL, parseNEPCORows, parseNEPCODetails, parseNEPCODate, syncNEPCO, htmlText, safeNepcoUrl, ammanToday };
