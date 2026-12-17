'use strict';

const config = require('../config');
const { AppError } = require('./errors');

const MAX_REDIRECTS = 8;
const REQUEST_TIMEOUT_MS = 25000;
const SOURCE_HOSTS = Object.freeze({
  // Jordanian public authorities whose tender notices are imported by the
  // official-source connectors. Keep host checks source-specific.
  gtd: ['gtd.gov.jo','www.gtd.gov.jo'],
  gtd_results: ['gtd.gov.jo','www.gtd.gov.jo'],
  gtd_referrals: ['gtd.gov.jo','www.gtd.gov.jo'],
  gpd: ['gpd.gov.jo','www.gpd.gov.jo'],
  aseza: ['aseza.jo','www.aseza.jo'],
  adc: ['adc.jo','www.adc.jo'],
  mpwh: ['mpwh.gov.jo','www.mpwh.gov.jo'],
  ywc: ['yw.com.jo','www.yw.com.jo'],
  mola: ['mola.gov.jo','www.mola.gov.jo'],
  jrms: ['jrms.jaf.mil.jo'],
  mutah: ['mutah.edu.jo','www.mutah.edu.jo'],
  yu: ['yu.edu.jo','www.yu.edu.jo','tendering.yu.edu.jo'],
  just: ['just.edu.jo','www.just.edu.jo'],
  hu: ['hu.edu.jo','www.hu.edu.jo'],
  bau: ['bau.edu.jo','www.bau.edu.jo'],
  // International public procurement platforms.
  austender: ['tenders.gov.au'],
  'vendorpanel-australia': ['vendorpanel.com.au','www.vendorpanel.com.au'],
  bahrain: ['tenderboard.gov.bh','www.tenderboard.gov.bh'],
  'bahrain-tender-board': ['tenderboard.gov.bh','www.tenderboard.gov.bh'],
  apc: ['arabpotash.com','arabpotash-my.sharepoint.com','sharepoint.com','sharepointonline.com','svc.ms','files.1drv.com'],
  ideco: ['ideco.com.jo','www.ideco.com.jo'],
  modee: ['modee.gov.jo','www.modee.gov.jo'],
  ssc: ['ssc.gov.jo','www.ssc.gov.jo'],
  moehrd: ['moehrd.gov.jo','www.moehrd.gov.jo'],
  moa: ['moa.gov.jo','www.moa.gov.jo'],
  freetender_jo: ['freetender.net','www.freetender.net'],
  dgmarket_jo: ['dgmarket.com','www.dgmarket.com','ar.dgmarket.com','www2.dgmarket.com','dgmarket.in','www.dgmarket.in'],
  dgmarket_sa: ['dgmarket.com','www.dgmarket.com','ar.dgmarket.com','www2.dgmarket.com','dgmarket.in','www.dgmarket.in'],
  dgmarket_ae: ['dgmarket.com','www.dgmarket.com','ar.dgmarket.com','www2.dgmarket.com','dgmarket.in','www.dgmarket.in'],
  dgmarket_qa: ['dgmarket.com','www.dgmarket.com','ar.dgmarket.com','www2.dgmarket.com','dgmarket.in','www.dgmarket.in'],
  dgmarket_kw: ['dgmarket.com','www.dgmarket.com','ar.dgmarket.com','www2.dgmarket.com','dgmarket.in','www.dgmarket.in'],
  dgmarket_om: ['dgmarket.com','www.dgmarket.com','ar.dgmarket.com','www2.dgmarket.com','dgmarket.in','www.dgmarket.in'],
  dgmarket_bh: ['dgmarket.com','www.dgmarket.com','ar.dgmarket.com','www2.dgmarket.com','dgmarket.in','www.dgmarket.in'],
  amman: ['gamtenders.gov.jo','www.gamtenders.gov.jo'],
  gam: ['gamtenders.gov.jo','www.gamtenders.gov.jo'],
  ehs: ['ehs.com.jo','www.ehs.com.jo'],
  ncc: ['njcco.net','www.njcco.net'],
  jpmc: ['jpmc.com.jo'],
  nepco: ['nepco.com.jo'],
  jepco: ['jepco.com.jo'],
  sepco: ['sepco.com.jo'],
  jprc: ['jopetrol.jo','www.jopetrol.jo','jopetrol.com.jo','www.jopetrol.com.jo'],
  jppmc: ['jppmc.jo'],
  jordan_bromine: ['jordanbromine.com'],
  memr: ['memr.gov.jo'],
  mwi: ['mwi.gov.jo'],
  emrc: ['emrc.gov.jo'],
  unicef_jo: ['unicef.org'],
  unhcr_jo: ['unhcr.org'],
  joneps: ['joneps.gov.jo'],
  ungm: ['ungm.org'],
  worldbank: ['worldbank.org'],
  ted: ['ted.europa.eu','api.ted.europa.eu'],
  findatender: ['find-tender.service.gov.uk'],
  contractsfinder: ['contractsfinder.service.gov.uk'],
  sell2wales: ['sell2wales.gov.wales','api.sell2wales.gov.wales'],
  pcs: ['publiccontractsscotland.gov.uk','api.publiccontractsscotland.gov.uk'],
  'iraq-itp': ['itp.iq', 'api.itp.iq'],
  'egypt-eoneps': ['eps-gags.gov.eg']
});

