'use strict';
const OPERATIONS_URL='https://www.eps-gags.gov.eg/eb/operation/moveAnoncemtSuplrList.do?subMenuId=EB01030700';
const clean=s=>String(s||'').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<br\s*\/?>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/\s+/g,' ').trim();
async function probeEgyptOperations(){
 const started=Date.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
 try{
  const response=await fetch(OPERATIONS_URL,{headers:{Accept:'text/html,application/xhtml+xml','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},signal:controller.signal,redirect:'follow'});
  const html=await response.text();
  const rows=html.match(/<tr\b[\s\S]*?<\/tr>/gi)||[];
  const parsed=rows.map(tr=>[...tr.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m=>clean(m[1]))).filter(r=>r.length>=3);
  const formTags=[...html.matchAll(/<form\b[^>]*>/gi)].map(m=>m[0]).slice(0,8);
  const hidden=[...html.matchAll(/<input\b[^>]*type=["']hidden["'][^>]*>/gi)].map(m=>m[0].slice(0,250)).slice(0,30);
  const paging=[...html.matchAll(/.{0,100}(?:pageIndex|currentPageNo|fnPageMove|goPage|pageMove|totalPage|pageSize).{0,180}/gi)].map(m=>clean(m[0])).slice(0,30);
  const links=[...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map(m=>({href:m[1].slice(0,300),label:clean(m[2]).slice(0,100)})).filter(x=>x.label||/pageIndex/i.test(x.href)).slice(0,50);
  const onclick=[...html.matchAll(/on(?:click|change)=["']([^"']{0,250})["']/gi)].map(m=>m[1]).slice(0,40);
  const scripts=[...html.matchAll(/<script[^>]*>([\\s\\S]*?)<\\/script>/gi)].map(m=>m[1]).join('\\n');
  const functions=[...scripts.matchAll(/function\\s+([\\w$]+)\\s*\\([^)]*\\)\\s*\\{[\\s\\S]{0,1800}?\\}/g)].map(m=>m[0].slice(0,1800)).filter(x=>/page|move|search|detail|notice/i.test(x)).slice(0,25);
  const tableSnippets=[...html.matchAll(/<tr\\b[\\s\\S]*?<\\/tr>/gi)].slice(-12).map(m=>m[0].slice(0,2200));
  const result={status:response.status,ok:response.ok,finalUrl:response.url,contentType:response.headers.get('content-type'),bytes:Buffer.byteLength(html),rowCount:rows.length,parsedRows:parsed.slice(0,80),formTags,hidden,paging,links,onclick,functions,tableSnippets,elapsedMs:Date.now()-started};
  console.log('[EGYPT-EONEPS-OPERATIONS-PROBE] '+JSON.stringify(result));return result;
 }catch(err){const result={ok:false,error:err.cause?.code||err.name,message:String(err.message||err).slice(0,180),elapsedMs:Date.now()-started};console.error('[EGYPT-EONEPS-OPERATIONS-PROBE] '+JSON.stringify(result));return result}
 finally{clearTimeout(timer)}
}
module.exports={probeEgyptOperations,OPERATIONS_URL};
