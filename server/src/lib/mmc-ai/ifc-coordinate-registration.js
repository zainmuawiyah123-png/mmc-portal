'use strict';

function normalizeReference(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
}

function splitStepArgs(source) {
  const args=[]; let quoted=false, depth=0, start=0;
  for(let i=0;i<source.length;i++){
    const c=source[i];
    if(c==="'" ){ if(quoted && source[i+1]==="'"){i++;continue;} quoted=!quoted; continue; }
    if(quoted) continue;
    if(c==='(') depth++;
    else if(c===')') depth--;
    else if(c===',' && depth===0){args.push(source.slice(start,i).trim());start=i+1;}
  }
  args.push(source.slice(start).trim());
  return args;
}

function stepRecords(source) {
  const text=String(source||'');
  if(!/^\s*ISO-10303-21;/i.test(text)||!/END-ISO-10303-21;\s*$/i.test(text.trim())) throw new Error('Invalid IFC STEP envelope');
  const records=new Map(); let quoted=false,depth=0,start=0;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==="'"){if(quoted&&text[i+1]==="'"){i++;continue;}quoted=!quoted;continue;}
    if(quoted)continue;
    if(c==='(')depth++;
    else if(c===')')depth--;
    else if(c===';'&&depth===0){
      const line=text.slice(start,i+1).trim();start=i+1;
      const match=line.match(/^#(\d+)\s*=\s*(IFC[A-Z0-9_]+)\s*\(([\s\S]*)\)\s*;$/i);
      if(match)records.set(Number(match[1]),{type:match[2].toUpperCase(),args:splitStepArgs(match[3])});
    }
  }
  if(quoted||depth!==0)throw new Error('Malformed IFC STEP structure');
  return records;
}

