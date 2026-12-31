'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {convertIfcToGlb}=require('../src/lib/mmc-ai/ifc-glb-preview');
const {readGlb}=require('../src/lib/mmc-ai/glb-preview');
const {inspectIfc}=require('../src/lib/mmc-ai/ifc-element-index');
const {linkIfcQuantitiesToGeometry}=require('../src/lib/mmc-ai/ifc-quantity-linker');
const {convertGeometryQuantities}=require('../src/lib/mmc-ai/ifc-quantity-units');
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

test('real architecture, structural and HVAC IFC fixtures produce element quantities and cross-model coordination evidence',async()=>{
 const {measureElementMeshes}=require('../src/lib/mmc-ai/ifc-glb-preview');
 const {detectClashes}=require('../src/lib/mmc-ai/ifc-clash-engine');
 const models={};
 for(const discipline of ['architecture','structural','hvac']){
  const source=fs.readFileSync(path.join(fixtures,'building-'+discipline+'.ifc'));
  const result=await convertIfcToGlb(source,{maxTriangles:12000,coordinateToOrigin:false});
  assert.ok(result.geometryMeshes.length>0,discipline+' should provide mesh fragments');
  assert.ok(result.geometryQuantities.length>0,discipline+' should provide element quantities');
  assert.ok(result.geometryQuantities.every(q=>Number.isFinite(q.surfaceArea)&&q.surfaceArea>=0),discipline+' area values must be finite');
  assert.ok(result.geometryQuantities.every(q=>q.guid&&q.expressID>0),discipline+' element identity must be retained');
  models[discipline]=result;
 }
 const architectureSource=fs.readFileSync(path.join(fixtures,'building-architecture.ifc'));
 const inspection=inspectIfc(architectureSource.toString('utf8'),{includeAllElements:true});
 const calibrated=convertGeometryQuantities(models.architecture.geometryQuantities,inspection.lengthUnit);
 const linked=linkIfcQuantitiesToGeometry({geometryRows:calibrated.rows,inspection});
 assert.ok(linked.summary.linkedElementCount>0,'real IFC geometry quantities must link to the IFC element inventory');
 assert.ok(linked.summary.globalIdMatchCount>0,'real IFC geometry must link by GlobalId');
 assert.ok(linked.rows.every(row=>typeof row.semanticTakeoffStatus==='string'),'every geometry quantity row must expose an explicit discipline takeoff status');
 assert.ok(linked.rows.every(row=>row.ifcReportedQuantities.every(q=>q.approved===false)),'IFC-reported quantities must remain unapproved source evidence');
 assert.ok(linked.rows.filter(row=>row.semanticTakeoff).every(row=>row.semanticTakeoff.reviewRequired===true),'semantic takeoff must always require engineering review');
 const pairings=[['architecture','structural'],['architecture','hvac'],['structural','hvac']];
 for(const [left,right] of pairings){
  const result=detectClashes(models[left].geometryMeshes,models[right].geometryMeshes,{maxTriangleTests:50000,maxElementPairs:200,maxElementComparisons:20000,maxContainmentRayTests:10000,maxRayTests:1000});
  assert.ok(Array.isArray(result.clashes));
  assert.ok(Number.isFinite(result.summary.triangleTests));
  assert.ok(Number.isFinite(result.summary.elementComparisons));
  assert.equal(typeof result.summary.limited,'boolean');
  for(const clash of result.clashes){
   assert.ok(clash.elementA.guid||clash.elementA.expressID);
   assert.ok(clash.elementB.guid||clash.elementB.expressID);
   assert.ok(['surface-intersection','surface-contact','solid-containment','clearance-violation'].includes(clash.classification));
   assert.equal(clash.requiresEngineeringReview,true);
  }
 }
});
