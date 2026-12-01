'use strict';
// Read-only connectivity and HTML-shape probe for Egypt's official EONEPS portal.
// Does not authenticate, submit forms, download documents, or write to the database.
const LIST_URL='https://www.eps-gags.gov.eg/pt/anoncemt/selectPtOpNoticeList.do?menuId=PT01000000&subMenuId=PT01011100&uperMenuId=PT01010000';
const clean=s=>String(s||'').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/\s+/g,' ').trim();
async function probeEgyptEoneps(){
 const started=Date.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
 try{
  const response=await fetch(LIST_URL,{headers:{Accept:'text/html,application/xhtml+xml','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},signal:controller.signal,redirect:'follow'});
  const html=await response.text();
  const rows=String(html).match(/<tr\b[\s\S]*?<\/tr>/gi)||[];
  const sample=[];
  for(const tr of rows){
   const cells=[...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>clean(m[1])).filter(Boolean);
   if(cells.length>=3)sample.push({cells:cells.slice(0,8),links:[...tr.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].slice(0,4).map(m=>({href:m[1],label:clean(m[2])}))});
   if(sample.length>=8)break;
  }
  const rowMarkup=rows.filter(tr=>/Announcement/i.test(clean(tr))).slice(0,3).map(tr=>tr.slice(0,5000));
  const formMarkup=html.split(/<form\b/i).slice(1,6).map(part=>('<form'+part.split(/<\/form>/i)[0]+'</form>').slice(0,2500));
  const scriptHints=html.split(/<script\b[^>]*>/i).slice(1).map(part=>part.split(/<\/script>/i)[0]).filter(s=>/notice|detail|operation|select|view|move|submit/i.test(s)).map(s=>s.slice(0,1800)).slice(0,8);
  const result={requested:LIST_URL,finalUrl:response.url,status:response.status,ok:response.ok,contentType:response.headers.get('content-type'),bytes:Buffer.byteLength(html),tableRows:rows.length,sample,rowMarkup,formMarkup,scriptHints,elapsedMs:Date.now()-started};
  console.log('[EGYPT-EONEPS-PROBE] '+JSON.stringify(result));
  return result;
 }catch(err){
  const result={requested:LIST_URL,ok:false,error:err.cause?.code||err.name,message:String(err.message||err).slice(0,180),elapsedMs:Date.now()-started};
  console.error('[EGYPT-EONEPS-PROBE] '+JSON.stringify(result));
  return result;
 }finally{clearTimeout(timer);}
}
module.exports={probeEgyptEoneps,LIST_URL};