const MIME_EXT = Object.freeze({
  'application/pdf': '.pdf', 'application/x-pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.oasis.opendocument.text': '.odt',
  'application/vnd.oasis.opendocument.spreadsheet': '.ods',
  'application/vnd.oasis.opendocument.presentation': '.odp',
  'application/rtf': '.rtf', 'application/x-dwg': '.dwg',
  'image/vnd.dwg': '.dwg', 'application/acad': '.dwg',
  'application/dxf': '.dxf', 'image/vnd.dxf': '.dxf',
  'application/zip': '.zip', 'application/x-zip-compressed': '.zip',
  'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/png': '.png',
  'image/webp': '.webp', 'image/tiff': '.tif',
  'text/csv': '.csv', 'text/plain': '.txt',
  'application/xml': '.xml', 'text/xml': '.xml'
});
const ALLOWED_EXTENSIONS = new Set([
  '.pdf','.dwg','.dxf','.jpg','.jpeg','.gif','.png','.webp','.tif','.tiff',
  '.xlsx','.xls','.csv','.xml','.docx','.doc','.ppt','.pptx','.odt','.ods','.odp','.rtf','.txt','.zip'
]);

function appError(status, code, message) {
  return new AppError(status, code, message);
}

function isAllowedPublicDocumentUrl(sourceKey, rawUrl) {
  const hosts = SOURCE_HOSTS[String(sourceKey || '').toLowerCase()];
  if (!hosts || !rawUrl) return false;
  try {
    const url = new URL(String(rawUrl));
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
    const hostname = url.hostname.toLowerCase();
    return hosts.some(host => hostname === host || hostname.endsWith('.' + host));
  } catch (_) {
    return false;
  }
}

function sourceKeyForDocumentUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    const url = new URL(String(rawUrl));
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
    const hostname = url.hostname.toLowerCase();
    for (const [sourceKey, hosts] of Object.entries(SOURCE_HOSTS)) {
      if (hosts.some(host => hostname === host || hostname.endsWith('.' + host))) return sourceKey;
    }
  } catch (_) {}
  return null;
}

