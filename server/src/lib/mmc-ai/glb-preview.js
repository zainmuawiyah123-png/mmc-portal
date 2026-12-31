'use strict';
// Produces a deliberately reduced, display-only geometry payload from GLB.
// It never returns the original GLB container, binary chunks, textures or metadata.
function readGlb(buffer, options={}) {
  if(!Buffer.isBuffer(buffer)||buffer.length<20||buffer.toString('ascii',0,4)!=='glTF'||buffer.readUInt32LE(4)!==2||buffer.readUInt32LE(8)!==buffer.length) throw new Error('ملف GLB غير صالح.');
  let offset=12,json=null,bin=null;
  while(offset+8<=buffer.length){const length=buffer.readUInt32LE(offset),type=buffer.readUInt32LE(offset+4);offset+=8;if(offset+length>buffer.length)throw new Error('بنية GLB غير مكتملة.');const chunk=buffer.subarray(offset,offset+length);if(type===0x4e4f534a)json=JSON.parse(chunk.toString('utf8').replace(/[\u0000\u0020]+$/g,''));else if(type===0x004e4942)bin=chunk;offset+=length;}
  if(!json||!bin)throw new Error('لا يحتوي GLB على هندسة قابلة للمعاينة.');
  const maxTriangles=Math.max(100,Math.min(10000,Number(options.maxTriangles)||4000)), meshes=[];
  const component={5121:{size:1,read:(b,o)=>b.readUInt8(o)},5123:{size:2,read:(b,o)=>b.readUInt16LE(o)},5125:{size:4,read:(b,o)=>b.readUInt32LE(o)}};
  function accessor(index){const a=json.accessors?.[index],v=a&&json.bufferViews?.[a.bufferView];if(!a||!v||a.sparse||a.type!=='VEC3'&&a.type!=='SCALAR')return null;const info=component[a.componentType]|| (a.componentType===5126?{size:4,read:(b,o)=>b.readFloatLE(o)}:null);if(!info)return null;const count=Math.min(a.count||0,200000),stride=v.byteStride||info.size*(a.type==='VEC3'?3:1),start=(v.byteOffset||0)+(a.byteOffset||0),n=a.type==='VEC3'?3:1,out=new Array(count);for(let i=0;i<count;i++){const row=[];for(let j=0;j<n;j++)row.push(info.read(bin,start+i*stride+j*info.size));out[i]=n===1?row[0]:row;}return {data:out,componentType:a.componentType};}
  const nodes=json.nodes||[], used=new Set();
  function walk(nodeIndex,parentMatrix){if(used.has(nodeIndex))return;used.add(nodeIndex);const node=nodes[nodeIndex];if(!node)return;const matrix=node.matrix||compose(node.translation,node.rotation,node.scale);const world=multiply(parentMatrix,matrix);if(Number.isInteger(node.mesh)){const mesh=json.meshes?.[node.mesh];for(const p of mesh?.primitives||[]){if(p.mode!==undefined&&p.mode!==4)continue;const pos=accessor(p.attributes?.POSITION);if(!pos||pos.componentType!==5126)continue;let idx=p.indices!==undefined?accessor(p.indices):null;let indices=idx&&idx.data.every(Number.isInteger)?idx.data:Array.from({length:pos.data.length},(_,i)=>i);const triCount=Math.floor(indices.length/3);if(!triCount)continue;const stride=Math.max(1,Math.ceil(triCount/maxTriangles)),sample=[];for(let t=0;t<triCount;t+=stride){const a=indices[t*3],b=indices[t*3+1],c=indices[t*3+2];if(a<pos.data.length&&b<pos.data.length&&c<pos.data.length)sample.push(a,b,c);}if(sample.length)meshes.push({positions:pos.data,matrix:world,indices:sample});}}for(const child of node.children||[])walk(child,world);}
  const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],scenes=json.scenes||[],scene=scenes[json.scene||0];if(scene?.nodes?.length)scene.nodes.forEach(i=>walk(i,identity));else nodes.forEach((n,i)=>{if(!nodes.some(x=>(x.children||[]).includes(i)))walk(i,identity);});
  if(!meshes.length)throw new Error('لم نعثر على أسطح مثلثية مدعومة في هذا النموذج.');
  return {format:'mmc-bim-preview-v1',reduced:true,meshes,summary:{meshCount:meshes.length,triangleCount:meshes.reduce((n,m)=>n+m.indices.length/3,0)}};
}
function compose(t=[0,0,0],q=[0,0,0,1],s=[1,1,1]){const [x,y,z,w]=q,[sx,sy,sz]=s;return [(1-2*(y*y+z*z))*sx,(2*(x*y+z*w))*sx,(2*(x*z-y*w))*sx,0,(2*(x*y-z*w))*sy,(1-2*(x*x+z*z))*sy,(2*(y*z+x*w))*sy,0,(2*(x*z+y*w))*sz,(2*(y*z-x*w))*sz,(1-2*(x*x+y*y))*sz,0,t[0],t[1],t[2],1];}
function multiply(a,b){const o=new Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++)o[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3];return o;}
module.exports={readGlb};
