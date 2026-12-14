'use strict';

const config = require('../config');
const { AppError } = require('./errors');

const MAX_REDIRECTS = 3;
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
  mola: ['mola.gov.jo','www.mola.gov.jo'],
  jrms: ['jrms.jaf.mil.jo'],
  // International public procurement platforms.
  austender: ['tenders.gov.au'],
  'vendorpanel-australia': ['vendorpanel.com.au','www.vendorpanel.com.au'],
  bahrain: ['tenderboard.gov.bh','www.tenderboard.gov.bh'],
  'bahrain-tender-board': ['tenderboard.gov.bh','www.tenderboard.gov.bh'],
  apc: ['arabpotash.com'],
  ideco: ['ideco.com.jo','www.ideco.com.jo'],
  modee: ['modee.gov.jo','www.modee.gov.jo'],
  ssc: ['ssc.gov.jo','www.ssc.gov.jo'],
  moehrd: ['moehrd.gov.jo','www.moehrd.gov.jo'],
  moa: ['moa.gov.jo','www.moa.gov.jo'],
  freetender_jo: ['freetender.net','www.freetender.net'],
  amman: ['gamtenders.gov.jo','www.gamtenders.gov.jo'],
  gam: ['gamtenders.gov.jo','www.gamtenders.gov.jo'],
  jpmc: ['jpmc.com.jo'],
  nepco: ['nepco.com.jo'],
  jepco: ['jepco.com.jo'],
  sepco: ['sepco.com.jo'],
  jprc: ['jopetrol.com.jo'],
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
  'application/pdf': '.pdf',
  'application/xml': '.xml',
  'text/xml': '.xml',
  'application/x-pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.oasis.opendocument.text': '.odt',
  'application/vnd.oasis.opendocument.spreadsheet': '.ods',
  'application/vnd.oasis.opendocument.presentation': '.odp',
  'application/rtf': '.rtf',
  'application/x-dwg': '.dwg',
  'image/vnd.dwg': '.dwg',
  'application/acad': '.dwg',
  'application/dxf': '.dxf',
  'image/vnd.dxf': '.dxf',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/tiff': '.tif',
  'text/csv': '.csv',
  'text/plain': '.txt'
});
const ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.dwg', '.dxf', '.jpg', '.jpeg', '.gif', '.png', '.webp', '.tif', '.tiff',
  '.xlsx', '.xls', '.csv', '.xml', '.html', '.docx', '.doc', '.ppt', '.pptx', '.odt', '.ods', '.odp', '.rtf', '.txt', '.zip'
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

