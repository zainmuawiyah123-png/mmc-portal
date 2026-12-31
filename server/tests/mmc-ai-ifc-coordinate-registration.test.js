'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {assertSharedCoordinateReference,normalizeReference}=require('../src/lib/mmc-ai/ifc-coordinate-registration');

test('requires an explicit shared coordinate reference before cross-model comparison',()=>{
 assert.throws(()=>assertSharedCoordinateReference({model_reference:null},{model_reference:null}),{code:'BIM_COORDINATE_REFERENCE_REQUIRED'});
 assert.throws(()=>assertSharedCoordinateReference({model_reference:'Project CRS A'},{model_reference:''}),{code:'BIM_COORDINATE_REFERENCE_REQUIRED'});
});

test('rejects different declared coordinate references',()=>{
 assert.throws(()=>assertSharedCoordinateReference({model_reference:'EPSG: Jordan Grid'},{model_reference:'Local Origin B'}),{code:'BIM_COORDINATE_REFERENCE_MISMATCH'});
});

test('accepts matching references case-insensitively and reports that geometric registration is not verified',()=>{
 const result=assertSharedCoordinateReference({model_reference:'Project CRS / Origin 01'},{model_reference:' project   crs / origin 01 '});
 assert.equal(result.validation,'matching-user-declared-reference');
 assert.equal(result.geometricallyVerified,false);
 assert.match(result.notice,/لا يثبت وحده/);
 assert.equal(normalizeReference('  EPSG: 123  '),'epsg: 123');
});
