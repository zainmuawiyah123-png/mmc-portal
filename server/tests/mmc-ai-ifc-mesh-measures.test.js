'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {meshMeasures}=require('../src/lib/mmc-ai/ifc-glb-preview');
function duplicatedTriangles(triangles){const p=[],i=[];for(const t of triangles)for(const v of t){i.push(i.length);p.push(...v);}return {positions:new Float32Array(p),indices:new Uint32Array(i)};}
const cube=[
 [[0,0,0],[0,1,0],[1,1,0]],[[0,0,0],[1,1,0],[1,0,0]],
 [[0,0,1],[1,1,1],[0,1,1]],[[0,0,1],[1,0,1],[1,1,1]],
 [[0,0,0],[1,0,1],[0,0,1]],[[0,0,0],[1,0,0],[1,0,1]],
 [[0,1,0],[0,1,1],[1,1,1]],[[0,1,0],[1,1,1],[1,1,0]],
 [[0,0,0],[0,0,1],[0,1,1]],[[0,0,0],[0,1,1],[0,1,0]],
 [[1,0,0],[1,1,1],[1,0,1]],[[1,0,0],[1,1,0],[1,1,1]]
];
test('welds duplicated IFC tessellation vertices and validates a closed oriented cube',()=>{const m=duplicatedTriangles(cube),r=meshMeasures(m.positions,m.indices);assert.ok(Math.abs(r.surfaceArea-6)<1e-6);assert.equal(r.closed,true);assert.ok(Math.abs(r.volume-1)<1e-6);assert.equal(r.triangleCount,12);assert.equal(r.weldedVertexCount,8);});
test('open tessellated surface never receives a solid volume',()=>{const m=duplicatedTriangles([[[0,0,0],[1,0,0],[0,1,0]]]),r=meshMeasures(m.positions,m.indices);assert.equal(r.closed,false);assert.equal(r.volume,null);assert.ok(Math.abs(r.surfaceArea-0.5)<1e-6);});
