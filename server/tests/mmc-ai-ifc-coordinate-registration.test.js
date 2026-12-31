'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {assertSharedCoordinateReference,normalizeReference,extractRegistration,applyMapConversionToMeshes}=require('../src/lib/mmc-ai/ifc-coordinate-registration');

function ifc({crs='EPSG:1234',east=100,north=200,height=0,axisA=1,axisO=0,scale=1,mapUnit='#4',unitPrefix='
 return `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECTEDCRS('${crs}',$,$,$,$,$,${mapUnit});
#2=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,$,$);
#3=IFCMAPCONVERSION(#2,#1,${east},${north},${height},${axisA},${axisO},${scale});
#4=IFCSIUNIT(*,.LENGTHUNIT.,${unitPrefix},.METRE.);
ENDSEC;
END-ISO-10303-21;`;
}
const model={model_reference:'Project CRS / Origin 01'};
function captureError(fn){try{fn();}catch(error){return error;}throw new Error('Expected operation to throw.');}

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
 assert.equal(result.validation,'matching-target-ifc-projected-crs');
 assert.equal(result.geometricallyVerified,false);
 assert.deepEqual(result.mapConversionA,[100,200,0,1,0,1]);
 assert.deepEqual(result.mapConversionB,[100,200,0,1,0,1]);
});
test('rejects a different projected CRS despite identical user labels',()=>{
 const error=captureError(()=>assertSharedCoordinateReference(model,model,ifc(),ifc({crs:'EPSG:9999'})));
 assert.equal(error.code,'BIM_IFC_GEOREFERENCING_MISMATCH');
});
test('accepts distinct per-model map conversions when both target the same projected CRS',()=>{
 const result=assertSharedCoordinateReference(model,model,ifc(),ifc({east:101,north:201,axisA:0,axisO:1,scale:0.999}));
 assert.deepEqual(result.mapConversionA,[100,200,0,1,0,1]);
 assert.deepEqual(result.mapConversionB,[101,201,0,0,1,0.999]);
});
test('applies map conversion to mesh vertices and recalculates bounds without Float32 precision loss',()=>{
 const mesh={positions:new Float32Array([1,2,3,-1,0,2]),normals:new Float32Array([1,0,0,0,1,0]),min:[-1,0,2],max:[1,2,3]};
 const result=applyMapConversionToMeshes([mesh],{target:'EPSG:1234',transform:[1000,2000,30,0,1,2],mapUnitToMetres:1});
 assert.equal(result.applied,true);
 assert.deepEqual(Array.from(mesh.positions),[996,2002,36,1000,1998,34]);
 assert.deepEqual(mesh.min,[996,1998,34]);
 assert.deepEqual(mesh.max,[1000,2002,36]);
 assert.deepEqual(Array.from(mesh.normals),[0,1,0,-1,0,0]);
});
test('converts millimetre projected CRS map units to metres',()=>{
 const result=extractRegistration(ifc({unitPrefix:'.MILLI.'}));
 assert.equal(result.mapUnitToMetres,0.001);
});
test('rejects projected CRS without a supported map length unit',()=>{
 assert.equal(extractRegistration(ifc({mapUnit:'
 const result=extractRegistration(ifc());
 assert.ok(result.target.includes('EPSG:1234'));
 assert.equal(result.transform[0],100);
 assert.equal(result.mapUnitToMetres,1);
 assert.equal(normalizeReference('  EPSG: 123  '),'epsg: 123');
});
}={}) {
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
const model={model_reference:'Project CRS / Origin 01'};
function captureError(fn){try{fn();}catch(error){return error;}throw new Error('Expected operation to throw.');}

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
 assert.equal(result.validation,'matching-target-ifc-projected-crs');
 assert.equal(result.geometricallyVerified,false);
 assert.deepEqual(result.mapConversionA,[100,200,0,1,0,1]);
 assert.deepEqual(result.mapConversionB,[100,200,0,1,0,1]);
});
test('rejects a different projected CRS despite identical user labels',()=>{
 const error=captureError(()=>assertSharedCoordinateReference(model,model,ifc(),ifc({crs:'EPSG:9999'})));
 assert.equal(error.code,'BIM_IFC_GEOREFERENCING_MISMATCH');
});
test('accepts distinct per-model map conversions when both target the same projected CRS',()=>{
 const result=assertSharedCoordinateReference(model,model,ifc(),ifc({east:101,north:201,axisA:0,axisO:1,scale:0.999}));
 assert.deepEqual(result.mapConversionA,[100,200,0,1,0,1]);
 assert.deepEqual(result.mapConversionB,[101,201,0,0,1,0.999]);
});
test('applies map conversion to mesh vertices and recalculates bounds without Float32 precision loss',()=>{
 const mesh={positions:new Float32Array([1,2,3,-1,0,2]),normals:new Float32Array([1,0,0,0,1,0]),min:[-1,0,2],max:[1,2,3]};
 const result=applyMapConversionToMeshes([mesh],{target:'EPSG:1234',transform:[1000,2000,30,0,1,2]});
 assert.equal(result.applied,true);
 assert.deepEqual(Array.from(mesh.positions),[996,2002,36,1000,1998,34]);
 assert.deepEqual(mesh.min,[996,1998,34]);
 assert.deepEqual(mesh.max,[1000,2002,36]);
 assert.deepEqual(Array.from(mesh.normals),[0,1,0,-1,0,0]);
});
test('extracts registration and normalizes a declared reference label',()=>{
 const result=extractRegistration(ifc());
 assert.ok(result.target.includes('EPSG:1234'));
 assert.equal(result.transform[0],100);
 assert.equal(normalizeReference('  EPSG: 123  '),'epsg: 123');
});
})),null);
});
test('extracts registration, reads projected CRS map units, and normalizes a declared reference label',()=>{
 const result=extractRegistration(ifc());
 assert.ok(result.target.includes('EPSG:1234'));
 assert.equal(result.transform[0],100);
 assert.equal(result.mapUnitToMetres,1);
 assert.equal(normalizeReference('  EPSG: 123  '),'epsg: 123');
});
}={}) {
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
const model={model_reference:'Project CRS / Origin 01'};
function captureError(fn){try{fn();}catch(error){return error;}throw new Error('Expected operation to throw.');}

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
 assert.equal(result.validation,'matching-target-ifc-projected-crs');
 assert.equal(result.geometricallyVerified,false);
 assert.deepEqual(result.mapConversionA,[100,200,0,1,0,1]);
 assert.deepEqual(result.mapConversionB,[100,200,0,1,0,1]);
});
test('rejects a different projected CRS despite identical user labels',()=>{
 const error=captureError(()=>assertSharedCoordinateReference(model,model,ifc(),ifc({crs:'EPSG:9999'})));
 assert.equal(error.code,'BIM_IFC_GEOREFERENCING_MISMATCH');
});
test('accepts distinct per-model map conversions when both target the same projected CRS',()=>{
 const result=assertSharedCoordinateReference(model,model,ifc(),ifc({east:101,north:201,axisA:0,axisO:1,scale:0.999}));
 assert.deepEqual(result.mapConversionA,[100,200,0,1,0,1]);
 assert.deepEqual(result.mapConversionB,[101,201,0,0,1,0.999]);
});
test('applies map conversion to mesh vertices and recalculates bounds without Float32 precision loss',()=>{
 const mesh={positions:new Float32Array([1,2,3,-1,0,2]),normals:new Float32Array([1,0,0,0,1,0]),min:[-1,0,2],max:[1,2,3]};
 const result=applyMapConversionToMeshes([mesh],{target:'EPSG:1234',transform:[1000,2000,30,0,1,2]});
 assert.equal(result.applied,true);
 assert.deepEqual(Array.from(mesh.positions),[996,2002,36,1000,1998,34]);
 assert.deepEqual(mesh.min,[996,1998,34]);
 assert.deepEqual(mesh.max,[1000,2002,36]);
 assert.deepEqual(Array.from(mesh.normals),[0,1,0,-1,0,0]);
});
test('extracts registration and normalizes a declared reference label',()=>{
 const result=extractRegistration(ifc());
 assert.ok(result.target.includes('EPSG:1234'));
 assert.equal(result.transform[0],100);
 assert.equal(normalizeReference('  EPSG: 123  '),'epsg: 123');
});
