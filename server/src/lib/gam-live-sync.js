'use strict';
/**
 * مزامنة حيّة لعطاءات أمانة عمّان الكبرى من موقعها الرسمي.
 *
 * صفحة القائمة ASP.NET WebForms: صفوفها لا تحمل موعد الإيداع. الموعد والوثائق
 * تظهران فقط بعد طلب __doPostBack الرسمي لكل صف. هذه الوحدة تكرّر ذلك الطلب
 * العلني كما يفعل المتصفح، ثم تقرأ صفحة التفاصيل وتحدّث السجلات في القاعدة.
 * لا تتجاوز تسجيل المورد ولا رسوم شراء النسخة.
 */
const https = require('node:https');
const { getDB, uid } = require('../db');
const { isAllowedPublicDocumentUrl } = require('./public-tender-documents');

const LIST_URL = 'https://www.gamtenders.gov.jo/adlocaltenders.aspx';
const HOST = 'www.gamtenders.gov.jo';
const AUTHORITY = 'أمانة عمّان الكبرى';
const DOC_EXT = /\.(?:pdf|docx?|xlsx?|zip|rar|7z|dwg|dxf|jpe?g|png|tiff?|txt|csv)(?:$|[?#])/i;

function decode(value) {
  return String(value == null ? '' : value)
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function hiddenValue(html, id) {
  const tag = (String(html || '').match(new RegExp('<input\\b[^>]*id=["\']' + id + '["\'][^>]*>', 'i')) || [''])[0];
  const value = tag.match(/value=["']([^"']*)["']/i);
  return value ? value[1] : '';
}

function readFormState(html) {
  return {
    viewState: hiddenValue(html, '__VIEWSTATE'),
    viewStateGenerator: hiddenValue(html, '__VIEWSTATEGENERATOR'),
    eventValidation: hiddenValue(html, '__EVENTVALIDATION')
  };
}

function parseGAMList(html) {
  const form = readFormState(html);
  const rows = [];
  const seen = new Set();
  for (const match of String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const row = match[1];
    const cells = [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => decode(cell[1]));
    if (cells.length < 2) continue;
    const number = cells[0].replace(/\s+/g, ' ').trim();
    const title = cells[1].replace(/\s+/g, ' ').trim();
    if (!/^\d+\s*\/\s*\d+\s*\/\s*\d{4}$/.test(number) || !title || seen.has(number)) continue;
    const postback = row.match(/__doPostBack\('([^']+)'/i);
    if (!postback) continue;
    seen.add(number);
    rows.push({
      number,
      externalId: number.replace(/\s+/g, ''),
      title: title.slice(0, 300),
      bond: cells[2] || null,
      copyPrice: cells[3] || null,
      eventTarget: postback[1]
    });
  }
  return { form, rows };
}

function isoDate(value) {
  const match = String(value || '').match(/(\\d{1,2})\\s*\\/\\s*(\\d{1,2})\\s*\\/\\s*(\\d{4})/);
  if (!match) return null;
  const day = Number(match[1]), month = Number(match[2]), year = Number(match[3]);
  if (!Number.isInteger(year) || year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

function between(text, start, nextLabels) {
  const startIndex = text.indexOf(start);
  if (startIndex < 0) return null;
  let rest = text.slice(startIndex + start.length);
  let end = rest.length;
  for (const label of nextLabels) {
    const at = rest.indexOf(label);
    if (at >= 0 && at < end) end = at;
  }
  return rest.slice(0, end).replace(/^[\s:：\-–—]+/, '').replace(/\s+/g, ' ').trim() || null;
}

function closingTime(hourRaw, minuteRaw, periodRaw) {
  let hour = Number(hourRaw);
  const minute = Number(minuteRaw || 0);
  if (!Number.isFinite(hour) || hour > 23 || !Number.isFinite(minute) || minute > 59) return null;
  const period = String(periodRaw || '');
  if (/مساء|مساءً/.test(period) && hour < 12) hour += 12;
  if (/صباح|صباحاً/.test(period) && hour === 12) hour = 0;
  return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
}

function resolveDocumentUrl(raw, baseUrl) {
  const href = String(raw || '').trim().replace(/\\/g, '/');
  if (!href || /^(?:javascript:|mailto:|#)/i.test(href)) return null;
  let url;
  try { url = new URL(href, baseUrl); } catch (_) { return null; }
  if (url.protocol !== 'https:' || url.hostname !== HOST) return null;
  return url.toString();
}

function documentsFrom(html) {
  const docs = [];
  const seen = new Set();
  for (const match of String(html || '').matchAll(/<a\b[^>]*href=(["'])([^"']+)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = resolveDocumentUrl(match[2], LIST_URL);
    if (!url) continue;
    const rawLabel = decode(match[3]);
    const pathname = new URL(url).pathname;
    if (!DOC_EXT.test(pathname) && !/(وثيقة|وثائق|تحميل|مرفق|كراسة|مواصفات|download|attachment|document)/i.test(rawLabel)) continue;
    if (/\.(?:aspx?|html?|php)$/i.test(pathname)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    docs.push({ label: (rawLabel || 'وثيقة العطاء').slice(0, 240), url, availability: 'public-source-link' });
    if (docs.length >= 20) break;
  }
  return docs;
}

function parseGAMDetail(html, entry) {
  const plain = decode(html);
  const body = (() => {
    const start = plain.indexOf('رقم المناقصة');
    if (start < 0) return plain;
    const end = plain.indexOf('شارك هذا المناقصة', start);
    return plain.slice(start, end > start ? end : undefined);
  })();
  const closingRaw = between(body, 'آخر موعد لإيداع العروض', ['تاريخ فتح العروض', 'آخر موعد للأستفسار', 'مؤهلات المناقص']);
  const closingAt = (() => {
    if (!closingRaw) return null;
    const date = isoDate(closingRaw);
    if (!date) return null;
    const time = closingRaw.match(/الساعة\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*(ظهراً|ظهرا|مساءً|مساء|صباحاً|صباح)?/);
    const clock = time ? closingTime(time[1], time[2], time[3]) : null;
    return clock ? date + 'T' + clock + ':00+03:00' : date;
  })();
  const purchaseDate = isoDate(between(body, 'آخر موعد لبيع النسخ', ['آخر موعد لإيداع العروض']) || '');
  const openingDate = isoDate(between(body, 'تاريخ فتح العروض', ['آخر موعد للأستفسار']) || '');
  const inquiryDate = isoDate(between(body, 'آخر موعد للأستفسار', ['مؤهلات المناقص']) || '');
  const copyPrice = between(body, 'ثمن نسخة المناقصة', ['كفالة الدخول']) || entry.copyPrice || null;
  const bidBond = between(body, 'كفالة الدخول', ['آخر موعد لبيع النسخ', 'آخر موعد لإيداع العروض']) || entry.bond || null;
  const qualifications = between(body, 'مؤهلات المناقص', ['عدد المشاهدات', 'تحميل ملفات المناقصة']) || null;
  const tenderType = between(body, 'نوع المناقصة', ['ثمن نسخة المناقصة']) || null;
  const documents = documentsFrom(html);
  const details = {
    publicationDate: null,
    purchaseDate,
    closingDate: closingAt,
    openingDate,
    inquiryDate,
    copyPrice: copyPrice ? copyPrice.slice(0, 120) : null,
    bidBond: bidBond ? bidBond.slice(0, 120) : null,
    qualifications: qualifications ? qualifications.slice(0, 1600) : null,
    remarks: 'الوثائق المنشورة على موقع الأمانة للاطلاع؛ يجب الحصول على النسخة الرسمية من دائرة العطاءات والمشتريات للمشاركة. آخر موعد لشراء النسخة: ' + (purchaseDate || 'غير مذكور') + '.',
    source: 'official-live-detail',
    detailSourceUrl: LIST_URL,
    documents
  };
  const summary = [
    tenderType ? 'نوع المناقصة: ' + tenderType : null,
    'ثمن النسخة: ' + (details.copyPrice || 'غير مذكور'),
    'كفالة الدخول: ' + (details.bidBond || 'غير مذكورة'),
    purchaseDate ? 'آخر موعد لبيع النسخ: ' + purchaseDate : null,
    closingAt ? 'آخر موعد لإيداع العروض: ' + closingAt.replace('T', ' ').replace('+03:00', '') : null,
    openingDate ? 'فتح العروض: ' + openingDate : null,
    inquiryDate ? 'آخر موعد للاستفسار: ' + inquiryDate : null,
    details.qualifications ? 'شروط التأهيل: ' + details.qualifications : null
  ].filter(Boolean).join(' | ');
  return { closingAt, sector: tenderType ? tenderType.slice(0, 100) : null, summary: summary.slice(0, 3000), details, documents };
}

function createGAMClient(options = {}) {
  const timeoutMs = Number(options.timeoutMs) || 30000;
  const cookies = new Map();
  const cookieHeader = () => [...cookies].map(([name, value]) => name + '=' + value).join('; ');

  function remember(response) {
    const list = response.headers['set-cookie'] || [];
    for (const header of Array.isArray(list) ? list : [list]) {
      const pair = String(header).split(';')[0];
      const at = pair.indexOf('=');
      if (at > 0) cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    }
  }

  function once(url, { method = 'GET', body, headers = {} } = {}) {
    return new Promise((resolve, reject) => {
      let request;
      try { request = https.request(new URL(url), {
        method,
        family: options.family,
        headers: {
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ar,en;q=0.8',
          ...(cookies.size ? { Cookie: cookieHeader() } : {}),
          ...headers
        },
        timeout: timeoutMs
      }, response => {
        remember(response);
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => resolve({
          status: response.statusCode || 0,
          headers: response.headers,
          body: Buffer.concat(chunks).toString('utf8'),
          url
        }));
        response.on('error', reject);
      });
      } catch (error) { return reject(error); }
      request.on('timeout', () => request.destroy(Object.assign(new Error('انتهت مهلة الاتصال بموقع أمانة عمّان (' + timeoutMs + 'ms)'), { code: 'ETIMEDOUT' })));
      request.on('error', reject);
      if (body) request.write(body);
      request.end();
    });
  }

  async function request(url, options = {}) {
    let current = url, method = options.method || 'GET', body = options.body;
    for (let hop = 0; hop < 5; hop++) {
      const response = await once(current, { ...options, method, body });
      const location = response.headers.location;
      if ([301, 302, 303, 307, 308].includes(response.status) && location) {
        current = new URL(location, current).toString();
        if (response.status !== 307 && response.status !== 308) { method = 'GET'; body = undefined; }
        continue;
      }
      return response;
    }
    throw new Error('عدد تحويلات موقع أمانة عمّان تجاوز الحد المسموح.');
  }

  return { request };
}

function networkError(error, url) {
  const cause = error && (error.cause || error);
  const code = (cause && (cause.code || cause.errno)) || (error && error.code) || 'unknown';
  return new Error('تعذر الاتصال بموقع أمانة عمّان (' + new URL(url).hostname + '); code=' + code + '; ' + String((error && error.message) || error).slice(0, 180));
}

async function fetchGAMNotices({ request, now = new Date(), maxNotices, delayMs = 120 } = {}) {
  const client = request ? { request } : createGAMClient();
  const listResponse = await client.request(LIST_URL).catch(error => { throw networkError(error, LIST_URL); });
  if (listResponse.status !== 200) throw new Error('صفحة عطاءات أمانة عمّان أعادت HTTP ' + listResponse.status + '؛ لم تُعدّل السجلات الحالية.');
  const { form, rows } = parseGAMList(listResponse.body);
  if (!form.viewState) throw new Error('تعذر قراءة نموذج صفحة أمانة عمّان الرسمي؛ لم تُعدّل السجلات الحالية.');
  if (!rows.length) throw new Error('لم يظهر أي عطاء في قائمة أمانة عمّان الرسمية؛ لم تُعدّل السجلات الحالية.');
  // Default to every row returned by the official list. A caller may pass an explicit cap for diagnostics only.
  const selected = Number.isInteger(maxNotices) && maxNotices > 0 ? rows.slice(0, maxNotices) : rows;
  const notices = [];
  const warnings = [];
  for (let index = 0; index < selected.length; index++) {
    const entry = selected[index];
    const payload = new URLSearchParams({
      __EVENTTARGET: entry.eventTarget,
      __EVENTARGUMENT: '',
      __LASTFOCUS: '',
      __VIEWSTATE: form.viewState,
      __VIEWSTATEGENERATOR: form.viewStateGenerator,
      __EVENTVALIDATION: form.eventValidation
    }).toString();
    try {
      const response = await client.request(LIST_URL, {
        method: 'POST',
        body: payload,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: 'https://' + HOST,
          Referer: LIST_URL
        }
      });
      if (response.status !== 200) throw new Error('HTTP ' + response.status);
      const detail = parseGAMDetail(response.body, entry);
      if (!detail.closingAt) {
        warnings.push(entry.number + ': لا يظهر موعد إيداع صريح في صفحة التفاصيل.');
        continue;
      }
      const closingDate = new Date(detail.closingAt);
      const status = Number.isFinite(closingDate.getTime()) && closingDate.getTime() <= now.getTime() ? 'closed' : 'open';
      notices.push({
        id: 'amman:' + entry.externalId,
        externalId: entry.externalId,
        title: entry.title,
        authority: AUTHORITY,
        country: 'JO',
        sector: detail.sector,
        tenderNumber: entry.number,
        summary: detail.summary,
        publishedAt: null,
        closingAt: detail.closingAt,
        sourceUrl: LIST_URL,
        applicationUrl: null,
        status,
        language: 'ar',
        details: detail.details,
        documents: detail.documents
      });
    } catch (error) {
      warnings.push(entry.number + ': ' + String(error.message || error).slice(0, 160));
    }
    if (delayMs && index + 1 < selected.length) await new Promise(resolve => setTimeout(resolve, delayMs));
  }
  return { rows, notices, warnings, listed: rows.length, attempted: selected.length };
}

function persistGAMNotices(notices) {
  const db = getDB();
  const upsert = db.prepare(`INSERT INTO tender_opportunities
    (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language,details_json)
    VALUES (@rowId,'amman',@externalId,@title,@authority,@country,@sector,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,@applicationUrl,@status,@language,@detailsJson)
    ON CONFLICT(source_key,external_id) DO UPDATE SET
      title=excluded.title,authority=excluded.authority,country=excluded.country,sector=excluded.sector,
      tender_number=excluded.tender_number,summary=excluded.summary,
      published_at=COALESCE(excluded.published_at,tender_opportunities.published_at),
      closing_at=excluded.closing_at,source_url=excluded.source_url,application_url=excluded.application_url,
      status=CASE WHEN tender_opportunities.status='cancelled' THEN 'cancelled' ELSE excluded.status END,
      language=excluded.language,details_json=excluded.details_json,updated_at=unixepoch()`);
  const insertDocument = db.prepare(`INSERT INTO tender_opportunity_public_documents
    (id,opportunity_id,label,document_url,availability)
    VALUES (?,?,?,?,'public-source-link')
    ON CONFLICT(opportunity_id,document_url) DO UPDATE SET label=excluded.label,availability=excluded.availability`);
  const tx = db.transaction(items => {
    let added = 0, updated = 0, documentsAdded = 0;
    for (const notice of items) {
      const old = db.prepare('SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?').get('amman', notice.externalId);
      const rowId = old ? old.id : uid('opp_');
      upsert.run({
        rowId, externalId: notice.externalId, title: notice.title, authority: notice.authority,
        country: notice.country, sector: notice.sector, tenderNumber: notice.tenderNumber,
        summary: notice.summary, publishedAt: notice.publishedAt, closingAt: notice.closingAt,
        sourceUrl: notice.sourceUrl, applicationUrl: notice.applicationUrl, status: notice.status,
        language: notice.language, detailsJson: JSON.stringify(notice.details)
      });
      for (const doc of notice.documents || []) {
        if (!isAllowedPublicDocumentUrl('amman', doc.url)) continue;
        insertDocument.run(uid('oppdoc_'), rowId, String(doc.label || 'وثيقة العطاء').slice(0, 240), doc.url);
        documentsAdded++;
      }
      if (old) updated++; else added++;
    }
    return { added, updated, documentsAdded };
  });
  return tx(notices);
}

function assertCompleteGAMFetch(fetched) {
  const listed = Number(fetched && fetched.listed) || 0;
  const attempted = Number(fetched && fetched.attempted) || 0;
  const warnings = Array.isArray(fetched && fetched.warnings) ? fetched.warnings : [];
  if (attempted < listed || warnings.length) {
    throw new Error('مزامنة أمانة عمّان غير مكتملة: تمت محاولة ' + attempted + ' من ' + listed +
      ' إعلاناً، مع ' + warnings.length + ' تحذيراً؛ أُبقيت السجلات الحالية دون اعتماد نتائج جزئية.');
  }
}

async function syncGAMLive(options = {}) {
  const fetched = await fetchGAMNotices(options);
  assertCompleteGAMFetch(fetched);
  if (!fetched.notices.length) {
    throw new Error('تعذر استخراج مواعيد إيداع من صفحات أمانة عمّان (' + (fetched.warnings[0] || 'بدون تفاصيل') + ')؛ أُبقيت السجلات الحالية.');
  }
  const written = persistGAMNotices(fetched.notices);
  return {
    ...written,
    received: fetched.listed,
    normalized: fetched.notices.length,
    attempted: fetched.attempted,
    skipped: fetched.warnings.length,
    warnings: fetched.warnings.slice(0, 5),
    source: 'amman',
    sourceUrl: LIST_URL,
    live: true
  };
}

module.exports = {
  LIST_URL,
  parseGAMList,
  parseGAMDetail,
  isoDate,
  createGAMClient,
  fetchGAMNotices,
  persistGAMNotices,
  assertCompleteGAMFetch,
  syncGAMLive
};