// APC serves tender documents through its own SharePoint tenant. These URLs
// must be opened by the subscriber's browser: a Render-side fetch cannot inherit
// the user's Microsoft session and is redirected to Microsoft sign-in.
// Restrict the handoff to the exact APC tenant; do not hand off arbitrary hosts.
function apcOneDriveFolderDownloadUrl(_sourceKey, rawUrl) {
  if (!rawUrl) return null;
  try {
    const url = new URL(String(rawUrl));
    if (url.protocol !== 'https:' ||
        url.hostname.toLowerCase() !== 'arabpotash-my.sharepoint.com' ||
        url.username || url.password || (url.port && url.port !== '443')) return null;
    const path = url.pathname.toLowerCase();
    const isOneDriveUiPath = path.endsWith('/_layouts/15/onedrive.aspx');
    const hasFolderId = Boolean(String(url.searchParams.get('id') || '').trim());
    const isApcSharePointDocumentPath =
      (path.startsWith('/personal/') ||
       path.startsWith('/sites/') ||
       path.startsWith('/teams/') ||
       /^\/:([bfxwpi]):\//i.test(path) ||
       path === '/_layouts/15/onedrive.aspx') &&
      (!isOneDriveUiPath || hasFolderId);
    if (!isApcSharePointDocumentPath) return null;
    // SharePoint's download representation works for both file and folder links.
    url.searchParams.set('download', '1');
    return url.toString();
  } catch (_) { return null; }
}
function urlExtension(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const pathname = decodeURIComponent(parsed.pathname).toLowerCase();
    const host = parsed.hostname.toLowerCase();
    if ((host === 'ted.europa.eu' || host.endsWith('.ted.europa.eu')) && /\/(?:pdf|pdfs)\/?$/.test(pathname)) return '.pdf';
    const match = pathname.match(/\.([a-z0-9]{1,8})$/);
    if (!match) return '';
    const ext = '.' + match[1];
    return ALLOWED_EXTENSIONS.has(ext) ? ext : '';
  } catch (_) {
    return '';
  }
}