function ref(value){const m=String(value||'').match(/^#(\d+)$/);return m?Number(m[1]):null;}
function scalar(value, fallback){if(value==='$'||value==='*'||value===undefined)return fallback;const n=Number(value);return Number.isFinite(n)?n:null;}
function projectedLengthUnitMetres(records, unitId) {
  const unit=records.get(unitId);
  if(!unit||unit.type!=='IFCSIUNIT')return null;
  const args=unit.args;
  if(String(args[1]||'').replace(/^\\.|\\.$/g,'').toUpperCase()!=='LENGTHUNIT')return null;
  const name=String(args[3]||'').replace(/^\\.|\\.$/g,'').toUpperCase();
  if(name!=='METRE')return null;
  const prefix=String(args[2]||'
  const crs=records.get(id);
  if(!crs||crs.type!=='IFCPROJECTEDCRS')return null;
  const a=crs.args;
  const unitId=ref(a[6]);
  let unitSignature=null;
  if(unitId){const unit=records.get(unitId);if(!unit)return null;unitSignature=unit.type+':'+unit.args.join('|');}
  return JSON.stringify({name:a[0],description:a[1],geodeticDatum:a[2],verticalDatum:a[3],mapProjection:a[4],mapZone:a[5],unit:unitSignature});
}
function extractRegistration(ifcText) {
  const records=stepRecords(ifcText);
  const maps=[...records.values()].filter(x=>x.type==='IFCMAPCONVERSION');
  if(maps.length!==1)return null;
  const map=maps[0],sourceId=ref(map.args[0]),targetId=ref(map.args[1]);
  if(!sourceId||!records.has(sourceId)||!targetId)return null;
  const target=projectedCrsSignature(records,targetId);
  if(!target)return null;
  const crs=records.get(targetId),mapUnitId=ref(crs.args[6]),mapUnitToMetres=mapUnitId?projectedLengthUnitMetres(records,mapUnitId):null;
  if(!mapUnitToMetres||!(mapUnitToMetres>0))return null;
  const values=[scalar(map.args[2],0),scalar(map.args[3],0),scalar(map.args[4],0),scalar(map.args[5],1),scalar(map.args[6],0),scalar(map.args[7],1)];
  if(values.some(x=>x===null))return null;
  return {target,transform:values,mapUnitToMetres,method:map.type};
}

function assertSharedCoordinateReference(modelA, modelB, ifcA, ifcB) {
  const referenceA = String(modelA?.model_reference || '').trim();
  const referenceB = String(modelB?.model_reference || '').trim();
  if (!referenceA || !referenceB) {
    const error = new Error('أدخل مرجع الإحداثيات المشترك نفسه في حقل Model / Revision Reference لكلا النموذجين قبل كشف التعارضات.');
    error.code = 'BIM_COORDINATE_REFERENCE_REQUIRED';
    throw error;
  }
  if (normalizeReference(referenceA) !== normalizeReference(referenceB)) {
    const error = new Error('مرجعا الإحداثيات للنموذجين مختلفان. وحّد مرجع الإحداثيات/نقطة الأصل بعد التحقق من التسجيل المكاني ثم أعد المقارنة.');
    error.code = 'BIM_COORDINATE_REFERENCE_MISMATCH';
    throw error;
  }
  let registrationA,registrationB;
  try { registrationA=extractRegistration(ifcA); registrationB=extractRegistration(ifcB); }
  catch (_) { registrationA=null; registrationB=null; }
  if(!registrationA||!registrationB){
    const error=new Error('لا يمكن كشف التعارضات بأمان: يجب أن يحتوي كلا ملفي IFC على IfcProjectedCRS وIfcMapConversion واحد صالح؛ لم يتم التحقق من التسجيل المكاني.');
    error.code='BIM_IFC_GEOREFERENCING_REQUIRED';
    throw error;
  }
  if(registrationA.target!==registrationB.target){
    const error=new Error('مرجع IfcProjectedCRS مختلف بين النموذجين؛ لا يمكن تحويلهما إلى مرجع مشترك موثوق.');
    error.code='BIM_IFC_GEOREFERENCING_MISMATCH';
    throw error;
  }
  return {
    declaredReference: referenceA,
    validation: 'matching-target-ifc-projected-crs',
    geometricallyVerified: false,
    targetCrs: registrationA.target,
    mapConversionA: registrationA.transform,
    mapConversionB: registrationB.transform,
    mapUnitToMetres: registrationA.mapUnitToMetres,
    notice: 'تم التحقق من تطابق CRS الهدف. يجب تطبيق MapConversion الخاص بكل نموذج على هندسته قبل المقارنة.'
  };
}

function applyMapConversionToMeshes(meshes, registration) {
  const t=registration&&registration.transform;
  if(!Array.isArray(t)||t.length!==6||t.some(v=>!Number.isFinite(v)))throw new Error('Invalid IFC MapConversion transform');
  const [east,north,height,axisA,axisO,scale]=t;
  const mapUnitToMetres=Number(registration.mapUnitToMetres);
  if(!(mapUnitToMetres>0)||!Number.isFinite(mapUnitToMetres))throw new Error('Unsupported or missing IfcProjectedCRS map length unit');
  const sourceToMapUnits=scale/mapUnitToMetres;
  const axisLength=Math.hypot(axisA,axisO);
  if(!(axisLength>0)||!(scale>0))throw new Error('IfcMapConversion axis direction and scale must be positive');
  const a=axisA/axisLength,o=axisO/axisLength;
  for(const mesh of meshes){
    const source=mesh.positions, transformed=new Float64Array(source.length);
    for(let i=0;i<source.length;i+=3){
      const x=source[i],y=source[i+1],z=source[i+2];
      transformed[i]=east+sourceToMapUnits*(a*x-o*y);
      transformed[i+1]=north+sourceToMapUnits*(o*x+a*y);
      transformed[i+2]=height+sourceToMapUnits*z;
    }
    mesh.positions=transformed;
    const p=transformed;
    if(mesh.normals){
      const n=mesh.normals;
      for(let i=0;i<n.length;i+=3){
        const x=n[i],y=n[i+1];
        n[i]=a*x-o*y;n[i+1]=o*x+a*y;
      }
    }
    mesh.min=[Infinity,Infinity,Infinity];mesh.max=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<p.length;i+=3)for(let k=0;k<3;k++){
      mesh.min[k]=Math.min(mesh.min[k],p[i+k]);mesh.max[k]=Math.max(mesh.max[k],p[i+k]);
    }
  }
  return {targetCrs:registration.target,applied:true,transform:t.slice(),mapUnitToMetres,sourceToMapUnits};
}

module.exports = { normalizeReference, splitStepArgs, stepRecords, extractRegistration, assertSharedCoordinateReference, applyMapConversionToMeshes };
).replace(/^\\.|\\.$/g,'').toUpperCase();
  const factors={ '
  const crs=records.get(id);
  if(!crs||crs.type!=='IFCPROJECTEDCRS')return null;
  const a=crs.args;
  const unitId=ref(a[6]);
  let unitSignature=null;
  if(unitId){const unit=records.get(unitId);if(!unit)return null;unitSignature=unit.type+':'+unit.args.join('|');}
  return JSON.stringify({name:a[0],description:a[1],geodeticDatum:a[2],verticalDatum:a[3],mapProjection:a[4],mapZone:a[5],unit:unitSignature});
}
function extractRegistration(ifcText) {
  const records=stepRecords(ifcText);
  const maps=[...records.values()].filter(x=>x.type==='IFCMAPCONVERSION');
  if(maps.length!==1)return null;
  const map=maps[0],sourceId=ref(map.args[0]),targetId=ref(map.args[1]);
  if(!sourceId||!records.has(sourceId)||!targetId)return null;
  const target=projectedCrsSignature(records,targetId);
  if(!target)return null;
  const values=[scalar(map.args[2],0),scalar(map.args[3],0),scalar(map.args[4],0),scalar(map.args[5],1),scalar(map.args[6],0),scalar(map.args[7],1)];
  if(values.some(x=>x===null))return null;
  return {target,transform:values,method:map.type};
}

function assertSharedCoordinateReference(modelA, modelB, ifcA, ifcB) {
  const referenceA = String(modelA?.model_reference || '').trim();
  const referenceB = String(modelB?.model_reference || '').trim();
  if (!referenceA || !referenceB) {
    const error = new Error('أدخل مرجع الإحداثيات المشترك نفسه في حقل Model / Revision Reference لكلا النموذجين قبل كشف التعارضات.');
    error.code = 'BIM_COORDINATE_REFERENCE_REQUIRED';
    throw error;
  }
  if (normalizeReference(referenceA) !== normalizeReference(referenceB)) {
    const error = new Error('مرجعا الإحداثيات للنموذجين مختلفان. وحّد مرجع الإحداثيات/نقطة الأصل بعد التحقق من التسجيل المكاني ثم أعد المقارنة.');
    error.code = 'BIM_COORDINATE_REFERENCE_MISMATCH';
    throw error;
  }
  let registrationA,registrationB;
  try { registrationA=extractRegistration(ifcA); registrationB=extractRegistration(ifcB); }
  catch (_) { registrationA=null; registrationB=null; }
  if(!registrationA||!registrationB){
    const error=new Error('لا يمكن كشف التعارضات بأمان: يجب أن يحتوي كلا ملفي IFC على IfcProjectedCRS وIfcMapConversion واحد صالح؛ لم يتم التحقق من التسجيل المكاني.');
    error.code='BIM_IFC_GEOREFERENCING_REQUIRED';
    throw error;
  }
  if(registrationA.target!==registrationB.target){
    const error=new Error('مرجع IfcProjectedCRS مختلف بين النموذجين؛ لا يمكن تحويلهما إلى مرجع مشترك موثوق.');
    error.code='BIM_IFC_GEOREFERENCING_MISMATCH';
    throw error;
  }
  return {
    declaredReference: referenceA,
    validation: 'matching-target-ifc-projected-crs',
    geometricallyVerified: false,
    targetCrs: registrationA.target,
    mapConversionA: registrationA.transform,
    mapConversionB: registrationB.transform,
    notice: 'تم التحقق من تطابق CRS الهدف. يجب تطبيق MapConversion الخاص بكل نموذج على هندسته قبل المقارنة.'
  };
}

function applyMapConversionToMeshes(meshes, registration) {
  const t=registration&&registration.transform;
  if(!Array.isArray(t)||t.length!==6||t.some(v=>!Number.isFinite(v)))throw new Error('Invalid IFC MapConversion transform');
  const [east,north,height,axisA,axisO,scale]=t;
  const axisLength=Math.hypot(axisA,axisO);
  if(!(axisLength>0)||!(scale>0))throw new Error('IfcMapConversion axis direction and scale must be positive');
  const a=axisA/axisLength,o=axisO/axisLength;
  for(const mesh of meshes){
    const source=mesh.positions, transformed=new Float64Array(source.length);
    for(let i=0;i<source.length;i+=3){
      const x=source[i],y=source[i+1],z=source[i+2];
      transformed[i]=east+scale*(a*x-o*y);
      transformed[i+1]=north+scale*(o*x+a*y);
      transformed[i+2]=height+scale*z;
    }
    mesh.positions=transformed;
    const p=transformed;
    if(mesh.normals){
      const n=mesh.normals;
      for(let i=0;i<n.length;i+=3){
        const x=n[i],y=n[i+1];
        n[i]=a*x-o*y;n[i+1]=o*x+a*y;
      }
    }
    mesh.min=[Infinity,Infinity,Infinity];mesh.max=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<p.length;i+=3)for(let k=0;k<3;k++){
      mesh.min[k]=Math.min(mesh.min[k],p[i+k]);mesh.max[k]=Math.max(mesh.max[k],p[i+k]);
    }
  }
  return {targetCrs:registration.target,applied:true,transform:t.slice()};
}

