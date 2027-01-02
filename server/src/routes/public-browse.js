'use strict';
// Read-only public browsing endpoints. Deliberately mounted before authenticated portal routers.
// Never return account, bidder, proposal, evaluation, financial-submission, or document-storage data.
const express = require('express');
const fs = require('fs');
const path = require('path');
const { getDB } = require('../db');
const router = express.Router();
const clean = (v, n=120) => String(v == null ? '' : v).trim().slice(0,n);
const { isAllowedPublicDocumentUrl, downloadPublicDocument, safeDocumentFilename, apcOneDriveFolderDownloadUrl } = require('../lib/public-tender-documents');
const { AppError } = require('../lib/errors');
const { getVerifiedJonepsNoticeUrl, isVerifiedJonepsNoticeUrl } = require('../lib/joneps-sync');
const TrialAccess = require('../lib/public-tender-download-access');
// Server-owned listing destinations make title navigation independent of
// whether the matching authority card is present in the browser DOM.
const OFFICIAL_LISTING_URLS = Object.freeze({
  joneps: 'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do',
  ungm: 'https://www.ungm.org/Public/Notice',
  aseza: 'https://www.aseza.jo/EN/Modules/Tenders',
  modee: 'https://modee.gov.jo/AR/Modules/AdvancedTenders',
  gtd: 'https://gtd.gov.jo/AR/Modules/TendersUnderOffering',
  mpwh: 'https://mpwh.gov.jo/AR/Modules/Tenders',
  nepco: 'https://www.nepco.com.jo/Tenders.aspx',
  jprc: 'https://www.jopetrol.com.jo/ar/modules/tenders',
  apc: 'https://arabpotash.com/EN/Modules/Tenders',
  ssc: 'https://www.ssc.gov.jo/إعلانات-وعطاءات/عطاءات/',
  ideco: 'https://www.ideco.com.jo/ideconewsite/Tenders/',
  mutah: 'https://www.mutah.edu.jo/Lists/Tenders/Tenders.aspx',
  moa: 'https://www.moa.gov.jo/ar/modules/tenders',
  yu: 'https://tendering.yu.edu.jo/tendering/',
  mol: 'https://www.mol.gov.jo/En/Modules/Tenders',
  moj: 'https://www.moj.gov.jo/AR/List/%D8%A7%D9%84%D8%A7%D8%B9%D9%84%D8%A7%D9%86%D8%A7%D8%AA',
  just: 'https://www.just.edu.jo/Units_and_offices/Units/IndependentUnits/CentralTendersDepartment/Pages/Tenders.aspx',
  adc: 'https://www.adc.jo/procurement-tenders?lang=en',
  mola: 'https://mola.gov.jo/AR/Modules/Tenders',
  jordan_bromine: 'https://www.jordanbromine.com/tenders/',
  unhcr_jo: 'https://www.unhcr.org/jo/get-involved/become-supplier',
  moh: 'https://www.moh.gov.jo/ar/modules/tenders',
  mol: 'https://www.mol.gov.jo/En/Modules/Tenders',
  jrms: 'https://jrms.jaf.mil.jo/Tendersar.aspx',
  yu: 'https://tendering.yu.edu.jo/tendering/',
  hu: 'https://hu.edu.jo/unitcenter/tender_anno.aspx?t=0',
  bau: 'https://www.bau.edu.jo/bauar/Units/Tenders/Tender_Main.aspx',
  moehrd: 'https://moehrd.gov.jo/ar/international-tenders-edit?page=1',
  moa: 'https://www.moa.gov.jo/ar/modules/tenders',
  dgmarket_jo: 'https://www.dgmarket.in/NoticeList?country=jo',
  jpmc: 'https://www.jpmc.com.jo/ar/tender',
  freetender_jo: 'https://freetender.net/',
  unicef_jo: 'https://www.unicef.org/jordan/supply-and-procurement',
  worldbank: 'https://www.worldbank.org/en/projects-operations/procurement',
  'egypt-worldbank': 'https://projects.worldbank.org/en/projects-operations/procurement',
  ted: 'https://ted.europa.eu/en/',
  austender: 'https://www.tenders.gov.au/',
  findatender: 'https://www.find-tender.service.gov.uk/Search',
  contractsfinder: 'https://www.contractsfinder.service.gov.uk/Search',
  pcs: 'https://www.publiccontractsscotland.gov.uk/search/Search_MainPage.aspx',
  sell2wales: 'https://www.sell2wales.gov.wales/Search/Search_MainPage.aspx',
  amman: 'https://gamtenders.gov.jo/adlocaltenders.aspx',
  dgmarket_sa: 'https://www.dgmarket.in/NoticeList?country=sa',
  dgmarket_ae: 'https://www.dgmarket.in/NoticeList?country=ae',
  dgmarket_kw: 'https://www.dgmarket.in/NoticeList?country=kw',
  dgmarket_bh: 'https://www.dgmarket.in/NoticeList?country=bh',
  dgmarket_qa: 'https://www.dgmarket.in/NoticeList?country=qa',
  dgmarket_om: 'https://www.dgmarket.in/NoticeList?country=om'
});
const ammanToday = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Amman'}).format(new Date());
const normalizePublicOpportunityUrl = (sourceKey, rawUrl) => {
  const value=String(rawUrl||'').trim();
  if(String(sourceKey||'').toLowerCase()!=='mutah'||!value)return value;
  try {
    const parsed=new URL(value);
    if(parsed.protocol==='https:'&&parsed.hostname.toLowerCase()==='mutah.edu.jo')parsed.hostname='www.mutah.edu.jo';
    return parsed.toString();
  } catch (_) { return value; }
};

router.get('/procurement/tenders', (req,res) => {
  const db=getDB();
  const q=clean(req.query.q,120);
  const rows=db.prepare(`
    SELECT id,name,name_en,reference,authority,closing,country,notes,notes_en,
           technical_weight,financial_weight,technical_threshold,procurement_status,created_at
    FROM tenders
    WHERE procurement_status='published'
      AND EXISTS (SELECT 1 FROM org_verifications ov WHERE ov.user_id=tenders.user_id AND ov.status='verified' AND (ov.expires_at IS NULL OR ov.expires_at>unixepoch()))
      AND (closing IS NULL OR closing='' OR substr(closing,1,10)>=?)
      AND (?='' OR name LIKE ? OR name_en LIKE ? OR reference LIKE ? OR authority LIKE ?)
    ORDER BY CASE WHEN closing IS NULL OR closing='' THEN 1 ELSE 0 END, closing ASC, created_at DESC
    LIMIT 200
  `).all(ammanToday(),q,'%'+q+'%','%'+q+'%','%'+q+'%','%'+q+'%');
  const ids=rows.map(x=>x.id);
  const reqs=new Map();
  if(ids.length){
    const placeholders=ids.map(()=>'?').join(',');
    for(const r of db.prepare(`SELECT id,tender_id,title,title_en,description,description_en,weight,mandatory,sort_order FROM tender_requirements WHERE tender_id IN (${placeholders}) ORDER BY sort_order`).all(...ids)){
      if(!reqs.has(r.tender_id)) reqs.set(r.tender_id,[]);
      reqs.get(r.tender_id).push({id:r.id,title:r.title,titleEn:r.title_en||null,description:r.description||null,descriptionEn:r.description_en||null,weight:r.weight,mandatory:!!r.mandatory});
    }
  }
  res.setHeader('Cache-Control','public, max-age=60');
  res.json({tenders:rows.map(t=>({
    id:t.id,name:t.name,nameEn:t.name_en||null,reference:t.reference,authority:t.authority||null,
    closing:t.closing||null,country:t.country||'JO',notes:t.notes||null,notesEn:t.notes_en||null,
    technicalWeight:t.technical_weight,financialWeight:t.financial_weight,
    technicalThreshold:t.technical_threshold,requirements:reqs.get(t.id)||[],
    expired:false,publicView:true
  })),count:rows.length});
});


