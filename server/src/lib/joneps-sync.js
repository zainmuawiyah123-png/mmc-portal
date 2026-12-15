'use strict';
/**
 * Read-only connector for the public, server-rendered JONEPS tender invitation list.
 * It never submits bids, logs in, or accesses private procurement records.
 */
const {getDB,uid}=require('../db');
const {isAllowedPublicDocumentUrl}=require('./public-tender-documents');
const LIST_URL='https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do';
const clean=s=>String(s||'').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/\s+/g,' ').trim();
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
function parseJonepsDetailDocuments(html,detailUrl){
 const out=[],seen=new Set();
 let page;
 try{page=new URL(String(detailUrl||''));}catch(_){return out;}
 if(page.protocol!=='https:'||!['joneps.gov.jo','www.joneps.gov.jo'].includes(page.hostname.toLowerCase()))return out;
 for(const match of String(html||'').matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  let url;
  try{url=new URL(match[1],page);}catch(_){continue;}
  if(url.protocol!=='https:'||!['joneps.gov.jo','www.joneps.gov.jo'].includes(url.hostname.toLowerCase()))continue;
  if(!/^\/um\/attachment\/[0-9a-f-]{36}\/download\/?$/i.test(url.pathname))continue;
  const key=url.toString();if(seen.has(key))continue;seen.add(key);
  const label=clean(match[2]).slice(0,240)||'وثيقة العطاء';
  out.push({label,url:key,availability:'public-source-link'});
 }
 return out;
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
  const hrefMatch=(cells[1].match(/<a\b[^>]*href=["']([^"']+)["']/i)||cells[0].match(/<a\b[^>]*href=["']([^"']+)["']/i)||[])[1];
  // JONEPS detail pages use the tender's number and sequence, not the
  // list-page URL. Build the canonical detail URL even when the list row uses
  // a JavaScript postback instead of a normal href.
  const tenderParts=number.match(/^(\\d+)-(\\d+)$/);
  let sourceUrl=tenderParts
   ? 'https://www.joneps.gov.jo/ep/invt/ServiceDetails.do?tendNo='+encodeURIComponent(tenderParts[1])+'&tendSeq='+encodeURIComponent(tenderParts[2])
   : LIST_URL;
  if(hrefMatch){
   try{
    const u=new URL(hrefMatch,LIST_URL);
    if(u.origin==='https://www.joneps.gov.jo'&&/\\/ep\\/invt\\/(?:ServiceDetails|serviceDetails)\\.do$/i.test(u.pathname))sourceUrl=u.toString();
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
async function syncJONEPS({maxPages=100}={}){
 const fetchPage=async url=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{
   const response=await fetch(url,{headers:{Accept:'text/html','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},signal:controller.signal});
   if(!response.ok)throw new Error('JONEPS returned HTTP '+response.status);
   return await response.text();
  }finally{clearTimeout(timer);}
 };
 const firstHtml=await fetchPage(LIST_URL);
 const pageUrls=extractPageUrls(firstHtml,maxPages).slice(0,Math.min(100,Math.max(1,maxPages)));
 const htmlPages=[firstHtml];
 for(const url of pageUrls.slice(1))htmlPages.push(await fetchPage(url));
 const notices=[...new Map(htmlPages.flatMap(parseJonepsRows).map(n=>[n.id,n])).values()];
 if(!notices.length)throw new Error('JONEPS page loaded but no recognizable tender rows were found; importer stopped without changing records.');
 const detailDocuments=new Map();
 let detailsReceived=0;
 for(let i=0;i<notices.length;i+=4){
  const batch=await Promise.all(notices.slice(i,i+4).map(async notice=>{
   if(!notice.sourceUrl||notice.sourceUrl===LIST_URL)return {id:notice.id,documents:[]};
   try{
    const detailHtml=await fetchPage(notice.sourceUrl);
    return {id:notice.id,documents:parseJonepsDetailDocuments(detailHtml,notice.sourceUrl)};
   }catch(error){
    console.warn('[joneps] detail fetch failed',JSON.stringify({tender:notice.id,error:String(error&&error.message||error).slice(0,180)}));
    return {id:notice.id,documents:[]};
   }
  }));
  for(const item of batch){if(item.documents.length){detailDocuments.set(item.id,item.documents);detailsReceived++;}}
 }
 const db=getDB();
 const upsert=db.prepare(`INSERT INTO tender_opportunities
 (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language)
 VALUES (@rowId,'joneps',@externalId,@title,@authority,@country,@sector,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,@applicationUrl,@status,@language)
 ON CONFLICT(source_key,external_id) DO UPDATE SET title=excluded.title,authority=excluded.authority,
 country=excluded.country,sector=excluded.sector,tender_number=excluded.tender_number,
 summary=excluded.summary,published_at=excluded.published_at,closing_at=excluded.closing_at,
 source_url=excluded.source_url,status=excluded.status,language=excluded.language,updated_at=unixepoch()`);
 const tx=db.transaction(rows=>{
  let added=0,updated=0,documentsAdded=0;
  for(const n of rows){
   const old=db.prepare('SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?').get('joneps',n.id);
   upsert.run({rowId:old?old.id:uid('opp_'),externalId:n.id,title:n.title,authority:n.authority,country:n.country,sector:n.sector,tenderNumber:n.tenderNumber,summary:n.summary,publishedAt:n.publishedAt,closingAt:n.closingAt,sourceUrl:n.sourceUrl,applicationUrl:n.applicationUrl,status:n.status,language:n.language});
   const docs=detailDocuments.get(n.id)||[];
   if(docs.length){
    const insertDocument=db.prepare(`INSERT INTO tender_opportunity_public_documents (id,opportunity_id,label,document_url,availability)
      VALUES (?,?,?,?,?) ON CONFLICT(opportunity_id,document_url) DO UPDATE SET label=excluded.label,availability=excluded.availability`);
    for(const doc of docs){
     if(!isAllowedPublicDocumentUrl('joneps',doc.url))continue;
     insertDocument.run(uid('oppdoc_'),old?old.id:db.prepare('SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?').get('joneps',n.id).id,doc.label,doc.url,'public-source-link');
     documentsAdded++;
    }
   }
   if(old)updated++;else added++;
  }
  return {added,updated,documentsAdded};
 });
 return {...tx(notices),detailsReceived,received:notices.length,normalized:notices.length,source:'joneps',sourceUrl:LIST_URL};
}
module.exports={parseJonepsRows,parseJonepsDetailDocuments,extractPageUrls,syncJONEPS,LIST_URL};
