'use strict';
// Temporary read-only connectivity and HTML-shape probe for Egypt's official EONEPS portal.
// Does not authenticate, submit forms, download documents, or write to the database.
const LIST_URL='https://www.eps-gags.gov.eg/pt/anoncemt/selectPtOpNoticeList.do?menuId=PT01000000&subMenuId=PT01011100&uperMenuId=PT01010000';
const clean=s=>String(s||'').replace(/<script[\\s\\S]*?<\\/script>/gi,' ').replace(/<style[\\s\\S]*?<\\/style>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/\\s+/g,' ').trim();
async function probeEgyptEoneps(){
 const started=Date.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 try{
  const response=await fetch(LIST_URL,{headers:{Accept:'text/html,application/xhtml+xml','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},signal:controller.signal,redirect:'follow'});
  const html=await response.text();
  const rows=String(html).match(/<tr\\b[\\s\\S]*?<\\/tr>/gi)||[];
  const sample=[];
  for(const tr of rows){
   const cells=[...tr.matchAll(/<td\\b[^>]*>([\\s\\S]*?)<\\/td>/gi)].map(m=>clean(m[1])).filter(Boolean);
   if(cells.length>=4)sample.push({cells:cells.slice(0,6),links:[...tr.matchAll(/<a\\b[^>]*href=["']([^"']+)["'][^>]*>([\\s\\S]*?)<\\/a>/gi)].slice(0,3).map(m=>({href:m[1],label:clean(m[2])}))});
   if(sample.length>=5)break;
  }
  console.log('[EGYPT-EONEPS-PROBE] '+JSON.stringify({requested:LIST_URL,finalUrl:response.url,status:response.status,ok:response.ok,contentType:response.headers.get('content-type'),bytes:Buffer.byteLength(html),tableRows:rows.length,sample,elapsedMs:Date.now()-started}));
  return {ok:response.ok,status:response.status,bytes:Buffer.byteLength(html),tableRows:rows.length};
 }catch(err){
  console.error('[EGYPT-EONEPS-PROBE] '+JSON.stringify({requested:LIST_URL,ok:false,error:err.cause?.code||err.name,message:String(err.message||err).slice(0,180),elapsedMs:Date.now()-started}));
  return {ok:false,error:err.message||String(err)};
 }finally{clearTimeout(timer);}
}
module.exports={probeEgyptEoneps,LIST_URL};