module.exports = { normalizeReference, splitStepArgs, stepRecords, extractRegistration, assertSharedCoordinateReference, applyMapConversionToMeshes };
:1, EXA:1e18,PETA:1e15,TERA:1e12,GIGA:1e9,MEGA:1e6,KILO:1e3,HECTO:1e2,DECA:1e1,DECI:1e-1,CENTI:1e-2,MILLI:1e-3,MICRO:1e-6,NANO:1e-9,PICO:1e-12,FEMTO:1e-15,ATTO:1e-18 };
  return Object.prototype.hasOwnProperty.call(factors,prefix)?factors[prefix]:null;
}
function projectedCrsSignature(records, id) {
  const crs=records.get(id);
  if(!crs||crs.type!=='IFCPROJECTEDCRS')return null;
  const a=crs.args;
  const unitId=ref(a[6]);
  let unitSignature=null;
  if(unitId){const unit=records.get(unitId);if(!unit)return null;unitSignature=unit.type+':'+unit.args.join('|');}
  return JSON.stringify({name:a[0],description:a[1],geodeticDatum:a[2],verticalDatum:a[3],mapProjection:a[4],mapZone:a[5],unit:unitSignature});
}
function extractRegistration(ifcText) {
  const records=stepRecords(ifcText);
  const maps=[...records.values()].filter(x=>x.type==='IFCMAPCONVERSION');
  if(maps.length!==1)return null;
  const map=maps[0],sourceId=ref(map.args[0]),targetId=ref(map.args[1]);
  if(!sourceId||!records.has(sourceId)||!targetId)return null;
  const target=projectedCrsSignature(records,targetId);
  if(!target)return null;
  const values=[scalar(map.args[2],0),scalar(map.args[3],0),scalar(map.args[4],0),scalar(map.args[5],1),scalar(map.args[6],0),scalar(map.args[7],1)];
  if(values.some(x=>x===null))return null;
  return {target,transform:values,method:map.type};
}

