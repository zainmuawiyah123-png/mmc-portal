'use strict';
// IFC STEP inventory, element property sets, and explicit IfcElementQuantity extraction.
const TYPES=new Set(['IFCWALL','IFCWALLSTANDARDCASE','IFCSLAB','IFCBEAM','IFCCOLUMN','IFCDOOR','IFCWINDOW','IFCROOF','IFCSTAIR','IFCFOOTING','IFCMEMBER','IFCPLATE','IFCCURTAINWALL','IFCPILE','IFCRAILING','IFCBUILDINGELEMENTPROXY','IFCFLOWSEGMENT','IFCFLOWFITTING','IFCFLOWTERMINAL','IFCDISTRIBUTIONPORT','IFCFLOWCONTROLLER','IFCFLOWMOVINGDEVICE','IFCFLOWSTORAGEDEVICE','IFCENERGYCONVERSIONDEVICE','IFCDUCTSEGMENT','IFCDUCTFITTING','IFCPIPESEGMENT','IFCPIPEFITTING','IFCCABLECARRIERSEGMENT','IFCCABLECARRIERFITTING','IFCCABLESEGMENT','IFCFURNISHINGELEMENT','IFCBUILDINGELEMENTPART','IFCOPENINGELEMENT','IFCREINFORCINGBAR','IFCREINFORCINGMESH','IFCMECHANICALFASTENER','IFCFASTENER','IFCTRANSPORTELEMENT','IFCSHADINGDEVICE','IFCGEOGRAPHICELEMENT','IFCANNOTATION','IFCSTAIRFLIGHT','IFCRAMP','IFCRAMPFLIGHT','IFCCHIMNEY','IFCCOVERING','IFCPILE','IFCFOOTING','IFCENERGYCONVERSIONDEVICE','IFCAIRTERMINAL','IFCSANITARYTERMINAL','IFCLIGHTFIXTURE','IFCELECTRICAPPLIANCE','IFCELECTRICDISTRIBUTIONBOARD','IFCSWITCHINGDEVICE','IFCPROTECTIVEDEVICE','IFCSENSOR','IFCACTUATOR','IFCALARM','IFCCONTROLLER','IFCPUMP','IFCFAN','IFCBOILER','IFCCHILLER','IFCCOIL','IFCFILTER','IFCDAMPER','IFCVALVE','IFCTANK','IFCHEATEXCHANGER']);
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
   if(TYPES.has(type)){x.objectType=val(a[4]);x.placementRef=ref(a[5]);x.representationRef=ref(a[6]);x.tag=val(a[7]);x.predefinedType=a[8]&&/^\.[A-Z0-9_]+\.$/i.test(a[8])?a[8].slice(1,-1):null;x.references=[...new Set(a.flatMap(v=>refs(v)))];elements.push(x);}
   else spatial.push(x);
  }
 }
 if(quoted||depth!==0)throw new Error('Malformed IFC STEP argument structure');
 const schema=((s.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i)||[])[1]||'unknown').toUpperCase();
 const unitEntities=[...recordsById.values()].filter(x=>x.type==='IFCSIUNIT'&&x.args[1]==='.LENGTHUNIT.'&&x.args[3]==='.METRE.').map(x=>x.args[2]||'NONE');
 const prefixFactors={".EXA.":1e18,".PETA.":1e15,".TERA.":1e12,".GIGA.":1e9,".MEGA.":1e6,".KILO.":1e3,".HECTO.":1e2,".DECA.":1e1,".DECI.":1e-1,".CENTI.":1e-2,".MILLI.":1e-3,".MICRO.":1e-6,".NANO.":1e-9,".PICO.":1e-12};
 const siUnitRows=[...recordsById.entries()].filter(([,x])=>x.type==="IFCSIUNIT");
 const siUnitInfo=new Map(),unitDefaults={};
 for(const [id,unit] of siUnitRows){
  const unitType=unit.args[1],prefix=unit.args[2],name=unit.args[3],base=prefixFactors[prefix]||1;
  let dimension=null,factor=null,normalizedUnit=null;
  if(unitType===".LENGTHUNIT."&&name===".METRE."){dimension="length";factor=base;normalizedUnit="m";}
  else if(unitType===".AREAUNIT."&&name===".SQUARE_METRE."){dimension="area";factor=base*base;normalizedUnit="m²";}
  else if(unitType===".VOLUMEUNIT."&&name===".CUBIC_METRE."){dimension="volume";factor=base*base*base;normalizedUnit="m³";}
  else if(unitType===".MASSUNIT."&&name===".GRAM."){dimension="weight";factor=base/1000;normalizedUnit="kg";}
  if(dimension&&Number.isFinite(factor)){const info={id,unitType,dimension,factor,normalizedUnit,prefix:prefix==="$"?null:prefix,name};siUnitInfo.set(id,info);if(!unitDefaults[unitType])unitDefaults[unitType]=info;}
 }
 const lengthUnit=unitEntities.length?({".MILLI.":"mm",".CENTI.":"cm",".DECI.":"dm",".DECA.":"dam",".HECTO.":"hm",".KILO.":"km",".MICRO.":"um",".NANO.":"nm"}[unitEntities[0]]||"m"):"unknown";
 const defaultLengthInfo=unitDefaults[".LENGTHUNIT."];
 if(defaultLengthInfo){const factor=defaultLengthInfo.factor;if(!unitDefaults[".AREAUNIT."])unitDefaults[".AREAUNIT."]={dimension:"area",factor:factor*factor,normalizedUnit:"m²",inferredFromProjectLengthUnit:true};if(!unitDefaults[".VOLUMEUNIT."])unitDefaults[".VOLUMEUNIT."]={dimension:"volume",factor:factor*factor*factor,normalizedUnit:"m³",inferredFromProjectLengthUnit:true};}
 const qtoUnitType={length:".LENGTHUNIT.",area:".AREAUNIT.",volume:".VOLUMEUNIT.",weight:".MASSUNIT."};
 const resolveQtoUnit=(quantityType,unitRef)=>{if(quantityType==="count")return {unitResolution:"not-applicable",normalizedUnit:"count"};const unitType=qtoUnitType[quantityType];if(!unitType)return {unitResolution:"unresolved-unsupported-quantity-unit"};const info=unitRef?siUnitInfo.get(unitRef):unitDefaults[unitType];if(!info||info.unitType&&info.unitType!==unitType)return {unitResolution:"unresolved-not-normalized"};return {unitResolution:"resolved-si",normalizationFactor:info.factor,normalizedUnit:info.normalizedUnit,unitDefinitionRef:info.id||null,inferredFromProjectLengthUnit:Boolean(info.inferredFromProjectLengthUnit)};};
 const elementsById=new Map(elements.map(x=>[x.entityId,x]));
 const propertyValue=raw=>{
  if(raw===undefined||raw==='$'||raw==='*')return null;
  const text=String(raw).trim(),typed=text.match(/^([A-Z0-9_]+)\(([\s\S]*)\)$/);
  if(typed){const inner=typed[2].trim();if(/^'.*'$/.test(inner))return {type:typed[1],value:val(inner)};if(Number.isFinite(Number(inner)))return {type:typed[1],value:Number(inner)};return {type:typed[1],value:inner};}
  if(/^'.*'$/.test(text))return val(text);
  if(/^\.(TRUE|FALSE|T|F|UNKNOWN)\.$/i.test(text))return text.toUpperCase();
  if(Number.isFinite(Number(text)))return Number(text);
  return text;
 };
 const listValues=raw=>{const text=String(raw||'').trim();return text.startsWith('(')&&text.endsWith(')')?argsOf(text.slice(1,-1)).map(propertyValue):[];};
 const propertySetsById=new Map();
 for(const [propertyId,property] of recordsById){
  if(property.type!=='IFCPROPERTYSET')continue;
  const propertyRows=[];
  for(const propertyRef of refs(property.args[4])){
   const p=recordsById.get(propertyRef);if(!p)continue;const a=p.args;
   if(p.type==='IFCPROPERTYSINGLEVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),value:propertyValue(a[2]),unitRef:ref(a[3])});
   else if(p.type==='IFCPROPERTYENUMERATEDVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),values:listValues(a[2]),enumerationRef:ref(a[3])});
   else if(p.type==='IFCPROPERTYLISTVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),values:listValues(a[2]),unitRef:ref(a[3])});
   else if(p.type==='IFCPROPERTYBOUNDEDVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),upperBound:propertyValue(a[2]),lowerBound:propertyValue(a[3]),unitRef:ref(a[4])});
   else if(p.type==='IFCPROPERTYREFERENCEVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),usageName:val(a[2]),referencedEntity:ref(a[3])});
   else propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),notice:'IFC property subtype retained; detailed decoding is not implemented.'});
  }
  propertySetsById.set(propertyId,{id:propertyId,guid:val(property.args[0]),name:val(property.args[2]),description:val(property.args[3]),properties:propertyRows});
 }
 for(const rel of recordsById.values()){
  if(rel.type!=='IFCRELDEFINESBYPROPERTIES')continue;
  const related=refs(rel.args[4]),definitionId=ref(rel.args[5]),definition=recordsById.get(definitionId);
  if(!definition||definition.type!=='IFCPROPERTYSET')continue;
  const set=propertySetsById.get(definitionId);if(!set)continue;
  for(const elementId of related){const element=elementsById.get(elementId);if(element){if(!element.propertySets)element.propertySets=[];element.propertySets.push(set);}}
 }
 // Preserve explicit IFC void relationships so quantity rules can distinguish
 // gross dimensions from openings that are actually related to this element.
 for(const rel of recordsById.values()){
  if(rel.type!=='IFCRELVOIDSELEMENT')continue;
  const host=elementsById.get(ref(rel.args[4])),opening=elementsById.get(ref(rel.args[5]));
  if(!host||!opening)continue;
  if(!host.voidOpenings)host.voidOpenings=[];
  host.voidOpenings.push({entityId:opening.entityId,guid:opening.guid||null,type:opening.type,name:opening.name||null});
 }
 const quantityRows=[],quantityKinds=new Set(['IFCQUANTITYLENGTH','IFCQUANTITYAREA','IFCQUANTITYVOLUME','IFCQUANTITYCOUNT','IFCQUANTITYWEIGHT','IFCQUANTITYTIME']);
 const quantityNames={IFCQUANTITYLENGTH:'length',IFCQUANTITYAREA:'area',IFCQUANTITYVOLUME:'volume',IFCQUANTITYCOUNT:'count',IFCQUANTITYWEIGHT:'weight',IFCQUANTITYTIME:'time'};
 for(const rel of recordsById.values()){
  if(rel.type!=='IFCRELDEFINESBYPROPERTIES')continue;
  const related=refs(rel.args[4]),qto=recordsById.get(ref(rel.args[5]));
  if(!qto||qto.type!=='IFCELEMENTQUANTITY')continue;
  for(const elementId of related){
   const element=elementsById.get(elementId);if(!element)continue;
   for(const quantityRef of refs(qto.args[5])){
    const q=recordsById.get(quantityRef);if(!q||!quantityKinds.has(q.type))continue;
    const isCount=q.type==='IFCQUANTITYCOUNT',raw=q.args[isCount?2:3];
    if(raw==='$'||raw==='*'||!Number.isFinite(Number(raw)))continue;
    const quantityType=quantityNames[q.type],unitRef=isCount?null:ref(q.args[2]),unit=resolveQtoUnit(quantityType,unitRef);quantityRows.push({elementId,elementGuid:element.guid||null,elementType:element.type,elementName:element.name||null,quantitySet:val(qto.args[2])||val(qto.args[4])||'Unnamed quantity set',quantityName:val(q.args[0])||'Unnamed quantity',quantityType,value:Number(raw),unitRef,unitResolution:unit.unitResolution,...(unit.normalizedUnit?{normalizedUnit:unit.normalizedUnit}:{}),...(Number.isFinite(unit.normalizationFactor)?{normalizedValue:Number((Number(raw)*unit.normalizationFactor).toFixed(9))}:{}),...(unit.unitDefinitionRef?{unitDefinitionRef:unit.unitDefinitionRef}:{}),...(unit.inferredFromProjectLengthUnit?{unitBasis:'derived-from-project-length-unit'}:{}),source:'ifc-reported',approved:false});
   }
  }
 }
 const elementRows=Number.isInteger(options.elementId)?(()=>{const known=elements.find(x=>x.entityId===options.elementId);if(known){if(!known.propertySets)known.propertySets=[];return [known];}const record=recordsById.get(options.elementId);if(!record||!/^IFC[A-Z0-9_]+$/.test(record.type)||SPATIAL.has(record.type))return [];const a=record.args;return [{entityId:options.elementId,type:record.type,guid:val(a[0]),name:val(a[2]),description:val(a[3]),objectType:val(a[4]),placementRef:ref(a[5]),representationRef:ref(a[6]),tag:val(a[7]),predefinedType:a[8]&&/^\.[A-Z0-9_]+\.$/i.test(a[8])?a[8].slice(1,-1):null,references:[...new Set(a.flatMap(v=>refs(v)))],propertySets:[]}];})():(options.includeAllElements?elements:elements.slice(0,1000));
 return {schema,records,entityCounts:counts,spatialStructure:spatial.slice(0,250),elements:elementRows,elementCount:elements.length,lengthUnit,identityCoverage:{guid:elements.filter(x=>x.guid).length,placement:elements.filter(x=>x.placementRef).length,representation:elements.filter(x=>x.representationRef).length},reportedQuantities:quantityRows,quantitySummary:{reportedItemCount:quantityRows.length,byType:quantityRows.reduce((a,x)=>(a[x.quantityType]=(a[x.quantityType]||0)+1,a),{}),geometryCalculated:false,requiresReview:true},capabilities:{entityInventory:true,stableGuidExtraction:true,propertySetExtraction:true,geometryReconstruction:false,ifcReportedQuantities:true,quantityCalculation:false,geometryQuantityCalculation:false,clashDetection:false},notice:'IFC STEP inventory, selected element property sets, and IFC-reported quantities are reported separately from geometry-derived preview measurements and cross-model clash analysis.'};
}
module.exports={inspectIfc};?null:prefix,name};siUnitInfo.set(id,info);if(!unitDefaults[unitType])unitDefaults[unitType]=info;}
 }
 const lengthUnit=unitEntities.length?({'.MILLI.':'mm','.CENTI.':'cm','.DECI.':'dm','.DECA.':'dam','.HECTO.':'hm','.KILO.':'km','.MICRO.':'um','.NANO.':'nm'}[unitEntities[0]]||'m'):'unknown';
 const defaultLengthInfo=unitDefaults['.LENGTHUNIT.'];
 if(defaultLengthInfo){
  const factor=defaultLengthInfo.factor;
  if(!unitDefaults['.AREAUNIT.'])unitDefaults['.AREAUNIT.']={dimension:'area',factor:factor*factor,normalizedUnit:'m²',inferredFromProjectLengthUnit:true};
  if(!unitDefaults['.VOLUMEUNIT.'])unitDefaults['.VOLUMEUNIT.']={dimension:'volume',factor:factor*factor*factor,normalizedUnit:'m³',inferredFromProjectLengthUnit:true};
 }
 const qtoUnitType={length:'.LENGTHUNIT.',area:'.AREAUNIT.',volume:'.VOLUMEUNIT.',weight:'.MASSUNIT.'};
 const resolveQtoUnit=(quantityType,unitRef)=>{
  if(quantityType==='count')return {unitResolution:'not-applicable',normalizedUnit:'count'};
  const unitType=qtoUnitType[quantityType];if(!unitType)return {unitResolution:'unresolved-unsupported-quantity-unit'};
  const info=unitRef?siUnitInfo.get(unitRef):unitDefaults[unitType];
  if(!info||info.unitType&&info.unitType!==unitType)return {unitResolution:'unresolved-not-normalized'};
  return {unitResolution:'resolved-si',normalizationFactor:info.factor,normalizedUnit:info.normalizedUnit,unitDefinitionRef:info.id||null,inferredFromProjectLengthUnit:Boolean(info.inferredFromProjectLengthUnit)};
 };
 const elementsById=new Map(elements.map(x=>[x.entityId,x]));
 const propertyValue=raw=>{
  if(raw===undefined||raw==='$'||raw==='*')return null;
  const text=String(raw).trim(),typed=text.match(/^([A-Z0-9_]+)\(([\s\S]*)\)$/);
  if(typed){const inner=typed[2].trim();if(/^'.*'$/.test(inner))return {type:typed[1],value:val(inner)};if(Number.isFinite(Number(inner)))return {type:typed[1],value:Number(inner)};return {type:typed[1],value:inner};}
  if(/^'.*'$/.test(text))return val(text);
  if(/^\.(TRUE|FALSE|T|F|UNKNOWN)\.$/i.test(text))return text.toUpperCase();
  if(Number.isFinite(Number(text)))return Number(text);
  return text;
 };
 const listValues=raw=>{const text=String(raw||'').trim();return text.startsWith('(')&&text.endsWith(')')?argsOf(text.slice(1,-1)).map(propertyValue):[];};
 const propertySetsById=new Map();
 for(const [propertyId,property] of recordsById){
  if(property.type!=='IFCPROPERTYSET')continue;
  const propertyRows=[];
  for(const propertyRef of refs(property.args[4])){
   const p=recordsById.get(propertyRef);if(!p)continue;const a=p.args;
   if(p.type==='IFCPROPERTYSINGLEVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),value:propertyValue(a[2]),unitRef:ref(a[3])});
   else if(p.type==='IFCPROPERTYENUMERATEDVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),values:listValues(a[2]),enumerationRef:ref(a[3])});
   else if(p.type==='IFCPROPERTYLISTVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),values:listValues(a[2]),unitRef:ref(a[3])});
   else if(p.type==='IFCPROPERTYBOUNDEDVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),upperBound:propertyValue(a[2]),lowerBound:propertyValue(a[3]),unitRef:ref(a[4])});
   else if(p.type==='IFCPROPERTYREFERENCEVALUE')propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),usageName:val(a[2]),referencedEntity:ref(a[3])});
   else propertyRows.push({id:propertyRef,type:p.type,name:val(a[0]),description:val(a[1]),notice:'IFC property subtype retained; detailed decoding is not implemented.'});
  }
  propertySetsById.set(propertyId,{id:propertyId,guid:val(property.args[0]),name:val(property.args[2]),description:val(property.args[3]),properties:propertyRows});
 }
 for(const rel of recordsById.values()){
  if(rel.type!=='IFCRELDEFINESBYPROPERTIES')continue;
  const related=refs(rel.args[4]),definitionId=ref(rel.args[5]),definition=recordsById.get(definitionId);
  if(!definition||definition.type!=='IFCPROPERTYSET')continue;
  const set=propertySetsById.get(definitionId);if(!set)continue;
  for(const elementId of related){const element=elementsById.get(elementId);if(element){if(!element.propertySets)element.propertySets=[];element.propertySets.push(set);}}
 }
 // Preserve explicit IFC void relationships so quantity rules can distinguish
 // gross dimensions from openings that are actually related to this element.
 for(const rel of recordsById.values()){
  if(rel.type!=='IFCRELVOIDSELEMENT')continue;
  const host=elementsById.get(ref(rel.args[4])),opening=elementsById.get(ref(rel.args[5]));
  if(!host||!opening)continue;
  if(!host.voidOpenings)host.voidOpenings=[];
  host.voidOpenings.push({entityId:opening.entityId,guid:opening.guid||null,type:opening.type,name:opening.name||null});
 }
 const quantityRows=[],quantityKinds=new Set(['IFCQUANTITYLENGTH','IFCQUANTITYAREA','IFCQUANTITYVOLUME','IFCQUANTITYCOUNT','IFCQUANTITYWEIGHT','IFCQUANTITYTIME']);
 const quantityNames={IFCQUANTITYLENGTH:'length',IFCQUANTITYAREA:'area',IFCQUANTITYVOLUME:'volume',IFCQUANTITYCOUNT:'count',IFCQUANTITYWEIGHT:'weight',IFCQUANTITYTIME:'time'};
 for(const rel of recordsById.values()){
  if(rel.type!=='IFCRELDEFINESBYPROPERTIES')continue;
  const related=refs(rel.args[4]),qto=recordsById.get(ref(rel.args[5]));
  if(!qto||qto.type!=='IFCELEMENTQUANTITY')continue;
  for(const elementId of related){
   const element=elementsById.get(elementId);if(!element)continue;
   for(const quantityRef of refs(qto.args[5])){
    const q=recordsById.get(quantityRef);if(!q||!quantityKinds.has(q.type))continue;
    const isCount=q.type==='IFCQUANTITYCOUNT',raw=q.args[isCount?2:3];
    if(raw==='$'||raw==='*'||!Number.isFinite(Number(raw)))continue;
    quantityRows.push({elementId,elementGuid:element.guid||null,elementType:element.type,elementName:element.name||null,quantitySet:val(qto.args[2])||val(qto.args[4])||'Unnamed quantity set',quantityName:val(q.args[0])||'Unnamed quantity',quantityType:quantityNames[q.type],value:Number(raw),unitRef:isCount?null:ref(q.args[2]),unitResolution:isCount?'not-applicable':'unresolved-not-normalized',source:'ifc-reported',approved:false});
   }
  }
 }
 const elementRows=Number.isInteger(options.elementId)?(()=>{const known=elements.find(x=>x.entityId===options.elementId);if(known){if(!known.propertySets)known.propertySets=[];return [known];}const record=recordsById.get(options.elementId);if(!record||!/^IFC[A-Z0-9_]+$/.test(record.type)||SPATIAL.has(record.type))return [];const a=record.args;return [{entityId:options.elementId,type:record.type,guid:val(a[0]),name:val(a[2]),description:val(a[3]),objectType:val(a[4]),placementRef:ref(a[5]),representationRef:ref(a[6]),tag:val(a[7]),predefinedType:a[8]&&/^\.[A-Z0-9_]+\.$/i.test(a[8])?a[8].slice(1,-1):null,references:[...new Set(a.flatMap(v=>refs(v)))],propertySets:[]}];})():(options.includeAllElements?elements:elements.slice(0,1000));
 return {schema,records,entityCounts:counts,spatialStructure:spatial.slice(0,250),elements:elementRows,elementCount:elements.length,lengthUnit:unitEntities.length?({'.MILLI.':'mm','.CENTI.':'cm','.DECI.':'dm','.DECA.':'dam','.HECTO.':'hm','.KILO.':'km','.MICRO.':'um','.NANO.':'nm'}[unitEntities[0]]||'m'):'unknown',identityCoverage:{guid:elements.filter(x=>x.guid).length,placement:elements.filter(x=>x.placementRef).length,representation:elements.filter(x=>x.representationRef).length},reportedQuantities:quantityRows,quantitySummary:{reportedItemCount:quantityRows.length,byType:quantityRows.reduce((a,x)=>(a[x.quantityType]=(a[x.quantityType]||0)+1,a),{}),geometryCalculated:false,requiresReview:true},capabilities:{entityInventory:true,stableGuidExtraction:true,propertySetExtraction:true,geometryReconstruction:false,ifcReportedQuantities:true,quantityCalculation:false,geometryQuantityCalculation:false,clashDetection:false},notice:'IFC STEP inventory, selected element property sets, and IFC-reported quantities are reported separately from geometry-derived preview measurements and cross-model clash analysis.'};
}
module.exports={inspectIfc};