router.get('/procurement/tenders/:id', (req,res) => {
  const db=getDB();
  const t=db.prepare(`
    SELECT id,name,name_en,reference,authority,closing,country,notes,notes_en,
           technical_weight,financial_weight,technical_threshold
    FROM tenders
    WHERE id=? AND procurement_status='published'
      AND EXISTS (SELECT 1 FROM org_verifications ov WHERE ov.user_id=tenders.user_id AND ov.status='verified' AND (ov.expires_at IS NULL OR ov.expires_at>unixepoch()))
      AND (closing IS NULL OR closing='' OR substr(closing,1,10)>=?)
  `).get(req.params.id,ammanToday());
  if(!t) return res.status(404).json({error:{code:'NOT_FOUND',message:'العطاء غير متاح للعرض العام.'}});
  const requirements=db.prepare(`
    SELECT id,title,title_en,description,description_en,weight,mandatory,sort_order
    FROM tender_requirements WHERE tender_id=? ORDER BY sort_order
  `).all(t.id);
  res.setHeader('Cache-Control','public, max-age=60');
  res.json({tender:{
    id:t.id,name:t.name,nameEn:t.name_en||null,reference:t.reference,
    authority:t.authority||null,closing:t.closing||null,country:t.country||'JO',
    notes:t.notes||null,notesEn:t.notes_en||null,
    technicalWeight:t.technical_weight,financialWeight:t.financial_weight,
    technicalThreshold:t.technical_threshold,
    requirements:requirements.map(x=>({id:x.id,title:x.title,titleEn:x.title_en||null,
      description:x.description||null,descriptionEn:x.description_en||null,
      weight:x.weight,mandatory:!!x.mandatory}))
  }});
});

router.get('/contractor/opportunities/diagnostics', async (req,res) => {
  // Safe, read-only preview diagnostics. Never expose credentials or tender contents.
  res.setHeader('Cache-Control','no-store, no-cache, must-revalidate');
  const result={environment:'preview-only',upstream:'not_checked',baseApiCount:null,jonepsFeed:'not_checked',jonepsFeedCount:0,combinedCount:null};
  const configured=String(process.env.MMC_TENDER_DIRECTORY_UPSTREAM||'').trim();
  let upstream;
  try { upstream=new URL(configured); } catch (_) {
    result.upstream='not_configured';
    return res.status(200).json(result);
  }
  if(upstream.protocol!=='https:'||upstream.hostname!=='mmc-portal-1.onrender.com') {
    result.upstream='not_allowed';
    return res.status(200).json(result);
  }
  try {
    const target=new URL('/api/public/contractor/opportunities',upstream.origin);
    const response=await fetch(target,{headers:{accept:'application/json'},signal:AbortSignal.timeout(15000)});
    if(!response.ok) result.upstream='http_'+response.status;
    else {
      const payload=await response.json();
      if(!Array.isArray(payload.opportunities)) result.upstream='invalid_response';
      else {
        result.upstream='ok';
        result.baseApiCount=payload.opportunities.length;
        result.combinedCount=result.baseApiCount;
      }
    }
  } catch (_) { result.upstream='unavailable'; }
  if(String(process.env.PREVIEW_SAFE_MODE||'').toLowerCase()!=='true') result.jonepsFeed='safe_mode_off';
  else if(!process.env.PREVIEW_INGEST_TOKEN) result.jonepsFeed='preview_token_missing';
  else {
    try {
      const response=await fetch('https://mmc-apify-joneps-test.onrender.com/tools/apify-joneps/preview-feed',{
        headers:{accept:'application/json',authorization:'Bearer '+process.env.PREVIEW_INGEST_TOKEN},
        signal:AbortSignal.timeout(20000)
      });
      const feed=await response.json().catch(()=>({}));
      if(!response.ok) result.jonepsFeed='http_'+response.status;
      else if(feed.ok!==true||feed.environment!=='test-only'||!Array.isArray(feed.records)) result.jonepsFeed='invalid_feed';
      else {
        const records=feed.records.filter(r=>r&&String(r.external_id||'').trim()&&String(r.title||'').trim());
        result.jonepsFeed='ok';
        result.jonepsFeedCount=records.length;
        if(result.combinedCount!==null) result.combinedCount=result.baseApiCount+records.length;
      }
    } catch (_) { result.jonepsFeed='unavailable'; }
  }
  return res.json(result);
});

router.get('/contractor/opportunities', async (req,res) => {
  // Preview reads the stable public production directory, never its ephemeral local SQLite.
  // The only preview-specific addition is the authenticated, read-only Apify test feed.
  const configured=String(process.env.MMC_TENDER_DIRECTORY_UPSTREAM||'').trim();
  let upstream;
  try { upstream=new URL(configured); } catch (_) {
    return res.status(503).json({error:{code:'UPSTREAM_NOT_CONFIGURED',message:'مصدر دليل العطاءات غير مربوط في هذه المعاينة.'}});
  }
  if(upstream.protocol!=='https:'||upstream.hostname!=='mmc-portal-1.onrender.com') {
    return res.status(503).json({error:{code:'UPSTREAM_NOT_ALLOWED'}});
  }
  const q=clean(req.query.q,120),country=clean(req.query.country,3).toUpperCase();
  const source=clean(req.query.source,80),sector=clean(req.query.sector,80);
  const requestedStatus=clean(req.query.status,20).toLowerCase();
  const statusFilter=['open','closed','cancelled','undated'].includes(requestedStatus)?requestedStatus:'all';
  const target=new URL('/api/public/contractor/opportunities',upstream.origin);
  for(const key of ['q','country','source','status']) {
    const value=clean(req.query[key],key==='q'?120:80);
    if(value)target.searchParams.set(key,value);
  }
  try {
    const upstreamResponse=await fetch(target,{headers:{accept:'application/json'},signal:AbortSignal.timeout(15000)});
    if(!upstreamResponse.ok)return res.status(upstreamResponse.status).json(await upstreamResponse.json().catch(()=>({error:{code:'UPSTREAM_ERROR'}})));
    const payload=await upstreamResponse.json();
    if(!Array.isArray(payload.opportunities))return res.status(502).json({error:{code:'UPSTREAM_INVALID_RESPONSE'}});
    let opportunities=payload.opportunities.slice();
    let previewRecords=[];
    let previewFeedLoaded=false;
    if(String(process.env.PREVIEW_SAFE_MODE||'').toLowerCase()==='true'&&process.env.PREVIEW_INGEST_TOKEN&&(!source||source==='joneps')) {
      try {
        const feedResponse=await fetch('https://mmc-apify-joneps-test.onrender.com/tools/apify-joneps/preview-feed',{
          headers:{accept:'application/json',authorization:'Bearer '+process.env.PREVIEW_INGEST_TOKEN},
          signal:AbortSignal.timeout(20000)
        });
        const feed=await feedResponse.json().catch(()=>({}));
        if(!feedResponse.ok||feed.ok!==true||feed.environment!=='test-only'||!Array.isArray(feed.records))throw new Error('feed rejected HTTP '+feedResponse.status);
        previewFeedLoaded=true;
        const today=ammanToday();
        previewRecords=feed.records.filter(r=>r&&String(r.external_id||'').trim()&&String(r.title||'').trim()).filter(r=>{
          const close=String(r.closing_at||'').slice(0,10);
          const status=r.status==='cancelled'?'cancelled':(!close?'undated':(r.status==='closed'||close<today?'closed':'open'));
          if(country&&String(r.country||'').toUpperCase()!==country)return false;
          if(sector&&String(r.sector||'')!==sector)return false;
          if(q&&![r.title,r.authority,r.tender_number,r.summary].some(v=>String(v||'').toLowerCase().includes(q.toLowerCase())))return false;
          if(statusFilter!=='all'&&status!==statusFilter)return false;
          return true;
        });
        // Replace the production JONEPS slice only after the test feed was verified.
        opportunities=opportunities.filter(row=>row.sourceKey!=='joneps');
        const mapped=previewRecords.map(r=>({
          id:'preview-joneps-'+String(r.external_id||'').replace(/[^a-zA-Z0-9_-]/g,'-'),
          title:r.title,authority:r.authority||null,country:r.country||'JO',sector:r.sector||null,
          tenderNumber:r.tender_number||r.external_id||null,summary:r.summary||null,
          publishedAt:r.published_at||null,closingAt:r.closing_at||null,sourceUrl:r.source_url||null,applicationUrl:r.application_url||null,
          status:r.status==='cancelled'?'cancelled':(!r.closing_at?'undated':(r.status==='closed'||String(r.closing_at).slice(0,10)<today?'closed':'open')),
          language:r.language||'ar',sourceKey:'joneps',importedAt:r.updated_at||r.created_at||null
        }));
        opportunities=opportunities.concat(mapped);
      } catch(error) {
        console.error('[preview-joneps-feed] unavailable:',error.message);
      }
    }
    opportunities.sort((a,b)=>{
      const ao=a.status==='open'?0:1,bo=b.status==='open'?0:1;
      if(ao!==bo)return ao-bo;
      return String(a.closingAt||'9999-12-31').localeCompare(String(b.closingAt||'9999-12-31'));
    });
    payload.opportunities=opportunities;
    payload.count=opportunities.length;
    payload.facets=payload.facets||{countries:{},sources:{}};
    payload.facets.sources=payload.facets.sources||{};
    payload.facets.countries=payload.facets.countries||{};
    payload.statusCountsBySource=payload.statusCountsBySource||{};
    if(previewFeedLoaded) {
      const counts={open:0,closed:0,cancelled:0,undated:0};
      for(const r of previewRecords) {
        const close=String(r.closing_at||'').slice(0,10);
        const status=r.status==='cancelled'?'cancelled':(!close?'undated':(r.status==='closed'||close<ammanToday()?'closed':'open'));
        counts[status]++;
      }
      payload.facets.sources.joneps=previewRecords.length;
      payload.statusCountsBySource.joneps={total:previewRecords.length,...counts};
      payload.sourceHealth=Array.isArray(payload.sourceHealth)?payload.sourceHealth.filter(x=>x.sourceKey!=='joneps'):[];
      payload.sourceHealth.push({sourceKey:'joneps',status:'success',received:previewRecords.length,added:previewRecords.length,updated:0,error:null});
    }
    res.setHeader('Cache-Control','no-store, no-cache, must-revalidate');
    res.setHeader('X-MMC-Data-Source',previewFeedLoaded?'production-public-read-only+isolated-apify-test':'production-public-read-only');
    return res.json(payload);
  } catch(error) {
    console.error('[preview-tender-upstream] unavailable:',error.message);
    return res.status(502).json({error:{code:'UPSTREAM_UNAVAILABLE',message:'تعذر جلب عطاءات دليل الإنتاج حالياً.'}});
  }
});;