function assertSharedCoordinateReference(modelA, modelB, ifcA, ifcB) {
  const referenceA = String(modelA?.model_reference || '').trim();
  const referenceB = String(modelB?.model_reference || '').trim();
  if (!referenceA || !referenceB) {
    const error = new Error('أدخل مرجع الإحداثيات المشترك نفسه في حقل Model / Revision Reference لكلا النموذجين قبل كشف التعارضات.');
    error.code = 'BIM_COORDINATE_REFERENCE_REQUIRED';
    throw error;
  }
  if (normalizeReference(referenceA) !== normalizeReference(referenceB)) {
    const error = new Error('مرجعا الإحداثيات للنموذجين مختلفان. وحّد مرجع الإحداثيات/نقطة الأصل بعد التحقق من التسجيل المكاني ثم أعد المقارنة.');
    error.code = 'BIM_COORDINATE_REFERENCE_MISMATCH';
    throw error;
  }
  let registrationA,registrationB;
  try { registrationA=extractRegistration(ifcA); registrationB=extractRegistration(ifcB); }
  catch (_) { registrationA=null; registrationB=null; }
  if(!registrationA||!registrationB){
    const error=new Error('لا يمكن كشف التعارضات بأمان: يجب أن يحتوي كلا ملفي IFC على IfcProjectedCRS وIfcMapConversion واحد صالح؛ لم يتم التحقق من التسجيل المكاني.');
    error.code='BIM_IFC_GEOREFERENCING_REQUIRED';
    throw error;
  }
  if(registrationA.target!==registrationB.target){
    const error=new Error('مرجع IfcProjectedCRS مختلف بين النموذجين؛ لا يمكن تحويلهما إلى مرجع مشترك موثوق.');
    error.code='BIM_IFC_GEOREFERENCING_MISMATCH';
    throw error;
  }
  return {
    declaredReference: referenceA,
    validation: 'matching-target-ifc-projected-crs',
    geometricallyVerified: false,
    targetCrs: registrationA.target,
    mapConversionA: registrationA.transform,
    mapConversionB: registrationB.transform,
    notice: 'تم التحقق من تطابق CRS الهدف. يجب تطبيق MapConversion الخاص بكل نموذج على هندسته قبل المقارنة.'
  };
}

