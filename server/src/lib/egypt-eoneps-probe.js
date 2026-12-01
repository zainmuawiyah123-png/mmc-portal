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
  const cookie=(typeof response.headers.getSetCookie==='function'?response.headers.getSetCookie():[response.headers.get('set-cookie')||'']).map(v=>String(v).split(';')[0]).filter(Boolean).join('; ');
  const csrf=(html.match(/name=["']_csrf["'][^>]*value=["']([^"']+)/i)||[])[1]||'';
  const formMain=(html.match(/<form name="frm"[^>]*>[\s\S]*?<\/form>/i)||[])[0]||'';
  const formDetail=(html.match(/<form id="movefrm"[^>]*>[\s\S]*?<\/form>/i)||[])[0]||'';
  const operationNo=(html.match(/fn_moveDetail\(['"]([^'"]+)['"]\)/i)||[])[1]||'';
  let detailProbe=null;
  if(cookie&&csrf&&operationNo){
   const body=new URLSearchParams({_csrf:csrf,searchConditions:'',currentPageNo:'1',opNo:operationNo,opStageCd:'',acesType:'CMPY'});
   const dr=await fetch(new URL('/eb/operation/moveOpSuplrDetail.do',OPERATIONS_URL),{method:'POST',headers:{Accept:'text/html,application/xhtml+xml','Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',Cookie:cookie,Origin:'https://www.eps-gags.gov.eg',Referer:OPERATIONS_URL,'User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},body:body.toString(),signal:controller.signal,redirect:'follow'});
   const dh=await dr.text();
   const text=clean(dh);
   const dlinks=[...dh.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map(m=>({href:m[1].slice(0,400),label:clean(m[2]).slice(0,100)})).slice(0,80);
   const dscript=[...dh.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).join('\\n');
   const dfunc=[...dscript.matchAll(/function\s+([\w$]+)\s*\([^)]*\)\s*\{[\s\S]{0,1800}?\}/g)].map(m=>m[0].slice(0,1800)).filter(x=>/file|down|attach|doc|detail/i.test(x)).slice(0,30);
   const dclick=[...dh.matchAll(/on(?:click|change)=["']([^"']{0,300})["']/gi)].map(m=>m[1]).filter(x=>/file|down|attach|doc/i.test(x)).slice(0,50);
   const dsnips=['Operation specification documents','Request for Proposal','Final budget upload template'].map(term=>{const i=dh.indexOf(term);return i>=0?dh.slice(Math.max(0,i-1000),i+2200):''}).filter(Boolean);
   detailProbe={status:dr.status,finalUrl:dr.url,contentType:dr.headers.get('content-type'),bytes:Buffer.byteLength(dh),text:text.slice(0,7000),links:dlinks,functions:dfunc,onclick:dclick,documentSnippets:dsnips,formSnippet:dh.match(/<form[^>]*>[\s\S]*?<\/form>/i)?.[0]?.slice(0,5000)||''};
  }
  const scripts=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).join('\n');
  const functions=[...scripts.matchAll(/function\s+([\w$]+)\s*\([^)]*\)\s*\{[\s\S]{0,1800}?\}/g)].map(m=>m[0].slice(0,1800)).filter(x=>/page|move|search|detail|notice/i.test(x)).slice(0,25);
  const tableSnippets=[...html.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)].slice(-12).map(m=>m[0].slice(0,2200));
  const result={status:response.status,ok:response.ok,finalUrl:response.url,contentType:response.headers.get('content-type'),bytes:Buffer.byteLength(html),rowCount:rows.length,parsedRows:parsed.slice(0,80),formTags,hidden,paging,links,onclick,functions,tableSnippets,formMain:formMain.slice(0,6000),formDetail:formDetail.slice(0,4000),detailProbe,elapsedMs:Date.now()-started};
  console.log('[EGYPT-EONEPS-OPERATIONS-PROBE] '+JSON.stringify(result));return result;
 }catch(err){const result={ok:false,error:err.cause?.code||err.name,message:String(err.message||err).slice(0,180),elapsedMs:Date.now()-started};console.error('[EGYPT-EONEPS-OPERATIONS-PROBE] '+JSON.stringify(result));return result}
 finally{clearTimeout(timer)}
}
module.exports={probeEgyptOperations,OPERATIONS_URL};