function fileInfo(rawUrl, rawMime = '', sourceKey = '', contentBuffer = null) {
  const mime = String(rawMime || '').split(';')[0].trim().toLowerCase();
  const fromMime = MIME_EXT[mime] || '';
  const fromUrl = urlExtension(rawUrl);
  // Keep the existing TED-specific candidate behavior isolated from other sources.
  if (String(sourceKey).toLowerCase() === 'ted' && fromUrl === '.pdf') {
    return { mime: 'application/pdf', ext: '.pdf' };
  }
  let ext = fromMime || fromUrl;
  const genericBinaryMime = [
    'application/octet-stream','binary/octet-stream','application/binary',
    'application/download','application/x-download','application/force-download'
  ].includes(mime);
  let sniffedMime = '';
  if (Buffer.isBuffer(contentBuffer)) {
    const head = contentBuffer.subarray(0, 1024);
    if (head.includes(Buffer.from('%PDF-'))) {
      ext = '.pdf'; sniffedMime = 'application/pdf';
    } else if (head[0] === 0x50 && head[1] === 0x4b &&
      ((head[2] === 0x03 && head[3] === 0x04) ||
       (head[2] === 0x05 && head[3] === 0x06) ||
       (head[2] === 0x07 && head[3] === 0x08))) {
      if (contentBuffer.includes(Buffer.from('word/document.xml'))) {
        ext = '.docx'; sniffedMime = MIME_EXT['application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
      } else if (contentBuffer.includes(Buffer.from('xl/workbook.xml'))) {
        ext = '.xlsx'; sniffedMime = MIME_EXT['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
      } else if (contentBuffer.includes(Buffer.from('ppt/presentation.xml'))) {
        ext = '.pptx'; sniffedMime = MIME_EXT['application/vnd.openxmlformats-officedocument.presentationml.presentation'];
      } else { ext = '.zip'; sniffedMime = 'application/zip'; }
    } else if (head[0] === 0x89 && head.subarray(1,4).equals(Buffer.from('PNG'))) {
      ext = '.png'; sniffedMime = 'image/png';
    } else if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
      ext = '.jpg'; sniffedMime = 'image/jpeg';
    } else if (head.subarray(0,4).toString('ascii') === 'GIF8') {
      ext = '.gif'; sniffedMime = 'image/gif';
    } else if (head.subarray(0,4).toString('ascii') === 'RIFF' && head.subarray(8,12).toString('ascii') === 'WEBP') {
      ext = '.webp'; sniffedMime = 'image/webp';
    } else if ((head[0] === 0x49 && head[1] === 0x49 && head[2] === 0x2a && head[3] === 0x00) ||
               (head[0] === 0x4d && head[1] === 0x4d && head[2] === 0x00 && head[3] === 0x2a)) {
      ext = '.tif'; sniffedMime = 'image/tiff';
    } else if (/^AC10(?:12|14|15|18|21|24|27|32)/.test(head.toString('ascii',0,6))) {
      ext = '.dwg'; sniffedMime = 'application/x-dwg';
    } else if (/^\s*(?:0\s*\r?\n)?SECTION\s*\r?\n/i.test(head.toString('ascii',0,128))) {
      ext = '.dxf'; sniffedMime = 'application/dxf';
    }
  }
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    throw appError(415, 'UNSUPPORTED_MEDIA_TYPE', 'المرفق ليس من أنواع الملفات المسموح بتنزيلها عبر MMC.');
  }
  // Never pass through an HTML/login/challenge response as a document.
  if (mime === 'text/html' || mime === 'application/xhtml+xml' ||
      /<\s*(?:!doctype\s+html|html|form)\b/i.test(Buffer.isBuffer(contentBuffer) ? contentBuffer.subarray(0,2048).toString('utf8') : '')) {
    throw appError(415, 'UNSUPPORTED_MEDIA_TYPE', 'أعاد المصدر صفحة HTML أو تسجيل دخول بدلاً من وثيقة العطاء.');
  }
  // A verified file signature is stronger evidence than a vendor's MIME header.
  // Still reject HTML above and unknown content without a recognized signature.
  if (!sniffedMime && mime && !genericBinaryMime && !MIME_EXT[mime]) {
    const textMimeAllowed = (mime === 'text/plain' && ['.txt','.csv','.xml'].includes(ext)) ||
      (mime === 'text/csv' && ext === '.csv') || (mime === 'text/xml' && ext === '.xml');
    if (!textMimeAllowed) throw appError(415, 'UNSUPPORTED_MEDIA_TYPE', 'أعاد المصدر نوع محتوى غير قابل للتنزيل كوثيقة عطاء.');
  }
  if (!sniffedMime && fromMime && fromUrl && fromMime !== fromUrl &&
      !(fromMime === '.jpg' && fromUrl === '.jpeg') && !(fromMime === '.jpeg' && fromUrl === '.jpg')) ext = fromMime;
  const resolvedMime = sniffedMime || (MIME_EXT[mime] ? mime :
    (ext === '.pdf' ? 'application/pdf' : 'application/octet-stream'));
  return { mime: resolvedMime, ext };
}

function safeDocumentFilename(label, rawUrl, rawMime = '', resolvedInfo = null) {
  const info = resolvedInfo || fileInfo(rawUrl, rawMime);
  let base = String(label || 'وثيقة العطاء').trim();
  base = base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').slice(0, 100).trim();
  base = base.replace(/\.[a-z0-9]{1,8}$/i, '').trim();
  if (!base || /^(download|attachment|file|document)$/i.test(base)) base = 'وثيقة العطاء';
  return base + info.ext;
}

async function cancelBody(response) {
  try { if (response.body && typeof response.body.cancel === 'function') await response.body.cancel(); } catch (_) {}
}

