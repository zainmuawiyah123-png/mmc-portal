'use strict';
const sources=[
 {name:'JPRC',url:'https://www.jopetrol.jo/AR/Modules/Tenders'},
 {name:'APC',url:'https://arabpotash.com/EN/Modules/Tenders'}
];
const headers={Accept:'text/html,application/xhtml+xml','User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36'};
(async()=>{
 let failed=false;
 for(const source of sources){
  try{
   const response=await fetch(source.url,{headers,redirect:'follow'});
   const html=await response.text();
   const matches=[...html.matchAll(/Page\s*\d+\s*of\s*\d+|صفحة\s*\d+\s*من\s*\d+|__doPostBack|__EVENTTARGET|Page\$\w+|pager|pagination/gi)];
   const contexts=matches.slice(-30).map(m=>html.slice(Math.max(0,m.index-350),Math.min(html.length,m.index+650)).replace(/\s+/g,' ').slice(0,1000));
   const controls=[...html.matchAll(/<(?:input|select|option|button|a)\b[^>]*>/gi)].map(m=>m[0]).filter(x=>/page|next|pager|__doPostBack|submit|ctl\d+/i.test(x)).slice(-50);
   console.log(source.name,JSON.stringify({http:response.status,url:response.url,bytes:html.length,contexts,controls}));
   if(!response.ok)failed=true;
  }catch(e){failed=true;console.log(source.name+'_ERROR',String(e));}
 }
 if(failed)process.exitCode=1;
})();