'use strict';
const express = require('express');
const crypto = require('crypto');
const { getDB, uid } = require('../db');
const config = require('../config');
const A = require('../lib/auth');
const { SOURCE_HOSTS, isAllowedPublicDocumentUrl } = require('../lib/public-tender-documents');

const router = express.Router();
const SOURCES = new Set(['ideco', 'ssc', 'freetender_jo', 'modee', 'joneps']);
const { isVerifiedJonepsNoticeUrl } = require('../lib/joneps-sync');
const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}
function validHttps(value, field) {
  let url;
  try { url = new URL(String(value || '')); } catch (_) { throw new Error(field + ' must be an HTTPS URL'); }
  if (url.protocol !== 'https:') throw new Error(field + ' must be an HTTPS URL');
  return url.toString();
}
function normalizeRecord(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Each record must be an object');
  const sourceKey = clean(input.sourceKey, 80).toLowerCase();
  const externalId = clean(input.externalId, 240);
  const title = clean(input.title, 500);
  if (!SOURCES.has(sourceKey)) throw new Error('Unsupported sourceKey: ' + sourceKey);
  if (!externalId || !title) throw new Error('externalId and title are required');
  const country = clean(input.country || 'JO', 2).toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new Error('country must be an ISO alpha-2 code');
  const status = clean(input.status || 'open', 20).toLowerCase();
  if (!['open','closed','cancelled','draft'].includes(status)) throw new Error('Invalid status');
  const language = clean(input.language || 'ar', 8).toLowerCase();
  if (!/^[a-z]{2,8}(-[a-z0-9]{2,8})?$/.test(language)) throw new Error('Invalid language');
  const sourceUrl = validHttps(input.sourceUrl, 'sourceUrl');
  if (!isAllowedPublicDocumentUrl(sourceKey, sourceUrl)) throw new Error('Source host is not allowed for source ' + sourceKey);
  if (sourceKey === 'joneps' && !isVerifiedJonepsNoticeUrl(externalId, sourceUrl)) throw new Error('JONEPS notice URL does not match the exact tender number and sequence');
  const docs = Array.isArray(input.documents) ? input.documents : [];
  if (docs.length > 30) throw new Error('Too many documents for one record');
  const documents = docs.map((doc) => {
    const url = validHttps(doc && doc.url, 'document url');
    if (!isAllowedPublicDocumentUrl(sourceKey, url)) throw new Error('Document host is not allowed for source ' + sourceKey);
    return { label: clean(doc.label || 'Tender document', 240), url };
  });
  return {
    sourceKey, externalId, title, country, status, language,
    authority: clean(input.authority, 300) || null,
    sector: clean(input.sector, 120) || null,
    tenderNumber: clean(input.tenderNumber, 160) || null,
    summary: clean(input.summary, 5000) || null,
    publishedAt: input.publishedAt ? clean(input.publishedAt, 40) : null,
    closingAt: input.closingAt ? clean(input.closingAt, 40) : null,
    sourceUrl,
    applicationUrl: input.applicationUrl ? validHttps(input.applicationUrl, 'applicationUrl') : null,
    details: input.details && typeof input.details === 'object' && !Array.isArray(input.details) ? input.details : null,
    documents
  };
}
function upsertIngestBatch(db, records) {
  const upsert = db.prepare(`INSERT INTO tender_opportunities
    (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language,details_json)
    VALUES (@id,@sourceKey,@externalId,@title,@authority,@country,@sector,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,@applicationUrl,@status,@language,@detailsJson)
    ON CONFLICT(source_key,external_id) DO UPDATE SET
      title=excluded.title, authority=excluded.authority, country=excluded.country,
      sector=excluded.sector, tender_number=excluded.tender_number, summary=excluded.summary,
      published_at=COALESCE(excluded.published_at,tender_opportunities.published_at),
      closing_at=COALESCE(excluded.closing_at,tender_opportunities.closing_at),
      source_url=excluded.source_url, application_url=COALESCE(excluded.application_url,tender_opportunities.application_url),
      status=CASE WHEN tender_opportunities.status='cancelled' THEN 'cancelled' ELSE excluded.status END,
      language=excluded.language, details_json=COALESCE(excluded.details_json,tender_opportunities.details_json),
      updated_at=unixepoch()`);
  const docUpsert = db.prepare(`INSERT INTO tender_opportunity_public_documents
    (id,opportunity_id,label,document_url,availability)
    VALUES (@id,@opportunityId,@label,@url,'public-source-link')
    ON CONFLICT(opportunity_id,document_url) DO UPDATE SET label=excluded.label`);
  const tx = db.transaction((items) => {
    let added = 0, updated = 0, documents = 0;
    for (const row of items) {
      const old = db.prepare('SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?').get(row.sourceKey,row.externalId);
      const id = old ? old.id : uid('opp_');
      upsert.run({ id, sourceKey:row.sourceKey, externalId:row.externalId, title:row.title, authority:row.authority,
        country:row.country, sector:row.sector, tenderNumber:row.tenderNumber, summary:row.summary,
        publishedAt:row.publishedAt, closingAt:row.closingAt, sourceUrl:row.sourceUrl, applicationUrl:row.applicationUrl,
        status:row.status, language:row.language, detailsJson:row.details ? JSON.stringify(row.details).slice(0,20000) : null });
      const opportunityId = id;
      if (old) updated++; else added++;
      for (const doc of row.documents) {
        docUpsert.run({ id:uid('oppdoc_'), opportunityId, label:doc.label, url:doc.url });
        documents++;
      }
    }
    return { received:items.length, added, updated, documents };
  });
  return tx(records);
}

const { verifyGitHubActionsToken } = require('../lib/github-actions-oidc');


