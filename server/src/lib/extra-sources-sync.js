'use strict';
const fs=require('fs');
const path=require('path');
const jp=require('./jordan-public-sources-sync');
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
 return jp.persistItems(source,items,new Map());
}
async function syncExtraSources({keys=null,file=DATA_PATH}={}){
 const sources=loadSources(file).filter(s=>!keys||keys.includes(s.key)),results={};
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
