'use strict';
function bounds(mesh){return mesh.min.map((v,i)=>[v,mesh.max[i]]);}
function overlaps(a,b,eps=1e-7){for(let i=0;i<3;i++)if(a[i][1]<b[i][0]-eps||b[i][1]<a[i][0]-eps)return false;return true;}
function tri(mesh,offset){const ids=[mesh.indices[offset],mesh.indices[offset+1],mesh.indices[offset+2]],p=ids.map(i=>[mesh.positions[i*3],mesh.positions[i*3+1],mesh.positions[i*3+2]]);return p;}
const sub=(a,b)=>a.map((v,i)=>v-b[i]),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a.reduce((n,v,i)=>n+v*b[i],0);
function separated(axis,a,b){const len=Math.hypot(...axis);if(len<1e-10)return false;const x=a.map(p=>dot(p,axis)),y=b.map(p=>dot(p,axis));return Math.max(...x)<Math.min(...y)-1e-8||Math.max(...y)<Math.min(...x)-1e-8;}
function pointInTriangle3D(p,t,tol=1e-7){
 const v0=sub(t[1],t[0]),v1=sub(t[2],t[0]),v2=sub(p,t[0]);
 const d00=dot(v0,v0),d01=dot(v0,v1),d11=dot(v1,v1),d20=dot(v2,v0),d21=dot(v2,v1),den=d00*d11-d01*d01;
 if(Math.abs(den)<1e-18)return false;
 const v=(d11*d20-d01*d21)/den,w=(d00*d21-d01*d20)/den,u=1-v-w;
 return u>=-tol&&v>=-tol&&w>=-tol;
}
function planeEdgeHits(triangle,planeTriangle,normal,tol){
 const origin=planeTriangle[0],hits=[];
 for(let i=0;i<3;i++){
  const p=triangle[i],q=triangle[(i+1)%3],dp=dot(sub(p,origin),normal),dq=dot(sub(q,origin),normal);
  if(Math.abs(dp)<=tol&&pointInTriangle3D(p,planeTriangle,tol))hits.push(p.slice());
  if((dp< -tol&&dq>tol)||(dp>tol&&dq< -tol)){
   const t=dp/(dp-dq),x=p.map((v,k)=>v+(q[k]-v)*t);
   if(pointInTriangle3D(x,planeTriangle,tol))hits.push(x);
  }
 }
 const unique=[];for(const p of hits)if(!unique.some(q=>Math.hypot(...sub(p,q))<=tol))unique.push(p);
 return unique;
}
function cross2(a,b){return a[0]*b[1]-a[1]*b[0];}
function coplanarTriangleOverlap(a,b,normal){
 const origin=a[0],normalLength=Math.hypot(...normal),n=normal.map(v=>v/normalLength);
 const edge=sub(a[1],a[0]),edgeLength=Math.hypot(...edge);
 if(edgeLength<1e-12)return {geometryType:'coplanar-overlap-unresolved',points:[],note:'Degenerate coplanar triangle.'};
 const u=edge.map(v=>v/edgeLength),v=cross(n,u);
 const project=p=>{const d=sub(p,origin);return [dot(d,u),dot(d,v)];};
 const lift=p=>origin.map((x,i)=>x+u[i]*p[0]+v[i]*p[1]);
 let subject=b.map(project),clip=a.map(project);
 const signed=poly=>poly.reduce((sum,p,i)=>sum+cross2(p,poly[(i+1)%poly.length]),0)/2;
 if(Math.abs(signed(subject))<1e-12||Math.abs(signed(clip))<1e-12)return {geometryType:'coplanar-overlap-unresolved',points:[],note:'Degenerate coplanar triangle.'};
 if(signed(clip)<0)clip=clip.slice().reverse();
 const eps=1e-8;
 for(let i=0;i<clip.length&&subject.length;i++){
  const p=clip[i],q=clip[(i+1)%clip.length],edge2=[q[0]-p[0],q[1]-p[1]],input=subject;subject=[];
  for(let j=0;j<input.length;j++){
   const current=input[j],previous=input[(j+input.length-1)%input.length];
   const dc=cross2(edge2,[current[0]-p[0],current[1]-p[1]]),dp=cross2(edge2,[previous[0]-p[0],previous[1]-p[1]]);
   const currentInside=dc>=-eps,previousInside=dp>=-eps;
   if(currentInside!==previousInside){const denom=dp-dc;if(Math.abs(denom)>1e-15){const t=dp/denom;subject.push([previous[0]+(current[0]-previous[0])*t,previous[1]+(current[1]-previous[1])*t]);}}
   if(currentInside)subject.push(current);
  }
 }
 const polygon=[];
 for(const p of subject){const point=lift(p);if(!polygon.some(q=>Math.hypot(...sub(point,q))<=eps))polygon.push(point);}
 if(polygon.length<3)return {geometryType:'coplanar-touch-or-disjoint',points:[]};
 let area=0;for(let i=0;i<subject.length;i++)area+=cross2(subject[i],subject[(i+1)%subject.length]);area=Math.abs(area)/2;
 if(area<=eps*eps)return {geometryType:'coplanar-touch-or-disjoint',points:[]};
 return {geometryType:'coplanar-overlap-polygon',points:polygon,areaSquareMapUnits:area};
}
function triangleIntersectionEvidence(a,b){
 const ea=sub(a[1],a[0]),eb=sub(a[2],a[0]),fa=sub(b[1],b[0]),fb=sub(b[2],b[0]);
 const na=cross(ea,eb),nb=cross(fa,fb),la=Math.hypot(...na),lb=Math.hypot(...nb);
 if(la<1e-12||lb<1e-12)return {geometryType:'degenerate-triangle',points:[]};
 const crossNormals=cross(na,nb),parallel=Math.hypot(...crossNormals)<=la*lb*1e-9;
 const planeGap=Math.abs(dot(sub(b[0],a[0]),na))/la;
 if(parallel&&planeGap<=1e-7)return coplanarTriangleOverlap(a,b,na);
 const tol=Math.max(1e-8,Math.max(la,lb)*1e-9);
 const points=[...planeEdgeHits(a,b,nb,tol),...planeEdgeHits(b,a,na,tol)];
 const unique=[];for(const p of points)if(!unique.some(q=>Math.hypot(...sub(p,q))<=tol))unique.push(p);
 if(!unique.length)return {geometryType:'contact-unresolved',points:[]};
 if(unique.length===1)return {geometryType:'point-contact',points:[unique[0]]};
 let pair=[unique[0],unique[1]],max=-1;
 for(let i=0;i<unique.length;i++)for(let j=i+1;j<unique.length;j++){const d=dot(sub(unique[i],unique[j]),sub(unique[i],unique[j]));if(d>max){max=d;pair=[unique[i],unique[j]];}}
 return {geometryType:max<=tol*tol?'point-contact':'intersection-segment',points:pair};
}
function triangleIntersection(a,b){
 const ea=[sub(a[1],a[0]),sub(a[2],a[1]),sub(a[0],a[2])],eb=[sub(b[1],b[0]),sub(b[2],b[1]),sub(b[0],b[2])],na=cross(ea[0],sub(a[2],a[0])),nb=cross(eb[0],sub(b[2],b[0]));
 const axes=[na,nb];for(const x of ea)for(const y of eb)axes.push(cross(x,y));for(const x of ea)axes.push(cross(x,na));for(const x of eb)axes.push(cross(x,nb));
 return !axes.some(axis=>separated(axis,a,b));
}
function triangleBounds(t){return [0,1,2].map(k=>[Math.min(t[0][k],t[1][k],t[2][k]),Math.max(t[0][k],t[1][k],t[2][k])]);}
function aggregateElements(meshes){
 const groups=new Map();
 for(const m of meshes){
  if(!Number.isSafeInteger(m.expressID)||m.expressID<=0)throw new TypeError('Every IFC geometry fragment must have a positive ExpressID.');
  if(!m.positions||!m.indices||!Number.isSafeInteger(m.positions.length)||m.positions.length<9||m.positions.length%3!==0||!Number.isSafeInteger(m.indices.length)||m.indices.length<3||m.indices.length%3!==0)throw new TypeError('IFC geometry fragment must contain complete triangle positions and indices.');
  const vertexCount=m.positions.length/3;
  const fragmentMin=[Infinity,Infinity,Infinity],fragmentMax=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<m.positions.length;i++){const value=m.positions[i];if(!Number.isFinite(value))throw new TypeError('IFC geometry fragment contains non-finite vertex coordinates.');const axis=i%3;fragmentMin[axis]=Math.min(fragmentMin[axis],value);fragmentMax[axis]=Math.max(fragmentMax[axis],value);}
  for(let i=0;i<m.indices.length;i++){const index=m.indices[i];if(!Number.isSafeInteger(index)||index<0||index>=vertexCount)throw new TypeError('IFC geometry fragment contains an out-of-range triangle index.');}
  let g=groups.get(m.expressID);
  if(!g){g={expressID:m.expressID,guid:m.guid||null,type:m.type,name:m.name,parts:[],vertexCount:0,indexCount:0,min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};groups.set(m.expressID,g);}
  if(g.guid&&m.guid&&g.guid!==m.guid)throw new Error('IFC element GlobalId is inconsistent across clash geometry fragments.');
  if(g.type&&m.type&&g.type!==m.type)throw new Error('IFC element type is inconsistent across clash geometry fragments.');
  g.guid=g.guid||m.guid||null;g.parts.push(m);g.vertexCount+=vertexCount;g.indexCount+=m.indices.length;
  // Derive broad-phase bounds from validated vertices, not stale converter metadata.
  for(let k=0;k<3;k++){g.min[k]=Math.min(g.min[k],fragmentMin[k]);g.max[k]=Math.max(g.max[k],fragmentMax[k]);}
 }
 return [...groups.values()].map(g=>{const positions=new Float64Array(g.vertexCount*3),indices=new Uint32Array(g.indexCount);let po=0,io=0,vo=0;for(const p of g.parts){positions.set(p.positions,po);po+=p.positions.length;for(let i=0;i<p.indices.length;i++)indices[io++]=p.indices[i]+vo;vo+=p.positions.length/3;}return {...g,positions,indices,bounds:g.min.map((v,k)=>[v,g.max[k]]),closed:closedMesh(positions,indices)};});
}
function closedMesh(positions,indices){
 const scale=Math.max(1,...[0,1,2].map(k=>{let lo=Infinity,hi=-Infinity;for(let i=k;i<positions.length;i+=3){lo=Math.min(lo,positions[i]);hi=Math.max(hi,positions[i]);}return hi-lo;})),tol=scale*1e-7,ids=new Map(),edges=new Map();
 const id=i=>{const key=[positions[i*3],positions[i*3+1],positions[i*3+2]].map(v=>Math.round(v/tol)).join(':');if(!ids.has(key))ids.set(key,ids.size);return ids.get(key);};
 for(let i=0;i+2<indices.length;i+=3){const a=id(indices[i]),b=id(indices[i+1]),d=id(indices[i+2]);for(const [u,v] of [[a,b],[b,d],[d,a]]){const k=u<v?u+':'+v:v+':'+u,e=edges.get(k)||{n:0,o:0};e.n++;e.o+=u<v?1:-1;edges.set(k,e);}}
 return edges.size>0&&[...edges.values()].every(e=>e.n===2&&e.o===0);
}
function pointInsideMesh(point,mesh){
 const dir=[1,0.3713906763541037,0.529103],hits=[];
 for(let i=0;i+2<mesh.indices.length;i+=3){const t=tri(mesh,i),e1=sub(t[1],t[0]),e2=sub(t[2],t[0]),h=cross(dir,e2),det=dot(e1,h);if(Math.abs(det)<1e-10)continue;const inv=1/det,s=sub(point,t[0]),u=inv*dot(s,h);if(u<1e-9||u>1-1e-9)continue;const q=cross(s,e1),v=inv*dot(dir,q);if(v<1e-9||u+v>1-1e-9)continue;const distance=inv*dot(e2,q);if(distance>1e-8)hits.push(distance);}
 hits.sort((a,b)=>a-b);const unique=hits.filter((v,i)=>i===0||Math.abs(v-hits[i-1])>1e-7);return unique.length%2===1;
}
function allVerticesInside(inner,outer,limits={}){
 const rawMaxVertices=limits.maxVertices===undefined?5000:Number(limits.maxVertices),rawMaxRayTests=limits.maxRayTests===undefined?100000:Number(limits.maxRayTests);if(!Number.isFinite(rawMaxVertices)||rawMaxVertices<0||!Number.isFinite(rawMaxRayTests)||rawMaxRayTests<0)throw new TypeError('containment limits must be finite non-negative values');const maxVertices=Math.min(1000000,Math.floor(rawMaxVertices)),maxRayTests=Math.min(1000000,Math.floor(rawMaxRayTests)),vertexCount=inner.positions.length/3,triangleCount=Math.floor(outer.indices.length/3);
 if(maxRayTests===0||maxVertices===0||vertexCount>maxVertices||vertexCount*triangleCount>maxRayTests)return {inside:false,limited:true,rayTests:0};
 let rayTests=0;for(let i=0;i<inner.positions.length;i+=3){rayTests+=triangleCount;if(!pointInsideMesh([inner.positions[i],inner.positions[i+1],inner.positions[i+2]],outer))return {inside:false,limited:false,rayTests};}return {inside:true,limited:false,rayTests};
}
function clamp(v,a,b){return Math.max(a,Math.min(b,v));}
function pointTriangleDistance2(p,a,b,c){
 const ab=sub(b,a),ac=sub(c,a),ap=sub(p,a),d1=dot(ab,ap),d2=dot(ac,ap);if(d1<=0&&d2<=0)return dot(ap,ap);
 const bp=sub(p,b),d3=dot(ab,bp),d4=dot(ac,bp);if(d3>=0&&d4<=d3)return dot(bp,bp);
 const vc=d1*d4-d3*d2;if(vc<=0&&d1>=0&&d3<=0){const v=d1/(d1-d3),q=a.map((x,i)=>x+v*ab[i]);const e=sub(p,q);return dot(e,e);}
 const cp=sub(p,c),d5=dot(ab,cp),d6=dot(ac,cp);if(d6>=0&&d5<=d6)return dot(cp,cp);
 const vb=d5*d2-d1*d6;if(vb<=0&&d2>=0&&d6<=0){const w=d2/(d2-d6),q=a.map((x,i)=>x+w*ac[i]);const e=sub(p,q);return dot(e,e);}
 const va=d3*d6-d5*d4;if(va<=0&&(d4-d3)>=0&&(d5-d6)>=0){const w=(d4-d3)/((d4-d3)+(d5-d6)),q=b.map((x,i)=>x+w*sub(c,b)[i]);const e=sub(p,q);return dot(e,e);}
 const denom=1/(va+vb+vc),v=vb*denom,w=vc*denom,q=a.map((x,i)=>x+ab[i]*v+ac[i]*w),e=sub(p,q);return dot(e,e);
}
function segmentDistance2(p1,q1,p2,q2){
 const d1=sub(q1,p1),d2=sub(q2,p2),r=sub(p1,p2),a=dot(d1,d1),e=dot(d2,d2),f=dot(d2,r);let s,t;
 if(a<=1e-20&&e<=1e-20)return dot(r,r);
 if(a<=1e-20){s=0;t=clamp(f/e,0,1);}else{const c=dot(d1,r);if(e<=1e-20){t=0;s=clamp(-c/a,0,1);}else{const b=dot(d1,d2),den=a*e-b*b;s=den!==0?clamp((b*f-c*e)/den,0,1):0;t=(b*s+f)/e;if(t<0){t=0;s=clamp(-c/a,0,1);}else if(t>1){t=1;s=clamp((b-c)/a,0,1);}}}
 const x=p1.map((v,i)=>v+d1[i]*s),y=p2.map((v,i)=>v+d2[i]*t),z=sub(x,y);return dot(z,z);
}
function triangleDistance(a,b){
 let best=Infinity;for(const p of a)best=Math.min(best,pointTriangleDistance2(p,b[0],b[1],b[2]));for(const p of b)best=Math.min(best,pointTriangleDistance2(p,a[0],a[1],a[2]));
 for(let i=0;i<3;i++)for(let j=0;j<3;j++)best=Math.min(best,segmentDistance2(a[i],a[(i+1)%3],b[j],b[(j+1)%3]));
 return Math.sqrt(best);
}
function detectClashes(meshesA,meshesB,limits={}){
 const maxTests=Math.max(1000,Math.min(1000000,Number(limits.maxTriangleTests)||250000)),maxPairs=Math.max(1,Math.min(10000,Number(limits.maxElementPairs)||2000)),clearanceDistance=limits.clearanceDistance===undefined?0:Number(limits.clearanceDistance);if(!Number.isFinite(clearanceDistance)||clearanceDistance<0)throw new TypeError('clearanceDistance must be a finite non-negative value in the model coordinate unit');
 const elements=new Map(),a=aggregateElements(meshesA),b=aggregateElements(meshesB);let triangleTests=0,broadPairs=0,elementComparisons=0,containmentRayTests=0,limited=false;const maxElementComparisons=Math.max(1000,Math.min(1000000,Number(limits.maxElementComparisons)||200000)),maxContainmentRayTests=Math.max(1,Math.min(1000000,Number(limits.maxContainmentRayTests)||100000));
 outer: for(const left of a){for(const right of b){
  if(elementComparisons>=maxElementComparisons){limited=true;break outer;}elementComparisons++;
  if(!overlaps(left.bounds,right.bounds,clearanceDistance))continue;
  if(broadPairs>=maxPairs){limited=true;break outer;}broadPairs++;
  let hit=0,evidence=null,near=null;
  const leftCount=Math.floor(left.indices.length/3),rightCount=Math.floor(right.indices.length/3);
  for(let i=0;i<leftCount;i++){
   const ta=tri(left,i*3),ba=triangleBounds(ta);
   for(let j=0;j<rightCount;j++){
    if(triangleTests>=maxTests){limited=true;break outer;}triangleTests++;
    const tb=tri(right,j*3);if(!overlaps(ba,triangleBounds(tb),clearanceDistance))continue;
    if(triangleIntersection(ta,tb)){
     hit++;
     const detail=triangleIntersectionEvidence(ta,tb);
     const candidate={triangleA:i,triangleB:j,verticesA:ta,verticesB:tb,...detail};
     const isPenetrating=['intersection-segment','coplanar-overlap-polygon'].includes(detail.geometryType);
     const previousIsPenetrating=evidence&&['intersection-segment','coplanar-overlap-polygon'].includes(evidence.geometryType);
     if(!evidence||(isPenetrating&&!previousIsPenetrating))evidence=candidate;
    }else if(clearanceDistance>0){const distance=triangleDistance(ta,tb);if(distance<=clearanceDistance&&(!near||distance<near.distance))near={triangleA:i,triangleB:j,distance,verticesA:ta,verticesB:tb};}
   }
  }
  let classification=hit?(evidence&&['point-contact','coplanar-touch-or-disjoint','contact-unresolved'].includes(evidence.geometryType)?'surface-contact':'surface-intersection'):null;let containmentEvidence=null;if(!hit&&left.closed&&right.closed){const remaining=Math.max(0,maxContainmentRayTests-containmentRayTests),ab=allVerticesInside(left,right,{maxRayTests:remaining}),remainingAfterA=Math.max(0,remaining-ab.rayTests),ba=(ab.inside||ab.limited)?{inside:false,limited:false,rayTests:0}:allVerticesInside(right,left,{maxRayTests:remainingAfterA});containmentRayTests+=ab.rayTests+ba.rayTests;if(ab.limited||ba.limited)limited=true;if(ab.inside||ba.inside){classification='solid-containment';containmentEvidence={tested:true,containedElement:ab.inside?'A':'B',containerElement:ab.inside?'B':'A',rayTests:ab.rayTests+ba.rayTests,method:'closed-mesh vertex-in-solid ray test'};}else if(ab.limited||ba.limited){containmentEvidence={tested:false,limited:true,rayTests:ab.rayTests+ba.rayTests,method:'closed-mesh vertex-in-solid ray test'};}}if(!classification&&near)classification='clearance-violation';if(classification){const key=left.expressID+':'+right.expressID;if(!elements.has(key))elements.set(key,{elementA:{expressID:left.expressID,guid:left.guid||null,type:left.type,name:left.name},elementB:{expressID:right.expressID,guid:right.guid||null,type:right.type,name:right.name},intersectionEvidence:evidence,clearanceEvidence:near,containmentEvidence,intersectingTrianglePairs:hit,classification,requiresEngineeringReview:true});}
  if(elements.size>=maxPairs){limited=true;break outer;}
 }}
 const clashes=[...elements.values()];
 return {clashes,summary:{clashCount:clashes.length,elementComparisons,maxElementComparisons,broadPhaseElementPairs:broadPairs,triangleTests,maxTriangleTests:maxTests,containmentRayTests,maxContainmentRayTests,clearanceDistance,limited,method:'element aggregation + AABB broad phase + triangle SAT surface intersection + closed-solid containment ray test',falsePositiveControl:'triangle surface intersection; edge/vertex contact within tolerance may be reported',limitations:['فحص الخلوص اختياري ويعتمد على حد المسافة المدخل ووحدات الإحداثيات؛ لا يمثل متطلب كود أو مواصفة تلقائيًا.','اختبار الاحتواء متاح فقط عندما يكون كلا العنصرين مغلقين واتجاه المثلثات متسقًا.','الأسطح غير المثلثة أو التي لم تدخل حد المعالجة غير ممثلة.','تتطلب النتائج مراجعة مهندس BIM قبل إصدار قرار تنسيقي.']}};
}
module.exports={detectClashes,aggregateElements,closedMesh,pointInsideMesh,allVerticesInside,triangleDistance,pointTriangleDistance2,segmentDistance2,triangleIntersectionEvidence};