function applyMapConversionToMeshes(meshes, registration) {
  const t=registration&&registration.transform;
  if(!Array.isArray(t)||t.length!==6||t.some(v=>!Number.isFinite(v)))throw new Error('Invalid IFC MapConversion transform');
  const [east,north,height,axisA,axisO,scale]=t;
  const axisLength=Math.hypot(axisA,axisO);
  if(!(axisLength>0)||!(scale>0))throw new Error('IfcMapConversion axis direction and scale must be positive');
  const a=axisA/axisLength,o=axisO/axisLength;
  for(const mesh of meshes){
    const source=mesh.positions, transformed=new Float64Array(source.length);
    for(let i=0;i<source.length;i+=3){
      const x=source[i],y=source[i+1],z=source[i+2];
      transformed[i]=east+scale*(a*x-o*y);
      transformed[i+1]=north+scale*(o*x+a*y);
      transformed[i+2]=height+scale*z;
    }
    mesh.positions=transformed;
    const p=transformed;
    if(mesh.normals){
      const n=mesh.normals;
      for(let i=0;i<n.length;i+=3){
        const x=n[i],y=n[i+1];
        n[i]=a*x-o*y;n[i+1]=o*x+a*y;
      }
    }
    mesh.min=[Infinity,Infinity,Infinity];mesh.max=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<p.length;i+=3)for(let k=0;k<3;k++){
      mesh.min[k]=Math.min(mesh.min[k],p[i+k]);mesh.max[k]=Math.max(mesh.max[k],p[i+k]);
    }
  }
  return {targetCrs:registration.target,applied:true,transform:t.slice()};
}

module.exports = { normalizeReference, splitStepArgs, stepRecords, extractRegistration, assertSharedCoordinateReference, applyMapConversionToMeshes };
