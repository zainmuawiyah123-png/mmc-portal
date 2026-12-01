'use strict';
/**
 * Public read-only connector for Egypt's official EONEPS portal (GAGS).
 * It uses the public announcement list and its public detail form; no account,
 * login, bid submission, or private procurement data is accessed.
 */
const { getDB, uid } = require('../db');
const LIST_URL = 'https://www.eps-gags.gov.eg/pt/anoncemt/selectPtOpNoticeList.do?menuId=PT01000000&subMenuId=PT01011100&uperMenuId=PT01010000';
const ORIGIN = 'https://www.eps-gags.gov.eg';
const clean = value => String(value || '')
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/&nbsp;|&#160;/gi, ' ')
  .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/(?:p|div|li|tr|td|th)>/gi, '\n')
  .replace(/<[^>]+>/g, ' ').replace(/[ \t\f\v]+/g, ' ').replace(/ *\n */g, '\n').trim();
const todayAmman = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
function dateTimeISO(value) {
  const m = String(value || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const [, d, mo, y, h='00', mi='00', sec='00'] = m;
  const dt = new Date(Date.UTC(Number(y), Number(mo)-1, Number(d), Number(h), Number(mi), Number(sec)));
  if (dt.getUTCFullYear() !== Number(y) || dt.getUTCMonth() !== Number(mo)-1 || dt.getUTCDate() !== Number(d)) return null;
  return String(y)+'-'+String(mo).padStart(2,'0')+'-'+String(d).padStart(2,'0')+'T'+String(h).padStart(2,'0')+':'+mi+':'+sec;
}
function cookiesFrom(response) {
  const values = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [response.headers.get('set-cookie') || ''];
  return values.map(v => String(v).split(';')[0]).filter(Boolean).join('; ');
}

function inspectListNavigation(html) {
  const source = String(html || '');
  const forms = [...source.matchAll(/<form\b([^>]*)>/gi)].map(m => {
    const attrs = m[1];
    return {
      action: (attrs.match(/action=["']([^"']*)/i) || [])[1] || '',
      method: (attrs.match(/method=["']([^"']*)/i) || [])[1] || 'get'
    };
  });
  const fields = [...source.matchAll(/<input\b([^>]*)>/gi)].map(m => {
    const attrs = m[1];
    const name = (attrs.match(/name=["']([^"']*)/i) || [])[1] || '';
    const value = (attrs.match(/value=["']([^"']*)/i) || [])[1] || '';
    return { name, value: /csrf|token|password|session/i.test(name) ? '[redacted]' : value.slice(0, 100) };
  }).filter(x => x.name);
  const pager = [];
  for (const m of source.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = clean(m[2]).slice(0, 80);
    const href = m[1].slice(0, 300);
    if (/page|next|last|first|paging|move/i.test(label + ' ' + href)) pager.push({ label, href });
  }
  const js = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(m => m[1]).filter(x => /pageIndex|fnSearch|paging|currentPage|movePage|selectPtOpNoticeList/i.test(x))
    .map(x => x.slice(0, 8000)).slice(0, 5);
  return { forms, fields, pager: pager.slice(-40), js };
}
function extractEonepsListForm(html) {
  const source = String(html || '');
  const forms = [...source.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)];
  const form = forms.find(m => /selectPtOpNoticeList\.do/i.test(m[1])) || forms[forms.length - 1];
  if (!form) throw new Error('EONEPS announcement search form was not found.');
  const action = (form[1].match(/action=["']([^"']*)/i) || [])[1] || LIST_URL;
  const fields = new URLSearchParams();
  for (const m of form[2].matchAll(/<input\b([^>]*)>/gi)) {
    const attrs = m[1];
    const name = (attrs.match(/\bname=["']([^"']*)/i) || [])[1];
    const value = (attrs.match(/\bvalue=["']([^"']*)/i) || [])[1] || '';
    const type = (attrs.match(/\btype=["']([^"']*)/i) || [])[1] || 'text';
    if (!name || /^(?:submit|button|file|image|reset)$/i.test(type)) continue;
    if (/password|usrPasswd|usrId/i.test(name)) continue;
    fields.set(name, value);
  }
  if (!fields.has('_csrf')) throw new Error('EONEPS search form did not contain a CSRF token.');
  return { action: new URL(action, ORIGIN).toString(), fields };
}
function parseAnnouncementRows(html) {
  const result = [];
  for (const tr of String(html || '').match(/<tr\b[\s\S]*?<\/tr>/gi) || []) {
    const cells = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m => clean(m[1]));
    const category = cells[1] || '';
    if (!/^Announcement$/i.test(category)) continue; // Exclude award, evaluation and opening events.
    const seq = (tr.match(/fnMoveDetail\(['"]([^'"]+)['"]\)/i) || [])[1] || '';
    if (!seq || cells.length < 6 || !cells[3]) continue;
    const entityCell = cells[2] || '';
    const entityCode = (entityCell.match(/^\[(\d{4,})\]/) || [])[1] || '';
    const authority = entityCell.replace(/^\[\d+\]\s*/, '').trim();
    result.push({
      seq, title: cells[3].slice(0,300), authority: authority || 'جهة حكومية مصرية',
      entityCode, publishedAt: dateTimeISO(cells[5]), listTimestamp: cells[5]
    });
  }
  return result;
}
function extractDetail(html) {
  const visible = clean(html);
  const ref = (visible.match(/Reference No\.\s*:\s*([A-Z0-9/_-]+)/i) || [])[1] || '';
  const entity = (visible.match(/Entity Name\s*:\s*([^\n]+?)(?:\s*\(\d+\))?(?:\s+Reference No\.|$)/i) || [])[1] || '';
  const deadlineText = (visible.match(/Submission deadline\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)/i) || [])[1] || '';
  const category = (visible.match(/Category\s+Announcement/i) || [])[0] || 'Announcement';
  const title = (visible.match(/Title\s+(.+?)\s+Entity\s+/i) || [])[1] || '';
  const subject = (visible.match(/Subject\s*:\s*(.+?)\s+Entity Name\s*:/i) || [])[1] || '';
  const type = (visible.match(/-\s*:\s*([^\n]+?)\s+-\s*:/i) || [])[1] || '';
  return {
    referenceNumber: ref || null,
    entityName: entity.trim() || null,
    title: title.trim() || null,
    subject: subject.trim() || null,
    category: 'Announcement',
    procurementType: type.trim() || null,
    closingAt: dateTimeISO(deadlineText),
    deadlineText: deadlineText || null,
    sourcePageTitle: 'Public e-Procurement System of Egypt'
  };
}
async function fetchDetail(seq, session) {
  const body = new URLSearchParams({
    _csrf: session.csrf, searchConditions: '', currentPageNo: '1', seqno: String(seq)
  });
  const response = await fetch(new URL('/pt/anoncemt/movePtOpNoticeDetail.do', ORIGIN), {
    method: 'POST',
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Cookie: session.cookie, Origin: ORIGIN, Referer: LIST_URL,
      'User-Agent': 'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'
    },
    body: body.toString(), signal: AbortSignal.any([session.signal, AbortSignal.timeout(15000)]), redirect: 'follow'
  });
  if (!response.ok || !String(response.headers.get('content-type') || '').includes('text/html')) {
    throw new Error('EONEPS detail request failed with HTTP ' + response.status);
  }
  const html = await response.text();
  const detail = extractDetail(html);
  if (!detail.referenceNumber && !detail.closingAt && !detail.title) {
    throw new Error('EONEPS detail page did not contain recognizable public notice fields (seqno ' + seq + ').');
  }
  return { ...detail, documents: parseDocumentLinks(html) };
}
function parseDocumentLinks(html) {
  const docs = [], seen = new Set();
  for (const m of String(html || '').matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let url;
    try { const u = new URL(m[1], ORIGIN); if (u.origin !== ORIGIN || u.protocol !== 'https:') continue; url = u.toString(); } catch (_) { continue; }
    const label = clean(m[2]) || 'وثيقة العطاء';
    // EONEPS detail pages contain generic navigation links labelled "Attachment".
    // Only accept an explicit file URL; never misclassify menu/navigation links as tender documents.
    if (!/\.(?:pdf|docx?|xlsx?|zip|dwg|dxf|jpe?g|png|tiff?)$/i.test(new URL(url).pathname)) continue;
    if (seen.has(url)) continue;
    seen.add(url); docs.push({ url, label: label.slice(0,240) });
  }
  return docs;
}
async function syncEgyptEoneps({ maxNotices = 50 } = {}) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 90000);
  const session = { signal: controller.signal, cookie: '', csrf: '' };
  try {
    const baseHeaders = { Accept: 'text/html,application/xhtml+xml', 'User-Agent': 'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)' };
    const cookieJar = new Map();
    const absorbCookies = response => {
      const values = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [response.headers.get('set-cookie') || ''];
      for (const value of values) {
        const pair = String(value).split(';')[0], at = pair.indexOf('=');
        if (at > 0) cookieJar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
      }
      session.cookie = [...cookieJar].map(([k, v]) => k + '=' + v).join('; ');
    };
    const wanted = Math.max(1, Math.min(100, Number(maxNotices) || 50));
    const notices = [], seenSeq = new Set();
    let pagesRead = 0, lastPageRows = 0, firstPageHtml = '';
    // EONEPS pagination is a POST form submission: fn_pageview(pageNo)
    // writes currentPageNo and submits document.frm to selectPtOpNoticeList.do.
    // GET ?pageIndex=N is ignored and returns the first four rows again.
    let listForm = null;
    for (let pageIndex = 1; pageIndex <= 25 && notices.length < wanted; pageIndex++) {
      let response;
      if (pageIndex === 1) {
        console.info('[egypt-eoneps] requesting initial public listing page');
        response = await fetch(LIST_URL, {
          headers: { ...baseHeaders, ...(session.cookie ? { Cookie: session.cookie } : {}) },
          signal: AbortSignal.any([session.signal, AbortSignal.timeout(15000)]), redirect: 'follow'
        });
      } else {
        if (!listForm) throw new Error('EONEPS list form was not initialized.');
        const fields = new URLSearchParams(listForm.fields);
        fields.set('currentPageNo', String(pageIndex));
        console.info('[egypt-eoneps] submitting official list form currentPageNo=' + pageIndex);
        response = await fetch(listForm.action, {
          method: 'POST',
          headers: {
            ...baseHeaders,
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            Origin: ORIGIN,
            Referer: LIST_URL,
            ...(session.cookie ? { Cookie: session.cookie } : {})
          },
          body: fields.toString(),
          signal: AbortSignal.any([session.signal, AbortSignal.timeout(15000)]), redirect: 'follow'
        });
      }
      if (!response.ok) throw new Error('EONEPS list currentPageNo=' + pageIndex + ' returned HTTP ' + response.status);
      const html = await response.text();
      absorbCookies(response);
      if (pageIndex === 1) {
        firstPageHtml = html;
        session.csrf = (html.match(/name=["']_csrf["'][^>]*value=["']([^"']+)/i) || [])[1] || '';
        if (!session.cookie || !session.csrf) throw new Error('EONEPS public session/CSRF token was not issued; no records were changed.');
        listForm = extractEonepsListForm(html);
      }
      const pageNotices = parseAnnouncementRows(html);
      pagesRead++;
      lastPageRows = pageNotices.length;
      let addedOnPage = 0;
      for (const row of pageNotices) {
        if (!seenSeq.has(row.seq)) { seenSeq.add(row.seq); notices.push(row); addedOnPage++; }
        if (notices.length >= wanted) break;
      }
      console.info('[egypt-eoneps] currentPageNo=' + pageIndex + ': rows=' + pageNotices.length + ', new=' + addedOnPage + ', total=' + notices.length + '/' + wanted);
      if (!pageNotices.length || addedOnPage === 0) {
        console.warn('[egypt-eoneps] pagination stopped safely at currentPageNo=' + pageIndex + ' (empty or repeated page)');
        break;
      }
    }
    console.info('[egypt-eoneps] pagination contract: ' + JSON.stringify(inspectListNavigation(firstPageHtml)));
    console.info('[egypt-eoneps] public announcements parsed: ' + notices.length);
    if (!notices.length) throw new Error('EONEPS first public listing page contained no recognizable Announcement rows; no records were changed.');
    const enriched = [], detailErrors = [];
    // Five parallel detail requests balance throughput with modest portal load.
    for (let offset = 0; offset < notices.length; offset += 5) {
      const batch = notices.slice(offset, offset + 5);
      console.info('[egypt-eoneps] fetching detail batch ' + (Math.floor(offset / 5) + 1) + ' (' + batch.length + ' notices)');
      const results = await Promise.allSettled(batch.map(notice => fetchDetail(notice.seq, session)));
      console.info('[egypt-eoneps] detail batch completed');
      results.forEach((result, index) => {
        const notice = batch[index];
        if (result.status !== 'fulfilled') {
          detailErrors.push({ seq: notice.seq, error: String(result.reason && result.reason.message || result.reason).slice(0,180) });
          return;
        }
        const detail = result.value;
        const ref = detail.referenceNumber || ('EONEPS-' + notice.seq);
        const title = (detail.subject || detail.title || notice.title).slice(0,300);
        const closingAt = detail.closingAt;
        const today = todayAmman();
        const status = closingAt && closingAt.slice(0,10) < today ? 'closed' : 'open';
        enriched.push({
          ...notice, id: ref, title, authority: detail.entityName || notice.authority,
          closingAt, status, detail, documents: detail.documents || [],
          sourceUrl: LIST_URL
        });
      });
    }
    if (!enriched.length) throw new Error('EONEPS list was read but all notice detail requests failed; no records were changed.');
    const db = getDB();
    const upsert = db.prepare(`INSERT INTO tender_opportunities
      (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language,details_json)
      VALUES (@rowId,'egypt-eoneps',@externalId,@title,@authority,'EG',@sector,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,NULL,@status,'ar',@detailsJson)
      ON CONFLICT(source_key,external_id) DO UPDATE SET title=excluded.title,authority=excluded.authority,country=excluded.country,
      tender_number=excluded.tender_number,summary=excluded.summary,published_at=excluded.published_at,closing_at=excluded.closing_at,
      source_url=excluded.source_url,status=excluded.status,language=excluded.language,details_json=excluded.details_json,updated_at=unixepoch()`);
    const docUpsert = db.prepare(`INSERT INTO tender_opportunity_public_documents
      (id,opportunity_id,label,document_url,availability)
      VALUES (@id,@opportunityId,@label,@documentUrl,'public-source-link')
      ON CONFLICT(opportunity_id,document_url) DO UPDATE SET label=excluded.label,availability=excluded.availability`);
    const tx = db.transaction(items => {
      let added=0, updated=0, documentsFound=0;
      for (const n of items) {
        const old = db.prepare('SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?').get('egypt-eoneps',n.id);
        // Reconcile source attachments on every sync so previously misclassified
        // navigation links are removed when the official notice has no files.
        if (old) db.prepare('DELETE FROM tender_opportunity_public_documents WHERE opportunity_id=?').run(old.id);
        const rowId = old ? old.id : uid('opp_');
        const summary = [
          'إعلان رسمي من بوابة التعاقدات الإلكترونية الحكومية المصرية (EONEPS).',
          n.detail.procurementType ? 'نوع العملية: '+n.detail.procurementType : '',
          n.detail.deadlineText ? 'آخر موعد للتقديم: '+n.detail.deadlineText : 'لم يُعلن تاريخ إغلاق واضح في صفحة التفاصيل.'
        ].filter(Boolean).join(' ');
        upsert.run({
          rowId, externalId:n.id, title:n.title, authority:n.authority, sector:null,
          tenderNumber:n.id, summary, publishedAt:n.publishedAt ? n.publishedAt.slice(0,10) : null,
          closingAt:n.closingAt ? n.closingAt.replace('T',' ') : null, sourceUrl:n.sourceUrl,
          status:n.status, detailsJson:JSON.stringify({...n.detail, documents:undefined, sequence:n.seq, entityCode:n.entityCode, officialPortal:ORIGIN})
        });
        const opportunityId = rowId;
        for (const doc of n.documents || []) {
          docUpsert.run({id:uid('oppdoc_'),opportunityId,label:doc.label,documentUrl:doc.url});
          documentsFound++;
        }
        if (old) updated++; else added++;
      }
      return {added,updated,documentsFound};
    });
    const result = tx(enriched);
    return {...result,received:notices.length,normalized:enriched.length,pagesRead,lastPageRows,detailErrors:detailErrors.slice(0,20),source:'egypt-eoneps',sourceUrl:LIST_URL};
  } finally { clearTimeout(timer); }
}
module.exports = { syncEgyptEoneps, parseAnnouncementRows, extractDetail, LIST_URL };