// Read-only consultant-directory bridge for isolated preview deployments.
// It proxies only the public sanitized listing; it never writes to the production DB.
router.get('/consultant-opportunities', async (req,res) => {
  const configured = String(process.env.MMC_TENDER_DIRECTORY_UPSTREAM || '').trim();
  let upstream;
  try { upstream = new URL(configured); } catch (_) {
    return res.status(503).json({error:{code:'UPSTREAM_NOT_CONFIGURED',message:'مصدر دليل العطاءات غير مربوط في هذه المعاينة.'}});
  }
  if (upstream.protocol !== 'https:' || upstream.hostname !== 'mmc-portal-1.onrender.com') {
    return res.status(503).json({error:{code:'UPSTREAM_NOT_ALLOWED',message:'مصدر دليل العطاءات غير مسموح.'}});
  }
  const q=clean(req.query.q,120), country=clean(req.query.country,3).toUpperCase();
  const source=clean(req.query.source,80), requestedStatus=clean(req.query.status,20).toLowerCase();
  const statusFilter=['open','closed','cancelled','undated'].includes(requestedStatus)?requestedStatus:'all';
  const target = new URL('/api/public/contractor/opportunities', upstream.origin);
  for (const key of ['q','country','source','status']) {
    const value = clean(req.query[key], key === 'q' ? 120 : 80);
    if (value) target.searchParams.set(key, value);
  }
  try {
    const upstreamResponse = await fetch(target, {
      method:'GET', headers:{accept:'application/json'}, signal:AbortSignal.timeout(12000)
    });
    if(!upstreamResponse.ok) return res.status(upstreamResponse.status).json(await upstreamResponse.json().catch(()=>({error:{code:'UPSTREAM_ERROR'}})));
    const payload = await upstreamResponse.json();
    if(!Array.isArray(payload.opportunities)) return res.status(502).json({error:{code:'UPSTREAM_INVALID_RESPONSE'}});
    // Keep the production directory read-only, but replace its JONEPS slice with
    // the explicitly imported preview snapshot so both datasets appear together.
    const db=getDB(), today=ammanToday(), clauses=["source_key='joneps'"], values=[];
    if(country){clauses.push('country=?');values.push(country);}
    if(q){clauses.push('(title LIKE ? OR authority LIKE ? OR tender_number LIKE ? OR summary LIKE ?)');const like='%'+q+'%';values.push(like,like,like,like);}
    if(statusFilter==='open'){clauses.push("status='open' AND closing_at IS NOT NULL AND substr(closing_at,1,10)>=?");values.push(today);}
    if(statusFilter==='closed'){clauses.push("((status='closed' AND closing_at IS NOT NULL AND closing_at!='') OR (status='open' AND closing_at IS NOT NULL AND substr(closing_at,1,10)<?))");values.push(today);}
    if(statusFilter==='cancelled')clauses.push("status='cancelled'");
    if(statusFilter==='undated')clauses.push("(closing_at IS NULL OR closing_at='') AND status!='cancelled'");
    const localRows=db.prepare(`SELECT id,title,authority,country,sector,tender_number,summary,published_at,closing_at,status,language,source_key,imported_at
      FROM tender_opportunities WHERE ${clauses.join(' AND ')}
      ORDER BY CASE WHEN status='open' THEN 0 ELSE 1 END,COALESCE(closing_at,'9999-12-31') ASC,imported_at DESC LIMIT 2000`).all(...values);
    const joneps=localRows.map(r=>({
      id:r.id,title:r.title,authority:r.authority,country:r.country,sector:r.sector,
      tenderNumber:r.tender_number,summary:r.summary,publishedAt:r.published_at,
      closingAt:r.closing_at,sourceUrl:null,applicationUrl:null,
      status:r.status==='cancelled'?'cancelled':(!r.closing_at?'undated':(r.status==='closed'||String(r.closing_at).slice(0,10)<today?'closed':r.status)),
      language:r.language,sourceKey:'joneps',importedAt:r.imported_at
    }));
    let opportunities=payload.opportunities.filter(row=>row.sourceKey!=='joneps');
    if(!source||source==='joneps') opportunities=opportunities.concat(joneps);
    opportunities.sort((a,b)=>{
      const ao=a.status==='open'?0:1,bo=b.status==='open'?0:1;if(ao!==bo)return ao-bo;
      return String(a.closingAt||'9999-12-31').localeCompare(String(b.closingAt||'9999-12-31'));
    });
    const allLocal=db.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN status='open' AND closing_at IS NOT NULL AND substr(closing_at,1,10)>=? THEN 1 ELSE 0 END) AS open,SUM(CASE WHEN (status='closed' AND closing_at IS NOT NULL AND closing_at!='') OR (status='open' AND closing_at IS NOT NULL AND substr(closing_at,1,10)<?) THEN 1 ELSE 0 END) AS closed,SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) AS cancelled,SUM(CASE WHEN (closing_at IS NULL OR closing_at='') AND status!='cancelled' THEN 1 ELSE 0 END) AS undated,MAX(imported_at) AS latest FROM tender_opportunities WHERE source_key='joneps'").get(today,today);
    payload.opportunities=opportunities;
    payload.count=opportunities.length;
    payload.facets=payload.facets||{countries:{},sources:{}};
    payload.facets.sources=payload.facets.sources||{};
    if(Number(allLocal.total)>0)payload.facets.sources.joneps=Number(allLocal.total);
    payload.facets.countries=payload.facets.countries||{};
    if(Number(allLocal.total)>0)payload.facets.countries.JO=Number(payload.facets.countries.JO||0);
    payload.statusCountsBySource=payload.statusCountsBySource||{};
    if(Number(allLocal.total)>0)payload.statusCountsBySource.joneps={total:Number(allLocal.total)||0,open:Number(allLocal.open)||0,closed:Number(allLocal.closed)||0,cancelled:Number(allLocal.cancelled)||0,undated:Number(allLocal.undated)||0};
    payload.sourceHealth=Array.isArray(payload.sourceHealth)?payload.sourceHealth.filter(x=>x.sourceKey!=='joneps'):[];
    if(Number(allLocal.total)>0)payload.sourceHealth.push({sourceKey:'joneps',status:'success',lastAttemptAt:allLocal.latest||null,finishedAt:allLocal.latest||null,received:Number(allLocal.total),added:Number(allLocal.total),updated:0,error:null});
    res.setHeader('Cache-Control','no-store, no-cache, must-revalidate');
    res.setHeader('X-MMC-Data-Source','production-public-read-only+preview-joneps');
    return res.json(payload);
  } catch (error) {
    return res.status(502).json({error:{code:'UPSTREAM_UNAVAILABLE',message:'تعذر جلب عطاءات دليل الإنتاج حالياً.'}});
  }
});