async function downloadTedViaRelay(rawUrl, maxBytes, signal) {
  const relayUrl = String(process.env.TED_RELAY_URL || '').trim();
  const relayToken = String(process.env.TED_RELAY_TOKEN || '').trim();
  if (!relayUrl && !relayToken) return null;
  if (!relayUrl || !relayToken) {
    throw appError(503, 'TED_RELAY_NOT_CONFIGURED', 'خدمة تنزيل TED غير مهيأة بالكامل حالياً.');
  }

  let endpoint;
  try { endpoint = new URL(relayUrl); } catch (_) {
    throw appError(503, 'TED_RELAY_INVALID_CONFIG', 'عنوان خدمة تنزيل TED غير صالح.');
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
    throw appError(503, 'TED_RELAY_INVALID_CONFIG', 'يجب أن يكون عنوان خدمة تنزيل TED آمناً عبر HTTPS.');
  }

  const response = await fetch(endpoint.toString(), {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + relayToken,
      'Content-Type': 'application/json',
      Accept: 'application/pdf'
    },
    body: JSON.stringify({ url: rawUrl }),
    signal
  });
  const mime = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!response.ok) {
    await cancelBody(response);
    console.error('[TED-RELAY] upstream rejected download', { status: response.status, contentType: mime });
    throw appError(502, 'TED_RELAY_UPSTREAM_ERROR', 'تعذّر جلب ملف PDF من خدمة TED.');
  }
  if (mime !== 'application/pdf') {
    await cancelBody(response);
    console.error('[TED-RELAY] response was not PDF', { status: response.status, contentType: mime });
    throw appError(415, 'TED_RELAY_INVALID_PDF', 'استجابة خدمة TED ليست ملف PDF صالحاً.');
  }
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await cancelBody(response);
    throw appError(413, 'DOCUMENT_TOO_LARGE', 'حجم وثيقة TED يتجاوز الحد المسموح في MMC.');
  }
  if (!response.body) throw appError(502, 'DOCUMENT_EMPTY', 'لم تُرجع خدمة TED محتوى الملف.');

  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    const part = Buffer.from(chunk);
    size += part.length;
    if (size > maxBytes) throw appError(413, 'DOCUMENT_TOO_LARGE', 'حجم وثيقة TED يتجاوز الحد المسموح في MMC.');
    chunks.push(part);
  }
  if (!size) throw appError(502, 'DOCUMENT_EMPTY', 'الملف المستلم من خدمة TED فارغ.');
  const buffer = Buffer.concat(chunks, size);
  if (!buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
    console.error('[TED-RELAY] PDF signature validation failed', { bytes: size });
    throw appError(415, 'TED_RELAY_INVALID_PDF', 'استجابة خدمة TED لا تحتوي على توقيع PDF صالح.');
  }
  return {
    buffer,
    mime: 'application/pdf',
    extension: '.pdf',
    filename: safeDocumentFilename('وثيقة العطاء', rawUrl, 'application/pdf'),
    finalUrl: rawUrl
  };
}

function logRejectedDocumentRedirect(sourceKey, fromUrl, toUrl, status, redirectIndex) {
  const hostInfo = (raw) => {
    try {
      const parsed = new URL(String(raw));
      return { protocol: parsed.protocol, hostname: parsed.hostname.toLowerCase() };
    } catch (_) {
      return { protocol: 'invalid', hostname: 'invalid' };
    }
  };
  const from = hostInfo(fromUrl);
  const to = hostInfo(toUrl);
  // Never log full URLs, paths, query strings, or signed SharePoint tokens.
  console.warn('[public-document] redirect rejected', JSON.stringify({
    sourceKey: String(sourceKey || '').toLowerCase(),
    fromHost: from.hostname,
    toHost: to.hostname,
    toProtocol: to.protocol,
    status: status == null || !Number.isFinite(Number(status)) ? null : Number(status),
    redirectIndex: Number.isFinite(Number(redirectIndex)) ? Number(redirectIndex) : null
  }));
}

