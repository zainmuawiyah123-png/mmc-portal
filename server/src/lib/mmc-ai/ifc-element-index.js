'use strict';
// IFC STEP inventory and quantity/property linker. Geometry is deliberately
// handled by WebIFC; this module preserves source identities and unit evidence.
const TYPES=new Set(['IFCWALL','IFCWALLSTANDARDCASE','IFCSLAB','IFCBEAM','IFCCOLUMN','IFCDOOR','IFCWINDOW','IFCROOF','IFCSTAIR','IFCFOOTING','IFCMEMBER','IFCPLATE','IFCCURTAINWALL','IFCPILE','IFCRAILING','IFCBUILDINGELEMENTPROXY','IFCFLOWSEGMENT','IFCFLOWFITTING','IFCFLOWTERMINAL','IFCDUCTSEGMENT','IFCPIPESEGMENT','IFCDISTRIBUTIONPORT']);
const SPATIAL=new Set(['IFCPROJECT','IFCSITE','IFCBUILDING','IFCBUILDINGSTOREY','IFCSPACE']);
const NON_PRODUCTS=/^(IFCREL|IFCOWNERHISTORY$|IFCSIUNIT$|IFCCONVERSIONBASEDUNIT$|IFCDERIVEDUNIT$|IFCMEASUREWITHUNIT$|IFCDIMENSIONALEXPONENTS$|IFCUNITASSIGNMENT$|IFCCARTESIAN|IFCAXIS|IFCLOCALPLACEMENT$|IFCPRODUCTDEFINITIONSHAPE$|IFCSHAPEREPRESENTATION$|IFCGEOMETRIC|IFCPROPERTY|IFCELEMENTQUANTITY$|IFCQUANTITY|IFCMATERIAL|IFCSTYLE|IFCCOLOUR|IFCTRIANGULATED|IFCPOLYLOOP$|IFCFACE|IFCCLOSEDSHELL$|IFCOPENSHELL$|IFCSOLIDMODEL|IFCEXTRUDED|IFCMAPPEDITEM$|IFCREPRESENTATIONMAP$|IFCBOOLEAN|IFCPLANE$|IFCVECTOR$|IFCDIRECTION$|IFCPOINT|IFCLINE$|IFCCIRCLE$|IFCARC|IFCBSPLINE|IFCANNOTATION$|IFCTEXT|IFCUNIT$)/;
function argsOf(s){const a=[];let q=false,d=0,p=0;for(let i=0;i<s.length;i++){const c=s[i];if(c==="'"){if(q&&s[i+1]==="'"){i++;continue;}q=!q;continue;}if(q)continue;if(c==='(')d++;else if(c===')')d--;else if(c===','&&d===0){a.push(s.slice(p,i).trim());p=i+1;}}a.push(s.slice(p).trim());return a;}
const val=s=>!s||s==='$'||s==='*'?null:s[0]==="'"?s.slice(1,-1).replace(/''/g,"'"):s;
const ref=s=>{const m=String(s||'').match(/^#(\d+)$/);return m?+m[1]:null;};
const refs=s=>[...String(s||'').matchAll(/#(\d+)/g)].map(x=>+x[1]);
function typedValue(raw){if(!raw||raw==='$')return null;const m=String(raw).match(/^([A-Z0-9_]+)\(([\s\S]*)\)$/);if(!m)return {type:null,value:val(raw)};const inner=m[2].trim();const n=Number(inner);return {type:m[1],value:Number.isFinite(n)?n:val(inner)};}
function inspectIfc(input,options={}){
 const s=String(input||'');if(!/^\s*ISO-10303-21;/i.test(s)||!/END-ISO-10303-21;\s*$/i.test(s.trim()))throw new Error('Invalid IFC STEP envelope');
 const recordsById=new Map(),counts={};let q=false,d=0,start=0,records=0;
 for(let i=0;i<s.length;i++){const c=s[i];if(c==="'"){if(q&&s[i+1]==="'"){i++;continue;}q=!q;continue;}if(q)continue;if(c==='(')d++;else if(c===')')d--;else if(c===';'&&d===0){const line=s.slice(start,i+1).trim();start=i+1;const m=line.match(/^#(\d+)\s*=\s*(IFC[A-Z0-9_]+)\s*\(([\s\S]*)\)\s*;$/i);if(!m)continue;const id=+m[1],type=m[2].toUpperCase(),args=argsOf(m[3]);records++;counts[type]=(counts[type]||0)+1;recordsById.set(id,{id,type,args});}}
 if(q||d!==0)throw new Error('Malformed IFC STEP argument structure');
 const schema=((s.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i)||[])[1]||'unknown').toUpperCase();
 const prefixFactors={'.EXA.':1e18,'.PETA.':1e15,'.TERA.':1e12,'.GIGA.':1e9,'.MEGA.':1e6,'.KILO.':1e3,'.HECTO.':1e2,'.DECA.':1e1,'.DECI.':1e-1,'.CENTI.':1e-2,'.MILLI.':1e-3,'.MICRO.':1e-6,'.NANO.':1e-9,'.PICO.':1e-12};
 const siUnits=new Map(),conversionUnits=new Map();
 const enumToken=value=>String(value||'').trim().toUpperCase();
 for(const [id,r] of recordsById){if(r.type!=='IFCSIUNIT')continue;const unitType=enumToken(r.args[1]),prefix=enumToken(r.args[2]),name=enumToken(r.args[3]),base=prefixFactors[prefix]||1;let dimension=null,factor=null,normalizedUnit=null;
  if(unitType==='.LENGTHUNIT.'&&name==='.METRE.'){dimension='length';factor=base;normalizedUnit='m';}
  else if(unitType==='.AREAUNIT.'&&name==='.SQUARE_METRE.'){dimension='area';factor=base*base;normalizedUnit='m²';}
  else if(unitType==='.VOLUMEUNIT.'&&name==='.CUBIC_METRE.'){dimension='volume';factor=base*base*base;normalizedUnit='m³';}
  else if(unitType==='.MASSUNIT.'&&name==='.GRAM.'){dimension='weight';factor=base/1000;normalizedUnit='kg';}
  if(dimension&&Number.isFinite(factor))siUnits.set(id,{id,unitType,dimension,factor,normalizedUnit,prefix,name,conversionBased:false});
 }
 for(const [id,r] of recordsById){if(r.type!=='IFCCONVERSIONBASEDUNIT')continue;const unitType=enumToken(r.args[1]),measure=recordsById.get(ref(r.args[3]));if(!measure||measure.type!=='IFCMEASUREWITHUNIT')continue;const component=typedValue(measure.args[0]),baseId=ref(measure.args[1]),base=siUnits.get(baseId)||conversionUnits.get(baseId);if(!component||!Number.isFinite(Number(component.value))||!base||base.unitType!==unitType)continue;const factor=Number(component.value)*base.factor;if(!Number.isFinite(factor)||factor<=0)continue;conversionUnits.set(id,{id,unitType,dimension:base.dimension,factor,normalizedUnit:base.normalizedUnit,name:val(r.args[2]),conversionBased:true});}
 const assignedIds=new Set(),hasProject=[...recordsById.values()].some(x=>x.type==='IFCPROJECT');
 for(const project of recordsById.values()){if(project.type!=='IFCPROJECT')continue;const assignment=recordsById.get(ref(project.args[8]));if(assignment?.type==='IFCUNITASSIGNMENT')for(const id of refs(assignment.args[0]))assignedIds.add(id);}
 const defaults={};
 const uniqueUnitDefinitions=units=>{const byMeaning=new Map();for(const unit of units){if(!unit)continue;const key=[unit.unitType,unit.dimension,unit.factor,unit.normalizedUnit].join('|');if(!byMeaning.has(key))byMeaning.set(key,unit);}return [...byMeaning.values()];};
 if(hasProject){
  const candidates=[...assignedIds].map(id=>siUnits.get(id)||conversionUnits.get(id)).filter(Boolean);
  for(const unitType of new Set(candidates.map(unit=>unit.unitType))){const unique=uniqueUnitDefinitions(candidates.filter(unit=>unit.unitType===unitType));if(unique.length===1)defaults[unitType]=unique[0];}
 }else{
  // IFC fragments without IfcProject are accepted only when their length
  // unit is unambiguous; never select the first of several competing units.
  const unique=uniqueUnitDefinitions([...siUnits.values()].filter(unit=>unit.unitType==='.LENGTHUNIT.'));
  if(unique.length===1)defaults['.LENGTHUNIT.']=unique[0];
 }
 const length=defaults['.LENGTHUNIT.'];const unitLabel=u=>u?.conversionBased?'m':u?.prefix==='.MILLI.'?'mm':u?.prefix==='.CENTI.'?'cm':u?.prefix==='.DECI.'?'dm':u?.prefix==='.DECA.'?'dam':u?.prefix==='.HECTO.'?'hm':u?.prefix==='.KILO.'?'km':u?.prefix==='.MICRO.'?'um':u?.prefix==='.NANO.'?'nm':u?'m':'unknown';
 const lengthUnit=length?.conversionBased
  ? ({FOOT:'ft',FEET:'ft',INCH:'in',INCHES:'in',YARD:'yd',YARDS:'yd',MILE:'mi',MILES:'mi'}[String(length.name||'').toUpperCase()]||'unknown')
  : unitLabel(length);
 const lengthUnitToMetres=length?.factor??null;
 const quantityTypes={IFCQUANTITYLENGTH:{type:'length',valueIndex:3,unitType:'.LENGTHUNIT.'},IFCQUANTITYAREA:{type:'area',valueIndex:3,unitType:'.AREAUNIT.'},IFCQUANTITYVOLUME:{type:'volume',valueIndex:3,unitType:'.VOLUMEUNIT.'},IFCQUANTITYWEIGHT:{type:'weight',valueIndex:3,unitType:'.MASSUNIT.'},IFCQUANTITYTIME:{type:'time',valueIndex:3,unitType:'.TIMEUNIT.'},IFCQUANTITYCOUNT:{type:'count',valueIndex:2,unitType:null}};
 const unitFor=(quantityType,unitId)=>{const spec=Object.values(quantityTypes).find(x=>x.type===quantityType);if(!spec||!spec.unitType)return null;return unitId?(siUnits.get(unitId)||conversionUnits.get(unitId)||null):defaults[spec.unitType]||null;};
 const unitResolution=(quantityType,unitId)=>{if(quantityType==='count')return {unitResolution:'not-applicable',normalizedUnit:'count'};const spec=Object.values(quantityTypes).find(x=>x.type===quantityType);if(!spec||!spec.unitType)return {unitResolution:'unresolved-unsupported-quantity-unit'};const u=unitFor(quantityType,unitId);if(!u||enumToken(u.unitType)!==enumToken(spec.unitType))return {unitResolution:unitId?'unresolved-unsupported-quantity-unit':'unresolved-not-normalized'};return {unitResolution:'resolved-si',normalizedValueFactor:u.factor,normalizedUnit:u.normalizedUnit,unitDefinitionRef:u.id};};
 const elements=[],spatial=[],elementById=new Map(),propertySetsByElement=new Map(),reportedByElement=new Map(),voidsByHost=new Map();
 const isElement=r=>TYPES.has(r.type)||(!NON_PRODUCTS.test(r.type)&&r.type.startsWith('IFC')&&!SPATIAL.has(r.type)&&/^[0-9A-Za-z_$]{22}$/.test(String(val(r.args[0])||''))&&!/(?:UNIT|QUANTITY|REL|PROPERTY|MEASURE|DIMENSION|REPRESENTATION|PLACEMENT|CARTESIAN|DIRECTION|AXIS|POINT|VECTOR|MATERIAL|STYLE|COLOUR|COLOR|CONTEXT|OWNERHISTORY|SHAPE|SURFACE|SOLID|CURVE|FACE|LOOP|SHELL|BOUNDING|TRIANGULATED|TESSELLATED|PROFILE|EXTRUDED|BOOLEAN|MAPPED|TRANSFORMATION|CONVERSION)/.test(r.type));
 for(const r of recordsById.values()){if(SPATIAL.has(r.type)){spatial.push({entityId:r.id,type:r.type,guid:val(r.args[0]),name:val(r.args[2]),description:val(r.args[3])});continue;}if(!isElement(r))continue;const a=r.args,x={entityId:r.id,type:r.type,guid:val(a[0]),name:val(a[2]),description:val(a[3]),objectType:val(a[4]),placementRef:ref(a[5]),representationRef:ref(a[6]),tag:val(a[7]),predefinedType:a[8]&&/^\.[A-Z0-9_]+\.$/i.test(a[8])?a[8].slice(1,-1):null,references:[...new Set(a.flatMap(refs))],propertySets:[],voidOpenings:[]};elements.push(x);elementById.set(r.id,x);}
 const selected=options.elementId===undefined?null:Number(options.elementId);
 const selectedRecord=selected?recordsById.get(selected):null;
 if(selectedRecord&&!elementById.has(selected)&&isElement(selectedRecord)){const a=selectedRecord.args,x={entityId:selectedRecord.id,type:selectedRecord.type,guid:val(a[0]),name:val(a[2]),description:val(a[3]),objectType:val(a[4]),placementRef:ref(a[5]),representationRef:ref(a[6]),tag:val(a[7]),predefinedType:a[8]&&/^\.[A-Z0-9_]+\.$/.test(a[8])?a[8].slice(1,-1):null,references:[...new Set(a.flatMap(refs))],propertySets:[],voidOpenings:[]};elements.push(x);elementById.set(x.entityId,x);}
 for(const r of recordsById.values()){
  if(r.type==='IFCRELVOIDSELEMENT'){const host=elementById.get(ref(r.args[4])),opening=recordsById.get(ref(r.args[5]));if(host&&opening)host.voidOpenings.push({entityId:opening.id,guid:val(opening.args[0]),type:opening.type,name:val(opening.args[2])});}
  if(r.type==='IFCRELDEFINESBYPROPERTIES'){const related=refs(r.args[4]),definition=recordsById.get(ref(r.args[5]));if(!definition)continue;
   if(definition.type==='IFCELEMENTQUANTITY'){const qtoName=val(definition.args[2])||'Unnamed quantity set';for(const qid of refs(definition.args[5])){const qr=recordsById.get(qid),spec=quantityTypes[qr?.type];if(!spec)continue;const name=val(qr.args[0])||'Unnamed quantity',value=Number(qr.args[spec.valueIndex]),unitRef=spec.type==='count'?null:ref(qr.args[2]);if(!Number.isFinite(value))continue;const normalized=unitResolution(spec.type,unitRef),quantity={quantityEntityId:qid,quantitySetEntityId:definition.id,quantitySet:qtoName,quantityName:name,quantityType:spec.type,value,unitRef,source:'ifc-reported',approved:false,...normalized};if(normalized.normalizedValueFactor!==undefined){quantity.normalizedValue=Number((value*normalized.normalizedValueFactor).toFixed(9));delete quantity.normalizedValueFactor;}for(const elementId of related){const e=elementById.get(elementId);if(e){const list=reportedByElement.get(elementId)||[];list.push(quantity);reportedByElement.set(elementId,list);}}}}
   else if(definition.type==='IFCPROPERTYSET'){const props=[];for(const pid of refs(definition.args[4])){const p=recordsById.get(pid);if(!p||!p.type.startsWith('IFCPROPERTY'))continue;const name=val(p.args[0]);if(!name)continue;let raw=null,unitRef=null;if(p.type==='IFCPROPERTYSINGLEVALUE'){raw=typedValue(p.args[2]);unitRef=ref(p.args[3]);}else if(p.type==='IFCPROPERTYENUMERATEDVALUE'){raw=typedValue((p.args[2]||'').replace(/^\((.*)\)$/,'$1'));}else if(p.type==='IFCPROPERTYLISTVALUE'){raw=typedValue((p.args[2]||'').replace(/^\((.*)\)$/,'$1'));}if(raw)props.push({name,value:raw,unitRef});}const set={entityId:definition.id,name:val(definition.args[2]),properties:props};for(const elementId of related){const list=propertySetsByElement.get(elementId)||[];list.push(set);propertySetsByElement.set(elementId,list);}}
  }
 }
 for(const e of elements){e.propertySets=propertySetsByElement.get(e.entityId)||[];e.voidOpenings=e.voidOpenings||[];}
 const allQuantities=[];for(const [id,list] of reportedByElement){const e=elementById.get(id);for(const q of list)allQuantities.push({...q,elementId:id,elementGuid:e?.guid||null,elementName:e?.name||null,elementType:e?.type||null});}
 const returnedElements=selected?elements.filter(x=>x.entityId===selected):options.includeAllElements?elements.slice(0,10000):elements.filter(x=>TYPES.has(x.type)).slice(0,1000);
 const returnedQuantities=allQuantities.filter(q=>!selected||q.elementId===selected);
 return {schema,records,entityCounts:counts,spatialStructure:spatial.slice(0,250),elements:returnedElements,elementCount:elements.length,reportedQuantities:returnedQuantities,lengthUnit,lengthUnitToMetres,identityCoverage:{guid:elements.filter(x=>x.guid).length,placement:elements.filter(x=>x.placementRef).length,representation:elements.filter(x=>x.representationRef).length},quantitySummary:{reportedQuantityCount:returnedQuantities.length,geometryCalculated:false,approvedForBoq:false},capabilities:{entityInventory:true,stableGuidExtraction:true,geometryReconstruction:false,quantityCalculation:false,clashDetection:false},notice:'IFC STEP identity, declared QTO and property evidence only; geometry and contractual measurement rules are evaluated separately.'};
}
module.exports={inspectIfc};
