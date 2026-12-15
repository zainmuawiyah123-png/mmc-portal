'use strict';
const H={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36','Accept':'text/html,application/xhtml+xml'};
const targets=[
 {name:'JPRC',url:'https://www.jopetrol.jo/AR/Modules/Tenders',re:/\/Ar\/TendersDetails\/([^"'?#]+)/gi},
 {name:'APC',url:'https://arabpotash.com/EN/Modules/Tenders',re:/TendersDetails\?PID=(\d+)/gi}
];
function ids(h,re){return [...new Set([...h.matchAll(re)].map(m=>m[1]))]}
function decode(s){return String(s||'').replace(/&amp;/g,'&').replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"')}
function page(h){const m=h.match(/(?:Page\s*(\d+)\s*of\s*(\d+)|صفحة\s*(\d+)\s*من\s*(\d+))/i);return m?(m[1]||m[3])+'/'+(m[2]||m[4]):'unknown'}
async function jprc(t){
 const r=await fetch(t.url,{headers:H,redirect:'follow',signal:AbortSignal.timeout(25000)}),h=await r.text(),one=ids(h,t.re);
 const fm=h.match(/<form\b([^>]*)>/i);if(!fm)throw Error('JPRC no form');
 const action=decode((fm[1].match(/\baction=["']([^"']*)/i)||[])[1]||r.url),fields=[];
 for(const m of h.matchAll(/<input\b([^>]*)>/gi)){const a=m[1],type=(a.match(/\btype=["']?([^"'\s>]+)/i)||[])[1]||'text',n=(a.match(/\bname=["']([^"']+)["']/i)||[])[1],v=(a.match(/\bvalue=["']([^"']*)["']/i)||[])[1]||'';if(type.toLowerCase()==='hidden'&&n)fields.push([decode(n),decode(v)])}
 let pg=null;
 for(const m of h.matchAll(/<a\b([^>]*)href=["']javascript:__doPostBack\(&#39;([^&]+?)&#39;,&#39;([^&]*?)&#39;\)["'][^>]*>([\s\S]*?)<\/a>/gi)){if(m[4].replace(/<[^>]*>/g,'').trim()==='2'){pg={target:decode(m[2]),arg:decode(m[3])};break}}
 if(!pg)throw Error('JPRC page-2 postback not found');
 const body=new URLSearchParams(fields);body.set('__EVENTTARGET',pg.target);body.set('__EVENTARGUMENT',pg.arg);
 const cookies=typeof r.headers.getSetCookie==='function'?r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '):(r.headers.get('set-cookie')||'').split(',').map(x=>x.split(';')[0]).join('; ');
 const r2=await fetch(new URL(action,r.url),{method:'POST',headers:{...H,'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',Origin:new URL(t.url).origin,Referer:r.url,Cookie:cookies},body:body.toString(),redirect:'follow',signal:AbortSignal.timeout(25000)}),h2=await r2.text(),two=ids(h2,t.re),set=new Set(one);
 console.log('JPRC',JSON.stringify({p1:r.status,page1:page(h),items1:one.length,p2:r2.status,page2:page(h2),items2:two.length,newIds:two.filter(x=>!set.has(x)).length,sample1:one.slice(0,3),sample2:two.slice(0,3)}));
}
async function apc(t){
 const r=await fetch(t.url,{headers:H,redirect:'follow',signal:AbortSignal.timeout(25000)}),h=await r.text(),found=ids(h,t.re);
 const form=(h.match(/<form\b([^>]*)>/i)||[])[1]||'';
 const action=decode((form.match(/\baction=["']([^"']*)/i)||[])[1]||r.url),fields=[];
 for(const m of h.matchAll(/<input\b([^>]*)>/gi)){const a=m[1],type=(a.match(/\btype=["']?([^"'\s>]+)/i)||[])[1]||'text',n=(a.match(/\bname=["']([^"']+)["']/i)||[])[1],v=(a.match(/\bvalue=["']([^"']*)["']/i)||[])[1]||'';if(type.toLowerCase()==='hidden'&&n)fields.push([decode(n),decode(v)])}
 let pg=null;
 for(const m of h.matchAll(/<a\b[^>]*href=["']javascript:__doPostBack\('([^']+)','([^']*)'\)["'][^>]*>([\s\S]*?)<\/a>/gi)){if(m[3].replace(/<[^>]*>/g,'').trim()==='2'){pg={target:decode(m[1]),arg:decode(m[2])};break}}
 if(!pg)for(const m of h.matchAll(/<a\b[^>]*href=["']javascript:__doPostBack\(&#39;([^&]+?)&#39;,&#39;([^&]*?)&#39;\)["'][^>]*>([\s\S]*?)<\/a>/gi)){if(m[3].replace(/<[^>]*>/g,'').trim()==='2'){pg={target:decode(m[1]),arg:decode(m[2])};break}}
 if(!pg)throw Error('APC page-2 postback not found');
 const body=new URLSearchParams(fields);body.set('__EVENTTARGET',pg.target);body.set('__EVENTARGUMENT',pg.arg);
 const cookies=typeof r.headers.getSetCookie==='function'?r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '):(r.headers.get('set-cookie')||'').split(',').map(x=>x.split(';')[0]).join('; ');
 const r2=await fetch(new URL(action,r.url),{method:'POST',headers:{...H,'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',Origin:new URL(t.url).origin,Referer:r.url,Cookie:cookies},body:body.toString(),redirect:'follow',signal:AbortSignal.timeout(25000)}),h2=await r2.text(),two=ids(h2,t.re),set=new Set(found);
 console.log('APC',JSON.stringify({status:r.status,bytes:Buffer.byteLength(h),page1:page(h),ids1:found.length,status2:r2.status,bytes2:Buffer.byteLength(h2),page2:page(h2),ids2:two.length,newIds:two.filter(x=>!set.has(x)).length,sample1:found.slice(0,4),sample2:two.slice(0,4),target:pg.target,formAction:action}));
}
(async()=>{for(const t of targets){try{if(t.name==='JPRC')await jprc(t);else await apc(t)}catch(e){console.log(t.name+'_ERROR',e.stack||String(e))}}})();
