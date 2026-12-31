'use strict';
/**
 * Converts IFC tessellated geometry to a reduced, display-only GLB.
 * The original IFC is never returned by this module. Quantities and clash
 * results are deliberately not inferred here.
 */
const MAX_TRIANGLES=200000, MAX_GEOMETRIES=30000, MAX_OUTPUT_BYTES=64*1024*1024;
let apiPromise;
async function getApi(){
 if(!apiPromise) apiPromise=(async()=>{const WebIFC=require('web-ifc');const api=new WebIFC.IfcAPI();await api.Init();return api;})();
 return apiPromise;
}
function align4(n){return (n+3)&~3;}
function meshMeasures(positions,indices){
 let area=0,signedVolume=0;const edges=new Map(),vertexIds=new Map();
 const scale=(()=>{let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(let i=0;i<positions.length;i+=3)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],positions[i+k]);hi[k]=Math.max(hi[k],positions[i+k]);}return Math.max(1,...hi.map((v,k)=>v-lo[k]));})();
 const weldTolerance=scale*1e-7;
 const welded=(index)=>{const x=positions[index*3],y=positions[index*3+1],z=positions[index*3+2],key=[x,y,z].map(v=>Math.round(v/weldTolerance)).join(':');let id=vertexIds.get(key);if(id===undefined){id=vertexIds.size;vertexIds.set(key,id);}return id;};
 const first=indices.length>=3?indices[0]*3:0,origin=[positions[first]||0,positions[first+1]||0,positions[first+2]||0];
 for(let i=0;i+2<indices.length;i+=3){
  const ia=indices[i]*3,ib=indices[i+1]*3,ic=indices[i+2]*3;
  const ax=positions[ia],ay=positions[ia+1],az=positions[ia+2],bx=positions[ib],by=positions[ib+1],bz=positions[ib+2],cx=positions[ic],cy=positions[ic+1],cz=positions[ic+2];
  const ux=bx-ax,uy=by-ay,uz=bz-az,vx=cx-ax,vy=cy-ay,vz=cz-az;
  const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,twiceArea=Math.hypot(nx,ny,nz);
  if(!Number.isFinite(twiceArea)||twiceArea<=weldTolerance*weldTolerance)continue;
  area+=twiceArea*0.5;
  const ar=[ax-origin[0],ay-origin[1],az-origin[2]],br=[bx-origin[0],by-origin[1],bz-origin[2]],cr=[cx-origin[0],cy-origin[1],cz-origin[2]];
  signedVolume+=(ar[0]*(br[1]*cr[2]-br[2]*cr[1])+ar[1]*(br[2]*cr[0]-br[0]*cr[2])+ar[2]*(br[0]*cr[1]-br[1]*cr[0]))/6;
  const ids=[welded(indices[i]),welded(indices[i+1]),welded(indices[i+2])];
  for(const [u,v] of [[ids[0],ids[1]],[ids[1],ids[2]],[ids[2],ids[0]]]){
   const key=u<v?u+':'+v:v+':'+u,edge=edges.get(key)||{count:0,orientation:0};edge.count++;edge.orientation+=u<v?1:-1;edges.set(key,edge);
  }
 }
 const closed=edges.size>0&&[...edges.values()].every(edge=>edge.count===2&&edge.orientation===0);
 return {surfaceArea:area,closed,volume:closed?Math.abs(signedVolume):null,triangleCount:Math.floor(indices.length/3),weldedVertexCount:vertexIds.size};
}
function buildGlb(meshes){
 const chunks=[],views=[],accessors=[],gltfMeshes=[],nodes=[],materials=[],materialMap=new Map();let offset=0;
 const push=(typed,target)=>{const bytes=Buffer.from(typed.buffer,typed.byteOffset,typed.byteLength),start=offset;chunks.push(bytes);offset+=bytes.length;const padded=align4(offset)-offset;if(padded){chunks.push(Buffer.alloc(padded));offset+=padded;}const view=views.length;views.push({buffer:0,byteOffset:start,byteLength:bytes.length,...(target?{target}:{})});return view;};
 for(const item of meshes){
  const posView=push(item.positions,34962),normalView=push(item.normals,34962),indexView=push(item.indices,34963);
  const vertexCount=item.positions.length/3;
  const posAccessor=accessors.length;accessors.push({bufferView:posView,componentType:5126,count:vertexCount,type:'VEC3',min:item.min,max:item.max});
  const normalAccessor=accessors.length;accessors.push({bufferView:normalView,componentType:5126,count:vertexCount,type:'VEC3'});
  const indexAccessor=accessors.length;accessors.push({bufferView:indexView,componentType:5125,count:item.indices.length,type:'SCALAR',min:[0],max:[Math.max(0,vertexCount-1)]});
  const color=item.color.map(v=>Math.max(0,Math.min(1,Number(v)||0)));while(color.length<4)color.push(1);
  const key=color.join(',');
  let material=materialMap.get(key);if(material===undefined){material=materials.length;materialMap.set(key,material);materials.push({name:'IFC material '+(material+1),pbrMetallicRoughness:{baseColorFactor:color,metallicFactor:0,roughnessFactor:0.82},doubleSided:true});}
  const meshIndex=gltfMeshes.length;gltfMeshes.push({name:item.name||('IFC element '+item.expressID),primitives:[{attributes:{POSITION:posAccessor,NORMAL:normalAccessor},indices:indexAccessor,material,mode:4,extras:{ifcExpressID:item.expressID,ifcType:item.type}}]});nodes.push({mesh:meshIndex,name:item.name||('IFC element '+item.expressID)});
 }
 const bin=Buffer.concat(chunks),json={asset:{version:'2.0',generator:'MMC IFC Geometry Preview'},scene:0,scenes:[{nodes:nodes.map((_,i)=>i)}],nodes,meshes:gltfMeshes,materials,buffers:[{byteLength:bin.length}],bufferViews:views,accessors};
 const jsonBytes=Buffer.from(JSON.stringify(json),'utf8'),jsonPadded=Buffer.concat([jsonBytes,Buffer.alloc(align4(jsonBytes.length)-jsonBytes.length,0x20)]),binPadded=Buffer.concat([bin,Buffer.alloc(align4(bin.length)-bin.length)]);
 const total=12+8+jsonPadded.length+8+binPadded.length;if(total>MAX_OUTPUT_BYTES)throw new Error('المعاينة الناتجة تتجاوز الحد الآمن للحجم.');
 const header=Buffer.alloc(12);header.write('glTF',0);header.writeUInt32LE(2,4);header.writeUInt32LE(total,8);
 const jsonHeader=Buffer.alloc(8);jsonHeader.writeUInt32LE(jsonPadded.length,0);jsonHeader.writeUInt32LE(0x4e4f534a,4);
 const binHeader=Buffer.alloc(8);binHeader.writeUInt32LE(binPadded.length,0);binHeader.writeUInt32LE(0x004e4942,4);
 return {buffer:Buffer.concat([header,jsonHeader,jsonPadded,binHeader,binPadded]),summary:{meshCount:meshes.length,triangleCount:meshes.reduce((n,m)=>n+m.indices.length/3,0),vertexCount:meshes.reduce((n,m)=>n+m.positions.length/3,0)}};
}
async function convertIfcToGlb(buffer,options={}){
 if(!Buffer.isBuffer(buffer)||buffer.length<32||buffer.length>80*1024*1024)throw new Error('حجم ملف IFC غير صالح للمعاينة.');
 const api=await getApi(),modelID=api.OpenModel(buffer,{COORDINATE_TO_ORIGIN:options.coordinateToOrigin!==false});
 if(modelID===-1)throw new Error('تعذر فتح ملف IFC بمحرك الهندسة.');
 const maxTriangles=Math.max(1000,Math.min(MAX_TRIANGLES,Number(options.maxTriangles)||100000));
 const meshes=[];let triangleCount=0,geometryCount=0;
 try{
  api.StreamAllMeshes(modelID,flat=>{
   try{
   if(meshes.length>=MAX_GEOMETRIES||triangleCount>=maxTriangles)return;
   const expressID=flat.expressID,line=api.GetLine(modelID,expressID)||{},type=api.GetNameFromTypeCode(line.type)||'IFC element';
   for(let i=0;i<flat.geometries.size()&&meshes.length<MAX_GEOMETRIES&&triangleCount<maxTriangles;i++){
    const placed=flat.geometries.get(i);if(placed.geomType!==undefined&&placed.geomType!==0)continue;
    const geom=api.GetGeometry(modelID,placed.geometryExpressID);if(!geom)continue;
    try{
     const raw=api.GetVertexArray(geom.GetVertexData(),geom.GetVertexDataSize()),rawIndices=api.GetIndexArray(geom.GetIndexData(),geom.GetIndexDataSize());
     const vertexCount=Math.floor(raw.length/6);if(vertexCount<3||rawIndices.length<3)continue;
     const takeTriangles=Math.min(Math.floor(rawIndices.length/3),maxTriangles-triangleCount);if(takeTriangles<1)continue;
     const matrix=Array.from(placed.flatTransformation||[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
     const positions=new Float32Array(vertexCount*3),normals=new Float32Array(vertexCount*3);let min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
     for(let v=0;v<vertexCount;v++){
      const x=raw[v*6],y=raw[v*6+1],z=raw[v*6+2],nx=raw[v*6+3],ny=raw[v*6+4],nz=raw[v*6+5];
      const px=matrix[0]*x+matrix[4]*y+matrix[8]*z+matrix[12],py=matrix[1]*x+matrix[5]*y+matrix[9]*z+matrix[13],pz=matrix[2]*x+matrix[6]*y+matrix[10]*z+matrix[14];
      positions.set([px,py,pz],v*3);const tx=matrix[0]*nx+matrix[4]*ny+matrix[8]*nz,ty=matrix[1]*nx+matrix[5]*ny+matrix[9]*nz,tz=matrix[2]*nx+matrix[6]*ny+matrix[10]*nz,len=Math.hypot(tx,ty,tz)||1;normals.set([tx/len,ty/len,tz/len],v*3);
      min[0]=Math.min(min[0],px);min[1]=Math.min(min[1],py);min[2]=Math.min(min[2],pz);max[0]=Math.max(max[0],px);max[1]=Math.max(max[1],py);max[2]=Math.max(max[2],pz);
     }
     const indices=new Uint32Array(takeTriangles*3);let used=0;for(let j=0;j<takeTriangles*3;j+=3){const i0=rawIndices[j],i1=rawIndices[j+1],i2=rawIndices[j+2];if(i0>=vertexCount||i1>=vertexCount||i2>=vertexCount)continue;indices[used++]=i0;indices[used++]=i1;indices[used++]=i2;}if(used<3)continue;
     const color=placed.color?[placed.color.x,placed.color.y,placed.color.z,placed.color.w]:[0.72,0.78,0.84,1];
     meshes.push({expressID,guid:line.GlobalId?.value||line.GlobalId||null,type,name:line.Name?.value||line.Name||type,positions,normals,indices:used===indices.length?indices:indices.slice(0,used-used%3),min,max,color});triangleCount+=Math.floor(used/3);geometryCount++;
    }finally{geom.delete?.();}
   }
   }finally{flat.delete?.();}
  },true);
 }finally{api.CloseModel(modelID);}
 if(!meshes.length)throw new Error('لم يعثر محرك IFC على أسطح مثلثية قابلة للعرض في هذا النموذج.');
 const result=buildGlb(meshes),byElement=new Map();
 for(const mesh of meshes){const measure=meshMeasures(mesh.positions,mesh.indices);let row=byElement.get(mesh.expressID);if(!row){row={expressID:mesh.expressID,guid:mesh.guid||null,type:mesh.type,name:mesh.name,surfaceArea:0,closed:true,volume:0,triangleCount:0,bounds:{min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]}};byElement.set(mesh.expressID,row);}if(row.guid&&mesh.guid&&row.guid!==mesh.guid)throw new Error('IFC element GlobalId is inconsistent across geometry fragments.');row.guid=row.guid||mesh.guid||null;row.surfaceArea+=measure.surfaceArea;row.closed=row.closed&&measure.closed;row.volume+=measure.volume;row.triangleCount+=measure.triangleCount;for(let k=0;k<3;k++){row.bounds.min[k]=Math.min(row.bounds.min[k],mesh.min[k]);row.bounds.max[k]=Math.max(row.bounds.max[k],mesh.max[k]);}}
 const geometryQuantities=[...byElement.values()].map(row=>({ ...row,volume:row.closed?row.volume:null,volumeStatus:row.closed?'closed-mesh-estimate':'not-reported-open-or-nonmanifold',dimensions:row.bounds.min.map((v,k)=>row.bounds.max[k]-v),method:'triangulated-surface-mesh',geometryUnit:'engine-coordinate-unit',surfaceAreaUnit:'engine-coordinate-unit-squared',volumeUnit:'engine-coordinate-unit-cubed',reviewRequired:true }));
 return {...result,geometryMeshes:meshes,geometryQuantities,summary:{...result.summary,geometryCount,elementQuantityCount:geometryQuantities.length,closedVolumeCount:geometryQuantities.filter(x=>x.volume!==null).length,limited:triangleCount>=maxTriangles||meshes.length>=MAX_GEOMETRIES,source:'ifc-geometry-preview'}};
}
module.exports={convertIfcToGlb,meshMeasures};
