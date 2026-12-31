'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {detectClashes}=require('../src/lib/mmc-ai/ifc-clash-engine');
function mesh(expressID,type,points){const positions=new Float32Array(points.flat()),indices=new Uint32Array([0,1,2]);return {expressID,type,name:type,positions,indices,min:[Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.min(...points.map(p=>p[2]))],max:[Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1])),Math.max(...points.map(p=>p[2]))]};}
test('triangle-level cross-discipline clash detects intersecting surfaces',()=>{
 const a=mesh(10,'IFCWALL',[[0,0,0],[2,0,0],[0,2,0]]);
 const b=mesh(20,'IFCFLOWSEGMENT',[[0.5,0.5,-1],[0.5,0.5,1],[1.5,0.5,0]]);
 const r=detectClashes([a],[b]);
 assert.equal(r.clashes.length,1);
 assert.equal(r.clashes[0].classification,'surface-intersection');
 assert.equal(r.clashes[0].elementA.expressID,10);
 assert.equal(r.clashes[0].elementB.expressID,20);
});
test('triangle-level cross-discipline clash rejects disjoint triangles in overlapping broad-phase boxes',()=>{
 const a=mesh(10,'IFCWALL',[[0,0,0],[2,0,0],[0,2,0]]);
 const b=mesh(20,'IFCFLOWSEGMENT',[[2,2,0],[2,1.5,0],[1.5,2,0]]);
 const r=detectClashes([a],[b]);
 assert.equal(r.clashes.length,0);
 assert.equal(r.summary.broadPhaseElementPairs,1);
});


test('cross-model comparison does not confuse matching IFC ExpressIDs between separate files',()=>{
 const a=mesh(10,'IFCWALL',[[0,0,0],[2,0,0],[0,2,0]]);
 const b=mesh(10,'IFCFLOWSEGMENT',[[0.5,0.5,-1],[0.5,0.5,1],[1.5,0.5,0]]);
 const r=detectClashes([a],[b]);
 assert.equal(r.clashes.length,1);
 assert.equal(r.clashes[0].elementA.expressID,10);
 assert.equal(r.clashes[0].elementB.expressID,10);
});

test('triangle-test hard cap stops both nested model loops and reports an incomplete scan',()=>{
 const make=(id,z,offset)=>{const positions=[],indices=[];for(let i=0;i<1200;i++){const x=offset+(i%40)*0.01,y=Math.floor(i/40)*0.01;const n=positions.length/3;positions.push(x,y,z,x+0.001,y,z,x,y+0.001,z);indices.push(n,n+1,n+2);}return {expressID:id,type:'IFCWALL',positions:new Float32Array(positions),indices:new Uint32Array(indices),min:[0,0,-1],max:[2,2,1]};};
 const a=make(10,0,0),b=make(20,1,0);
 const r=detectClashes([a],[b],{maxTriangleTests:1000});
 assert.equal(r.summary.triangleTests,1000);
 assert.equal(r.summary.limited,true);
});
