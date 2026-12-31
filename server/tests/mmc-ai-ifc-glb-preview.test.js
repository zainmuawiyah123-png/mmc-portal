'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildGlb}=require('../src/lib/mmc-ai/ifc-glb-preview');

test('GLB viewer preserves IFC GlobalId and element identity on node, mesh and primitive',()=>{
 const item={
  expressID:42,guid:'2Y$abcGlobalId',type:'IFCWALL',name:'Level 02 wall',
  positions:new Float32Array([0,0,0,1,0,0,0,1,0]),
  normals:new Float32Array([0,0,1,0,0,1,0,0,1]),
  indices:new Uint32Array([0,1,2]),min:[0,0,0],max:[1,1,0],color:[0.7,0.8,0.9,1]
 };
 const {buffer}=buildGlb([item]);
 assert.equal(buffer.toString('ascii',0,4),'glTF');
 const jsonLength=buffer.readUInt32LE(12);
 const document=JSON.parse(buffer.toString('utf8',20,20+jsonLength).trim());
 const expected={ifcExpressID:42,ifcGlobalId:'2Y$abcGlobalId',ifcType:'IFCWALL',ifcName:'Level 02 wall'};
 assert.deepEqual(document.nodes[0].extras,expected);
 assert.deepEqual(document.meshes[0].extras,expected);
 assert.deepEqual(document.meshes[0].primitives[0].extras,expected);
});
