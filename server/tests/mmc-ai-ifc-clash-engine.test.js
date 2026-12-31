'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {detectClashes,allVerticesInside,triangleIntersectionEvidence}=require('../src/lib/mmc-ai/ifc-clash-engine');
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
test('intersection evidence returns the spatial segment between two non-coplanar triangles',()=>{
 const a=[[0,0,0],[2,0,0],[0,2,0]],b=[[0.5,0.5,-1],[0.5,0.5,1],[1.5,0.5,0]];
 const evidence=triangleIntersectionEvidence(a,b);
 assert.equal(evidence.geometryType,'intersection-segment');
 assert.equal(evidence.points.length,2);
 for(const p of evidence.points)assert.ok(Math.abs(p[2])<1e-7);
 assert.ok(evidence.points.every(p=>p[0]>=0&&p[1]>=0&&p[0]+p[1]<=2+1e-7));
});
test('coplanar triangle overlap returns a clipped polygon and its area',()=>{
 const a=[[0,0,0],[2,0,0],[0,2,0]],b=[[0.5,0.5,0],[1.5,0.5,0],[0.5,1.5,0]];
 const evidence=triangleIntersectionEvidence(a,b);
 assert.equal(evidence.geometryType,'coplanar-overlap-polygon');
 assert.equal(evidence.points.length,3);
 assert.ok(Math.abs(evidence.areaSquareMapUnits-0.5)<1e-8);
 for(const p of evidence.points)assert.ok(Math.abs(p[2])<1e-8);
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

function cubeMeshes(id,type,min,max){const [x0,y0,z0]=min,[x1,y1,z1]=max;const v=[[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]],faces=[[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[3,7,6],[3,6,2],[0,4,7],[0,7,3],[1,2,6],[1,6,5]];return faces.map(face=>{const points=face.map(i=>v[i]);return mesh(id,type,points);});}
test('detects one closed solid fully contained inside another without surface intersection',()=>{
 const outer=cubeMeshes(101,'IFCWALL',[0,0,0],[10,10,10]),inner=cubeMeshes(202,'IFCFLOWSEGMENT',[2,2,2],[3,3,3]);
 const r=detectClashes(outer,inner);
 assert.equal(r.clashes.length,1);assert.equal(r.clashes[0].classification,'solid-containment');assert.equal(r.clashes[0].elementA.expressID,101);assert.equal(r.clashes[0].elementB.expressID,202);assert.deepEqual(r.clashes[0].containmentEvidence,{tested:true,containedElement:'B',containerElement:'A',rayTests:r.clashes[0].containmentEvidence.rayTests,method:'closed-mesh vertex-in-solid ray test'});assert.ok(r.clashes[0].containmentEvidence.rayTests>0);assert.equal(r.clashes[0].containmentEvidence.limited,undefined);
});
test('rejects IFC clash geometry with out-of-range triangle indices',()=>{
 const a=mesh(10,'IFCWALL',[[0,0,0],[2,0,0],[0,2,0]]);
 a.indices=new Uint32Array([0,1,9]);
 assert.throws(()=>detectClashes([a],[]),/out-of-range triangle index/);
});
test('rejects non-finite IFC clash vertex coordinates',()=>{
 const a=mesh(10,'IFCWALL',[[0,0,0],[2,0,0],[0,2,0]]);
 a.positions[4]=Number.NaN;
 assert.throws(()=>detectClashes([a],[]),/non-finite vertex coordinates/);
});
test('recomputes broad-phase bounds from vertices instead of trusting stale converter bounds',()=>{
 const a=mesh(10,'IFCWALL',[[0,0,0],[2,0,0],[0,2,0]]);
 const b=mesh(20,'IFCFLOWSEGMENT',[[0.5,0.5,-1],[0.5,0.5,1],[1.5,0.5,0]]);
 a.min=[100,100,100];a.max=[101,101,101];
 b.min=[200,200,200];b.max=[201,201,201];
 const result=detectClashes([a],[b]);
 assert.equal(result.clashes.length,1);
 assert.equal(result.clashes[0].classification,'surface-intersection');
});
test('aggregates repeated geometry fragments into a single element pair',()=>{
 const a=cubeMeshes(101,'IFCWALL',[0,0,0],[2,2,2]),b=cubeMeshes(202,'IFCFLOWSEGMENT',[1,1,1],[3,3,3]);
 const r=detectClashes(a,b);assert.equal(r.clashes.length,1);assert.equal(r.clashes[0].classification,'surface-intersection');
});

test('reports a clearance violation for separated surfaces within the configured threshold',()=>{
 const a=mesh(10,'IFCWALL',[[0,0,0],[1,0,0],[0,1,0]]);
 const b=mesh(20,'IFCFLOWSEGMENT',[[0,0,0.2],[1,0,0.2],[0,1,0.2]]);
 const r=detectClashes([a],[b],{clearanceDistance:0.25});
 assert.equal(r.clashes.length,1);assert.equal(r.clashes[0].classification,'clearance-violation');
 assert.ok(Math.abs(r.clashes[0].clearanceEvidence.distance-0.2)<1e-6);assert.equal(r.summary.clearanceDistance,0.25);
});
test('does not report a clearance violation outside the configured threshold',()=>{
 const a=mesh(10,'IFCWALL',[[0,0,0],[1,0,0],[0,1,0]]);
 const b=mesh(20,'IFCFLOWSEGMENT',[[0,0,0.5],[1,0,0.5],[0,1,0.5]]);
 const r=detectClashes([a],[b],{clearanceDistance:0.25});
 assert.equal(r.clashes.length,0);
});

test('bounds disjoint element-pair scans and marks result incomplete',()=>{
 const a=Array.from({length:40},(_,i)=>{const m=mesh(100+i,'IFCWALL',[[i*10,0,0],[i*10+1,0,0],[i*10,1,0]]);m.min=[i*10,0,0];m.max=[i*10+1,1,0];return m;});
 const b=Array.from({length:40},(_,i)=>{const m=mesh(200+i,'IFCFLOWSEGMENT',[[10000+i*10,0,0],[10001+i*10,0,0],[10000+i*10,1,0]]);m.min=[10000+i*10,0,0];m.max=[10001+i*10,1,0];return m;});
 const r=detectClashes(a,b,{maxElementComparisons:1000});
 assert.equal(r.summary.elementComparisons,1000);assert.equal(r.summary.limited,true);assert.equal(r.clashes.length,0);
});
test('zero remaining containment ray budget is exhausted rather than replaced by the default',()=>{const inner={positions:new Float32Array([0,0,0]),indices:new Uint32Array([0,0,0])},outer={positions:new Float32Array([0,0,0]),indices:new Uint32Array([0,0,0])};const result=allVerticesInside(inner,outer,{maxVertices:10,maxRayTests:0});assert.deepEqual(result,{inside:false,limited:true,rayTests:0});});
test('rejects invalid containment budgets',()=>{const mesh={positions:new Float32Array([0,0,0]),indices:new Uint32Array([0,0,0])};assert.throws(()=>allVerticesInside(mesh,mesh,{maxRayTests:-1}),/finite non-negative/);assert.throws(()=>allVerticesInside(mesh,mesh,{maxVertices:Infinity}),/finite non-negative/);});
test('bounds solid-containment ray work before point-in-solid iteration',()=>{
 const inner={positions:new Float32Array(36),indices:new Uint32Array([0,1,2,3,4,5,6,7,8,9,10,11])};
 const outer={positions:new Float32Array(36),indices:new Uint32Array([0,1,2,3,4,5,6,7,8,9,10,11])};
 const result=allVerticesInside(inner,outer,{maxRayTests:1});
 assert.equal(result.limited,true);assert.equal(result.inside,false);assert.equal(result.rayTests,0);
});

test('returns the exact coplanar triangle overlap polygon and area',()=>{
 const a=[[0,0,0],[2,0,0],[0,2,0]],b=[[0.5,0.5,0],[1.5,0.5,0],[0.5,1.5,0]];
 const evidence=triangleIntersectionEvidence(a,b);
 assert.equal(evidence.geometryType,'coplanar-overlap-polygon');
 assert.equal(evidence.points.length,3);
 assert.ok(Math.abs(evidence.areaSquareMapUnits-0.5)<1e-8);
 for(const p of evidence.points)assert.ok(Math.abs(p[2])<1e-8);
});
test('returns no coplanar overlap polygon for separated coplanar triangles',()=>{
 const a=[[0,0,0],[1,0,0],[0,1,0]],b=[[2,2,0],[3,2,0],[2,3,0]];
 const evidence=triangleIntersectionEvidence(a,b);
 assert.equal(evidence.geometryType,'coplanar-touch-or-disjoint');
 assert.deepEqual(evidence.points,[]);
});

test('supports clearance thresholds above ten projected map units',()=>{
 const a=mesh(31,'IFCWALL',[[0,0,0],[1,0,0],[0,1,0]]);
 const b=mesh(32,'IFCFLOWSEGMENT',[[0,0,15],[1,0,15],[0,1,15]]);
 const result=detectClashes([a],[b],{clearanceDistance:20});
 assert.equal(result.clashes.length,1);
 assert.equal(result.clashes[0].classification,'clearance-violation');
 assert.equal(result.summary.clearanceDistance,20);
});
test('rejects invalid clearance thresholds instead of silently clamping them',()=>{
 const a=mesh(41,'IFCWALL',[[0,0,0],[1,0,0],[0,1,0]]);
 assert.throws(()=>detectClashes([a],[a],{clearanceDistance:-1}),/finite non-negative/);
 assert.throws(()=>detectClashes([a],[a],{clearanceDistance:Infinity}),/finite non-negative/);
});

test('rejects inconsistent IFC identity across geometry fragments before clash grouping',()=>{
 const a=mesh(55,'IFCWALL',[[0,0,0],[1,0,0],[0,1,0]]);a.guid='global-A';
 const fragment=mesh(55,'IFCWALL',[[0,0,1],[1,0,1],[0,1,1]]);fragment.guid='global-B';
 assert.throws(()=>detectClashes([a,fragment],[]),/GlobalId is inconsistent/);
});
test('rejects conflicting IFC types sharing one ExpressID within a model',()=>{
 const a=mesh(56,'IFCWALL',[[0,0,0],[1,0,0],[0,1,0]]);
 const fragment=mesh(56,'IFCSLAB',[[0,0,1],[1,0,1],[0,1,1]]);
 assert.throws(()=>detectClashes([a,fragment],[]),/type is inconsistent/);
});

test('shares the containment ray-test budget across both nesting directions',()=>{
 const a=[...cubeMeshes(701,'IFCWALL',[1,1,1],[2,2,2]),...cubeMeshes(701,'IFCWALL',[0,0,0],[10,10,10])];
 const b=[...cubeMeshes(702,'IFCFLOWSEGMENT',[0.5,0.5,0.5],[2.5,2.5,2.5]),...cubeMeshes(702,'IFCFLOWSEGMENT',[20,20,20],[21,21,21])];
 const result=detectClashes(a,b,{maxContainmentRayTests:400});
 assert.ok(result.summary.containmentRayTests<=400);
 assert.equal(result.summary.limited,true);
});

test('classifies isolated point contact separately from a penetrating surface clash',()=>{
 const a=mesh(801,'IFCWALL',[[0,0,0],[1,0,0],[0,1,0]]);
 const b=mesh(802,'IFCFLOWSEGMENT',[[1,0,0],[2,0,0],[1,1,0]]);
 const result=detectClashes([a],[b]);
 assert.equal(result.clashes.length,1);
 assert.equal(result.clashes[0].classification,'surface-contact');
 assert.equal(result.clashes[0].intersectionEvidence.geometryType,'coplanar-touch-or-disjoint');
});
