'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {assertSharedCoordinateReference,normalizeReference,extractRegistration}=require('../src/lib/mmc-ai/ifc-coordinate-registration');

function ifc({crs='EPSG:1234',east=100,north=200,height=0,axisA=1,axisO=0,scale=1}={}) {
 return `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECTEDCRS('${crs}',$,$,$,$,$,$);
#2=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,$,$);
#3=IFCMAPCONVERSION(#2,#1,${east},${north},${height},${axisA},${axisO},${scale});
ENDSEC;
END-ISO-10303-21;`;
}
const model={model_reference:'Project CRS / Origin 01'};\nfunction captureError(fn){try{fn();}catch(error){return error;}throw new Error('Expected operation to throw.');}

test('requires an explicit shared model reference',()=>{
 assert.throws(()=>assertSharedCoordinateReference({model_reference:null},{model_reference:null},ifc(),ifc()),{code:'BIM_COORDINATE_REFERENCE_REQUIRED'});
});
test('rejects different user-declared references',()=>{
 assert.throws(()=>assertSharedCoordinateReference({model_reference:'A'},{model_reference:'B'},ifc(),ifc()),{code:'BIM_COORDINATE_REFERENCE_MISMATCH'});
});
test('rejects absent IFC projected CRS/map conversion rather than trusting a matching label',()=>{
 const error=captureError(()=>assertSharedCoordinateReference(model,model,ifc(),ifc().replace(/#3=IFCMAPCONVERSION[^;]+;/,'#3=IFCLOCALPLACEMENT($,$);')));
 assert.equal(error.code,'BIM_IFC_GEOREFERENCING_REQUIRED');
});
test('accepts matching IFC projected CRS and identical map conversion values',()=>{
 const result=assertSharedCoordinateReference(model,{model_reference:' project   crs / origin 01 '},ifc(),ifc());
 assert.equal(result.validation,'matching-ifc-projected-crs-and-map-conversion');
 assert.equal(result.geometricallyVerified,false);
 assert.deepEqual(result.mapConversion,[100,200,0,1,0,1]);
});
test('rejects a different projected CRS despite identical user labels',()=>{
 const error=captureError(()=>assertSharedCoordinateReference(model,model,ifc(),ifc({crs:'EPSG:9999'})));
 assert.equal(error.code,'BIM_IFC_GEOREFERENCING_MISMATCH');
});
test('rejects map origin, rotation, or scale differences',()=>{
 for(const changed of [{east:101},{north:201},{axisA:0,axisO:1},{scale:0.999}]){
  const error=captureError(()=>assertSharedCoordinateReference(model,model,ifc(),ifc(changed)));
  assert.equal(error.code,'BIM_IFC_GEOREFERENCING_MISMATCH');
 }
});
test('extracts registration and normalizes a declared reference label',()=>{
 const result=extractRegistration(ifc());
 assert.ok(result.target.includes('EPSG:1234'));
 assert.equal(result.transform[0],100);
 assert.equal(normalizeReference('  EPSG: 123  '),'epsg: 123');
});