router.get('/consultant-opportunities/:id', async (req,res) => {
  const configured = String(process.env.MMC_TENDER_DIRECTORY_UPSTREAM || '').trim();
  let upstream;
  try { upstream = new URL(configured); } catch (_) { return res.status(503).json({error:{code:'UPSTREAM_NOT_CONFIGURED'}}); }
  if (upstream.protocol !== 'https:' || upstream.hostname !== 'mmc-portal-1.onrender.com') return res.status(503).json({error:{code:'UPSTREAM_NOT_ALLOWED'}});
  try {
    const target = new URL('/api/public/contractor/opportunities/'+encodeURIComponent(clean(req.params.id,180)), upstream.origin);
    const upstreamResponse = await fetch(target,{headers:{accept:'application/json'},signal:AbortSignal.timeout(12000)});
    const payload = await upstreamResponse.json();
    res.setHeader('Cache-Control','no-store, no-cache, must-revalidate');
    res.setHeader('X-MMC-Data-Source','production-public-read-only');
    return res.status(upstreamResponse.status).json(payload);
  } catch (_) { return res.status(502).json({error:{code:'UPSTREAM_UNAVAILABLE',message:'تعذر تحميل تفاصيل العطاء من دليل الإنتاج.'}}); }
});


// Read-only full Tender Directory bridge for isolated preview deployments.
// Unlike the consultant bridge below, this preserves every source and never applies
// the consultant-only classification filter. Production remains authoritative.
const tenderDirectoryUpstream = () => {
  const configured = String(process.env.MMC_TENDER_DIRECTORY_UPSTREAM || '').trim();
  let upstream;
  try { upstream = new URL(configured); } catch (_) { return null; }
  if (upstream.protocol !== 'https:' || upstream.hostname !== 'mmc-portal-1.onrender.com') return null;
  return upstream;
};
router.get('/tender-directory-opportunities', async (req,res) => {
  const upstream=tenderDirectoryUpstream();
  if(!upstream) return res.status(503).json({error:{code:'UPSTREAM_NOT_CONFIGURED'}});
  const target=new URL('/api/public/contractor/opportunities',upstream.origin);
  const q=clean(req.query.q,120), country=clean(req.query.country,3).toUpperCase();
  const source=clean(req.query.source,80), st=clean(req.query.status,20).toLowerCase();
  const statusFilter=['open','closed','cancelled','undated'].includes(st)?st:'all';
  for(const key of ['q','country','source','status']) {
    const value=clean(req.query[key],key==='q'?120:80);
    if(value) target.searchParams.set(key,value);
  }
  try {
    const response=await fetch(target,{headers:{accept:'application/json'},signal:AbortSignal.timeout(12000)});
    const payload=await response.json();
    if(!response.ok) return res.status(response.status).json(payload);
    if(!Array.isArray(payload.opportunities)) return res.status(502).json({error:{code:'UPSTREAM_INVALID_RESPONSE'}});
    // Preview reads the durable isolated JONEPS test dataset over an authenticated,
    // read-only bridge. It never writes to the production opportunity database.
    const feedUrl=new URL('/tools/apify-joneps/preview-feed','https://mmc-apify-joneps-test.onrender.com');
    const bridgeToken=String(process.env.PREVIEW_INGEST_TOKEN||'');
    if(!bridgeToken) return res.status(503).json({error:{code:'PREVIEW_JONEPS_BRIDGE_NOT_CONFIGURED'}});
    const feedResponse=await fetch(feedUrl,{headers:{accept:'application/json',authorization:'Bearer '+bridgeToken},signal:AbortSignal.timeout(20000)});
    const feed=await feedResponse.json().catch(()=>({}));
    if(!feedResponse.ok||feed.ok!==true||feed.environment!=='test-only'||!Array.isArray(feed.records)) {
      return res.status(502).json({error:{code:'PREVIEW_JONEPS_BRIDGE_UNAVAILABLE'}});
    }
    const today=ammanToday();
    const jonepsRows=feed.records.filter(r=>r&&String(r.external_id||'').trim()&&String(r.title||'').trim());
    const filtered=jonepsRows.filter(r=>{
      if(country&&String(r.country||'').toUpperCase()!==country)return false;
      if(q&&![r.title,r.authority,r.tender_number,r.summary].some(v=>String(v||'').toLowerCase().includes(q.toLowerCase())))return false;
      const closing=String(r.closing_at||'').slice(0,10);
      const effectiveStatus=r.status==='cancelled'?'cancelled':(!closing?'undated':(r.status==='closed'||closing<today?'closed':'open'));
      if(statusFilter!=='all'&&effectiveStatus!==statusFilter)return false;
      return true;
    });
    const extra=filtered.map(r=>({
      id:'preview-joneps-'+String(r.external_id||'').replace(/[^a-zA-Z0-9_-]/g,'-'),
      title:r.title,authority:r.authority||null,country:r.country||'JO',sector:r.sector||null,
      tenderNumber:r.tender_number||r.external_id||null,summary:r.summary||null,
      publishedAt:r.published_at||null,closingAt:r.closing_at||null,
      sourceUrl:r.source_url||null,applicationUrl:r.application_url||null,
      status:r.status==='cancelled'?'cancelled':(!r.closing_at?'undated':(r.status==='closed'||String(r.closing_at).slice(0,10)<today?'closed':r.status)),
      language:r.language||'ar',sourceKey:'joneps',importedAt:r.updated_at||r.created_at||null,
      previewLocal:true,documentCount:Number(r.document_count)||0
    }));

    // Include the isolated Apify snapshot in this preview response.
    // The upstream production dataset remains read-only and is never modified.
    payload.opportunities=payload.opportunities.concat(extra);
    payload.opportunities.sort((x,y)=>(x.status==='open'?0:1)-(y.status==='open'?0:1)||String(x.closingAt||'9999-12-31').localeCompare(String(y.closingAt||'9999-12-31')));
    payload.count=payload.opportunities.length;
    payload.facets=payload.facets||{countries:{},sources:{}};
    payload.facets.sources=payload.facets.sources||{};
    payload.facets.countries=payload.facets.countries||{};
    payload.statusCountsBySource=payload.statusCountsBySource||{};
    if(extra.length) {
      payload.facets.sources.joneps=Number(payload.facets.sources.joneps||0)+extra.length;
      payload.facets.countries.JO=Number(payload.facets.countries.JO||0)+extra.length;
      const p=payload.statusCountsBySource.joneps||{};
      const counts={open:0,closed:0,cancelled:0,undated:0};
      for(const row of extra)counts[row.status]=(counts[row.status]||0)+1;
      payload.statusCountsBySource.joneps={
        total:Number(p.total||0)+extra.length,
        open:Number(p.open||0)+counts.open,
        closed:Number(p.closed||0)+counts.closed,
        cancelled:Number(p.cancelled||0)+counts.cancelled,
        undated:Number(p.undated||0)+counts.undated
      };
    }
    res.setHeader('Cache-Control','no-store, no-cache, must-revalidate');
    res.setHeader('X-MMC-Data-Source','production-read-only-plus-bundled-preview-joneps');
    return res.json(payload);
  } catch (error) {
    console.error('[preview-joneps-bridge] failed:',error.message);
    return res.status(502).json({error:{code:'UPSTREAM_UNAVAILABLE'}});
  }
});
router.get('/tender-directory-opportunities/:id', async (req,res) => {
  const upstream=tenderDirectoryUpstream();
  if(!upstream) return res.status(503).json({error:{code:'UPSTREAM_NOT_CONFIGURED'}});
  try {
    const target=new URL('/api/public/contractor/opportunities/'+encodeURIComponent(clean(req.params.id,180)),upstream.origin);
    const headers={accept:'application/json'};
    if(req.get('cookie')) headers.cookie=req.get('cookie');
    if(req.get('authorization')) headers.authorization=req.get('authorization');
    const response=await fetch(target,{headers,signal:AbortSignal.timeout(12000)});
    const payload=await response.json();
    res.setHeader('Cache-Control','no-store, no-cache, must-revalidate');
    res.setHeader('X-MMC-Data-Source','production-public-read-only');
    return res.status(response.status).json(payload);
  } catch (_) {
    return res.status(502).json({error:{code:'UPSTREAM_UNAVAILABLE',message:'تعذر تحميل تفاصيل العطاء من دليل الإنتاج.'}});
  }
});
router.get('/tender-directory-opportunities/:id/official-source', async (req,res) => {
  const upstream=tenderDirectoryUpstream();
  if(!upstream) return res.status(503).json({error:{code:'UPSTREAM_NOT_CONFIGURED'}});
  try {
    const id=encodeURIComponent(clean(req.params.id,180));
    const headers={accept:'application/json'};
    if(req.get('cookie')) headers.cookie=req.get('cookie');
    if(req.get('authorization')) headers.authorization=req.get('authorization');
    const detailTarget=new URL('/api/public/contractor/opportunities/'+id,upstream.origin);
    const detailResponse=await fetch(detailTarget,{headers,signal:AbortSignal.timeout(12000)});
    const detailPayload=await detailResponse.json();
    if(!detailResponse.ok) return res.status(detailResponse.status).json(detailPayload);
    const target=new URL('/api/public/contractor/opportunities/'+id+'/official-source',upstream.origin);
    for(const key of ['redirect','fallbackUrl','listing']) {
      const value=clean(req.query[key],key==='fallbackUrl'?1200:8);
      if(value) target.searchParams.set(key,value);
    }
    const response=await fetch(target,{headers:{...headers,accept:req.get('accept')||'application/json'},redirect:'manual',signal:AbortSignal.timeout(12000)});
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-MMC-Data-Source','production-public-read-only');
    const location=response.headers.get('location');
    if(location) res.setHeader('Location',location);
    const contentType=response.headers.get('content-type');
    if(contentType) res.setHeader('Content-Type',contentType);
    const body=await response.arrayBuffer();
    return res.status(response.status).send(Buffer.from(body));
  } catch (_) {
    return res.status(502).json({error:{code:'UPSTREAM_UNAVAILABLE',message:'تعذر فتح المصدر الرسمي من دليل الإنتاج.'}});
  }
});

