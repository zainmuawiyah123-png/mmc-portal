'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const {convertIfcToGlb}=require('../src/lib/mmc-ai/ifc-glb-preview');
const {inspectIfc}=require('../src/lib/mmc-ai/ifc-element-index');
const {Router}=require('express');
const express=require('express');
const vm=require('node:vm');
const {chromium}=require('playwright');

test('real Chromium model-viewer hit-testing resolves a clicked IFC surface to its original element identity',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'fixtures','ifc','building-architecture.ifc'));
 const converted=await convertIfcToGlb(source,{maxTriangles:12000});
 const jsonLength=converted.buffer.readUInt32LE(12);
 const gltf=JSON.parse(converted.buffer.toString('utf8',20,20+jsonLength).replace(/[\\u0000\\u0020]+$/g,''));
 const expected=new Set(gltf.meshes.map(mesh=>'MMC_IFC_EXPRESS_ID_'+mesh.extras.ifcExpressID));
 assert.ok(expected.size>0,'fixture must contain identifiable IFC elements');
 const server=http.createServer((req,res)=>{
  if(req.url==='/model.glb'){res.writeHead(200,{'content-type':'model/gltf-binary','content-length':converted.buffer.length,'access-control-allow-origin':'*'});res.end(converted.buffer);return;}
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
  res.end(`<!doctype html><html><head><script type="module" src="https://ajax.googleapis.com/ajax/libs/model-viewer/4.0.0/model-viewer.min.js"></script></head><body style="margin:0"><model-viewer id="viewer" src="/model.glb" camera-controls style="width:900px;height:700px;background:#fff"></model-viewer></body></html>`);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  const page=await browser.newPage({viewport:{width:1000,height:800}});
  await page.goto('http://127.0.0.1:'+server.address().port,{waitUntil:'networkidle',timeout:60000});
  await page.waitForFunction(()=>{const v=document.querySelector('#viewer');return v&&v.loaded&&v.model;},{timeout:60000});
  const picked=await page.evaluate(()=>{
   const viewer=document.querySelector('#viewer'),rect=viewer.getBoundingClientRect();
   for(let y=Math.floor(rect.top+8);y<rect.bottom-8;y+=5){
    for(let x=Math.floor(rect.left+8);x<rect.right-8;x+=5){
     const material=viewer.materialFromPoint(x,y);
     if(material?.name?.startsWith('MMC_IFC_EXPRESS_ID_')){
      const hit=viewer.positionAndNormalFromPoint(x,y);
      if(hit)return {name:material.name,position:hit.position.toString()};
     }
    }
   }
   return null;
  });
  assert.ok(picked,'Chromium must find a rendered IFC surface using model-viewer.materialFromPoint');
  assert.ok(expected.has(picked.name),'picked material must map to an IFC ExpressID embedded in the source GLB');
  assert.match(picked.name,/^MMC_IFC_EXPRESS_ID_\d+$/);
  assert.ok(picked.position,'picked point must expose a 3D position');
  // Follow the real ExpressID produced by Chromium into the IFC STEP inspector,
  // matching the element-specific payload consumed by the UI's /inspect endpoint.
  const selectedId=Number(picked.name.slice('MMC_IFC_EXPRESS_ID_'.length));
  const inspection=inspectIfc(source.toString('utf8'),{elementId:selectedId});
  assert.equal(inspection.elements.length,1,'picked ExpressID must resolve to exactly one IFC element');
  assert.equal(inspection.elements[0].entityId,selectedId,'inspection response must preserve the picked IFC identity');
  assert.ok(Array.isArray(inspection.elements[0].propertySets),'element inspection must expose a property-set collection');
 }finally{
  if(browser)await browser.close();
  await new Promise(resolve=>server.close(resolve));
 }
});
