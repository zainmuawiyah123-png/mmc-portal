'use strict';
/**
 * Read-only connector for the public, server-rendered JONEPS tender invitation list.
 * It never submits bids, logs in, or accesses private procurement records.
 */
const {getDB,uid}=require('../db');
const LIST_URL='https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do';
// Individually verified JONEPS notice links. Add entries only after following
// the source's own "open tender" link and confirming the exact tender/sequence.
const VERIFIED_NOTICE_URLS={
 '2026004851-01':'https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?frameworkAgreementSeq=&intrlLocalTypeCd=EP0061&invtYn=Y&searchConditions=undefined&tendCategCd=EP1312&tendMthodCd=EP0021&tendNo=2026004851&tendSeq=01&workType='
 ,'2026005164-00':'https://www.joneps.gov.jo/ep/invt/WorkDetails.do?frameworkAgreementSeq=&intrlLocalTypeCd=EP0061&invtYn=Y&searchConditions=&tendCategCd=EP1312&tendMthodCd=EP0021&tendNo=2026005164&tendSeq=00&workType='
};
const JONEPS_HEADERS={Accept:'text/html','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'};

async function fetchJonepsPage(url,{fetchImpl=global.fetch,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 let lastError=null;
 for(let index=0;index<3;index++){
  try{
   const response=await fetchImpl(url,{
    method:'GET',
    headers:JONEPS_HEADERS,
    redirect:'follow',
    signal:AbortSignal.timeout(20000)
   });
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
   if(index<2)await sleep(700*(index+1));
  }
 }
 throw new Error('JONEPS request failed after native-fetch retries: '+(lastError?.message||String(lastError)));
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
function extractRowUrlCandidates(rowHtml){
 const candidates=[];
 const tags=String(rowHtml||'').match(/<[^>]+>/g)||[];
 for(const tag of tags){
  const attrs=[...tag.matchAll(/\b(href|data-href|data-url|onclick)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)];
  for(const attr of attrs){
   const value=String(attr[2]??attr[3]??'').replace(/&amp;/gi,'&').replace(/&#38;/gi,'&').replace(/\\\//g,'/');
   if(/^(?:href|data-href|data-url)$/i.test(attr[1])&&!/^javascript:/i.test(value.trim()))candidates.push(value);
   // Extract only explicit official endpoint URLs embedded in inline handlers.
   // Never synthesize missing JONEPS query parameters.
   const matches=value.match(/(?:https?:\/\/[^"'\s)]+)?\/ep\/(?:supp|invt|de-invt)\/[A-Za-z0-9_.-]+\.do\?[^"'\s)]+/gi)||[];
   candidates.push(...matches);
  }
 }
 return [...new Set(candidates)];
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
  // Official links can appear in different cells depending on JONEPS page layout.
  // Inspect every anchor in this row and accept only a URL matching this exact tender.
  const hrefMatches=extractRowUrlCandidates(tr);
  let sourceUrl=getVerifiedJonepsNoticeUrl(number);
  for(const hrefMatch of hrefMatches){
   if(!hrefMatch || hrefMatch.trim()==='#' || /^javascript:/i.test(hrefMatch.trim()))continue;
   try{
    const candidate=new URL(hrefMatch,LIST_URL).toString();
    if(isVerifiedJonepsNoticeUrl(number,candidate)){sourceUrl=candidate;break;}
   }catch(_){}
  }
  const nextCells=[...(trs[rowIndex+1]||'').matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
  const stateText=clean(tr)+(nextCells.length<6?clean(trs[rowIndex+1]||''):'');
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
 for(const url of pageUrls.slice(1))htmlPages.push(await fetchPage(url));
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
module.exports={parseJonepsRows,extractPageUrls,syncJONEPS,fetchJonepsPage,getVerifiedJonepsNoticeUrl,isVerifiedJonepsNoticeUrl,LIST_URL};