// Consultant bridge for the paid official-source navigation. Keep the
// production handler authoritative for subscription checks and URL validation.
router.get('/consultant-opportunities/:id/official-source', async (req,res) => {
  const configured = String(process.env.MMC_TENDER_DIRECTORY_UPSTREAM || '').trim();
  let upstream;
  try { upstream = new URL(configured); } catch (_) {
    return res.status(503).json({error:{code:'UPSTREAM_NOT_CONFIGURED',message:'مصدر دليل العطاءات غير مربوط في هذه المعاينة.'}});
  }
  if (upstream.protocol !== 'https:' || upstream.hostname !== 'mmc-portal-1.onrender.com') {
    return res.status(503).json({error:{code:'UPSTREAM_NOT_ALLOWED',message:'مصدر دليل العطاءات غير مسموح.'}});
  }
  try {
    const id=encodeURIComponent(clean(req.params.id,180));
    const target=new URL('/api/public/contractor/opportunities/'+id+'/official-source',upstream.origin);
    for (const key of ['redirect','fallbackUrl','listing']) {
      const value=clean(req.query[key], key==='fallbackUrl'?1200:8);
      if(value) target.searchParams.set(key,value);
    }
    const headers={accept:req.get('accept')||'application/json'};
    // Forward only the credentials needed for the upstream's existing
    // entitlement middleware; never synthesize or bypass subscription access.
    if(req.get('cookie')) headers.cookie=req.get('cookie');
    if(req.get('authorization')) headers.authorization=req.get('authorization');
    const upstreamResponse=await fetch(target,{method:'GET',headers,redirect:'manual',signal:AbortSignal.timeout(12000)});
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-MMC-Data-Source','production-public-read-only');
    const location=upstreamResponse.headers.get('location');
    if(location) res.setHeader('Location',location);
    const contentType=upstreamResponse.headers.get('content-type');
    if(contentType) res.setHeader('Content-Type',contentType);
    const body=await upstreamResponse.arrayBuffer();
    return res.status(upstreamResponse.status).send(Buffer.from(body));
  } catch (_) {
    return res.status(502).json({error:{code:'UPSTREAM_UNAVAILABLE',message:'تعذر فتح المصدر الرسمي من دليل الإنتاج حالياً.'}});
  }
});

router.get('/consulting/requests', (req,res) => {
  const db=getDB(), now=Math.floor(Date.now()/1000);
  const q=clean(req.query.q,120), discipline=clean(req.query.discipline,100), country=clean(req.query.country,2).toUpperCase();
  const rows=db.prepare(`
    SELECT csr.id,csr.reference,csr.title,csr.discipline,csr.country,csr.location,csr.description,csr.scope_json,csr.currency,
           csr.budget_min,csr.budget_max,csr.closing_at,csr.created_at
    FROM consulting_service_requests csr
    INNER JOIN consulting_requester_entities cre ON cre.id=csr.requester_entity_id AND cre.verification_status='verified'
    WHERE csr.status='open' AND (csr.closing_at IS NULL OR csr.closing_at>?)
      AND (?='' OR csr.title LIKE ? OR csr.reference LIKE ? OR csr.description LIKE ? OR csr.discipline LIKE ?)
      AND (?='' OR csr.discipline=?) AND (?='' OR csr.country=?)
    ORDER BY csr.created_at DESC LIMIT 200
  `).all(now,q,'%'+q+'%','%'+q+'%','%'+q+'%','%'+q+'%',discipline,discipline,country,country);
  res.setHeader('Cache-Control','public, max-age=60');
  res.json({requests:rows.map(r=>({
    id:r.id,reference:r.reference,title:r.title,discipline:r.discipline,country:r.country,
    location:r.location,description:r.description,scope:(()=>{try{return JSON.parse(r.scope_json||'[]')}catch(_){return []}})(),
    currency:r.currency,budget_min:r.budget_min,budget_max:r.budget_max,
    closing_at:r.closing_at,created_at:r.created_at,publicView:true
  })),count:rows.length});
});


