'use strict';
/**
 * Read-only connector for the public, server-rendered JONEPS tender invitation list.
 * It never submits bids, logs in, or accesses private procurement records.
 */
const {getDB,uid}=require('../db');
const {fetchHtmlIPv4}=require('./ipv4-fetch');
const LIST_URL='https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do';
// Individually verified JONEPS notice links. Add entries only after following
// the source's own "open tender" link and confirming the exact tender/sequence.
const VERIFIED_NOTICE_URLS={
 '2026004851-01':'https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?frameworkAgreementSeq=&intrlLocalTypeCd=EP0061&invtYn=Y&searchConditions=undefined&tendCategCd=EP1312&tendMthodCd=EP0021&tendNo=2026004851&tendSeq=01&workType=',
 '2026005164-00':'https://www.joneps.gov.jo/ep/invt/WorkDetails.do?frameworkAgreementSeq=&intrlLocalTypeCd=EP0061&invtYn=Y&searchConditions=&tendCategCd=EP1312&tendMthodCd=EP0021&tendNo=2026005164&tendSeq=00&workType=',
 '2026004962-01':'https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?frameworkAgreementSeq=&intrlLocalTypeCd=EP0061&invtYn=Y&searchConditions=undefined&tendCategCd=EP1312&tendMthodCd=EP0021&tendNo=2026004962&tendSeq=01&workType='
};
const JONEPS_HEADERS={Accept:'text/html','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'};

async function fetchJonepsPage(url,{fetchImpl=null,fetchIPv4=fetchHtmlIPv4,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 let lastError=null;
 // Keep injected fetches deterministic for tests. In production, try IPv4 first,
 // then Node's normal DNS family selection; the old code retried IPv4 only.
 const routes=fetchImpl?[null,null,null]:[4,null,4];
 for(let index=0;index<routes.length;index++){
  const family=routes[index];
  const route=fetchImpl?'injected-fetch':family===4?'IPv4':'automatic-DNS';
  try{
   const options={method:'GET',headers:JONEPS_HEADERS,redirect:'follow',signal:AbortSignal.timeout(20000)};
   const response=fetchImpl
    ? await fetchImpl(url,options)
    : await fetchIPv4(url,{headers:JONEPS_HEADERS,signal:options.signal,timeoutMs:20000,family,traceLabel:'joneps-'+route});
   if(!response.ok){
    const error=new Error('JONEPS returned HTTP '+response.status);
    error.status=response.status;
    if(response.status<500&&response.status!==429)throw Object.assign(error,{permanent:true});
    throw error;
   }
   return await response.text();
  }catch(error){
   lastError=error;
   if(error.permanent)break;
   if(index+1<routes.length)await sleep(700*(index+1));
  }
 }
 throw new Error('JONEPS request failed after IPv4 and automatic-DNS fallback attempts: '+(lastError?.message||String(lastError)));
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
  // JONEPS currently serves public individual invitation details through
  // selectDetailTendInvitCommon.do. Keep the older GoodsDetails route valid
  // for previously verified legacy records during migration.
  if(!['/ep/supp/selectDetailTendInvitCommon.do','/ep/invt/GoodsDetails.do','/ep/invt/WorkDetails.do','/ep/de-invt/selectDetailTendInvit.do'].includes(u.pathname))return false;
  return u.searchParams.get('tendNo')===match[1]&&u.searchParams.get('tendSeq')===match[2];
 }catch(_){return false;}
}
function getVerifiedJonepsNoticeUrl(externalId){
 const id=String(externalId||'').trim();
 const url=VERIFIED_NOTICE_URLS[id]||null;
 return isVerifiedJonepsNoticeUrl(id,url)?url:null;
}
function dateISO(value){
 const m=String(value||'').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
 if(!m)return null;
 const day=Number(m[1]),month=Number(m[2]),year=Number(m[3]);
 const date=new Date(Date.UTC(year,month-1,day));
 if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return null;
 return year+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
}
async function fetchJonepsPageWithHostFallback(url,{fetchPage=fetchJonepsPage}={}){
 try{return await fetchPage(url);}catch(firstError){
  if(firstError?.permanent)throw firstError;
  const alternate=new URL(url);
  if(alternate.hostname==='www.joneps.gov.jo')alternate.hostname='joneps.gov.jo';
  else if(alternate.hostname==='joneps.gov.jo')alternate.hostname='www.joneps.gov.jo';
  else throw firstError;
  try{return await fetchPage(alternate.toString());}
  catch(secondError){throw new Error('JONEPS failed on both official hostnames (www and apex): '+(secondError?.message||String(secondError))+'; first host error: '+(firstError?.message||String(firstError)));}
 }
}
function extractPageUrls(html,maxPage=100){
 const found=new Map([[LIST_URL,1]]);
 for(const match of String(html||'').matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  const label=clean(match[2]),number=Number(label);
  if(!/^\d+$/.test(label)||number<2||number>Math.min(500,Math.max(2,Number(maxPage)||100)))continue;
  try{
   const url=new URL(match[1],LIST_URL);
   if(['https://www.joneps.gov.jo','https://joneps.gov.jo'].includes(url.origin)&&url.pathname==='/ep/invt/selectListTendInvitAL.do')found.set(url.toString(),number);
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
  const sourceUrl=extractJonepsDetailUrl(tr+' '+continuationRow,number)||getVerifiedJonepsNoticeUrl(number);
  const stateText=clean(tr)+(continuationRow?clean(continuationRow):'');
  const cancelled=/ملغي|ملغى|إلغاء|الغاء|cancelled|canceled/i.test(stateText);
  const expired=deadline&&deadline<new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Amman'}).format(new Date());
  out.push({id:number,title,authority:authority||'جهة حكومية أردنية',country:'JO',sector:sector||null,tenderNumber:number,summary:'إعلان عطاء منشور على نظام الشراء الإلكتروني الأردني JONEPS.',publishedAt:published,closingAt:deadline,sourceUrl,applicationUrl:null,status:cancelled?'cancelled':expired?'closed':'open',language:'ar'});
 }
 return out;
}
async function syncJONEPS({maxPages=100,fetchPage=fetchJonepsPageWithHostFallback}={}){
 const fetchListPage=url=>fetchPage===fetchJonepsPageWithHostFallback?fetchPage(url):fetchJonepsPageWithHostFallback(url,{fetchPage});
 const firstHtml=await fetchListPage(LIST_URL);
 const pageUrls=extractPageUrls(firstHtml,maxPages).slice(0,Math.min(100,Math.max(1,maxPages)));
 const htmlPages=[firstHtml];
 for(const url of pageUrls.slice(1))htmlPages.push(await fetchListPage(url));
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
module.exports={parseJonepsRows,extractPageUrls,syncJONEPS,fetchJonepsPage,fetchJonepsPageWithHostFallback,getVerifiedJonepsNoticeUrl,isVerifiedJonepsNoticeUrl,LIST_URL};
