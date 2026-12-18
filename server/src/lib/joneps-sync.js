'use strict';
/**
 * Read-only connector for the public, server-rendered JONEPS tender invitation list.
 * It never submits bids, logs in, or accesses private procurement records.
 */
const {getDB,uid}=require('../db');
const LIST_URL='https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do';
// Individually verified JONEPS notice links. Add entries only after following
// the source's own "open tender" link and confirming the exact tender/sequence.
// Legacy GoodsDetails.do / WorkDetails.do records are intentionally not
// advertised as working individual notices. They remain in the source data,
// but the UI must use the official JONEPS search fallback for these routes.
const VERIFIED_NOTICE_URLS=Object.freeze({});
const JONEPS_HEADERS={Accept:'text/html','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'};

async function fetchJonepsPage(url,{fetchImpl=global.fetch,fetchIpv4=null,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 const failures=[];
 // The normal production path deliberately uses Node's native fetch. Retry
 // transient network/5xx failures three times, matching the earlier working
 // transport behavior. fetchIpv4 is retained only as an injectable test seam.
 const plans=typeof fetchIpv4==='function'
  ? [{name:'IPv4',family:4},{name:'automatic-DNS',family:null}]
  : [{name:'native-fetch'},{name:'native-fetch-retry-1'},{name:'native-fetch-retry-2'}];
 for(let index=0;index<plans.length;index++){
  const plan=plans[index];
  const startedAt=Date.now();
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),20000);
  try{
   const response=typeof fetchIpv4==='function'
    ? await fetchIpv4(url,{headers:JONEPS_HEADERS,signal:controller.signal,timeoutMs:20000,family:plan.family,traceLabel:'joneps'})
    : await fetchImpl(url,{method:'GET',headers:JONEPS_HEADERS,redirect:'follow',signal:controller.signal});
   if(!response.ok){
    const error=Object.assign(new Error('JONEPS returned HTTP '+response.status),{status:response.status});
    if(response.status<500&&response.status!==429)error.permanent=true;
    throw error;
   }
   return await response.text();
  }catch(error){
   const cause=error&&error.cause||null;
   const code=error&&(error.code||error.errno)||(cause&&(cause.code||cause.errno))||'unknown';
   const detail=plan.name+': code='+code+' message='+String(error&&error.message||error).slice(0,180);
   failures.push(detail);
   const diagnostic={
    host:new URL(url).hostname,
    attempt:index+1,
    transport:plan.name,
    elapsedMs:Date.now()-startedAt,
    name:error&&error.name||'Error',
    message:String(error&&error.message||error).slice(0,240),
    code:error&&(error.code||error.errno)||null,
    causeName:cause&&cause.name||null,
    causeMessage:cause&&String(cause.message||'').slice(0,240)||null,
    causeCode:cause&&(cause.code||cause.errno)||null,
    causeAddress:cause&&cause.address||null,
    causePort:cause&&cause.port||null,
    aborted:controller.signal.aborted
   };
   console.error('[joneps-native-fetch-diagnostic] '+JSON.stringify(diagnostic));
   if(error.permanent||index===plans.length-1){
    const enriched=new Error('JONEPS request failed after bounded retries; '+failures.join(' | '));
    enriched.cause=error;
    throw enriched;
   }
   await sleep(index===0?700:1400);
  }finally{clearTimeout(timer);}
 }
 throw new Error('JONEPS request failed without a response.');
}
const clean=s=>String(s||'').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/\s+/g,' ').trim();
function isVerifiedJonepsNoticeUrl(externalId, rawUrl){
 const id=String(externalId||'').trim();
 const match=id.match(/^(\d+)-(\d+)$/);
 if(!match||!rawUrl)return false;
 try{
  const u=new URL(String(rawUrl));
  const host=u.hostname.toLowerCase();
  if(u.protocol!=='https:'||!['joneps.gov.jo','www.joneps.gov.jo'].includes(host)||u.username||u.password||(u.port&&u.port!=='443'))return false;
  // Only current individual-detail endpoints are eligible for direct
  // navigation. Legacy GoodsDetails/WorkDetails routes have repeatedly failed
  // in real browser use, so those records must use the official list fallback.
  if(!['/ep/supp/selectDetailTendInvitCommon.do','/ep/de-invt/selectDetailTendInvit.do'].includes(u.pathname))return false;
  return u.searchParams.get('tendNo')===match[1]&&u.searchParams.get('tendSeq')===match[2];
 }catch(_){return false;}
}
function getVerifiedJonepsNoticeUrl(externalId){
 const id=String(externalId||'').trim();
 const url=VERIFIED_NOTICE_URLS[id]||null;
 return isVerifiedJonepsNoticeUrl(id,url)?url:null;
}
// An official list-page fallback is allowed when JONEPS exposes the detail
// action only through fn_goDetail(...) and no verified detail URL is present.
// This keeps the notice discoverable without fabricating a detail endpoint.
function isAllowedJonepsSourceUrl(externalId,rawUrl){
 if(isVerifiedJonepsNoticeUrl(externalId,rawUrl))return true;
 try{
  const u=new URL(String(rawUrl||''));
  return u.protocol==='https:'&&u.hostname.toLowerCase()==='www.joneps.gov.jo'&&
   u.pathname==='/ep/invt/selectListTendInvitAL.do'&&!u.search&&!u.hash&&!u.username&&!u.password&&(!u.port||u.port==='443');
 }catch(_){return false;}
}
function dateISO(value){
 const m=String(value||'').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
 if(!m)return null;
 const day=Number(m[1]),month=Number(m[2]),year=Number(m[3]);
 const date=new Date(Date.UTC(year,month-1,day));
 if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return null;
 return year+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
}
function extractPageUrls(html,maxPage=100){
 const found=new Map([[LIST_URL,1]]);
 for(const match of String(html||'').matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  const label=clean(match[2]),number=Number(label);
  if(!/^\d+$/.test(label)||number<2||number>Math.min(500,Math.max(2,Number(maxPage)||100)))continue;
  try{
   const url=new URL(match[1],LIST_URL);
   if(url.origin==='https://www.joneps.gov.jo'&&url.pathname==='/ep/invt/selectListTendInvitAL.do')found.set(url.toString(),number);
  }catch(_){}
 }
 return [...found.entries()].sort((a,b)=>a[1]-b[1]).map(x=>x[0]);
}
function decodeJonepsAttribute(value){
 return String(value||'').replace(/&amp;/gi,'&').replace(/&#38;|&#x26;/gi,'&').replace(/&#x2f;/gi,'/').replace(/&#47;/g,'/').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/\\u0026/gi,'&').replace(/\\x26/gi,'&').replace(/\\\//g,'/');
}
function extractJonepsDetailUrl(markup,externalId){
 const attributes=[...String(markup||'').matchAll(/\b(?:href|onclick|data-href|data-url|data-detail-url)\s*=\s*(["'])([\s\S]*?)\1/gi)].map(match=>decodeJonepsAttribute(match[2]));
 const pathPattern=/(?:https?:\/\/(?:www\.)?joneps\.gov\.jo)?\/ep\/(?:supp|invt|de-invt)\/[A-Za-z0-9_.-]+\.do(?:\?[^"'\s<>)]*)?/gi;
 for(const attribute of attributes){
  const candidates=[attribute,...[...attribute.matchAll(pathPattern)].map(match=>match[0])];
  for(let candidate of candidates){
   candidate=decodeJonepsAttribute(candidate).trim().replace(/[),;]+$/,'');
   const match=candidate.match(pathPattern);
   if(match)candidate=match[0];
   if(!candidate.includes('/ep/'))continue;
   try{
    const url=new URL(candidate,LIST_URL);
    if(isVerifiedJonepsNoticeUrl(externalId,url.toString()))return url.toString();
   }catch(_){}
  }
 }
 return null;
}
function parseJonepsRows(html){
 const out=[],trs=String(html||'').match(/<tr\b[\s\S]*?<\/tr>/gi)||[];
 for(let rowIndex=0;rowIndex<trs.length;rowIndex++){
  const tr=trs[rowIndex];
  const cells=[...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>m[1]);
  if(cells.length<6)continue;
  const number=clean(cells[0]),title=clean(cells[1]),authority=clean(cells[2]),sector=clean(cells[3]);
  if(!/^\d{4,}(?:-\d+)+$/.test(number)||!title)continue;
  const published=dateISO(clean(cells[4])),deadline=dateISO(clean(cells[5]));
  // JONEPS places detail actions in different cells and, on some layouts,
  // in a short continuation row. Inspect href, onclick and data-* URL attributes,
  // but accept only a real official detail URL matching this exact tender/sequence.
  const nextRow=trs[rowIndex+1]||'';
  const nextCells=[...nextRow.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
  const nextNumber=clean(nextCells[0]?.[1]||'');
  const continuationRow=nextCells.length>0&&nextCells.length<6&&!/^\d{4,}(?:-\d+)+$/.test(nextNumber)?nextRow:'';
  const sourceUrl=extractJonepsDetailUrl(tr+' '+continuationRow,number)||getVerifiedJonepsNoticeUrl(number)||LIST_URL;
  const stateText=clean(tr)+(continuationRow?clean(continuationRow):'');
  const cancelled=/ملغي|ملغى|إلغاء|الغاء|cancelled|canceled/i.test(stateText);
  const expired=deadline&&deadline<new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Amman'}).format(new Date());
  out.push({id:number,title,authority:authority||'جهة حكومية أردنية',country:'JO',sector:sector||null,tenderNumber:number,summary:'إعلان عطاء منشور على نظام الشراء الإلكتروني الأردني JONEPS.',publishedAt:published,closingAt:deadline,sourceUrl,applicationUrl:null,status:cancelled?'cancelled':expired?'closed':'open',language:'ar'});
 }
 return out;
}
async function syncJONEPS({maxPages=100,fetchPage=fetchJonepsPage}={}){
 const firstHtml=await fetchPage(LIST_URL);
 const pageUrls=extractPageUrls(firstHtml,maxPages).slice(0,Math.min(100,Math.max(1,maxPages)));
 const htmlPages=[firstHtml];
 const remaining=pageUrls.slice(1);
 // Bounded worker pool avoids serial pagination while preserving page order.
 let cursor=0;
 const workers=Array.from({length:Math.min(10,remaining.length)},async()=>{
  while(cursor<remaining.length){
   const index=cursor++;
   try{htmlPages[index+1]=await fetchPage(remaining[index]);}
   catch(error){console.warn('[joneps] تعذر جلب صفحة إضافية '+(index+2)+'؛ متابعة الصفحات الأخرى:',String(error?.message||error).slice(0,180));}
  }
 });
 await Promise.all(workers);
 const notices=[...new Map(htmlPages.flatMap(parseJonepsRows).map(n=>[n.id,n])).values()];
 if(!notices.length)throw new Error('JONEPS page loaded but no recognizable tender rows were found; importer stopped without changing records.');
 const db=getDB();
 const upsert=db.prepare(`INSERT INTO tender_opportunities
 (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language)
 VALUES (@rowId,'joneps',@externalId,@title,@authority,@country,@sector,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,@applicationUrl,@status,@language)
 ON CONFLICT(source_key,external_id) DO UPDATE SET title=excluded.title,authority=excluded.authority,
 country=excluded.country,sector=excluded.sector,tender_number=excluded.tender_number,
 summary=excluded.summary,published_at=excluded.published_at,closing_at=excluded.closing_at,
 source_url=CASE WHEN excluded.source_url<>'' THEN excluded.source_url
   WHEN tender_opportunities.source_url LIKE 'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do%'
     OR tender_opportunities.source_url LIKE 'https://joneps.gov.jo/ep/invt/selectListTendInvitAL.do%'
     THEN '' ELSE tender_opportunities.source_url END,status=excluded.status,language=excluded.language,updated_at=unixepoch()`);
 const tx=db.transaction(rows=>{
  let added=0,updated=0;
  for(const n of rows){
   const old=db.prepare('SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?').get('joneps',n.id);
   upsert.run({rowId:old?old.id:uid('opp_'),externalId:n.id,title:n.title,authority:n.authority,country:n.country,sector:n.sector,tenderNumber:n.tenderNumber,summary:n.summary,publishedAt:n.publishedAt,closingAt:n.closingAt,sourceUrl:n.sourceUrl||'',applicationUrl:n.applicationUrl,status:n.status,language:n.language});
   if(old)updated++;else added++;
  }
  return {added,updated};
 });
 return {...tx(notices),received:notices.length,normalized:notices.length,source:'joneps',sourceUrl:LIST_URL};
}
module.exports={parseJonepsRows,extractPageUrls,syncJONEPS,fetchJonepsPage,getVerifiedJonepsNoticeUrl,isVerifiedJonepsNoticeUrl,isAllowedJonepsSourceUrl,LIST_URL};
