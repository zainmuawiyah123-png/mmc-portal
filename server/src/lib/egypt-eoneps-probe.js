'use strict';
const URL_LIST='https://www.eps-gags.gov.eg/eb/operation/moveAnoncemtSuplrList.do?subMenuId=EB01030700';
const clean=s=>String(s||'').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<br\s*\/?>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/\s+/g,' ').trim();
function getCookies(r){const a=typeof r.headers.getSetCookie==='function'?r.headers.getSetCookie():[r.headers.get('set-cookie')||''];return a.map(v=>String(v).split(';')[0]).filter(Boolean).join('; ')}
function parseRows(html){return (html.match(/<tr\b[\s\S]*?<\/tr>/gi)||[]).map(tr=>{const cells=[...tr.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m=>clean(m[1]));const op=(tr.match(/fn_moveDetail\(['"]([^'"]+)['"]\)/i)||[])[1]||'';return {cells,operationNo:op}}).filter(r=>r.operationNo&&r.cells.length>=8)}
async function probeEgyptOperations(){
 const started=Date.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),50000);
 try{
  const first=await fetch(URL_LIST,{headers:{Accept:'text/html,application/xhtml+xml','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},signal:controller.signal});
  const html=await first.text(),cookie=getCookies(first),csrf=(html.match(/name=["']_csrf["'][^>]*value=["']([^"']+)/i)||[])[1]||'';
  const utilResponse=await fetch('https://www.eps-gags.gov.eg/js/utils.js',{headers:{Cookie:cookie,'User-Agent':'Mozilla/5.0'},signal:controller.signal});
  const utilText=await utilResponse.text();
  const utilAt=utilText.indexOf('util_initCompSearchConditionsCurrentFrame');
  const addAt=utilText.indexOf('function util_addElementValue');
  const addSnippet=addAt>=0?utilText.slice(addAt,addAt+6000):'not found';

  const utilsPreview={status:utilResponse.status,bytes:Buffer.byteLength(utilText),contains:utilAt>=0,snippet:utilAt>=0?utilText.slice(Math.max(0,utilAt-1000),utilAt+5000):utilText.slice(0,1000)};

  const searchFunctions=[...utilText.matchAll(/function\\s+util_initCompSearchConditionsCurrentFrame[\\s\\S]{0,5000}?\\n\\}/g)].map(m=>m[0]).slice(0,2);
  const form=(html.match(/<form name="frm"[^>]*>[\s\S]*?<\/form>/i)||[])[0]||'';
  const controls=[];
  const controlRe=/<input\b([^>]*)>|<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  for(const m of form.matchAll(controlRe)){
   if(m[1]!==undefined){
    const attrs=m[1],name=(attrs.match(/\bname=["']([^"']+)["']/i)||[])[1];
    if(!name)continue;
    const value=(attrs.match(/\bvalue=["']([^"']*)["']/i)||[])[1]||'';
    controls.push([name,value]);
   }else{
    const attrs=m[2],name=(attrs.match(/\bname=["']([^"']+)["']/i)||[])[1];
    if(!name)continue;
    const opts=[...m[3].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)];
    const selected=opts.find(o=>/\bselected\b/i.test(o[1]))||opts[0];
    if(selected){const value=(selected[1].match(/\bvalue=["']([^"']*)["']/i)||[])[1]||clean(selected[2]);controls.push([name,value]);}
   }
  }
  const fields=new URLSearchParams();
  for(const [name,value] of controls)fields.append(name,value);
  fields.set('_csrf',csrf);fields.set('currentPageNo','1');fields.set('recordCountPerPage','100');
  fields.set('srchSubmDlineFromDt','01/12/2026');fields.set('srchSubmDlineToDt','01/03/2027');
  const searchConditions=controls.filter(([name])=>!['_csrf','currentPageNo','searchConditions'].includes(name)).map(([name,value])=>'[sep]'+name+'[sep]'+(name==='recordCountPerPage'?'100':name==='srchSubmDlineFromDt'?'01/12/2026':name==='srchSubmDlineToDt'?'01/03/2027':value)).join('');
  fields.set('searchConditions',searchConditions);
  const post=await fetch(URL_LIST,{method:'POST',headers:{Accept:'text/html,application/xhtml+xml','Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',Cookie:cookie,Origin:'https://www.eps-gags.gov.eg',Referer:URL_LIST,'User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},body:fields.toString(),signal:controller.signal});
  const resultHtml=await post.text(),rows=parseRows(resultHtml);
  const pager=(resultHtml.match(/<[^>]*(?:paging|pagination)[^>]*>[\s\S]{0,5000}?<\/[^>]+>/gi)||[]).map(clean).slice(0,5);
  const pageNumbers=[...resultHtml.matchAll(/fn_pageview\(['"]?(\d+)['"]?\)/gi)].map(m=>Number(m[1]));
  const controlsInfo=[...form.matchAll(/<(?:input|select|textarea)\b[^>]*>/gi)].map(m=>m[0].slice(0,500)).slice(0,100);
  const scriptSrc=[...html.matchAll(/<script\b[^>]*src=["']([^"']+)["']/gi)].map(m=>m[1]).slice(0,100);
  const pagerContext=[...resultHtml.matchAll(/.{0,250}(?:0 results|results|fn_pageview|pagination|paging).{0,400}/gi)].map(m=>clean(m[0])).slice(0,25);
  const result={status:post.status,ok:post.ok,bytes:Buffer.byteLength(resultHtml),addSnippet,utilsPreview,searchFunctions,controlOrder:controls.map(x=>x[0]),searchConditionsLength:searchConditions.length,formFieldNames:[...fields.keys()],dateFrom:fields.get('srchSubmDlineFromDt'),dateTo:fields.get('srchSubmDlineToDt'),pageSize:fields.get('recordCountPerPage'),recordsOnPage:rows.length,records:rows.slice(0,100),pageNumbers:[...new Set(pageNumbers)].sort((a,b)=>a-b),pager,controlsInfo,scriptSrc,pagerContext,elapsedMs:Date.now()-started};
  console.log('[EGYPT-EONEPS-WIDE-SEARCH] '+JSON.stringify(result));return result;
 }catch(e){const result={ok:false,error:e.cause?.code||e.name,message:String(e.message||e).slice(0,180)};console.error('[EGYPT-EONEPS-WIDE-SEARCH] '+JSON.stringify(result));return result}
 finally{clearTimeout(timer)}
}
module.exports={probeEgyptOperations,OPERATIONS_URL:URL_LIST};
