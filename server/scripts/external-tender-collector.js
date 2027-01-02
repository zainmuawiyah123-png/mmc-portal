'use strict';
const fs = require('fs');
const path = require('path');

function validateTargetUrl(value) {
  let target;
  try { target = new URL(String(value || '')); } catch (_) {
    throw new Error('PORTAL_URL must be a valid HTTPS URL for an isolated test target.');
  }
  if (target.protocol !== 'https:') throw new Error('PORTAL_URL must use HTTPS.');
  const host = target.hostname.toLowerCase();
  const productionHosts = new Set(['mmc-portal-1.onrender.com']);
  if (productionHosts.has(host) && process.env.ALLOW_PRODUCTION_TARGET !== 'true') {
    throw new Error('Production target requires ALLOW_PRODUCTION_TARGET=true.');
  }
  if (host === 'mmc-portal.onrender.com') {
    throw new Error('Refusing to send collector data to an unapproved legacy production host.');
  }
  const normalized = target.toString();
  return normalized.endsWith('/') ? normalized.slice(0, -1) : normalized;
}

async function main() {
  const portalUrl = validateTargetUrl(process.env.PORTAL_URL);
  const isProductionTarget = new URL(portalUrl).hostname === 'mmc-portal-1.onrender.com';
  const ingestToken = isProductionTarget ? process.env.OIDC_TOKEN : process.env.INGEST_TOKEN;
  if (!ingestToken) {
    throw new Error(isProductionTarget
      ? 'OIDC_TOKEN is required for the production target.'
      : 'INGEST_TOKEN is required for an isolated test target.');
  }
  const config = require('../src/config');
  const { migrate } = require('../src/migrate');
  const { getDB, closeDB } = require('../src/db');
  const { syncJordanPublicSources } = require('../src/lib/jordan-public-sources-sync');
  const { syncJONEPS, isVerifiedJonepsNoticeUrl } = require('../src/lib/joneps-sync');
  const { isAllowedPublicDocumentUrl } = require('../src/lib/public-tender-documents');

  fs.mkdirSync(path.dirname(config.DB_PATH), { recursive:true });
  const migrated = migrate(config.DB_PATH);
  migrated.close();

  let cycle;
  try {
    const requestedKeys = String(process.env.COLLECTOR_SOURCE_KEYS || 'ideco,ssc,freetender_jo,modee')
      .split(',').map((key) => key.trim()).filter(Boolean);
    const allowedKeys = new Set(['ideco','ssc','freetender_jo','modee','joneps']);
    const sourceKeys = requestedKeys.filter((key) => allowedKeys.has(key));
    if (!sourceKeys.length || sourceKeys.length !== requestedKeys.length) {
      throw new Error('COLLECTOR_SOURCE_KEYS may contain only ideco,ssc,freetender_jo,modee,joneps.');
    }
    const generalKeys = sourceKeys.filter((key) => key !== 'joneps');
    const importTestExport = process.env.JONEPS_TEST_EXPORT_URL || '';
    const cycles = {};
    if (generalKeys.length) cycles.general = await syncJordanPublicSources({ includeKeys: generalKeys, fetchDetails: false });
    if (sourceKeys.includes('joneps') && !importTestExport) {
      try { cycles.joneps = await syncJONEPS(); }
      catch (error) { cycles.joneps = { ok:false, error:(error.message||String(error)).slice(0,300) }; }
    }
    if (importTestExport && (sourceKeys.length !== 1 || sourceKeys[0] !== 'joneps')) {
      throw new Error('JONEPS test export mode is isolated: COLLECTOR_SOURCE_KEYS must be exactly joneps.');
    }
    cycle = { ok:Object.values(cycles).every((item) => item && item.ok !== false), failed:Object.entries(cycles).filter(([,item]) => item && item.ok === false).map(([key]) => key), cycles };
    const db = getDB();
    const rows = db.prepare(`SELECT * FROM tender_opportunities
      WHERE source_key IN (${sourceKeys.map(() => '?').join(',')})
        AND status IN ('open','closed','cancelled')
      ORDER BY source_key, external_id`).all(...sourceKeys);
    const docs = db.prepare(`SELECT opportunity_id,label,document_url
      FROM tender_opportunity_public_documents ORDER BY opportunity_id,document_url`).all();
    const byOpportunity = new Map();
    for (const doc of docs) {
      const list = byOpportunity.get(doc.opportunity_id) || [];
      list.push({label:doc.label,url:doc.document_url});
      byOpportunity.set(doc.opportunity_id,list);
    }
    let records = rows.filter((row) =>
      row.source_key === 'joneps'
        ? isVerifiedJonepsNoticeUrl(row.external_id,row.source_url)
        : isAllowedPublicDocumentUrl(row.source_key,row.source_url)
    ).map((row) => ({
      sourceKey:row.source_key, externalId:row.external_id, title:row.title,
      authority:row.authority, country:row.country, sector:row.sector,
      tenderNumber:row.tender_number, summary:row.summary,
      publishedAt:row.published_at, closingAt:row.closing_at,
      sourceUrl:row.source_url, applicationUrl:row.application_url,
      status:row.status, language:row.language,
      details:row.details_json ? JSON.parse(row.details_json) : null,
      documents:(byOpportunity.get(row.id)||[]).filter((doc) =>
        isAllowedPublicDocumentUrl(row.source_key,doc.url)
      ).slice(0,30)
    }));
    if (importTestExport) {
      const exportToken = process.env.OIDC_TOKEN;
      if (!exportToken) throw new Error('OIDC_TOKEN is required to read the approved JONEPS test export.');
      if (!exportToken) throw new Error('OIDC_TOKEN is required for test export import.');
      const exportUrl = new URL(importTestExport);
      if (exportUrl.protocol !== 'https:' || exportUrl.hostname !== 'ajnjwyrqcfwqwpnyfhgv.supabase.co' ||
          exportUrl.pathname !== '/functions/v1/joneps-test-bridge' || exportUrl.searchParams.get('format') !== 'export') {
        throw new Error('JONEPS_TEST_EXPORT_URL must be the approved Supabase export endpoint.');
      }
      const response = await fetch(exportUrl, {headers:{authorization:'Bearer '+exportToken,apikey:process.env.SUPABASE_ANON_KEY||''}});
      const body = await response.json().catch(()=>({}));
      if (!response.ok || body.ok !== true || !Array.isArray(body.records)) {
        throw new Error('JONEPS test export rejected: HTTP '+response.status);
      }
      const exportedRecords = body.records.map((row) => {
        if (row.sourceKey !== 'joneps' || !isVerifiedJonepsNoticeUrl(row.externalId,row.sourceUrl)) {
          throw new Error('Test export contains a JONEPS notice with an unverified source URL.');
        }
        if (!['open','closed','cancelled'].includes(row.status)) {
          throw new Error('Test export contains an unsupported JONEPS status.');
        }
        const documents = (Array.isArray(row.documents)?row.documents:[]).filter((doc) =>
          isAllowedPublicDocumentUrl('joneps',doc.url)
        ).slice(0,30);
        return {...row,documents};
      });
      const openRecords = exportedRecords.filter((row) => row.status === 'open');
      const statusCounts = exportedRecords.reduce((counts,row) => {
        counts[row.status] = (counts[row.status] || 0) + 1;
        return counts;
      }, {});
      const ids = exportedRecords.map((row) => String(row.externalId || '').trim());
      const uniqueIds = new Set(ids);
      if (exportedRecords.length === 0 || exportedRecords.length > 10000 ||
          ids.some((id) => !id) || uniqueIds.size !== exportedRecords.length ||
          openRecords.length === 0) {
        throw new Error('JONEPS export safety check failed: expected a non-empty export of at most 10000 records, unique non-empty IDs, and at least one open notice; received '+
          exportedRecords.length+' total, '+uniqueIds.size+' unique, '+(statusCounts.open||0)+' open, '+
          (statusCounts.closed||0)+' closed, '+(statusCounts.cancelled||0)+' cancelled.');
      }
      // Every record has already passed source URL and status validation above.
      // Production receives only currently classified open notices; closed and
      // cancelled records remain in the isolated test dataset and are not published.
      records = openRecords;
    }

    if (records.length === 0) throw new Error('No eligible tender records were collected; refusing to report a successful empty run.');
    let added=0, updated=0, sent=0;
    for (let i=0;i<records.length;i+=10) {
      const response = await fetch(new URL('/api/ingest/tenders/batch',portalUrl),{
        method:'POST',
        headers:{'content-type':'application/json','authorization':'Bearer '+ingestToken},
        body:JSON.stringify({records:records.slice(i,i+10)})
      });
      const body = await response.json().catch(()=>({}));
      if (!response.ok || body.ok !== true) {
        throw new Error('MMC ingestion rejected batch '+(Math.floor(i/10)+1)+': HTTP '+response.status+' '+JSON.stringify(body).slice(0,500));
      }
      added += Number(body.added)||0;
      updated += Number(body.updated)||0;
      sent += Number(body.received)||0;
    }
    const sourceCounts = Object.fromEntries(sourceKeys.map((key) => [key, records.filter((row) => row.sourceKey === key).length]));
    console.log(JSON.stringify({
      collector:'complete', cycleOk:!!(cycle&&cycle.ok), cycleFailed:cycle&&cycle.failed||[],
      sourceCounts, localRecords:rows.length, eligibleRecords:records.length, sent, added, updated,
      filtered:rows.length-records.length
    }));
    if (cycle && cycle.failed && cycle.failed.length) process.exitCode=2;
  } finally {
    closeDB();
  }
}
if (require.main === module) {
  main().catch((err)=>{ console.error('[collector] failed:',err.message); process.exitCode=1; });
}
module.exports = { validateTargetUrl };
