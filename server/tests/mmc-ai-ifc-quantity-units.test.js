'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {convertGeometryQuantities}=require('../src/lib/mmc-ai/ifc-quantity-units');
const sample=()=>[{expressID:1,surfaceArea:2,volume:3,dimensions:[1,2,3],closed:true},{expressID:2,surfaceArea:4,volume:null,dimensions:[2,2,2],closed:false}];
test('converts WebIFC metre geometry into declared millimetre quantities',()=>{const r=convertGeometryQuantities(sample(),'mm');assert.equal(r.rows[0].surfaceArea,2000000);assert.equal(r.rows[0].volume,3000000000);assert.deepEqual(r.rows[0].dimensions,[1000,2000,3000]);assert.equal(r.rows[0].surfaceAreaUnit,'mm²');assert.equal(r.units.conversionStatus,'converted-from-WebIFC-metres');});
test('converts centimetres and square/cubic scaling independently',()=>{const r=convertGeometryQuantities(sample(),'cm');assert.equal(r.rows[0].surfaceArea,20000);assert.equal(r.rows[0].volume,3000000);assert.equal(r.rows[0].dimensions[0],100);});
test('preserves null open-mesh volume and never guesses unsupported project units',()=>{const r=convertGeometryQuantities(sample(),'unknown');assert.equal(r.rows[1].volume,null);assert.equal(r.rows[0].surfaceArea,2);assert.equal(r.rows[0].geometryCoordinateUnit,'m');assert.equal(r.units.conversionStatus,'project-unit-unknown; values remain in metres');assert.equal(r.rows[0].confidence,'low');});