router.get('/consulting/firm-tenders', (req,res) => {
  const db=getDB(), now=Math.floor(Date.now()/1000);
  const q=clean(req.query.q,120);
  const rows=db.prepare(`
    SELECT t.id,t.reference,t.title,t.discipline,t.country,t.location,t.description,
           t.scope_json,t.currency,t.budget_min,t.budget_max,t.closing_at,t.created_at,
           f.legal_name AS publisher_name
    FROM consulting_firm_tenders t
    INNER JOIN consulting_firms f ON f.id=t.firm_id AND f.verification_status='verified'
    WHERE t.status='open' AND (t.closing_at IS NULL OR t.closing_at>?)
      AND (?='' OR t.title LIKE ? OR t.reference LIKE ? OR t.description LIKE ? OR t.discipline LIKE ?)
    ORDER BY t.created_at DESC LIMIT 200
  `).all(now,q,'%'+q+'%','%'+q+'%','%'+q+'%','%'+q+'%');
  res.setHeader('Cache-Control','public, max-age=60');
  res.json({tenders:rows.map(t=>({id:t.id,reference:t.reference,title:t.title,discipline:t.discipline,
    country:t.country,location:t.location,description:t.description,
    scope:(()=>{try{return JSON.parse(t.scope_json||'[]')}catch(_){return []}})(),
    currency:t.currency,budgetMin:t.budget_min,budgetMax:t.budget_max,
    closingAt:t.closing_at,createdAt:t.created_at,publisherName:t.publisher_name
  })),count:rows.length});
});


router.get('/contractor/directory-access', (req,res) => {
  if (!TrialAccess.hasDirectoryAccess(req)) return TrialAccess.directorySubscriptionRequiredResponse(res);
  res.setHeader('Cache-Control','no-store');
  return res.status(204).end();
});

