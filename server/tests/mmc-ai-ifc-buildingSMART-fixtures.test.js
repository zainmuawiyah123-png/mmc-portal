'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {parseIfc}=require('../src/lib/mmc-ai/ifc-inspector');
const {inspectIfc}=require('../src/lib/mmc-ai/ifc-element-index');
const fixtures=path.join(__dirname,'fixtures','ifc');
const cases=[
 ['building-architecture.ifc','architecture'],
 ['building-structural.ifc','structural'],
 ['building-hvac.ifc','hvac']
];
for(const [file,discipline] of cases){
 test('buildingSMART IFC2x3 '+discipline+' fixture parses in both inventory implementations',()=>{
  const source=fs.readFileSync(path.join(fixtures,file),'utf8');
  const primary=parseIfc(source);
  const index=inspectIfc(source);
  assert.match(primary.schema,/IFC2X3/i);
  assert.ok(primary.records>20,'expected real STEP entity records');
  assert.ok(primary.buildingElementCount>0,'expected recognized building elements');
  assert.ok(primary.spatialStructure.length>0,'expected spatial structure');
  assert.ok(['m','mm','cm'].includes(primary.lengthUnit),'expected declared length units');
  assert.ok(index.records>20,'index parser should enumerate STEP records');
  assert.ok(index.elementCount>0,'index parser should identify building elements');
  assert.equal(index.capabilities.geometryReconstruction,false);
  assert.equal(index.capabilities.quantityCalculation,false);
  assert.equal(index.capabilities.clashDetection,false);
  if(discipline==='architecture'){
   assert.ok(index.reportedQuantities.length>0,'should extract quantities declared in IfcElementQuantity');
   assert.ok(index.reportedQuantities.some(q=>q.source==='ifc-reported'&&q.approved===false));
   assert.equal(index.quantitySummary.geometryCalculated,false);
  }
 });
}
