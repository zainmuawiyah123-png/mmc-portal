'use strict';
function bounds(mesh){return mesh.min.map((v,i)=>[v,mesh.max[i]]);}
function overlaps(a,b,eps=1e-7){for(let i=0;i<3;i++)if(a[i][1]<b[i][0]-eps||b[i][1]<a[i][0]-eps)return false;return true;}
function tri(mesh,offset){const ids=[mesh.indices[offset],mesh.indices[offset+1],mesh.indices[offset+2]],p=ids.map(i=>[mesh.positions[i*3],mesh.positions[i*3+1],mesh.positions[i*3+2]]);return p;}
const sub=(a,b)=>a.map((v,i)=>v-b[i]),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a.reduce((n,v,i)=>n+v*b[i],0);
function separated(axis,a,b){const len=Math.hypot(...axis);if(len<1e-10)return false;const x=a.map(p=>dot(p,axis)),y=b.map(p=>dot(p,axis));return Math.max(...x)<Math.min(...y)-1e-8||Math.max(...y)<Math.min(...x)-1e-8;}
function triangleIntersection(a,b){
 const ea=[sub(a[1],a[0]),sub(a[2],a[1]),sub(a[0],a[2])],eb=[sub(b[1],b[0]),sub(b[2],b[1]),sub(b[0],b[2])],na=cross(ea[0],sub(a[2],a[0])),nb=cross(eb[0],sub(b[2],b[0]));
 const axes=[na,nb];for(const x of ea)for(const y of eb)axes.push(cross(x,y));for(const x of ea)axes.push(cross(x,na));for(const x of eb)axes.push(cross(x,nb));
 return !axes.some(axis=>separated(axis,a,b));
}
function triangleBounds(t){return [0,1,2].map(k=>[Math.min(t[0][k],t[1][k],t[2][k]),Math.max(t[0][k],t[1][k],t[2][k])]);}
function detectClashes(meshesA,meshesB,limits={}){
 const maxTests=Math.max(1000,Math.min(1000000,Number(limits.maxTriangleTests)||250000)),maxPairs=Math.max(1,Math.min(10000,Number(limits.maxElementPairs)||2000));
 const elements=new Map(),a=meshesA.map(m=>({...m,bounds:bounds(m)})),b=meshesB.map(m=>({...m,bounds:bounds(m)}));let triangleTests=0,broadPairs=0,limited=false;
 outer: for(const left of a){for(const right of b){
  if(!overlaps(left.bounds,right.bounds))continue;
  if(broadPairs>=maxPairs){limited=true;break outer;}broadPairs++;
  let hit=0,evidence=null;
  const leftCount=Math.floor(left.indices.length/3),rightCount=Math.floor(right.indices.length/3);
  for(let i=0;i<leftCount&&!hit;i++){
   const ta=tri(left,i*3),ba=triangleBounds(ta);
   for(let j=0;j<rightCount;j++){
    if(triangleTests>=maxTests){limited=true;break outer;}triangleTests++;
    const tb=tri(right,j*3);if(!overlaps(ba,triangleBounds(tb)))continue;
    if(triangleIntersection(ta,tb)){hit++;evidence={triangleA:i,triangleB:j,verticesA:ta,verticesB:tb};break;}
   }
  }
  if(hit){const key=left.expressID+':'+right.expressID;if(!elements.has(key))elements.set(key,{elementA:{expressID:left.expressID,guid:left.guid||null,type:left.type,name:left.name},elementB:{expressID:right.expressID,guid:right.guid||null,type:right.type,name:right.name},intersectionEvidence:evidence,intersectingTrianglePairs:hit,classification:'surface-intersection',requiresEngineeringReview:true});}
  if(elements.size>=maxPairs){limited=true;break outer;}
 }}
 const clashes=[...elements.values()];
 return {clashes,summary:{clashCount:clashes.length,broadPhaseElementPairs:broadPairs,triangleTests,maxTriangleTests:maxTests,limited,method:'element AABB broad phase + triangle AABB + 3D triangle separating-axis intersection',falsePositiveControl:'triangle surface intersection; edge/vertex contact within tolerance may be reported',limitations:['لا يكتشف احتواء جسم مغلق داخل جسم آخر دون تقاطع سطحي.','لا يحسب خلوصًا هندسيًا أو مسافات قرب؛ هذا اختبار تقاطع أسطح فقط.','الأسطح غير المثلثة أو التي لم تدخل حد المعالجة غير ممثلة.','تتطلب النتائج مراجعة مهندس BIM قبل إصدار قرار تنسيقي.']}};
}
module.exports={detectClashes};
