'use strict';
const url = 'https://www.jopetrol.jo/AR/Modules/Tenders';
const headers = { 'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36', Accept:'text/html,application/xhtml+xml' };
function decode(s) { return String(s||'').replace(/&#39;|&apos;/gi,"'").replace(/&quot;/gi,'"').replace(/&amp;/gi,'&').replace(/&#x([0-9a-f]+);/gi,(_,x)=>String.fromCharCode(parseInt(x,16))); }
function countRows(html) { return new Set([...html.matchAll(/\/Ar\/TendersDetails\/([^"'?#]+)/gi)].map(m=>decode(m[1]))).size; }
function pageNo(html) { const m=html.match(/صفحة\s*(\d+)\s*من\s*(\d+)/); return m ? m[1]+'/'+m[2] : 'unknown'; }
function extractForm(html, base) {
 const form=html.match(/<form\b([^>]*)>/i);
 if(!form) throw new Error('No ASP.NET form in listing');
 const action=(form[1].match(/\baction=["']([^"']*)/i)||[])[1]||base;
 const fields=[];
 for(const m of html.matchAll(/<input\b([^>]*)>/gi)){
   const a=m[1], type=(a.match(/\btype=["']?([^"'\s>]+)/i)||[])[1]||'text';
   if(type.toLowerCase()!=='hidden') continue;
   const name=(a.match(/\bname=["']([^"']+)["']/i)||[])[1];
   const value=(a.match(/\bvalue=["']([^"']*)["']/i)||[])[1]||'';
   if(name) fields.push([decode(name),decode(value)]);
 }
 const pager=html.match(/href=["']javascript:__doPostBack\(&#39;([^&]+?)&#39;,&#39;([^&]*?)&#39;\)["'][^>]*>\s*2\s*</i);
 if(!pager) throw new Error('Could not identify exact page-2 postback target from pager');
 return { action:new URL(decode(action),base).toString(), fields, target:decode(pager[1]), argument:decode(pager[2]) };
}
(async()=>{
 const first=await fetch(url,{headers,redirect:'follow',signal:AbortSignal.timeout(25000)});
 const html=await first.text();
 console.log('PAGE1_HTTP',first.status,'FINAL_URL',first.url,'BYTES',Buffer.byteLength(html),'PAGER',pageNo(html),'UNIQUE_TENDER_LINKS',countRows(html));
 const form=extractForm(html,first.url);
 console.log('POSTBACK_TARGET',form.target,'HIDDEN_FIELDS',form.fields.length,'FORM_ACTION',form.action);
 const body=new URLSearchParams(form.fields);
 body.set('__EVENTTARGET',form.target); body.set('__EVENTARGUMENT',form.argument);
 const cookies=typeof first.headers.getSetCookie==='function' ? first.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ') : (first.headers.get('set-cookie')||'').split(',').map(v=>v.split(';')[0]).join('; ');
 const second=await fetch(form.action,{method:'POST',headers:{...headers,'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',Origin:new URL(url).origin,Referer:first.url,Cookie:cookies},body:body.toString(),redirect:'follow',signal:AbortSignal.timeout(25000)});
 const html2=await second.text();
 console.log('PAGE2_HTTP',second.status,'FINAL_URL',second.url,'BYTES',Buffer.byteLength(html2),'PAGER',pageNo(html2),'UNIQUE_TENDER_LINKS',countRows(html2));
 const ids1=[...new Set([...html.matchAll(/\\/Ar\\/TendersDetails\\/([^\"'?#]+)/gi)].map(m=>m[1]))];
 const ids2=[...new Set([...html2.matchAll(/\\/Ar\\/TendersDetails\\/([^\"'?#]+)/gi)].map(m=>m[1]))];
 const firstSet=new Set(ids1);
 console.log('PAGE2_NEW_IDS',ids2.filter(id=>!firstSet.has(id)).length,'PAGE1_SAMPLE',JSON.stringify(ids1.slice(0,3)),'PAGE2_SAMPLE',JSON.stringify(ids2.slice(0,3)));
 const sampleLinks = [...html2.matchAll(/href=["']([^"']*\/Ar\/TendersDetails\/[^"']+)["']/gi)].slice(0,3).map(m => m[1]);
 console.log('PAGE2_SAMPLE_LINKS', JSON.stringify([...new Set(sampleLinks)]));
})().catch(e=>{console.error('DIAGNOSTIC_FAILED',e.stack||e);process.exitCode=1});
