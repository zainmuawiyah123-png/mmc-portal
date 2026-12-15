'use strict';
// Full traversal check: verifies every server-reported page and deduplicates external tender IDs.
// This revision reruns against the hardened pager-control diagnostics.
const { fetchAllAspNetPages } = require('../server/src/lib/aspnet-pager');
const sources = [
 {name:'JPRC',url:'https://www.jopetrol.jo/AR/Modules/Tenders',maxPages:9,pattern:/\/Ar\/TendersDetails\/([^"'?#]+)/gi},
 {name:'APC',url:'https://arabpotash.com/EN/Modules/Tenders',maxPages:50,pattern:/TendersDetails\?PID=(\d+)/gi}
];
const headers={Accept:'text/html,application/xhtml+xml', 'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36'};
(async()=>{
 let failed=false;
 for(const source of sources){
  try{
   const result=await fetchAllAspNetPages({url:source.url,headers,maxPages:source.maxPages,sourceName:source.name});
   const idsByPage=result.pages.map(p=>[...new Set([...p.html.matchAll(source.pattern)].map(m=>m[1]))]);
   const all=idsByPage.flat(), unique=new Set(all);
   console.log(source.name,JSON.stringify({pagesFetched:result.pages.length,pageCount:result.pageCount,pageItemCounts:idsByPage.map(x=>x.length),totalItemsAcrossPages:all.length,uniqueIds:unique.size,duplicateIdsAcrossPages:all.length-unique.size,firstPageSample:idsByPage[0].slice(0,3),lastPageSample:idsByPage.at(-1).slice(0,3)}));
   if(result.pages.length!==result.pageCount||all.length===0)throw Error('Incomplete page traversal');
  }catch(e){failed=true;console.log(source.name+'_ERROR',e.stack||String(e));}
 }
 if(failed)process.exitCode=1;
})();