function urlExtension(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const pathname = decodeURIComponent(parsed.pathname).toLowerCase();
    const host = parsed.hostname.toLowerCase();
    if ((host === 'ted.europa.eu' || host.endsWith('.ted.europa.eu')) && /\/(?:pdf|pdfs)\/?$/.test(pathname)) return '.pdf';
    if ((host === 'ted.europa.eu' || host.endsWith('.ted.europa.eu')) && /\/html\/?$/.test(pathname)) return '.html';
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
  const tedHtmlEndpoint = String(sourceKey).toLowerCase() === 'ted' && /\/html\/?$/i.test(new URL(rawUrl).pathname);
  if (tedHtmlEndpoint) {
    const publicationNumber = new URL(rawUrl).pathname.match(/\/notice\/([^/]+)\/html\/?$/i)?.[1] || '';
    const html = Buffer.isBuffer(contentBuffer) ? contentBuffer.subarray(0, 1024 * 1024).toString('utf8').replace(/^\uFEFF/, '') : '';
    const hasHtmlRoot = /^\s*(?:<!doctype\s+html|<html)(?:\s|>)/i.test(html);
    const hasNoticeNumber = !!publicationNumber && html.includes(decodeURIComponent(publicationNumber));
    const challengePage = /captcha|cloudflare|cf-chl-|checking your browser|verification required|access denied|request blocked/i.test(html);
    const htmlMime = ['text/html', 'application/xhtml+xml', 'application/octet-stream', 'binary/octet-stream', 'application/binary', 'application/download', 'application/x-download', 'application/force-download'].includes(mime);
    if (!Buffer.isBuffer(contentBuffer) || !hasHtmlRoot || !hasNoticeNumber || challengePage || !htmlMime) {
      throw appError(415, 'UNSUPPORTED_MEDIA_TYPE', 'لم يُرجع TED نسخة HTML رسمية صالحة للإشعار؛ قد تكون الاستجابة صفحة تحقق أو محتوى غير مكتمل.');
    }
    return { mime: 'text/html', ext: '.html' };
  }
  const fromMime = MIME_EXT[mime] || '';
  const fromUrl = urlExtension(rawUrl);
  // For TED's /pdf endpoint, URL format is authoritative only as a candidate;
  // the response body is verified against the PDF signature before returning.
  if (String(sourceKey).toLowerCase() === 'ted' && fromUrl === '.pdf') {
    return { mime: 'application/pdf', ext: '.pdf' };
  }
  let ext = fromMime || fromUrl;
  const genericBinaryMime = [
    'application/octet-stream', 'binary/octet-stream', 'application/binary',
    'application/download', 'application/x-download', 'application/force-download'
  ].includes(mime);
  // Generic binary MIME carries no trustworthy extension; allow content sniffing.
  if (genericBinaryMime && !fromUrl) ext = '';
  let sniffedMime = '';
  if (!ext && genericBinaryMime && Buffer.isBuffer(contentBuffer)) {
    const head = contentBuffer.subarray(0, 1024);
    // TED's extensionless /xml rendition may be served as generic binary.
    // Accept only an XML document root and never classify HTML/challenge pages as XML.
    const tedPath = new URL(rawUrl).pathname.toLowerCase();
    const isTedXmlEndpoint = String(sourceKey).toLowerCase() === 'ted' && (tedPath.endsWith('/xml') || tedPath.endsWith('/xml/'));
    if (isTedXmlEndpoint) {
      const textHead = head.toString('utf8').replace(/^\uFEFF/, '').trimStart();
      const isHtml = /^<(?:!doctype\s+html|html)(?:\s|>)/i.test(textHead);
      const isXml = !isHtml && (/^<\?xml\b/i.test(textHead) || /^<[A-Za-z_:][\w:.-]*(?:\s|>|\/)/i.test(textHead));
      if (isXml) { ext = '.xml'; sniffedMime = 'application/xml'; }
    }
    if (!ext && head.includes(Buffer.from('%PDF-'))) {
      ext = '.pdf'; sniffedMime = 'application/pdf';
    } else if (head[0] === 0x50 && head[1] === 0x4b &&
      ((head[2] === 0x03 && head[3] === 0x04) ||
       (head[2] === 0x05 && head[3] === 0x06) ||
       (head[2] === 0x07 && head[3] === 0x08))) {
      // Office Open XML formats are ZIP containers. Detect their required
      // package members so extensionless .docx/.xlsx links keep the right type.
      const zipHead = contentBuffer;
      if (zipHead.includes(Buffer.from('word/document.xml'))) {
        ext = '.docx'; sniffedMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      } else if (zipHead.includes(Buffer.from('xl/workbook.xml'))) {
        ext = '.xlsx'; sniffedMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      } else if (zipHead.includes(Buffer.from('ppt/presentation.xml'))) {
        ext = '.pptx'; sniffedMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      } else if (zipHead.includes(Buffer.from('mimetype')) && zipHead.includes(Buffer.from('application/vnd.oasis.opendocument.text'))) {
        ext = '.odt'; sniffedMime = 'application/vnd.oasis.opendocument.text';
      } else if (zipHead.includes(Buffer.from('mimetype')) && zipHead.includes(Buffer.from('application/vnd.oasis.opendocument.spreadsheet'))) {
        ext = '.ods'; sniffedMime = 'application/vnd.oasis.opendocument.spreadsheet';
      } else if (zipHead.includes(Buffer.from('mimetype')) && zipHead.includes(Buffer.from('application/vnd.oasis.opendocument.presentation'))) {
        ext = '.odp'; sniffedMime = 'application/vnd.oasis.opendocument.presentation';
      } else {
        ext = '.zip'; sniffedMime = 'application/zip';
      }
    } else if (head[0] === 0x89 && head.subarray(1, 4).equals(Buffer.from('PNG'))) {
      ext = '.png'; sniffedMime = 'image/png';
    } else if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
      ext = '.jpg'; sniffedMime = 'image/jpeg';
    } else if ((head[0] === 0x49 && head[1] === 0x49 && head[2] === 0x2a && head[3] === 0x00) ||
               (head[0] === 0x4d && head[1] === 0x4d && head[2] === 0x00 && head[3] === 0x2a)) {
      ext = '.tif'; sniffedMime = 'image/tiff';
    } else if (head.subarray(0, 4).toString('ascii') === 'GIF8') {
      ext = '.gif'; sniffedMime = 'image/gif';
    } else if (head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP') {
      ext = '.webp'; sniffedMime = 'image/webp';
    } else if (head.subarray(0, 6).toString('ascii') === 'AC1012' ||
               head.subarray(0, 6).toString('ascii') === 'AC1014' ||
               head.subarray(0, 6).toString('ascii') === 'AC1015' ||
               head.subarray(0, 6).toString('ascii') === 'AC1018' ||
               head.subarray(0, 6).toString('ascii') === 'AC1021' ||
               head.subarray(0, 6).toString('ascii') === 'AC1024' ||
               head.subarray(0, 6).toString('ascii') === 'AC1027' ||
               head.subarray(0, 6).toString('ascii') === 'AC1032') {
      ext = '.dwg'; sniffedMime = 'application/x-dwg';
    } else if (/^\s*(?:0\s*\r?\n)?SECTION\s*\r?\n/i.test(head.toString('ascii', 0, 128))) {
      ext = '.dxf'; sniffedMime = 'application/dxf';
    }
  }
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    throw appError(415, 'UNSUPPORTED_MEDIA_TYPE', 'المرفق ليس من أنواع الملفات المسموح بتنزيلها عبر MMC.');
  }
  if (mime && !genericBinaryMime && !MIME_EXT[mime]) {
    const textMimeAllowed = (mime === 'text/plain' && ['.txt', '.csv'].includes(ext)) || (mime === 'text/csv' && ext === '.csv');
    const explicitHtml = mime === 'text/html' || mime === 'application/xhtml+xml';
    // Some official hosts return a non-standard MIME for a URL that clearly
    // identifies a supported file. Permit that candidate only; the body is
    // still checked below (PDF signature, size limits) before it is served.
    if (explicitHtml || !textMimeAllowed) {
      throw appError(415, 'UNSUPPORTED_MEDIA_TYPE', 'أعاد المصدر صفحة أو نوع محتوى غير قابل للتنزيل كوثيقة عطاء.');
    }
  }
  if (fromMime && fromUrl && fromMime !== fromUrl && !(fromMime === '.jpg' && fromUrl === '.jpeg') && !(fromMime === '.jpeg' && fromUrl === '.jpg')) {
    ext = fromMime;
  }
  return { mime: (mime && MIME_EXT[mime]) ? mime : (sniffedMime || (ext === '.pdf' ? 'application/pdf' : 'application/octet-stream')), ext };
}