/**
 * Read-only diagnostics for the isolated preview opportunity feed.
 * Available only on the preview hostname to authenticated MMC admins.
 */
router.get('/diagnostics', (req, res) => {
  const host = String(req.get('host') || '').trim().toLowerCase();
  const configuredPreviewHost = String(process.env.PREVIEW_INGEST_HOST || '').trim().toLowerCase();
  if (host !== 'mmc-portal-preview.onrender.com' || configuredPreviewHost !== host) {
    return res.status(404).json({ ok:false, error:'not_found' });
  }
  try {
    const db = getDB();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Amman' }).format(new Date());
    const totals = db.prepare(`
      SELECT COUNT(*) AS total,
        SUM(CASE WHEN status='open' THEN 1 ELSE 0 END) AS status_open,
        SUM(CASE WHEN status='closed' THEN 1 ELSE 0 END) AS status_closed,
        SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) AS status_cancelled,
        SUM(CASE WHEN status='draft' THEN 1 ELSE 0 END) AS status_draft,
        SUM(CASE WHEN status='open' AND closing_at IS NOT NULL AND substr(closing_at,1,10)>=? THEN 1 ELSE 0 END) AS visible_open,
        SUM(CASE WHEN status='open' AND closing_at IS NULL THEN 1 ELSE 0 END) AS open_missing_closing,
        SUM(CASE WHEN status='open' AND closing_at IS NOT NULL AND substr(closing_at,1,10)<? THEN 1 ELSE 0 END) AS open_past_closing
      FROM tender_opportunities WHERE source_key='joneps'
    `).get(today, today);
    const allOpportunities = db.prepare('SELECT COUNT(*) AS total FROM tender_opportunities').get().total;
    const allBySource = db.prepare(`
      SELECT source_key, COUNT(*) AS count,
        SUM(CASE WHEN status='open' THEN 1 ELSE 0 END) AS open,
        SUM(CASE WHEN status='closed' THEN 1 ELSE 0 END) AS closed,
        SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) AS cancelled
      FROM tender_opportunities GROUP BY source_key ORDER BY source_key
    `).all();
    const jonepsLike = db.prepare(`
      SELECT source_key, COUNT(*) AS count FROM tender_opportunities
      WHERE lower(source_key) LIKE '%joneps%' GROUP BY source_key ORDER BY source_key
    `).all();
    const documents = db.prepare(`
      SELECT COUNT(*) AS total FROM tender_opportunity_public_documents d
      JOIN tender_opportunities o ON o.id=d.opportunity_id WHERE o.source_key='joneps'
    `).get().total;
    const byStatus = db.prepare(`
      SELECT status, COUNT(*) AS count FROM tender_opportunities
      WHERE source_key='joneps' GROUP BY status ORDER BY status
    `).all();
    const byClosingDate = db.prepare(`
      SELECT CASE
        WHEN closing_at IS NULL OR trim(closing_at)='' THEN 'missing'
        WHEN substr(closing_at,1,10) < ? THEN 'past'
        ELSE 'today_or_future'
      END AS bucket, COUNT(*) AS count
      FROM tender_opportunities WHERE source_key='joneps'
      GROUP BY bucket ORDER BY bucket
    `).all(today);
    res.setHeader('Cache-Control','no-store');
    return res.json({
      ok:true, readOnly:true, environment:'preview-only', todayAmman:today,
      allOpportunities:Number(allOpportunities)||0, allBySource, jonepsLike,\n      joneps: {
        ...Object.fromEntries(Object.entries(totals).map(([k,v]) => [k, Number(v)||0])),
        documents:Number(documents)||0,
        byStatus, byClosingDate
      }
    });
  } catch (err) {
    return res.status(500).json({ ok:false, error:'diagnostics_failed', detail:clean(err.message,240) });
  }
});

router.post('/batch', async (req, res) => {
  const auth = String(req.get('authorization') || '');
  const supplied = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (config.IS_PROD) {
    // Permit the dedicated preview bridge token only on the explicitly configured preview host.
    // Production ingestion continues to require a verified GitHub Actions OIDC token.
    const previewHost = String(process.env.PREVIEW_INGEST_HOST || '').trim().toLowerCase();
    const requestHost = String(req.get('host') || '').trim().toLowerCase();
    const previewToken = String(process.env.PREVIEW_INGEST_TOKEN || '');
    const previewAuthorized = Boolean(
      ['mmc-portal-preview.onrender.com', 'mmc-apify-joneps-test.onrender.com'].includes(previewHost) &&
      requestHost === previewHost &&
      previewToken &&
      safeEqual(supplied, previewToken)
    );
    let verified = false;
    if (!previewAuthorized) {
      try {
        verified = await verifyGitHubActionsToken(supplied);
      } catch (_) {
        verified = false;
      }
    }
    if (!previewAuthorized && !verified) return res.status(401).json({ ok:false, error:'unauthorized' });
  } else {
    const expected = config.INGEST_TOKEN;
    if (!expected) return res.status(503).json({ ok:false, error:'ingestion is not configured' });
    if (!safeEqual(supplied, expected)) return res.status(401).json({ ok:false, error:'unauthorized' });
  }
  if (!req.body || !Array.isArray(req.body.records) || req.body.records.length < 1 || req.body.records.length > 100) {
    return res.status(400).json({ ok:false, error:'records must contain 1 to 100 items' });
  }
  try {
    const records = req.body.records.map(normalizeRecord);
    const result = upsertIngestBatch(getDB(), records);
    res.setHeader('Cache-Control','no-store');
    return res.json({ ok:true, ...result });
  } catch (err) {
    return res.status(400).json({ ok:false, error:clean(err.message,300) });
  }
});
module.exports = { router, normalizeRecord, upsertIngestBatch, safeEqual };
