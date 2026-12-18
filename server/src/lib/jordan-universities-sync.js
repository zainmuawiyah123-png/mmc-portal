'use strict';

const { getDB, uid } = require('../db');
const { fetchHtmlIPv4 } = require('./ipv4-fetch');

const SOURCES = {
  aabu:{name:'جامعة آل البيت',authority:'جامعة آل البيت — Al al-Bayt University',url:'https://www.aabu.edu.jo/en/departments/tenders/pages/AllAnnouncements.aspx',base:'https://www.aabu.edu.jo'},
  mutah:{name:'جامعة مؤتة',authority:'جامعة مؤتة — Mutah University',url:'https://www.mutah.edu.jo/Lists/Tenders/Tenders.aspx',base:'https://www.mutah.edu.jo'},
  bau:{name:'جامعة البلقاء التطبيقية',authority:'جامعة البلقاء التطبيقية — Al-Balqa Applied University',url:'https://www.bau.edu.jo/bauar/Units/Tenders/Home.aspx',base:'https://www.bau.edu.jo'},
  yu:{name:'جامعة اليرموك',authority:'جامعة اليرموك — Yarmouk University',url:'https://tendering.yu.edu.jo/Tendering/',base:'https://tendering.yu.edu.jo/Tendering/'},
  hu:{name:'الجامعة الهاشمية',authority:'الجامعة الهاشمية — Hashemite University',url:'https://hu.edu.jo/unitcenter/tender_anno.aspx?t=0&unitid=95000000',base:'https://hu.edu.jo/unitcenter/'}
};
const clean=(v,n=3000)=>String(v??'').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&#(\d+);/g,(_,d)=>String.fromCodePoint(Number(d))).replace(/\s+/g,' ').trim().slice(0,n);
function isoDate(raw){
 const v=String(raw||'');let m=v.match(/(\d{4})\s*[\/-]\s*(\d{1,2})\s*[\/-]\s*(\d{1,2})/);
 if(m)return m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');
 m=v.match(/(\d{1,2})\s*[\/-]\s*(\d{1,2})\s*[\/-]\s*(\d{4})/);
 return m?m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'):null;
}
const absUrl=(href,base)=>{try{return new URL(href,base).toString()}catch(_){return null}};
function parseAabu(html){
 const items=[],seen=new Set(),raw=String(html||'');
 for(const m of raw.matchAll(/<article\b[^>]*class="[^"]*Announcementssmall[^"]*"[^>]*>([\s\S]*?)<\/article>/gi)){
  const a=m[1].match(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);if(!a)continue;
  const url=absUrl(a[1],SOURCES.aabu.base),idMatch=url&&url.match(/ItemId=(\d+)/i),id=idMatch?'aabu-'+idMatch[1]:url,title=clean(a[2]);
  if(!url||!title||title.length<4||seen.has(id))continue;seen.add(id);
  const d=m[1].match(/(\d{1,2}[\/-]\d{1,2}[\/-]\d{4})/);
  items.push({id,title:title.slice(0,300),tenderNumber:null,publishedAt:d?isoDate(d[1]):null,closingAt:null,sourceUrl:url,summary:'إعلان عطاء — جامعة آل البيت'});
 }return items;
}
function parseMutah(html){
 const items=[],seen=new Set();
 for(const m of String(html||'').matchAll(/<a\b[^>]*class="[^"]*gdlr-core-course-item-link[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)){
  const url=absUrl(m[1],SOURCES.mutah.base),im=url&&url.match(/[?&]ID=(\d+)/i),id=im?'mutah-'+im[1]:url,block=m[2],tm=block.match(/<span\b[^>]*class="[^"]*gdlr-core-course-item-title[^"]*"[^>]*>([\s\S]*?)<\/span>/i),title=clean(tm?tm[1]:block),nm=block.match(/\(([^()]{2,40})\)/);
  if(!url||!title||title.length<4||seen.has(id))continue;seen.add(id);
  items.push({id,title:title.slice(0,300),tenderNumber:nm?clean(nm[1]):null,publishedAt:null,closingAt:null,sourceUrl:url,summary:'إعلان عطاء — جامعة مؤتة'});
 }return items;
}
function parseBau(html){
 const items=[],seen=new Set();
 for(const m of String(html||'').matchAll(/<div\b[^>]*class="[^"]*box-news[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi)){
  const a=m[1].match(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);if(!a)continue;
  const url=absUrl(a[1],SOURCES.bau.base),im=url&&url.match(/news_id=(\d+)/i),id=im?'bau-'+im[1]:url,title=clean(a[2]);
  if(!url||!title||title.length<4||!/(عطاء|عطاءات|مناقص|tender|bid)/i.test(title)||seen.has(id))continue;seen.add(id);
  const d=m[1].match(/(\d{1,2}[\/-]\d{1,2}[\/-]\d{4})/);
  items.push({id,title:title.slice(0,300),tenderNumber:null,publishedAt:d?isoDate(d[1]):null,closingAt:null,sourceUrl:url,summary:'إعلان عطاء — جامعة البلقاء التطبيقية'});
 }return items;
}
function parseYu(html){
 const items=[],seen=new Set(),raw=String(html||''),start=raw.search(/id="GridView1"/i);if(start<0)return items;
 const seg=raw.slice(start),end=seg.search(/<\/table>/i),table=end>0?seg.slice(0,end):seg;
 for(const r of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
  const cells=[...r[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(x=>clean(x[1]));if(cells.length<6||!cells[0])continue;
  const nm=cells[0].match(/(\d{4}\s*\/\s*\d+)/),number=nm?nm[1].replace(/\s+/g,''):cells[0].slice(0,60),id='yu-'+number.replace(/[^\w\u0600-\u06FF/-]/g,''),title=cells[1];
  if(!title||title.length<4||seen.has(id))continue;seen.add(id);
  items.push({id,title:title.slice(0,300),tenderNumber:number,publishedAt:null,closingAt:isoDate(cells[5]),sourceUrl:SOURCES.yu.url,summary:'إعلان مناقصة — جامعة اليرموك'});
 }return items;
}
function parseHu(html){
 const items=[],seen=new Set(),raw=String(html||''),start=raw.search(/id="ctl00_ContentPlaceHolder1_GridView1"/i);if(start<0)return items;
 const seg=raw.slice(start),end=seg.search(/<\/table>/i),table=end>0?seg.slice(0,end):seg;
 for(const r of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
  const cells=[...r[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(x=>clean(x[1]));if(cells.length<6||!cells[1]||!cells[2]||cells[2].length<4)continue;
  const number=(cells[0]?cells[0]+'/':'')+cells[1],id='hu-'+number.replace(/[^\w\u0600-\u06FF/-]/g,'');if(seen.has(id))continue;seen.add(id);
  items.push({id,title:cells[2].slice(0,300),tenderNumber:number,publishedAt:isoDate(cells[3]),closingAt:isoDate(cells[5]),sourceUrl:SOURCES.hu.url,summary:'إعلان عطاء — الجامعة الهاشمية'});
 }return items;
}
const PARSERS={aabu:parseAabu,mutah:parseMutah,bau:parseBau,yu:parseYu,hu:parseHu};
async function fetchText(url,timeoutMs=30000){
 const failures=[];
 for(const family of [4,null]){
  try{
   const res=await fetchHtmlIPv4(url,{headers:{'User-Agent':'Mozilla/5.0 (compatible; MMC-TenderBot/1.0)','Accept':'text/html,*/*'},signal:AbortSignal.timeout(timeoutMs),timeoutMs,family});
   if(!res.ok)throw new Error('HTTP '+res.status+' from '+url);
   return await res.text();
  }catch(error){failures.push((family===null?'auto':'IPv4')+': '+String(error.message||error).slice(0,180));}
 }
 throw new Error('تعذر جلب المصدر '+url+' ('+failures.join(' | ')+')');
}
async function syncOne(key,{html=null,timeoutMs=30000}={}){
 const source=SOURCES[key];if(!source)throw new Error('Unknown university source: '+key);
 const body=html!=null?html:await fetchText(source.url,timeoutMs);
 const items=PARSERS[key](body),db=getDB();
 const upsert=db.prepare(`INSERT INTO tender_opportunities
 (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language)
 VALUES (@rowId,@sourceKey,@externalId,@title,@authority,'JO',NULL,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,NULL,'open','ar')
 ON CONFLICT(source_key,external_id) DO UPDATE SET title=excluded.title,authority=excluded.authority,tender_number=excluded.tender_number,summary=excluded.summary,published_at=COALESCE(excluded.published_at,tender_opportunities.published_at),closing_at=COALESCE(excluded.closing_at,tender_opportunities.closing_at),source_url=excluded.source_url,status=CASE WHEN tender_opportunities.status='cancelled' THEN 'cancelled' ELSE excluded.status END,updated_at=unixepoch()`);
 const tx=db.transaction(rows=>{let added=0,updated=0;for(const item of rows){const old=db.prepare('SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?').get(key,item.id);upsert.run({rowId:old?old.id:uid('opp_'),sourceKey:key,externalId:item.id,title:item.title,authority:source.authority,tenderNumber:item.tenderNumber,summary:item.summary,publishedAt:item.publishedAt,closingAt:item.closingAt,sourceUrl:item.sourceUrl});if(old)updated++;else added++;}return{added,updated};});
 return{...tx(items),received:items.length,normalized:items.length,source:key,sourceUrl:source.url};
}
async function syncJordanUniversities({keys=Object.keys(SOURCES),timeoutMs=30000}={}){const results={};for(const key of keys){try{results[key]={ok:true,...await syncOne(key,{timeoutMs})}}catch(e){results[key]={ok:false,error:(e.message||String(e)).slice(0,300)}}}return results;}
module.exports={SOURCES,parseAabu,parseMutah,parseBau,parseYu,parseHu,syncOne,syncJordanUniversities};