function safeDocumentFilename(label, rawUrl, rawMime = '', sourceKey = '', contentBuffer = null) {
  const info = fileInfo(rawUrl, rawMime, sourceKey, contentBuffer);
  let base = String(label || 'وثيقة العطاء').trim();
  base = base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').replace(/\.{2,}/g, '-').slice(0, 100).trim();
  base = base.replace(/\.[a-z0-9]{1,8}$/i, '').trim();
  if (!base || /^(download|attachment|file|document)$/i.test(base)) base = 'وثيقة العطاء';
  return base + info.ext;
}

async function cancelBody(response) {
  try { if (response.body && typeof response.body.cancel === 'function') await response.body.cancel(); } catch (_) {}
}

async function downloadPublicDocument(sourceKey, rawUrl) {
  if (!isAllowedPublicDocumentUrl(sourceKey, rawUrl)) {
    throw appError(403, 'DOCUMENT_SOURCE_NOT_ALLOWED', 'لا يمكن تنزيل هذا الملف لأن نطاقه ليس ضمن مصادر العطاء الرسمية المعتمدة.');
  }

  const maxBytes = Math.max(1, Number(config.MAX_FILE_BYTES) || (25 * 1024 * 1024));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let current = new URL(String(rawUrl));
  // Normalize the PDF viewer alias, but preserve the XML endpoint.
  if (String(sourceKey).toLowerCase() === 'ted') {
    current.pathname = current.pathname.replace(/\/pdfs?\/?$/i, '/pdf');
  }
  let tedEmptyRetries = 0;
  let tedAcceptedRetries = 0;
  const tedFallbackUrls = [];
  if (String(sourceKey).toLowerCase() === 'ted') {
    const match = current.pathname.match(/^\/([a-z]{2})\/notice\/([^/]+)\/(pdf|pdfs|xml)$/i);
    if (match) {
      const [, language, publicationNumber, format] = match;
      const candidates = format.toLowerCase() === 'xml'
        ? [`https://ted.europa.eu/en/notice/${publicationNumber}/xml`]
        : [
            `https://ted.europa.eu/${language}/notice/${publicationNumber}/${format.toLowerCase() === 'pdf' ? 'pdfs' : 'pdf'}`,
            `https://ted.europa.eu/en/notice/${publicationNumber}/pdf`,
            `https://ted.europa.eu/en/notice/${publicationNumber}/pdfs`
          ];
      for (const candidate of candidates) {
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
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      if (!isAllowedPublicDocumentUrl(sourceKey, current.toString())) {
        throw appError(403, 'DOCUMENT_REDIRECT_NOT_ALLOWED', 'أعاد المصدر رابطاً خارج نطاقه الرسمي؛ أوقف MMC التنزيل.');
      }
      const response = await fetch(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'application/pdf,application/xml,text/xml,application/zip,application/msword,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.*,image/*,text/csv,text/plain,application/octet-stream;q=0.8',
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
          throw appError(403, 'DOCUMENT_REDIRECT_NOT_ALLOWED', 'أعاد المصدر رابطاً خارج نطاقه الرسمي؛ أوقف MMC التنزيل.');
        }
        current = next;
        continue;
      }

      if (response.status === 401 || response.status === 403) {
        await cancelBody(response);
        throw appError(409, 'DOCUMENT_REQUIRES_VENDOR_ACCESS', 'يتطلب هذا الملف تسجيل مورد أو شراء وثائق لدى الجهة؛ لم يحاول MMC تجاوز ذلك.');
      }
      if (response.status === 202 && String(sourceKey).toLowerCase() === 'ted') {
        await cancelBody(response);
        if (tedAcceptedRetries < 3) {
          tedAcceptedRetries++;
          await new Promise(resolve => setTimeout(resolve, 750 * tedAcceptedRetries));
          redirects--;
          continue;
        }
        // HTTP 202 from TED often represents an edge challenge, not a document.
        // After bounded retries, try only the other official TED format URLs.
        // Never replace the original file with MMC-generated metadata or a third-party mirror.
        if (moveToTedFallback()) {
          console.warn('[public-document] TED returned HTTP 202 after bounded retries; trying another official TED document URL', JSON.stringify({
            url: current.origin + current.pathname
          }));
          tedAcceptedRetries = 0;
          redirects--;
          continue;
        }
        throw appError(502, 'DOCUMENT_UPSTREAM_PENDING', 'أعاد TED استجابة انتظار أو تحقق بدلاً من الوثيقة الأصلية؛ لم يتم تنزيل ملف بديل.');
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
      // Distinguish TED's official XML rendition from the PDF renderer response.
      const tedIsXml = String(sourceKey).toLowerCase() === 'ted' && /\/xml\/?$/i.test(current.pathname);
      const tedIsHtml = String(sourceKey).toLowerCase() === 'ted' && /\/html\/?$/i.test(current.pathname);
      const tedAllowedMimes = tedIsXml
        ? ['application/xml', 'text/xml', 'application/octet-stream', 'binary/octet-stream', 'application/binary', 'application/download', 'application/x-download', 'application/force-download']
        : tedIsHtml
          ? ['text/html', 'application/xhtml+xml', 'application/octet-stream', 'binary/octet-stream', 'application/binary', 'application/download', 'application/x-download', 'application/force-download']
          : ['application/pdf', 'application/x-pdf', 'application/octet-stream', 'binary/octet-stream', 'application/download', 'application/x-download', 'application/force-download'];
      if (String(sourceKey).toLowerCase() === 'ted' && responseMime && !tedAllowedMimes.includes(responseMime)) {
        await cancelBody(response);
        if (moveToTedFallback()) {
          console.warn('[public-document] TED endpoint returned unexpected content; trying official alternate representation', JSON.stringify({
            status: response.status, contentType: responseMime, url: current.origin + current.pathname
          }));
          redirects--;
          continue;
        }
        throw appError(415, 'UNSUPPORTED_MEDIA_TYPE', tedIsXml
          ? 'أعاد TED صفحة HTML بدلاً من ملف XML.'
          : 'أعاد TED صفحة HTML بدلاً من ملف PDF.');
      }

      const declaredMime = response.headers.get('content-type') || '';
      const normalizedMime = declaredMime.split(';')[0].trim().toLowerCase();
      const genericBinaryMime = [
        'application/octet-stream', 'binary/octet-stream', 'application/binary',
        'application/download', 'application/x-download', 'application/force-download'
      ].includes(normalizedMime);
      const preliminaryType = genericBinaryMime || tedIsHtml ? null : fileInfo(current.toString(), declaredMime, sourceKey);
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
      const type = preliminaryType || fileInfo(current.toString(), declaredMime, sourceKey, buffer);
      // Never trust a .pdf URL or MIME header by itself. Reject HTML/login pages
      // and any response that does not contain a real PDF header near the start.
      // Validate the actual XML payload, not only the TED endpoint path or MIME header.
      if (type.ext === '.xml') {
        const xmlHead = buffer.subarray(0, 4096).toString('utf8').replace(/^\uFEFF/, '').trimStart();
        const looksLikeHtml = /^<(?:!doctype\s+html|html)(?:\s|>)/i.test(xmlHead);
        const looksLikeXml = !looksLikeHtml && (/^<\?xml\b/i.test(xmlHead) || /^<[A-Za-z_:][\w:.-]*(?:\s|>|\/)/i.test(xmlHead));
        if (!looksLikeXml || looksLikeHtml) {
          throw appError(415, 'UNSUPPORTED_MEDIA_TYPE', 'لم يُرجع TED ملف XML صالحاً؛ قد تكون الاستجابة صفحة HTML أو صفحة تحقق.');
        }
      }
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
        filename: safeDocumentFilename('وثيقة العطاء', current.toString(), type.mime, sourceKey, buffer),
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
  urlExtension,
  fileInfo,
  safeDocumentFilename,
  downloadPublicDocument
};

