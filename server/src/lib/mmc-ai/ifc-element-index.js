'use strict';
// IFC STEP inventory and explicit IfcElementQuantity extraction.
// Geometry reconstruction and mesh-derived quantities are handled by separate modules.
const TYPES=new Set(['IFCWALL','IFCWALLSTANDARDCASE','IFCSLAB','IFCBEAM','IFCCOLUMN','IFCDOOR','IFCWINDOW','IFCROOF','IFCSTAIR','IFCFOOTING','IFCMEMBER','IFCPLATE','IFCCURTAINWALL','IFCPILE','IFCRAILING','IFCBUILDINGELEMENTPROXY','IFCFLOWSEGMENT','IFCFLOWFITTING','IFCFLOWTERMINAL']);
const SPATIAL=new Set(['IFCPROJECT','IFCSITE','IFCBUILDING','IFCBUILDINGSTOREY','IFCSPACE']);
function argsOf(s){const a=[];let q=false,d=0,p=0;for(let i=0;i<s.length;i++){const c=s[i];if(c==="'"){if(q&&s[i+1]==="'"){i++;continue;}q=!q;continue;}if(q)continue;if(c==='(')d++;else if(c===')')d--;else if(c===','&&d===0){a.push(s.slice(p,i).trim());p=i+1;}}a.push(s.slice(p).trim());return a;}
const val=s=>!s||s==='$'||s==='*'?null:s[0]==="'"?s.slice(1,-1).replace(/''/g,"'"):s;
const ref=s=>{const m=String(s||'').match(/^#(\d+)$/);return m?+m[1]:null;};
const refs=s=>[...String(s||'').matchAll(/#(\d+)/g)].map(x=>Number(x[1]));
function inspectIfc(input,options={}){
 const s=String(input||'');
 if(!/^\s*ISO-10303-21;/i.test(s)||!/END-ISO-10303-21;\s*$/i.test(s.trim()))throw new Error('Invalid IFC STEP envelope');
 const elements=[],spatial=[],counts={},recordsById=new Map();
 let quoted=false,depth=0,start=0,records=0;
 for(let i=0;i<s.length;i++){
  const c=s[i];
  if(c==="'"){if(quoted&&s[i+1]==="'"){i++;continue;}quoted=!quoted;continue;}
  if(quoted)continue;
  if(c==='(')depth++;else if(c===')')depth--;
  else if(c===';'&&depth===0){
   const line=s.slice(start,i+1).trim();start=i+1;
   const m=line.match(/^#(\d+)\s*=\s*(IFC[A-Z0-9_]+)\s*\(([\s\S]*)\)\s*;$/i);
   if(!m)continue;
   const id=Number(m[1]),type=m[2].toUpperCase(),a=argsOf(m[3]);
   records++;counts[type]=(counts[type]||0)+1;recordsById.set(id,{type,args:a});
   if(!TYPES.has(type)&&!SPATIAL.has(type))continue;
   const x={entityId:id,type,guid:val(a[0]),name:val(a[2]),description:val(a[3])};
   if(TYPES.has(type)){
    x.objectType=val(a[4]);x.placementRef=ref(a[5]);x.representationRef=ref(a[6]);x.tag=val(a[7]);
    x.predefinedType=a[8]&&/^\.[A-Z0-9_]+\.$/i.test(a[8])?a[8].slice(1,-1):null;
    x.references=[...new Set(a.flatMap(v=>refs(v)))];elements.push(x);
   }else spatial.push(x);
  }
 }
 if(quoted||depth!==0)throw new Error('Malformed IFC STEP argument structure');
 const schema=((s.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i)||[])[1]||'unknown').toUpperCase();
 const unitEntities=[...recordsById.values()].filter(x=>x.type==='IFCSIUNIT'&&x.args[1]==='.LENGTHUNIT.'&&x.args[3]==='.METRE.').map(x=>x.args[2]||'NONE');
 const elementsById=new Map(elements.map(x=>[x.entityId,x]));
 const propertyValue=(raw)=>{
  if(raw===undefined||raw==='
 const quantityNames={IFCQUANTITYLENGTH:'length',IFCQUANTITYAREA:'area',IFCQUANTITYVOLUME:'volume',IFCQUANTITYCOUNT:'count',IFCQUANTITYWEIGHT:'weight',IFCQUANTITYTIME:'time'};
 for(const rel of recordsById.values()){
  if(rel.type!=='IFCRELDEFINESBYPROPERTIES')continue;
  const related=refs(rel.args[4]),qto=recordsById.get(ref(rel.args[5]));
  if(!qto||qto.type!=='IFCELEMENTQUANTITY')continue;
  const quantityRefs=refs(qto.args[5]);
  for(const elementId of related){
   const element=elementsById.get(elementId);if(!element)continue;
   for(const quantityRef of quantityRefs){
    const q=recordsById.get(quantityRef);if(!q||!quantityKinds.has(q.type))continue;
    const isCount=q.type==='IFCQUANTITYCOUNT',raw=q.args[isCount?2:3];
    if(raw==='$'||raw==='*'||!Number.isFinite(Number(raw)))continue;
    quantityRows.push({elementId,elementGuid:element.guid||null,elementType:element.type,elementName:element.name||null,quantitySet:val(qto.args[2])||val(qto.args[4])||'Unnamed quantity set',quantityName:val(q.args[0])||'Unnamed quantity',quantityType:quantityNames[q.type],value:Number(raw),unitRef:isCount?null:ref(q.args[2]),source:'ifc-reported',approved:false});
   }
  }
 }
 return {schema,records,entityCounts:counts,spatialStructure:spatial.slice(0,250),elements:Number.isInteger(options.elementId)?(()=>{const known=elements.find(x=>x.entityId===options.elementId);if(known)return [known];const record=recordsById.get(options.elementId);if(!record||!/^IFC[A-Z0-9_]+$/.test(record.type)||SPATIAL.has(record.type))return [];const a=record.args;return [{entityId:options.elementId,type:record.type,guid:val(a[0]),name:val(a[2]),description:val(a[3]),objectType:val(a[4]),placementRef:ref(a[5]),representationRef:ref(a[6]),tag:val(a[7]),predefinedType:a[8]&&/^\.[A-Z0-9_]+\.$/i.test(a[8])?a[8].slice(1,-1):null,references:[...new Set(a.flatMap(v=>refs(v)))]}];})():elements.slice(0,1000),elementCount:elements.length,lengthUnit:unitEntities.length?({'.MILLI.':'mm','.CENTI.':'cm','.DECI.':'dm','.DECA.':'dam','.HECTO.':'hm','.KILO.':'km','.MICRO.':'um','.NANO.':'nm'}[unitEntities[0]]||'m'):'unknown',identityCoverage:{guid:elements.filter(x=>x.guid).length,placement:elements.filter(x=>x.placementRef).length,representation:elements.filter(x=>x.representationRef).length},reportedQuantities:quantityRows,quantitySummary:{reportedItemCount:quantityRows.length,byType:quantityRows.reduce((a,x)=>(a[x.quantityType]=(a[x.quantityType]||0)+1,a),{}),geometryCalculated:false,requiresReview:true},capabilities:{entityInventory:true,stableGuidExtraction:true,geometryReconstruction:false,ifcReportedQuantities:true,quantityCalculation:false,geometryQuantityCalculation:false,clashDetection:false},notice:'This report covers IFC STEP inventory and IFC-reported quantities only. Separate MMC BIM geometry services provide 3D preview, mesh-derived measurements and cross-model surface-intersection analysis; see their separate reports and limitations.'};
}
module.exports={inspectIfc};
||raw==='*')return null;
  const typed=String(raw).match(/^([A-Z0-9_]+)\\((.*)\\)$/s);
  if(typed){const inner=typed[2].trim();if(/^'.*'$/.test(inner))return {type:typed[1],value:val(inner)};if(Number.isFinite(Number(inner)))return {type:typed[1],value:Number(inner)};return {type:typed[1],value:inner};}
  if(/^'.*'$/.test(raw))return val(raw);
  if(/^\\.(TRUE|FALSE|T|F|UNKNOWN)\\.$/i.test(raw))return raw.toUpperCase();
  if(Number.isFinite(Number(raw)))return Number(raw);
  return raw;
 };
 const propertySetsById=new Map();
 for(const [propertyId,property] of recordsById){
  if(property.type!=='IFCPROPERTYSET')continue;
  const propertyRows=[];
  for(const propertyRef of refs(property.args[4])){
   const p=recordsById.get(propertyRef);if(!p)continue;
   const a=p.args;
   if(p.type==='IFCPROPERTYSINGLEVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),value:propertyValue(a[2]),unitRef:ref(a[3])});
   else if(p.type==='IFCPROPERTYENUMERATEDVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),values:refs(a[2]).map(v=>{const item=recordsById.get(v);return item?{type:item.type,value:propertyValue(item.args[0])}:null;}).filter(Boolean),enumerationRef:ref(a[3])});
   else if(p.type==='IFCPROPERTYLISTVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),values:refs(a[2]).map(v=>{const item=recordsById.get(v);return item?propertyValue(item.args[0]):null;})});
   else propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),notice:'Property subtype retained as an IFC reference; value decoding is not implemented for this subtype.'});
  }
  propertySetsById.set(propertyId,{id:propertyId,guid:val(property.args[0]),name:val(property.args[2]),description:val(property.args[3]),properties:propertyRows});
 }
 for(const rel of recordsById.values()){
  if(rel.type!=='IFCRELDEFINESBYPROPERTIES')continue;
  const related=refs(rel.args[4]),definitionId=ref(rel.args[5]),definition=recordsById.get(definitionId);
  if(!definition||definition.type!=='IFCPROPERTYSET')continue;
  const propertySet=propertySetsById.get(definitionId);if(!propertySet)continue;
  for(const elementId of related){const element=elementsById.get(elementId);if(element){if(!element.propertySets)element.propertySets=[];element.propertySets.push(propertySet);}}
 }
 const quantityRows=[];
 const quantityKinds=new Set(['IFCQUANTITYLENGTH','IFCQUANTITYAREA','IFCQUANTITYVOLUME','IFCQUANTITYCOUNT','IFCQUANTITYWEIGHT','IFCQUANTITYTIME']);
 const quantityNames={IFCQUANTITYLENGTH:'length',IFCQUANTITYAREA:'area',IFCQUANTITYVOLUME:'volume',IFCQUANTITYCOUNT:'count',IFCQUANTITYWEIGHT:'weight',IFCQUANTITYTIME:'time'};
 for(const rel of recordsById.values()){
  if(rel.type!=='IFCRELDEFINESBYPROPERTIES')continue;
  const related=refs(rel.args[4]),qto=recordsById.get(ref(rel.args[5]));
  if(!qto||qto.type!=='IFCELEMENTQUANTITY')continue;
  const quantityRefs=refs(qto.args[5]);
  for(const elementId of related){
   const element=elementsById.get(elementId);if(!element)continue;
   for(const quantityRef of quantityRefs){
    const q=recordsById.get(quantityRef);if(!q||!quantityKinds.has(q.type))continue;
    const isCount=q.type==='IFCQUANTITYCOUNT',raw=q.args[isCount?2:3];
    if(raw==='$'||raw==='*'||!Number.isFinite(Number(raw)))continue;
    quantityRows.push({elementId,elementGuid:element.guid||null,elementType:element.type,elementName:element.name||null,quantitySet:val(qto.args[2])||val(qto.args[4])||'Unnamed quantity set',quantityName:val(q.args[0])||'Unnamed quantity',quantityType:quantityNames[q.type],value:Number(raw),unitRef:isCount?null:ref(q.args[2]),source:'ifc-reported',approved:false});
   }
  }
 }
 return {schema,records,entityCounts:counts,spatialStructure:spatial.slice(0,250),elements:Number.isInteger(options.elementId)?(()=>{const known=elements.find(x=>x.entityId===options.elementId);if(known)return [known];const record=recordsById.get(options.elementId);if(!record||!/^IFC[A-Z0-9_]+$/.test(record.type)||SPATIAL.has(record.type))return [];const a=record.args;return [{entityId:options.elementId,type:record.type,guid:val(a[0]),name:val(a[2]),description:val(a[3]),objectType:val(a[4]),placementRef:ref(a[5]),representationRef:ref(a[6]),tag:val(a[7]),predefinedType:a[8]&&/^\.[A-Z0-9_]+\.$/i.test(a[8])?a[8].slice(1,-1):null,references:[...new Set(a.flatMap(v=>refs(v)))]}];})():elements.slice(0,1000),elementCount:elements.length,lengthUnit:unitEntities.length?({'.MILLI.':'mm','.CENTI.':'cm','.DECI.':'dm','.DECA.':'dam','.HECTO.':'hm','.KILO.':'km','.MICRO.':'um','.NANO.':'nm'}[unitEntities[0]]||'m'):'unknown',identityCoverage:{guid:elements.filter(x=>x.guid).length,placement:elements.filter(x=>x.placementRef).length,representation:elements.filter(x=>x.representationRef).length},reportedQuantities:quantityRows,quantitySummary:{reportedItemCount:quantityRows.length,byType:quantityRows.reduce((a,x)=>(a[x.quantityType]=(a[x.quantityType]||0)+1,a),{}),geometryCalculated:false,requiresReview:true},capabilities:{entityInventory:true,stableGuidExtraction:true,geometryReconstruction:false,ifcReportedQuantities:true,quantityCalculation:false,geometryQuantityCalculation:false,clashDetection:false},notice:'This report covers IFC STEP inventory and IFC-reported quantities only. Separate MMC BIM geometry services provide 3D preview, mesh-derived measurements and cross-model surface-intersection analysis; see their separate reports and limitations.'};
}
module.exports={inspectIfc};
