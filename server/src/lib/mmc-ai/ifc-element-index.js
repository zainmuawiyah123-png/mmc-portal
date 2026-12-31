'use strict';
// IFC STEP element index. This is an identity/reference inventory, not geometry reconstruction.
const TYPES=new Set(['IFCWALL','IFCWALLSTANDARDCASE','IFCSLAB','IFCBEAM','IFCCOLUMN','IFCDOOR','IFCWINDOW','IFCROOF','IFCSTAIR','IFCFOOTING','IFCMEMBER','IFCPLATE','IFCCURTAINWALL','IFCPILE','IFCRAILING','IFCBUILDINGELEMENTPROXY','IFCFLOWSEGMENT','IFCFLOWFITTING','IFCFLOWTERMINAL']);
const SPATIAL=new Set(['IFCPROJECT','IFCSITE','IFCBUILDING','IFCBUILDINGSTOREY','IFCSPACE']);
function argsOf(s){const a=[];let q=false,d=0,p=0;for(let i=0;i<s.length;i++){const c=s[i];if(c==="'" ){if(q&&s[i+1]==="'"){i++;continue;}q=!q;continue;}if(q)continue;if(c==='(')d++;else if(c===')')d--;else if(c===','&&d===0){a.push(s.slice(p,i).trim());p=i+1;}}a.push(s.slice(p).trim());return a;}
const val=s=>!s||s==='$'||s==='*'?null:s[0]==="'"?s.slice(1,-1).replace(/''/g,"'"):s;
const ref=s=>{const m=String(s||'').match(/^#(\d+)$/);return m?+m[1]:null;};
function inspectIfc(input){
 const s=String(input||'');if(!/^\s*ISO-10303-21;/i.test(s)||!/END-ISO-10303-21;\s*$/i.test(s.trim()))throw new Error('Invalid IFC STEP envelope');
 const elements=[],spatial=[],counts={},recordsById=new Map();let q=false,d=0,start=0,records=0;
 for(let i=0;i<s.length;i++){const c=s[i];if(c==="'"){if(q&&s[i+1]==="'"){i++;continue;}q=!q;continue;}if(q)continue;if(c==='(')d++;else if(c===')')d--;else if(c===';'&&d===0){const line=s.slice(start,i+1).trim();start=i+1;const m=line.match(/^#(\d+)\s*=\s*(IFC[A-Z0-9_]+)\s*\(([\s\S]*)\)\s*;$/i);if(!m)continue;records++;const id=+m[1],type=m[2].toUpperCase(),a=argsOf(m[3]);counts[type]=(counts[type]||0)+1;if(!TYPES.has(type)&&!SPATIAL.has(type))continue;const x={entityId:id,type,guid:val(a[0]),name:val(a[2]),description:val(a[3])};if(TYPES.has(type)){x.objectType=val(a[4]);x.placementRef=ref(a[5]);x.representationRef=ref(a[6]);x.tag=val(a[7]);x.predefinedType=a[8]&&/^\.[A-Z0-9_]+\.$/i.test(a[8])?a[8].slice(1,-1):null;x.references=[...new Set(a.flatMap(v=>[...v.matchAll(/#(\d+)/g)].map(z=>+z[1])))];elements.push(x);}else spatial.push(x);}}
 if(q||d!==0)throw new Error('Malformed IFC STEP argument structure');
 const units=[...s.matchAll(/IFCSIUNIT\s*\(\s*[^,]*,\s*\.LENGTHUNIT\.\s*,\s*(\$|\.[A-Z]+\.)?\s*,\s*\.METRE\.\s*\)/gi)].map(x=>x[1]||'NONE');
 // Only quantities explicitly authored in IFC IfcElementQuantity are reported here.
 // Geometry-derived quantities are deliberately not inferred by this STEP inventory parser.
 const elementsById=new Map(elements.map(x=>[x.entityId,x]));
 const quantityRows=[];
 const quantityKinds=new Set(['IFCQUANTITYLENGTH','IFCQUANTITYAREA','IFCQUANTITYVOLUME','IFCQUANTITYCOUNT','IFCQUANTITYWEIGHT','IFCQUANTITYTIME']);
 const quantityNames={IFCQUANTITYLENGTH:'length',IFCQUANTITYAREA:'area',IFCQUANTITYVOLUME:'volume',IFCQUANTITYCOUNT:'count',IFCQUANTITYWEIGHT:'weight',IFCQUANTITYTIME:'time'};
 for(const rel of recordsById.values()){
  if(rel.type!=='IFCRELDEFINESBYPROPERTIES')continue;
  const related=[...String(rel.args[4]||'').matchAll(/#(\d+)/g)].map(x=>Number(x[1]));
  const qtoRef=ref(rel.args[5]),qto=recordsById.get(qtoRef);
  if(!qto||qto.type!=='IFCELEMENTQUANTITY')continue;
  const quantityRefs=[...String(qto.args[5]||'').matchAll(/#(\d+)/g)].map(x=>Number(x[1]));
  for(const elementId of related){
   const element=elementsById.get(elementId);if(!element)continue;
   for(const quantityRef of quantityRefs){
    const q=recordsById.get(quantityRef);if(!q||!quantityKinds.has(q.type))continue;
    const raw=q.args[3],value=raw&&raw!=='((s.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i)||[])[1]||'unknown').toUpperCase(),records,entityCounts:counts,spatialStructure:spatial.slice(0,250),elements:elements.slice(0,1000),elementCount:elements.length,lengthUnit:units.includes('.MILLI.')?'mm':units.includes('.CENTI.')?'cm':units.length?'m':'unknown',identityCoverage:{guid:elements.filter(x=>x.guid).length,placement:elements.filter(x=>x.placementRef).length,representation:elements.filter(x=>x.representationRef).length},reportedQuantities:quantityRows,quantitySummary:{reportedItemCount:quantityRows.length,byType:quantityRows.reduce((a,x)=>(a[x.quantityType]=(a[x.quantityType]||0)+1,a),{}),geometryCalculated:false,requiresReview:true},capabilities:{entityInventory:true,stableGuidExtraction:true,geometryReconstruction:false,ifcReportedQuantities:true,geometryQuantityCalculation:false,clashDetection:false}};
}
module.exports={inspectIfc};
&&raw!=='*'&&Number.isFinite(Number(raw))?Number(raw):null;
    if(value===null)continue;
    const unitRef=ref(q.args[2]);
    quantityRows.push({elementId,elementGuid:element.guid||null,elementType:element.type,elementName:element.name||null,quantitySet:val(qto.args[2])||val(qto.args[4])||'Unnamed quantity set',quantityName:val(q.args[0])||'Unnamed quantity',quantityType:quantityNames[q.type],value,unitRef,source:'ifc-reported',approved:false});
   }
  }
 }
 return {schema:((s.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i)||[])[1]||'unknown').toUpperCase(),records,entityCounts:counts,spatialStructure:spatial.slice(0,250),elements:elements.slice(0,1000),elementCount:elements.length,lengthUnit:units.includes('.MILLI.')?'mm':units.includes('.CENTI.')?'cm':units.length?'m':'unknown',identityCoverage:{guid:elements.filter(x=>x.guid).length,placement:elements.filter(x=>x.placementRef).length,representation:elements.filter(x=>x.representationRef).length},capabilities:{entityInventory:true,stableGuidExtraction:true,geometryReconstruction:false,quantityCalculation:false,clashDetection:false}};
}
module.exports={inspectIfc};