async function downloadPublicDocument(sourceKey, rawUrl) {
  if (!isAllowedPublicDocumentUrl(sourceKey, rawUrl)) {
    logRejectedDocumentRedirect(sourceKey, rawUrl, rawUrl, null, 0);
    throw appError(403, 'DOCUMENT_SOURCE_NOT_ALLOWED', 'لا يمكن تنزيل هذا الملف لأن نطاقه ليس ضمن مصادر العطاء الرسمية المعتمدة.');
  }

  const maxBytes = Math.max(1, Number(config.MAX_FILE_BYTES) || (25 * 1024 * 1024));
  const controller = new AbortController();
  const requestTimeoutMs = String(sourceKey).toLowerCase() === 'ted' && process.env.TED_RELAY_URL && process.env.TED_RELAY_TOKEN ? 90000 : REQUEST_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
  let current = new URL(String(rawUrl));
  // SharePoint sharing links support an explicit download representation.
  // Restrict this rewrite to the official Arab Potash tenant and file/folder links.
  if (String(sourceKey).toLowerCase() === 'apc' &&
      current.hostname.toLowerCase() === 'arabpotash-my.sharepoint.com') {
    const path = current.pathname.toLowerCase();
    const isShareLink = ['/:b:/', '/:f:/', '/:x:/', '/:w:/', '/:p:/', '/:i:/']
      .some(prefix => path.startsWith(prefix));
    // APC also publishes public document folders through the OneDrive UI URL.
    // Ask SharePoint for its download representation for that exact folder URL.
    const isOneDriveFolder = path.endsWith('/_layouts/15/onedrive.aspx') &&
      Boolean(String(current.searchParams.get('id') || '').trim());
    if (isShareLink || isOneDriveFolder) current.searchParams.set('download', '1');
  }
  // TED's /pdf endpoint serves the actual PDF; /pdfs may serve an HTML viewer.
  if (String(sourceKey).toLowerCase() === 'ted') {
    current.pathname = current.pathname.replace(/\/pdfs?\/?$/i, '/pdf');
  }
  let tedEmptyRetries = 0;
  const visitedUrls = new Set();
  // TED exposes both unsigned (/pdf) and signed (/pdfs) direct links.
  // If one representation returns an empty CMS response, try the other format
  // and the English rendition before reporting DOCUMENT_EMPTY.
  const tedFallbackUrls = [];
  if (String(sourceKey).toLowerCase() === 'ted') {
    const match = current.pathname.match(/^\/([a-z]{2})\/notice\/([^/]+)\/(pdf|pdfs)$/i);
    if (match) {
      const [, language, publicationNumber, format] = match;
      const otherFormat = format.toLowerCase() === 'pdf' ? 'pdfs' : 'pdf';
      for (const candidate of [
        `https://ted.europa.eu/${language}/notice/${publicationNumber}/${otherFormat}`,
        `https://ted.europa.eu/en/notice/${publicationNumber}/pdf`,
        `https://ted.europa.eu/en/notice/${publicationNumber}/pdfs`
      ]) {
        if (candidate !== current.toString() && !tedFallbackUrls.includes(candidate)) tedFallbackUrls.push(candidate);
      }
    }
  }
  const moveToTedFallback = () => {
    while (tedFallbackUrls.length) {
      const candidate = tedFallbackUrls.shift();
      if (isAllowedPublicDocumentUrl('ted', candidate)) {
        current = new URL(candidate);
        return true;
      }
    }
    return false;
  };

  try {
    if (String(sourceKey).toLowerCase() === 'ted') {
      const relayed = await downloadTedViaRelay(rawUrl, maxBytes, controller.signal);
      if (relayed) return relayed;
    }
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      if (!isAllowedPublicDocumentUrl(sourceKey, current.toString())) {
        logRejectedDocumentRedirect(sourceKey, visitedUrls.size ? Array.from(visitedUrls)[visitedUrls.size - 1] : rawUrl, current.toString(), null, redirects);
        throw appError(403, 'DOCUMENT_REDIRECT_NOT_ALLOWED', 'أعاد المصدر رابطاً خارج نطاقه الرسمي؛ أوقف MMC التنزيل.');
      }
      const currentUrl = current.toString();
      if (visitedUrls.has(currentUrl)) {
        throw appError(502, 'DOCUMENT_REDIRECT_LOOP', 'اكتشف MMC حلقة تحويل متكررة من المصدر الرسمي وأوقف التنزيل بأمان.');
      }
      visitedUrls.add(currentUrl);
      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'application/pdf,application/zip,application/msword,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.*,image/*,text/csv,text/plain,application/octet-stream;q=0.8',
          'User-Agent': 'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'
        },
        signal: controller.signal
      });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        await cancelBody(response);
        if (!location || redirects === MAX_REDIRECTS) throw appError(502, 'DOCUMENT_REDIRECT_LIMIT', 'تعذّر الوصول إلى الملف العام بسبب تحويلات متكررة.');
        let next;
        try { next = new URL(location, current); } catch (_) { throw appError(502, 'DOCUMENT_BAD_REDIRECT', 'أعاد المصدر رابط تحويل غير صالح.'); }
        if (!isAllowedPublicDocumentUrl(sourceKey, next.toString())) {
          logRejectedDocumentRedirect(sourceKey, current.toString(), next.toString(), response.status, redirects + 1);
          throw appError(403, 'DOCUMENT_REDIRECT_NOT_ALLOWED', 'أعاد المصدر رابطاً خارج نطاقه الرسمي؛ أوقف MMC التنزيل.');
        }
        current = next;
        continue;
      }

      if (response.status === 401 || response.status === 403) {
        await cancelBody(response);
        throw appError(409, 'DOCUMENT_REQUIRES_VENDOR_ACCESS', 'يتطلب هذا الملف تسجيل مورد أو شراء وثائق لدى الجهة؛ لم يحاول MMC تجاوز ذلك.');
      }
      if (response.status === 404) {
        await cancelBody(response);
        if (String(sourceKey).toLowerCase() === 'ted' && moveToTedFallback()) {
          console.warn('[public-document] TED PDF format unavailable; trying official alternate link', JSON.stringify({ url: current.origin + current.pathname }));
          redirects--;
          continue;
        }
        throw appError(404, 'DOCUMENT_NO_LONGER_AVAILABLE', 'الملف غير متاح حالياً على المصدر الرسمي.');
      }
      if (!response.ok) {
        await cancelBody(response);
        throw appError(502, 'DOCUMENT_UPSTREAM_ERROR', 'تعذّر جلب الملف من المصدر الرسمي الآن.');
      }

      const responseMime = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (String(sourceKey).toLowerCase() === 'ted' && responseMime &&
          !['application/pdf', 'application/x-pdf', 'application/octet-stream', 'binary/octet-stream'].includes(responseMime)) {
        await cancelBody(response);
        if (moveToTedFallback()) {
          console.warn('[public-document] TED endpoint returned non-PDF content; trying official PDF endpoint', JSON.stringify({
            status: response.status, contentType: responseMime, url: current.origin + current.pathname
          }));
          redirects--;
          continue;
        }
        throw appError(415, 'UNSUPPORTED_MEDIA_TYPE', 'أعاد TED صفحة HTML بدلاً من ملف PDF.');
      }
      const declaredLength = Number(response.headers.get('content-length'));
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        await cancelBody(response);
        throw appError(413, 'DOCUMENT_TOO_LARGE', 'حجم وثيقة المصدر يتجاوز الحد المسموح في MMC.');
      }
      if (!response.body) {
        if (String(sourceKey).toLowerCase() === 'ted' && moveToTedFallback()) {
          console.warn('[public-document] TED returned an empty response; trying official alternate PDF link', JSON.stringify({
            status: response.status,
            contentType: response.headers.get('content-type') || null,
            contentLength: response.headers.get('content-length') || null,
            url: current.origin + current.pathname
          }));
          redirects--;
          continue;
        }
        if (String(sourceKey).toLowerCase() === 'ted' && tedEmptyRetries < 1) {
          tedEmptyRetries++;
          console.warn('[public-document] TED empty response; retrying once', JSON.stringify({
            status: response.status,
            contentType: response.headers.get('content-type') || null,
            contentLength: response.headers.get('content-length') || null,
            contentEncoding: response.headers.get('content-encoding') || null,
            retry: tedEmptyRetries,
            url: current.origin + current.pathname
          }));
          redirects--;
          continue;
        }
        throw appError(502, 'DOCUMENT_EMPTY', 'لم يُرجع المصدر محتوى الملف.');
      }

      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        const buffer = Buffer.from(chunk);
        size += buffer.length;
        if (size > maxBytes) {
          controller.abort();
          throw appError(413, 'DOCUMENT_TOO_LARGE', 'حجم وثيقة المصدر يتجاوز الحد المسموح في MMC.');
        }
        chunks.push(buffer);
      }
      if (!size) {
        if (String(sourceKey).toLowerCase() === 'ted' && moveToTedFallback()) {
          console.warn('[public-document] TED returned zero bytes; trying official alternate PDF link', JSON.stringify({
            status: response.status,
            contentType: response.headers.get('content-type') || null,
            contentLength: response.headers.get('content-length') || null,
            receivedBytes: size,
            url: current.origin + current.pathname
          }));
          redirects--;
          continue;
        }
        if (String(sourceKey).toLowerCase() === 'ted' && tedEmptyRetries < 1) {
          tedEmptyRetries++;
          console.warn('[public-document] TED response body is empty; retrying once', JSON.stringify({
            status: response.status,
            contentType: response.headers.get('content-type') || null,
            contentLength: response.headers.get('content-length') || null,
            contentEncoding: response.headers.get('content-encoding') || null,
            receivedBytes: size,
            retry: tedEmptyRetries,
            url: current.origin + current.pathname
          }));
          redirects--;
          continue;
        }
        throw appError(502, 'DOCUMENT_EMPTY', 'الملف المستلم من المصدر فارغ.');
      }
      const buffer = Buffer.concat(chunks, size);
      const type = fileInfo(current.toString(), response.headers.get('content-type') || '', sourceKey, buffer);
      // Never trust a .pdf URL or MIME header by itself. Reject HTML/login pages
      // and any response that does not contain a real PDF header near the start.
      if (type.ext === '.pdf' && !buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
        if (String(sourceKey).toLowerCase() === 'ted' && moveToTedFallback()) {
          console.warn('[public-document] TED response lacked PDF signature; trying official alternate endpoint', JSON.stringify({
            url: current.origin + current.pathname, receivedBytes: size
          }));
          redirects--;
          continue;
        }
        throw appError(415, 'UNSUPPORTED_MEDIA_TYPE', 'لم يُرجع المصدر ملف PDF صالحاً؛ قد تكون الاستجابة صفحة HTML أو صفحة تسجيل دخول.');
      }
      return {
        buffer,
        mime: type.mime,
        extension: type.ext,
        filename: safeDocumentFilename('وثيقة العطاء', current.toString(), type.mime, type),
        finalUrl: current.toString()
      };
    }
    throw appError(502, 'DOCUMENT_REDIRECT_LIMIT', 'تعذّر الوصول إلى الملف العام بسبب تحويلات متكررة.');
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err && err.name === 'AbortError') throw appError(504, 'DOCUMENT_TIMEOUT', 'انتهت مهلة الاتصال بالمصدر الرسمي. أعد المحاولة لاحقاً.');
    throw appError(502, 'DOCUMENT_FETCH_FAILED', 'تعذّر جلب الملف من المصدر الرسمي الآن.');
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  SOURCE_HOSTS,
  isAllowedPublicDocumentUrl,
  sourceKeyForDocumentUrl,
  apcOneDriveFolderDownloadUrl,
  urlExtension,
  fileInfo,
  safeDocumentFilename,
  downloadPublicDocument
};
