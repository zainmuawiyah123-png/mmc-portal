'use strict';

// Public attachment-link extraction for the Egyptian Ministry of Military Production.
// This parser deliberately does not invent detail-page URLs or authenticated endpoints.
const { URL } = require('url');

const OFFICIAL_HOST = 'momp.gov.eg';
const FILE_EXTENSIONS = /\\.(?:pdf|dwg|dxf|jpe?g|png|webp|tiff?|xlsx?|docx?|txt|csv|zip)$/i;
const ATTACHMENT_LABEL = /download|attachment|tender document|document|تحميل|وثائق|مرفق|كراسة الشروط/i;

function isOfficialMompUrl(value) {
  try {
    const url = new URL(String(value || ''));
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password &&
      (!url.port || url.port === '443') &&
      (host === OFFICIAL_HOST || host.endsWith('.' + OFFICIAL_HOST));
  } catch (_) {
    return false;
  }
}

function cleanLabel(value) {
  return String(value || '')
    .replace(/<script\\b[^>]*>[\\s\\S]*?<\\/script>/gi, ' ')
    .replace(/<style\\b[^>]*>[\\s\\S]*?<\\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[\\u00a0\\s]+/g, ' ')
    .trim();
}

function parseMompTenderDocuments(html, detailUrl) {
  if (!isOfficialMompUrl(detailUrl)) {
    throw new Error('Blocked non-official MOMP tender detail URL.');
  }
  if (typeof html !== 'string' || !html.trim()) {
    throw new Error('MOMP tender detail page is empty.');
  }
  const documents = [];
  const seen = new Set();
  for (const match of html.matchAll(/<a\\b[^>]*href=["']([^"']+)["'][^>]*>([\\s\\S]*?)<\\/a>/gi)) {
    let url;
    try { url = new URL(match[1].replace(/&amp;/gi, '&'), detailUrl); } catch (_) { continue; }
    if (!isOfficialMompUrl(url.toString())) continue;
    const label = cleanLabel(match[2]) || 'وثيقة العطاء';
    const isFile = FILE_EXTENSIONS.test(url.pathname);
    if (!isFile && !ATTACHMENT_LABEL.test(label)) continue;
    const normalized = url.toString();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    documents.push({
      label: label.slice(0, 240),
      url: normalized,
      availability: 'public-source-link'
    });
  }
  return documents;
}

module.exports = { OFFICIAL_HOST, isOfficialMompUrl, parseMompTenderDocuments };