router.get('/contractor/opportunities/:id', (req,res) => {
  // Public summaries remain readable. Official notice and document links
  // are returned only to admins and active Tender Directory subscribers.
  const directoryAccess = TrialAccess.hasDirectoryAccess(req);
  const db=getDB();
  const row=db.prepare("SELECT * FROM tender_opportunities WHERE id=?").get(req.params.id);
  if(!row) return res.status(404).json({error:{code:'NOT_FOUND',message:'العطاء غير موجود أو غير منشور.'}});
  let details={};
  try { details=row.details_json?JSON.parse(row.details_json):{}; } catch (_) { details={}; }
  // Backfill legacy public attachment metadata for every supported source.
  // Older imports may have kept document URLs in details_json before the
  // normalized public-document table was populated. Only same-source,
  // HTTPS allowlisted URLs are promoted to downloadable MMC documents.
  if (details && typeof details === 'object') {
    const legacyCandidates = [
      ...(Array.isArray(details.officialLinks) ? details.officialLinks : []),
      ...(Array.isArray(details.documents) ? details.documents : []),
      ...(Array.isArray(details.attachments) ? details.attachments : []),
      ...(Array.isArray(details.publicDocuments) ? details.publicDocuments : [])
    ];
    const sourceKey = String(row.source_key || '').toLowerCase();
    // TED notice PDFs have a deterministic official URL even when older
    // imported rows did not persist the API's generated officialLinks array.
    // Restore the public notice copy only; this does not expose paid/restricted
    // procurement-document URLs from the buyer's separate document portal.
    if (sourceKey === 'ted' && legacyCandidates.length === 0) {
      const publicationNumber = clean(details.publicationNumber || row.tender_number || row.external_id,100);
      const languageCandidate = String(details.officialLanguage || row.language || 'en').toLowerCase();
      const language = /^[a-z]{2}$/.test(languageCandidate) ? languageCandidate : 'en';
      if (publicationNumber && !db.prepare('SELECT 1 FROM tender_opportunity_public_documents WHERE opportunity_id=? LIMIT 1').get(row.id)) {
        legacyCandidates.push({
          title:'Official TED notice PDF',
          url:'https://ted.europa.eu/'+language+'/notice/'+encodeURIComponent(publicationNumber)+'/pdf'
        });
      }
    }
    if (legacyCandidates.length) {
      const insertLegacyDoc=db.prepare(`INSERT INTO tender_opportunity_public_documents
        (id,opportunity_id,label,document_url,availability)
        VALUES (@id,@opportunityId,@label,@url,'public-source-link')
        ON CONFLICT(opportunity_id,document_url) DO NOTHING`);
      for (const item of legacyCandidates) {
        const url = typeof item === 'string' ? item :
          (typeof item?.url === 'string' ? item.url :
          (typeof item?.href === 'string' ? item.href :
          (typeof item?.documentUrl === 'string' ? item.documentUrl :
          (typeof item?.downloadUrl === 'string' ? item.downloadUrl : ''))));
        if (!isAllowedPublicDocumentUrl(row.source_key,url)) continue;
        const label = typeof item === 'object' && item
          ? clean(item.label || item.title || item.name || 'وثيقة العطاء',120)
          : 'وثيقة العطاء';
        insertLegacyDoc.run({id:require('../db').uid('tdoc_'),opportunityId:row.id,label,url});
      }
    }
    if (sourceKey === 'ted') {
      // Buyer-side TED URLs may include restricted/vendor-login endpoints.
      // Public download metadata is served only from the validated document table.
      delete details.procurementDocuments;
      delete details.officialLinks;
      // TED serves a bot challenge to server-side clients, so its PDFs cannot be
      // relayed through MMC. Expose the official notice page for the user's own
      // browser instead of a download button that always fails.
      details.officialNoticeUrl = 'https://ted.europa.eu/' + encodeURIComponent(details.officialLanguage || 'en') +
        '/notice/-/detail/' + encodeURIComponent(details.publicationNumber || row.external_id);
    }
  }
  // Return every source-validated public document row attached to this notice.
  // TED can provide either /pdf or /pdfs representations; filtering to a
  // reconstructed canonical URL hid valid stored links from the detail panel.
  const documents=db.prepare(`
    SELECT id,label,availability,document_url,source_key AS document_source_key,storage_key,downloaded_at
    FROM tender_opportunity_public_documents
    WHERE opportunity_id=?
    ORDER BY created_at,id
  `).all(row.id).map(doc=>({
    id:doc.id,label:doc.label,availability:doc.availability,
    downloadUrl:directoryAccess&&doc.availability==='public-source-link' && isAllowedPublicDocumentUrl(doc.document_source_key||row.source_key,doc.document_url)
      ? '/api/public/contractor/opportunities/'+encodeURIComponent(row.id)+'/documents/'+encodeURIComponent(doc.id)+'/download' : null,
    cached:Boolean(doc.storage_key),downloadedAt:doc.downloaded_at?new Date(doc.downloaded_at*1000).toISOString():null
  }));
  const safePublicDetails = (value) => {
    if (typeof value === 'string') {
      if (/^https?:\/\//i.test(value.trim())) return null;
      return value.replace(/https?:\/\/[^\s"'<>]+/gi, '[رابط محمي]');
    }
    if (Array.isArray(value)) return value.map(safePublicDetails).filter(item => item !== null);
    if (!value || typeof value !== 'object') return value;
    const protectedKeys = /^(?:url|uri|href|link|links|sourceUrl|applicationUrl|submissionUrl|officialNoticeUrl|officialLinks|documents|attachments|publicDocuments|procurementDocuments|downloadUrl)$/i;
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !protectedKeys.test(key))
      .map(([key,item]) => [key,safePublicDetails(item)])
      .filter(([,item]) => item !== null));
  };
  res.setHeader('Cache-Control','no-store');
  const publicNoticeUrl = (() => {
    const sourceKey=String(row.source_key||'').toLowerCase();
    // Existing production rows may still store the generic JONEPS list URL
    // because their original import predates the verified individual-link map.
    // Resolve the exact notice at read time without a production sync or DB write.
    // Never fall back to a stored legacy JONEPS URL here. The same strict
    // verification rule must govern both detail metadata and official-source
    // navigation; otherwise stale GoodsDetails/WorkDetails links leak through.
    const candidateUrl=sourceKey==='joneps'
      ? getVerifiedJonepsNoticeUrl(row.external_id)
      : normalizePublicOpportunityUrl(sourceKey,row.source_url);
    if (!isAllowedPublicDocumentUrl(row.source_key,candidateUrl)) return null;
    try {
      const parsed = new URL(String(candidateUrl));
      if (/\.(?:pdf|docx?|xlsx?|pptx?|zip|dwg|dxf)$/i.test(parsed.pathname) || ((parsed.hostname==='ted.europa.eu'||parsed.hostname.endsWith('.ted.europa.eu')) && /\/(?:pdf|pdfs)\/?$/i.test(parsed.pathname))) return null;
      if (String(row.source_key).toLowerCase()==='joneps' &&
          parsed.hostname.toLowerCase()==='www.joneps.gov.jo' &&
          parsed.pathname==='/ep/invt/selectListTendInvitAL.do') return null;
      return parsed.toString();
    } catch (_) { return null; }
  })();
  res.json({
    requiresSubscription:!directoryAccess,
    opportunity:{
      id:row.id,title:row.title,authority:row.authority,country:row.country,sector:row.sector,
      tenderNumber:row.tender_number,summary:row.summary,publishedAt:row.published_at,
      closingAt:row.closing_at,sourceUrl:directoryAccess?publicNoticeUrl:null,applicationUrl:null,
      status:row.status,language:row.language,sourceKey:row.source_key,importedAt:row.imported_at
    },
    details:directoryAccess?details:safePublicDetails(details),
    // Do not expose document metadata or download endpoints to public viewers.
    // The download route independently checks paid Tender Directory entitlement.
    documents:directoryAccess?documents:[]
  });
});


// HEAD is a metadata-only preflight. Express otherwise falls back to the GET handler,
// which would fetch the TED PDF once for HEAD and again for the actual download.
router.get('/contractor/opportunities/:id/official-source', (req,res) => {
  res.setHeader('Cache-Control','no-store');
  const redirectMode=String(req.query.redirect||'')==='1';
  const fallbackFromClient=String(req.query.fallbackUrl||'').trim();
  const requireDirectoryAccess=()=>{
    if(TrialAccess.hasDirectoryAccess(req)) return false;
    if(!redirectMode) {
      TrialAccess.directorySubscriptionRequiredResponse(res);
      return true;
    }
    res.status(402).type('html').send('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>الاشتراك مطلوب</title><main style="max-width:680px;margin:12vh auto;padding:28px;font-family:Arial,sans-serif;line-height:1.8"><h1>يتطلب فتح الإعلان اشتراك دليل العطاءات</h1><p>يمكنك مشاهدة ملخص العطاء، لكن فتح الإعلان الفردي من خلال MMC يتطلب اشتراكاً فعالاً بقيمة 10 دولارات شهرياً.</p><a href="/portal/pt-9f3c7a1e5b2d/register.html?purpose=tenders" style="display:inline-block;padding:10px 18px;background:#c56612;color:white;border-radius:8px;text-decoration:none">الاشتراك وتفعيل الوصول</a><p><a href="/tender-opportunities/">العودة إلى دليل العطاءات</a></p></main></html>');
    return true;
  };
  // Check entitlement before looking up the notice so unknown IDs cannot bypass
  // the paid-access response or reveal whether a private notice exists.
  if(requireDirectoryAccess()) return;
  const db=getDB();
  const row=db.prepare("SELECT id,source_key,external_id,tender_number,title,source_url FROM tender_opportunities WHERE id=?").get(req.params.id);
  if(!row) return res.status(404).json({error:{code:'NOT_FOUND',message:'العطاء غير موجود أو غير منشور.'}});
  const sourceKey=String(row.source_key||'').toLowerCase();
  const redirectFallback=(fallbackUrl,error)=>{
    const candidate=String(fallbackUrl||fallbackFromClient||'').trim();
    const safeFallback=candidate&&isAllowedPublicDocumentUrl(sourceKey,candidate)?candidate:'';
    if(redirectMode && safeFallback) return res.redirect(302,safeFallback);
    return res.status(404).json({error:{...error,...(safeFallback?{fallbackUrl:safeFallback}:{})}});
  };
  // JONEPS title clicks intentionally open its official search listing so the
  // copied title can be pasted there. Other sources resolve to a verified
  // individual notice first, with only a validated source-specific fallback.
  // Every destination remains behind the same paid directory access gate.
  const titleCopyListingSources=new Set(['joneps','mutah','modee','moa','yu','moj','mol']);
  if(redirectMode && titleCopyListingSources.has(sourceKey) && String(req.query.listing||'')==='1') {
    const clientListing=isAllowedPublicDocumentUrl(sourceKey,fallbackFromClient)?fallbackFromClient:'';
    const defaultListing=OFFICIAL_LISTING_URLS[sourceKey]||'';
    const listingUrl=clientListing||defaultListing;
    if(listingUrl && isAllowedPublicDocumentUrl(sourceKey,listingUrl)) return res.redirect(302,listingUrl);
    return res.status(404).type('text').send('Official tender listing is unavailable.');
  }
  const respondWithNotice=(payload)=>{
    if(redirectMode) return res.redirect(302,payload.url);
    return res.json(payload);
  };
  // Public listing pages remain available when no verified individual notice
  // exists. This preserves JONEPS/Mutah search while never exposing MMC files.
  if(sourceKey==='joneps') {
    const mappedUrl=getVerifiedJonepsNoticeUrl(row.external_id);
    const candidateUrl=mappedUrl||String(row.source_url||'').trim();
    if(!isVerifiedJonepsNoticeUrl(row.external_id,candidateUrl)) {
      return redirectFallback('https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do',{
        code:'INDIVIDUAL_NOTICE_UNAVAILABLE',
        message:'لم نعثر على رابط الإعلان الفردي المطابق في JONEPS. افتح صفحة البحث الرسمية وابحث باسم العطاء.',
        fallbackUrl:'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do',
        tenderNumber:String(row.tender_number||row.external_id||'').trim(),
        tenderTitle:String(row.title||'').trim()
      });
    }
    return respondWithNotice({
      url:new URL(candidateUrl).toString(),
      noticeType:'authority',
      sourceName:'JONEPS',
      fallback:'verified-individual-notice',
      tenderNumber:String(row.tender_number||row.external_id||'').trim(),
      tenderTitle:String(row.title||'').trim()
    });
  }
  // DGMarket is an aggregator, not the contracting authority.
  const candidateUrl=normalizePublicOpportunityUrl(sourceKey,row.source_url);
  if(sourceKey==='mutah') {
    return redirectFallback('https://www.mutah.edu.jo/Lists/Tenders/Tenders.aspx',{
      code:'INDIVIDUAL_NOTICE_UNAVAILABLE',
      message:'افتح قائمة العطاءات الرسمية في جامعة مؤتة وابحث باسم العطاء.',
      fallbackUrl:'https://www.mutah.edu.jo/Lists/Tenders/Tenders.aspx',
      tenderTitle:String(row.title||'').trim()
    });
  }
  // Other sources require directory entitlement before either an individual
  // notice or the source-list fallback is opened.
  if(!isAllowedPublicDocumentUrl(sourceKey,candidateUrl)) {
    return redirectFallback(fallbackFromClient,{
      code:'OFFICIAL_NOTICE_UNAVAILABLE',
      message:'لا يتوفر رابط إعلان فردي موثوق لهذا العطاء حالياً.'
    });
  }
  try {
    const parsed=new URL(candidateUrl);
    if(/\.(?:pdf|docx?|xlsx?|pptx?|zip|dwg|dxf)$/i.test(parsed.pathname)) {
      return redirectFallback(fallbackFromClient,{
        code:'OFFICIAL_NOTICE_UNAVAILABLE',
        message:'لا يتوفر رابط إعلان فردي موثوق لهذا العطاء حالياً.'
      });
    }
    const isDgMarket=sourceKey.startsWith('dgmarket_');
    return respondWithNotice({
      url:parsed.toString(),
      noticeType:isDgMarket?'aggregator':'authority',
      sourceName:isDgMarket?'DGMarket':'official-authority',
      fallback:isDgMarket?'verified-aggregator-notice':'verified-individual-notice',
      tenderTitle:String(row.title||'').trim()
    });
  } catch (_) {
    return redirectFallback(fallbackFromClient,{
      code:'OFFICIAL_NOTICE_UNAVAILABLE',
      message:'لا يتوفر رابط إعلان فردي موثوق لهذا العطاء حالياً.'
    });
  }
});

router.head('/contractor/opportunities/:id/documents/:documentId/download', async (req,res,next) => {
  try {
    const db=getDB();
    const doc=db.prepare(`
      SELECT d.id,d.label,d.availability,d.document_url,d.content_type,COALESCE(d.source_key,o.source_key) AS document_source_key,o.source_key,o.status,o.source_url
      FROM tender_opportunity_public_documents d
      JOIN tender_opportunities o ON o.id=d.opportunity_id
      WHERE d.id=? AND o.id=?
    `).get(req.params.documentId,req.params.id);
    if(!doc) return res.status(404).end();
    if(doc.availability!=='public-source-link' || !isAllowedPublicDocumentUrl(doc.document_source_key||doc.source_key,doc.document_url)) return res.status(403).end();
    const trialContext = TrialAccess.accessContext(req, res);
    if (!TrialAccess.hasDocumentAccess(trialContext)) return TrialAccess.subscriptionRequiredResponse(res, trialContext);
    // HEAD is only an entitlement/metadata check. Do not infer the file type
    // from a URL or an empty content_type here: many official sources expose
    // extensionless download endpoints. The GET path fetches bytes and performs
    // the authoritative MIME/signature validation before sending the file.
    res.setHeader('X-MMC-Document-Preflight','metadata-only');
    res.setHeader('Cache-Control','no-store');
    return res.status(200).end();
  } catch(err) { next(err); }
});

const escapeHtml = value => String(value == null ? '' : value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * A blocked source must not leave the user on a JSON error page after clicking
 * download. This page explains the failure and links to the official notice so
 * they can fetch the file from the contracting authority themselves.
 */
function downloadFailurePage(err, documentUrl, noticeUrl) {
  const message = (err && err.expose !== false && err.message) ? String(err.message) : 'تعذر جلب الملف من المصدر الرسمي حالياً.';
  // Hand the subscriber to the official document itself when the source blocks
  // the MMC relay, and keep the notice page as a secondary entry point.
  const link = documentUrl
    ? '<p><a class="btn" href="' + escapeHtml(documentUrl) + '" target="_blank" rel="noopener noreferrer">تنزيل الوثيقة من المصدر الرسمي ↗</a></p>'
    : '';
  const notice = noticeUrl && noticeUrl !== documentUrl
    ? '<p class="muted"><a href="' + escapeHtml(noticeUrl) + '" target="_blank" rel="noopener noreferrer">فتح صفحة الإعلان الرسمية ↗</a></p>'
    : '';
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />' +
    '<meta name="viewport" content="width=device-width,initial-scale=1" /><title>تعذر تنزيل الملف</title>' +
    '<style>body{font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:#f7f6f2;color:#1f2430;margin:0;padding:32px}' +
    '.card{max-width:680px;margin:0 auto;background:#fff;border:1px solid #e3e0d8;border-radius:16px;padding:28px;line-height:1.9}' +
    'h1{font-size:20px;margin:0 0 12px}p{margin:0 0 14px}.muted{color:#6b7280;font-size:14px}' +
    '.btn{display:inline-block;background:#1f4d3f;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:600}' +
    '</style></head><body><main class="card"><h1>تعذر تنزيل الملف عبر MMC</h1>' +
    '<p>' + escapeHtml(message) + '</p>' + link + notice +
    '<p class="muted">قد يمنع المصدر الرسمي التنزيل الآلي. الملف نفسه متاح من صفحة الإعلان الرسمية، ويمكنك أيضاً الرجوع إلى دليل العطاءات في MMC.</p>' +
    '<p><a href="/tender-opportunities/">العودة إلى دليل العطاءات</a></p></main></body></html>';
}

// Public-source documents are downloadable only after Tender Directory entitlement.
// Only published notices and explicitly public, allow-listed source URLs are eligible.
router.get('/contractor/opportunities/:id/documents/:documentId/download', async (req,res,next) => {
  let trialContext = null;
  let doc = null;
  try {
    const db=getDB();
    doc=db.prepare(`
      SELECT d.id,d.label,d.availability,d.document_url,COALESCE(d.source_key,o.source_key) AS document_source_key,o.source_key,o.status,o.source_url
      FROM tender_opportunity_public_documents d
      JOIN tender_opportunities o ON o.id=d.opportunity_id
      WHERE d.id=? AND o.id=?
    `).get(req.params.documentId,req.params.id);
    if(!doc) return res.status(404).json({error:{code:'NOT_FOUND',message:'وثيقة الإعلان غير موجودة أو غير منشورة.'}});
    if(doc.availability!=='public-source-link' || !isAllowedPublicDocumentUrl(doc.document_source_key||doc.source_key,doc.document_url)) {
      return res.status(403).json({error:{code:'DOCUMENT_NOT_PUBLIC',message:'هذه الوثيقة ليست ملفاً عاماً متاحاً للتنزيل دون تسجيل.'}});
    }

    // Public download entitlement only; leave all source fetching and storage logic intact.
    trialContext = TrialAccess.accessContext(req, res);
    if (!TrialAccess.hasDocumentAccess(trialContext)) return TrialAccess.subscriptionRequiredResponse(res, trialContext);

    // The APC OneDrive folder opens in the user's browser session; Render's
    // server-side fetch cannot inherit that session. Hand this exact official
    // tenant URL to the browser after entitlement checks.
    const apcBrowserDownload = apcOneDriveFolderDownloadUrl(doc.document_source_key||doc.source_key, doc.document_url);
    if (apcBrowserDownload) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      return res.redirect(302, apcBrowserDownload);
    }

    // Use the shared, source-allow-listed downloader for every public source.
    // It validates MIME/signature and applies redirect, retry and size limits.
    const fetched = await downloadPublicDocument(doc.document_source_key||doc.source_key, doc.document_url);
    const filename=safeDocumentFilename(doc.label,fetched.finalUrl,fetched.mime);
    const fallback=filename.replace(/[^\\x20-\\x7e]/g,'_').replace(/["\\\\]/g,'_').slice(0,140)||'tender-notice';
    const encoded=encodeURIComponent(filename).replace(/[!'()*]/g,ch=>'%'+ch.charCodeAt(0).toString(16).toUpperCase());
    res.setHeader('Content-Type',fetched.mime||'application/octet-stream');
    res.setHeader('Content-Length',String(fetched.buffer.length));
    res.setHeader('Content-Disposition',`attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`);
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','no-store');
    // A file is delivered only after the active subscription check above and
    // successful source-byte validation; no first-tender free trial applies here.
    res.send(fetched.buffer);
  } catch(err) {
    // Downloads stay inside MMC. TED answers server-side fetches with an AWS WAF
    // challenge, so we never redirect the paid user away; the failure page below
    // explains the restriction and links to the official document/notice instead.
    // Downloads open as a normal browser navigation, so answer with a readable
    // page (plus the official links) instead of a raw JSON error document.
    if (req.method === 'GET' && req.accepts(['html','json']) === 'html') {
      const officialDocument = doc && isAllowedPublicDocumentUrl(doc.document_source_key||doc.source_key, doc.document_url) ? doc.document_url : null;
      const officialNotice = doc && doc.source_url && isAllowedPublicDocumentUrl(doc.document_source_key||doc.source_key, doc.source_url) ? doc.source_url : null;
      return res.status(err.status || 502).type('html').send(downloadFailurePage(err, officialDocument, officialNotice));
    }
    // Keep the download inside MMC. Surface source restrictions/errors instead
    // of silently redirecting the user to the contracting authority's website.
    next(err);
  }
});

module.exports = router;
