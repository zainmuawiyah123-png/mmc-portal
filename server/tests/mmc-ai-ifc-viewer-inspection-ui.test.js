'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const {chromium}=require('playwright');

test('real MMC BIM viewer loads IFC inventory, requests the selected element, and renders its property sets',async()=>{
 const html=fs.readFileSync(path.join(__dirname,'../../webpages/technical-proposal-kit_v5/mmc-ai/bim-viewer.html'),'utf8');
 const requests=[];
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  res.setHeader('content-type','application/json; charset=utf-8');
  if(url.pathname==='/'){
   res.setHeader('content-type','text/html; charset=utf-8');res.end(html);return;
  }
  if(url.pathname==='/api/auth/me'){res.end(JSON.stringify({user:{id:'u1',name:'BIM Test'}}));return;}
  if(url.pathname==='/api/mmc-ai/projects'){res.end(JSON.stringify({projects:[{id:'p1',name:'Inspection project',role:'viewer'}]}));return;}
  if(url.pathname==='/api/mmc-ai/projects/p1/bim/models'){res.end(JSON.stringify({models:[{id:'m1',original_name:'architecture.ifc',model_format:'ifc',discipline:'architecture',size_bytes:1024,created_at:'2027-01-01'}]}));return;}
  if(url.pathname==='/api/mmc-ai/projects/p1/bim/models/m1/inspect'){
   const elementId=url.searchParams.get('elementId');requests.push(elementId);
   const element={entityId:101,guid:'2Qx$fixture-guid',type:'IFCWALL',name:'External Wall A',description:'North elevation wall',propertySets:[{name:'Pset_WallCommon',properties:[{name:'FireRating',value:{type:'IFCLABEL',value:'2HR'}},{name:'LoadBearing',value:{type:'IFCBOOLEAN',value:true}}]}],reportedQuantities:[{name:'NetSideArea',value:18.4,unit:'m2'}]};
   const inspection={records:25,schema:'IFC4',lengthUnit:'m',entityCounts:{IFCWALL:1},elements:elementId?[element]:[element]};
   res.end(JSON.stringify({model:{id:'m1',name:'architecture.ifc',format:'ifc'},inspection}));return;
  }
  res.statusCode=404;res.end(JSON.stringify({error:{message:'Not found'}}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port,{waitUntil:'load'});
  await page.waitForFunction(()=>document.querySelector('#project option[value="p1"]'));
  await page.selectOption('#project','p1');
  await page.waitForFunction(()=>document.querySelector('#model option[value="m1"]'));
  await page.selectOption('#model','m1');
  await page.waitForFunction(()=>document.querySelector('#elementSelect option[value="101"]'));
  assert.equal(await page.locator('#elementInspection').isVisible(),true);
  await page.selectOption('#elementSelect','101');
  await page.waitForFunction(()=>document.querySelector('#elementProperties pre')?.textContent.includes('FireRating'));
  const rendered=await page.locator('#elementProperties').innerText();
  assert.match(rendered,/External Wall A/);
  assert.match(rendered,/Pset_WallCommon/);
  assert.match(rendered,/FireRating/);
  assert.match(rendered,/2HR/);
  assert.match(rendered,/LoadBearing/);
  assert.match(rendered,/NetSideArea/);
  assert.ok(requests.includes('101'),'selecting an element must call the secured element-specific /inspect endpoint');
 }finally{
  if(browser)await browser.close();
  await new Promise(resolve=>server.close(resolve));
 }
});
