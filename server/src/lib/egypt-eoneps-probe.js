'use strict';
// Preview-only diagnostic: verify the official EONEPS public notice detail flow.
// Read-only GET/POST navigation; no login, bid submission, or database writes.
const LIST_URL='https://www.eps-gags.gov.eg/pt/anoncemt/selectPtOpNoticeList.do?menuId=PT01000000&subMenuId=PT01011100&uperMenuId=PT01010000';
const clean=s=>String(s||'').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/\s+/g,' ').trim();
function cookiesFrom(response){
 const values=typeof response.headers.getSetCookie==='function'?response.headers.getSetCookie():[response.headers.get('set-cookie')||''];
 return values.map(v=>String(v).split(';')[0]).filter(Boolean).join('; ');
}
async function probeEgyptEoneps(){
 const started=Date.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
 try{
  const list=await fetch(LIST_URL,{headers:{Accept:'text/html,application/xhtml+xml','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},signal:controller.signal,redirect:'follow'});
  const html=await list.text(),cookie=cookiesFrom(list);
  const csrf=(html.match(/<form[^>]*id=["']frm["'][\s\S]*?<input[^>]*name=["']_csrf["'][^>]*value=["']([^"']+)/i)||html.match(/name=["']_csrf["'][^>]*value=["']([^"']+)/i)||[])[1]||'';
  const rows=String(html).match(/<tr\b[\s\S]*?<\/tr>/gi)||[];
  const announcements=[];
  for(const tr of rows){
   if(!/Announcement/i.test(clean(tr)))continue;
   const seq=(tr.match(/fnMoveDetail\(['"]([^'"]+)['"]\)/i)||[])[1];
   const cells=[...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>clean(m[1]));
   if(seq&&cells.length>=6)announcements.push({seq,cells});
  }
  const seq=announcements[0]?.seq||'';
  let detail=null;
  if(seq&&csrf&&cookie){
   const body=new URLSearchParams({_csrf:csrf,searchConditions:'',currentPageNo:'1',seqno:seq});
   const response=await fetch(new URL('/pt/anoncemt/movePtOpNoticeDetail.do',LIST_URL),{
    method:'POST',headers:{Accept:'text/html,application/xhtml+xml','Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',Cookie:cookie,Origin:'https://www.eps-gags.gov.eg',Referer:LIST_URL,'User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},body:body.toString(),signal:controller.signal,redirect:'follow'
   });
   const detailHtml=await response.text();
   const detailRows=[...(detailHtml.match(/<tr\b[\s\S]*?<\/tr>/gi)||[])].map(tr=>[...tr.matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)].map(m=>clean(m[1])).filter(Boolean)).filter(r=>r.length);
   const links=[...detailHtml.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map(m=>({url:(()=>{try{const u=new URL(m[1],response.url);return u.origin==='https://www.eps-gags.gov.eg'?u.toString():null}catch(_){return null}})(),label:clean(m[2])})).filter(x=>x.url).slice(0,30);
   detail={status:response.status,ok:response.ok,finalUrl:response.url,contentType:response.headers.get('content-type'),bytes:Buffer.byteLength(detailHtml),title:clean((detailHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i)||[])[1]||''),textSample:clean(detailHtml).slice(0,5000),rows:detailRows.slice(0,40),links};
  }
  const result={status:list.status,ok:list.ok,contentType:list.headers.get('content-type'),listRows:rows.length,announcementCount:announcements.length,announcements:announcements.slice(0,12),csrfFound:Boolean(csrf),sessionCookieFound:Boolean(cookie),detailSeq:seq,detail,elapsedMs:Date.now()-started};
  console.log('[EGYPT-EONEPS-DETAIL-PROBE] '+JSON.stringify(result));
  return result;
 }catch(err){
  const result={ok:false,error:err.cause?.code||err.name,message:String(err.message||err).slice(0,180),elapsedMs:Date.now()-started};
  console.error('[EGYPT-EONEPS-DETAIL-PROBE] '+JSON.stringify(result));return result;
 }finally{clearTimeout(timer);}
}

const OPERATIONS_URL='https://www.eps-gags.gov.eg/eb/operation/moveAnoncemtSuplrList.do?subMenuId=EB01030700';
async function probeEgyptOperations(){
 const started=Date.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
 try{
  const response=await fetch(OPERATIONS_URL,{headers:{Accept:'text/html,application/xhtml+xml','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},signal:controller.signal,redirect:'follow'});
  const html=await response.text(),rows=html.match(/<tr\\b[\\s\\S]*?<\\/tr>/gi)||[];
  const forms=[...html.matchAll(/<form\\b[^>]*>[\\s\\S]*?<\\/form>/gi)].map(m=>({tag:m[0].slice(0,500),hidden:[...m[0].matchAll(/<input\\b[^>]*type=[\"']hidden[\"'][^>]*>/gi)].map(x=>x[0].slice(0,250))})).slice(0,5);
  const parsed=rows.map(tr=>[...tr.matchAll(/<t[dh]\\b[^>]*>([\\s\\S]*?)<\\/t[dh]>/gi)].map(m=>clean(m[1]))).filter(r=>r.length>=6).slice(0,25);
  const pagination=[...html.matchAll(/(?:pageIndex|currentPageNo|fnPageMove|goPage|pageMove)[^\\n]{0,180}/gi)].map(m=>m[0].slice(0,180)).slice(0,30);
  const links=[...html.matchAll(/<a\\b[^>]*href=[\"']([^\"']+)[\"'][^>]*>([\\s\\S]*?)<\\/a>/gi)].map(m=>({href:m[1].slice(0,300),label:clean(m[2]).slice(0,100)})).filter(x=>x.label||/pageIndex/i.test(x.href)).slice(0,40);
  const onclick=[...html.matchAll(/on(?:click|change)=[\"']([^\"']{0,250})[\"']/gi)].map(m=>m[1]).slice(0,30);
  const result={status:response.status,ok:response.ok,finalUrl:response.url,contentType:response.headers.get('content-type'),bytes:Buffer.byteLength(html),rowCount:rows.length,parsedRows:parsed,forms,pagination,links,onclick,elapsedMs:Date.now()-started};
  console.log('[EGYPT-EONEPS-OPERATIONS-PROBE] '+JSON.stringify(result));return result;
 }catch(err){const result={ok:false,error:err.cause?.code||err.name,message:String(err.message||err).slice(0,180)};console.error('[EGYPT-EONEPS-OPERATIONS-PROBE] '+JSON.stringify(result));return result}
 finally{clearTimeout(timer)}
}
module.exports={probeEgyptEoneps,probeEgyptOperations,LIST_URL,OPERATIONS_URL};
