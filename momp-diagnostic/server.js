'use strict';
const http = require('node:http');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 10000);
const ALLOWED_HOST = 'momp.gov.eg';
const SOURCES = [
  'https://mpcis.momp.gov.eg/Tenders/Index',
  'https://mpcis.momp.gov.eg/Tenders/English',
  'https://www.momp.gov.eg/Tenders/index',
  'https://htsdss.momp.gov.eg/Ar/Tenders.aspx',
  'https://fact200.momp.gov.eg/Ar/TendersFact.aspx'
];
const MAX_HTML = 5 * 1024 * 1024;
const MAX_PDF = 20 * 1024 * 1024;
const TIMEOUT = 18000;
let lastProbeAt = 0;
let cached = null;

function official(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password &&
      (!u.port || u.port === '443') &&
      (u.hostname === ALLOWED_HOST || u.hostname.endsWith('.' + ALLOWED_HOST));
  } catch { return false; }
}
function safeUrl(value, base) {
  try {
    const u = new URL(String(value).replace(/&amp;/g, '&'), base);
    return official(u.href) ? u.href : null;
  } catch { return null; }
}
function textOf(s) {
  return String(s || '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/\s+/g, ' ').trim().slice(0, 180);
}
async function request(url, maxBytes) {
  if (!official(url)) throw new Error('blocked_non_official_url');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MMC-MOMP-Connectivity-Check/1.0)',
        'Accept': 'text/html,application/pdf,application/octet-stream,*/*;q=0.7'
      }
    });
    if (!official(res.url)) {
      await res.body?.cancel();
      throw new Error('redirected_outside_official_domain');
    }
    const reader = res.body?.getReader();
    const chunks = [];
    let size = 0;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          throw new Error('response_exceeds_size_limit');
        }
        chunks.push(Buffer.from(value));
      }
    }
    return { status: res.status, contentType: res.headers.get('content-type') || '',
      url: res.url, bytes: size, body: Buffer.concat(chunks) };
  } finally { clearTimeout(timer); }
}
function anchors(html, base) {
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(re)) {
    const attr = m[1] || '';
    const href = attr.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    const url = href && safeUrl(href, base);
    if (!url) continue;
    out.push({ url, label: textOf(m[2]), attrs: attr.slice(0, 350) });
  }
  return out;
}
async function runProbe() {
  const started = new Date().toISOString();
  const pages = [];
  const detailQueue = [];
  for (const source of SOURCES) {
    try {
      const r = await request(source, MAX_HTML);
      const html = r.body.toString('utf8');
      const links = anchors(html, r.url);
      const likely = links.filter(x =>
        /\.(pdf|zip|docx?|xlsx?|dwg|dxf)(?:$|[?#])/i.test(x.url) ||
        /تحميل|مرفق|كراسة|document|download|attachment/i.test(x.label + ' ' + x.attrs));
      for (const link of links) {
        if (/TenderDet|TenderDetail|Details|Details|\/tenders\/\d/i.test(link.url) &&
            detailQueue.length < 8) detailQueue.push(link.url);
      }
      pages.push({ source, finalUrl: r.url, status: r.status, contentType: r.contentType,
        bytes: r.bytes, title: (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<[^>]+>/g, '').trim(),
        anchorCount: links.length, likelyAttachmentOrDetailLinks: likely.slice(0, 12) });
    } catch (e) {
      pages.push({ source, error: String(e.message || e).slice(0, 220) });
    }
  }
  const details = [];
  const uniqueDetails = [...new Set(detailQueue)].slice(0, 5);
  const docCandidates = [];
  for (const url of uniqueDetails) {
    try {
      const r = await request(url, MAX_HTML);
      const html = r.body.toString('utf8');
      const links = anchors(html, r.url);
      const docs = links.filter(x =>
        /\.(pdf|zip|docx?|xlsx?|dwg|dxf)(?:$|[?#])/i.test(x.url) ||
        /تحميل|مرفق|كراسة|document|download|attachment/i.test(x.label + ' ' + x.attrs));
      docCandidates.push(...docs);
      details.push({ url, finalUrl: r.url, status: r.status, contentType: r.contentType,
        bytes: r.bytes, title: (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<[^>]+>/g, '').trim(),
        documents: docs.slice(0, 10) });
    } catch (e) { details.push({ url, error: String(e.message || e).slice(0, 220) }); }
  }
  const pdfTests = [];
  for (const doc of [...new Map(docCandidates.map(x => [x.url, x])).values()].slice(0, 3)) {
    try {
      const r = await request(doc.url, MAX_PDF);
      const isPdf = r.body.subarray(0, 5).toString('ascii') === '%PDF-';
      pdfTests.push({ url: doc.url, label: doc.label, status: r.status,
        contentType: r.contentType, bytes: r.bytes, pdfSignatureValid: isPdf,
        sha256: isPdf ? crypto.createHash('sha256').update(r.body).digest('hex') : null,
        firstBytesHex: r.body.subarray(0, 12).toString('hex') });
    } catch (e) { pdfTests.push({ url: doc.url, error: String(e.message || e).slice(0, 220) }); }
  }
  return { ok: true, service: 'mmc-momp-isolated-diagnostic', started,
    completed: new Date().toISOString(), pages, details, pdfTests,
    notes: ['No database connection or writes.', 'Only fixed official MOMP URLs and HTTPS subdomains are requested.',
      'PDF bytes are inspected in memory only; no files are stored.'] };
}
const server = http.createServer(async (req, res) => {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200); return res.end(JSON.stringify({ ok: true, service: 'mmc-momp-isolated-diagnostic' }));
  }
  if (req.url !== '/probe') {
    res.writeHead(404); return res.end(JSON.stringify({ ok: false, error: 'not_found' }));
  }
  if (Date.now() - lastProbeAt < 5 * 60 * 1000 && cached) {
    res.writeHead(200); return res.end(JSON.stringify({ ...cached, cached: true }));
  }
  lastProbeAt = Date.now();
  try {
    cached = await runProbe();
    res.writeHead(200); res.end(JSON.stringify(cached));
  } catch (e) {
    res.writeHead(502); res.end(JSON.stringify({ ok: false, error: String(e.message || e).slice(0, 250) }));
  }
});
server.listen(PORT, '0.0.0.0', () => console.log('[momp-diagnostic] listening on ' + PORT));
