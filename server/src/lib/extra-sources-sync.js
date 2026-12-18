'use strict';
const fs=require('fs');
const path=require('path');
const jp=require('./jordan-public-sources-sync');
const {getDB,uid}=require('../db');
const DATA_PATH=path.join(__dirname,'..','data','extra-sources.json');
const RESERVED=new Set(['ted','ungm','worldbank','gtd','ppd','aseza','joneps','amman','gam','jpmc','nepco','jprc','apc','aabu','mutah','bau','yu','hu','ecepp','undp','adb','iom','findatender','contractsfinder','pcs','sell2wales','austender']);
function loadSources(file=DATA_PATH){
 let raw;try{raw=JSON.parse(fs.readFileSync(file,'utf8'));}catch(err){throw new Error('extra-sources.json غير صالح: '+err.message);}
 const out=[],seen=new Set();
 for(const s of Array.isArray(raw.sources)?raw.sources:[]){
  if(!s||s.enabled===false)continue;
  const key=String(s.key||'');
  if(!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(key)||RESERVED.has(key)||seen.has(key))continue;
  let u;try{u=new URL(String(s.url));}catch(_){continue;}
  if(u.protocol!=='https:'||!s.name)continue;
  const country=/^[A-Z]{2}$/.test(String(s.country||'JO'))?String(s.country||'JO'):'JO';
  seen.add(key);out.push({key,name:String(s.name),authority:String(s.authority||s.name),url:u.toString(),country});
 }
 return out;
}
function parseExtra(html,source,today){return jp.parseSource(html,source,today).filter(i=>i.closingAt||i.publishedAt).map(i=>({...i,country:source.country||'JO'}));}
async function syncExtraSource(source,{html=null}={}){
 const body=html!=null?html:await jp.fetchHtml(source.url),items=parseExtra(body,source);
 if(!items.length)throw new Error('الصفحة فُتحت لكن لم يُقرأ منها عطاء بتاريخ موثق؛ لم يُغيَّر شيء في قاعدة البيانات.');
 const db=getDB();
 const upsert=db.prepare(`INSERT INTO tender_opportunities
  (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language,details_json)
  VALUES (@rowId,@sourceKey,@externalId,@title,@authority,@country,@sector,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,@applicationUrl,@status,@language,@detailsJson)
  ON CONFLICT(source_key,external_id) DO UPDATE SET title=excluded.title,authority=excluded.authority,country=excluded.country,
   sector=excluded.sector,tender_number=excluded.tender_number,summary=excluded.summary,
   published_at=COALESCE(excluded.published_at,tender_opportunities.published_at),
   closing_at=COALESCE(excluded.closing_at,tender_opportunities.closing_at),source_url=excluded.source_url,
   application_url=excluded.application_url,status=CASE WHEN tender_opportunities.status='cancelled' THEN 'cancelled' ELSE excluded.status END,
   language=excluded.language,details_json=COALESCE(excluded.details_json,tender_opportunities.details_json),updated_at=unixepoch()`);
 const tx=db.transaction(rows=>{
  let added=0,updated=0;
  for(const item of rows){
   const old=db.prepare('SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?').get(source.key,item.id);
   const rowId=old?old.id:uid('opp_');
   upsert.run({rowId,sourceKey:source.key,externalId:item.id,title:item.title,authority:item.authority||source.authority,
    country:item.country||source.country||'JO',sector:item.sector||null,tenderNumber:item.tenderNumber||null,
    summary:item.summary||null,publishedAt:item.publishedAt||null,closingAt:item.closingAt||null,
    sourceUrl:item.sourceUrl||source.url,applicationUrl:item.applicationUrl||null,status:item.status||'open',
    language:item.language||'ar',detailsJson:item.details?JSON.stringify(item.details):null});
   if(old)updated++;else added++;
  }
  return{added,updated};
 });
 return{...tx(items),received:items.length,normalized:items.length,source:source.key,sourceUrl:source.url};
}
async function syncExtraSources({keys=null,file=DATA_PATH}={}){
 const sources=loadSources(file).filter(s=>!keys||keys.includes(s.key)),results={};
 if(!sources.length)return{ok:true,skipped:true,source:'extra-sources',message:'لا توجد مصادر إضافية مفعّلة حالياً.',received:0,added:0,updated:0,succeeded:0,failed:0,sources:results};
 for(let i=0;i<sources.length;i+=3){
  const batch=await Promise.all(sources.slice(i,i+3).map(async s=>{
   try{return[s.key,{ok:true,...await syncExtraSource(s)}];}
   catch(e){return[s.key,{ok:false,error:String(e.message||e).slice(0,240)}];}
  }));
  for(const [k,v] of batch)results[k]=v;
 }
 const vals=Object.values(results),failed=vals.filter(r=>!r.ok).length,sum=f=>vals.reduce((n,r)=>n+(Number(r[f])||0),0);
 return{ok:failed===0,partial:failed>0,source:'extra-sources',sources:results,received:sum('received'),added:sum('added'),updated:sum('updated'),succeeded:vals.length-failed,failed};
}
module.exports={loadSources,parseExtra,syncExtraSource,syncExtraSources,DATA_PATH};
