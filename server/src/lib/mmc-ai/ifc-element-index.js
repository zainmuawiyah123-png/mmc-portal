'use strict';
// IFC STEP inventory and explicit IfcElementQuantity extraction.
// This parser does not reconstruct geometry or calculate geometry-derived quantities.
const TYPES=new Set(['IFCWALL','IFCWALLSTANDARDCASE','IFCSLAB','IFCBEAM','IFCCOLUMN','IFCDOOR','IFCWINDOW','IFCROOF','IFCSTAIR','IFCFOOTING','IFCMEMBER','IFCPLATE','IFCCURTAINWALL','IFCPILE','IFCRAILING','IFCBUILDINGELEMENTPROXY','IFCFLOWSEGMENT','IFCFLOWFITTING','IFCFLOWTERMINAL']);
const SPATIAL=new Set(['IFCPROJECT','IFCSITE','IFCBUILDING','IFCBUILDINGSTOREY','IFCSPACE']);
function argsOf(s){const a=[];let q=false,d=0,p=0;for(let i=0;i<s.length;i++){const c=s[i];if(c==="'"){if(q&&s[i+1]==="'"){i++;continue;}q=!q;continue;}if(q)continue;if(c==='(')d++;else if(c===')')d--;else if(c===','&&d===0){a.push(s.slice(p,i).trim());p=i+1;}}a.push(s.slice(p).trim());return a;}
const val=s=>!s||s==='$'||s==='*'?null:s[0]==="'"?s.slice(1,-1).replace(/''/g,"'"):s;
const ref=s=>{const m=String(s||'').match(/^#(\d+)$/);return m?+m[1]:null;};
const refs=s=>[...String(s||'').matchAll(/#(\d+)/g)].map(x=>Number(x[1]));
function inspectIfc(input){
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
 const unitEntities=[...s.matchAll(/IFCSIUNIT\s*\(\s*[^,]*,\s*\.LENGTHUNIT\.\s*,\s*(\$|\.[A-Z]+\.)?\s*,\s*\.METRE\.\s*\)/gi)].map(x=>x[1]||'NONE');
 const elementsById=new Map(elements.map(x=>[x.entityId,x]));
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
    const raw=q.args[3];
    if(!Number.isFinite(Number(raw)))continue;
    quantityRows.push({elementId,elementGuid:element.guid||null,elementType:element.type,elementName:element.name||null,quantitySet:val(qto.args[2])||val(qto.args[4])||'Unnamed quantity set',quantityName:val(q.args[0])||'Unnamed quantity',quantityType:quantityNames[q.type],value:Number(raw),unitRef:ref(q.args[2]),source:'ifc-reported',approved:false});
   }
  }
 }
 return {schema,records,entityCounts:counts,spatialStructure:spatial.slice(0,250),elements:elements.slice(0,1000),elementCount:elements.length,lengthUnit:unitEntities.includes('.MILLI.')?'mm':unitEntities.includes('.CENTI.')?'cm':unitEntities.length?'m':'unknown',identityCoverage:{guid:elements.filter(x=>x.guid).length,placement:elements.filter(x=>x.placementRef).length,representation:elements.filter(x=>x.representationRef).length},reportedQuantities:quantityRows,quantitySummary:{reportedItemCount:quantityRows.length,byType:quantityRows.reduce((a,x)=>(a[x.quantityType]=(a[x.quantityType]||0)+1,a),{}),geometryCalculated:false,requiresReview:true},capabilities:{entityInventory:true,stableGuidExtraction:true,geometryReconstruction:false,ifcReportedQuantities:true,quantityCalculation:false,geometryQuantityCalculation:false,clashDetection:false},notice:'IFC entity inventory and identity/reference extraction are available. Explicit IfcElementQuantity values are extracted as IFC-reported quantities; no geometry-derived quantities, 3D reconstruction, or clash detection has been performed.'};
}
module.exports={inspectIfc};
||raw==='*'||!Number.isFinite(Number(raw)))continue;
    quantityRows.push({elementId,elementGuid:element.guid||null,elementType:element.type,elementName:element.name||null,quantitySet:val(qto.args[2])||val(qto.args[4])||'Unnamed quantity set',quantityName:val(q.args[0])||'Unnamed quantity',quantityType:quantityNames[q.type],value:Number(raw),unitRef:ref(q.args[2]),source:'ifc-reported',approved:false});
   }
  }
 }
 return {schema,records,entityCounts:counts,spatialStructure:spatial.slice(0,250),elements:elements.slice(0,1000),elementCount:elements.length,lengthUnit:unitEntities.includes('.MILLI.')?'mm':unitEntities.includes('.CENTI.')?'cm':unitEntities.length?'m':'unknown',identityCoverage:{guid:elements.filter(x=>x.guid).length,placement:elements.filter(x=>x.placementRef).length,representation:elements.filter(x=>x.representationRef).length},reportedQuantities:quantityRows,quantitySummary:{reportedItemCount:quantityRows.length,byType:quantityRows.reduce((a,x)=>(a[x.quantityType]=(a[x.quantityType]||0)+1,a),{}),geometryCalculated:false,requiresReview:true},capabilities:{entityInventory:true,stableGuidExtraction:true,geometryReconstruction:false,ifcReportedQuantities:true,quantityCalculation:false,geometryQuantityCalculation:false,clashDetection:false},notice:'IFC entity inventory and identity/reference extraction are available. Explicit IfcElementQuantity values are extracted as IFC-reported quantities; no geometry-derived quantities, 3D reconstruction, or clash detection has been performed.'};
}
module.exports={inspectIfc};
