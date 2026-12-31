'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {convertIfcToGlb}=require('../src/lib/mmc-ai/ifc-glb-preview');
const {readGlb}=require('../src/lib/mmc-ai/glb-preview');
const fixtures=path.join(__dirname,'fixtures','ifc');
for(const file of ['building-architecture.ifc','building-structural.ifc','building-hvac.ifc']){
 test('real IFC tessellated geometry converts to a valid display-only GLB: '+file,async()=>{
  const source=fs.readFileSync(path.join(fixtures,file));
  const result=await convertIfcToGlb(source,{maxTriangles:12000});
  assert.ok(result.summary.meshCount>0);
  assert.ok(result.summary.triangleCount>0);
  assert.ok(result.summary.vertexCount>0);
  assert.equal(result.summary.source,'ifc-geometry-preview');
  const preview=readGlb(result.buffer,{maxTriangles:12000});
  assert.ok(preview.summary.meshCount>0);
  assert.ok(preview.summary.triangleCount>0);
  assert.ok(preview.meshes.every(m=>m.positions.length>0&&m.indices.length>0));
 });
}
