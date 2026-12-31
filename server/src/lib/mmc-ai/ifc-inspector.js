'use strict';
/**
 * IFC STEP pre-inspector. Extracts stable IFC element identity and references.
 * It does not reconstruct swept solids/meshes, calculate quantities, or detect clashes.
 */
const SPATIAL=new Set(['IFCPROJECT','IFCSITE','IFCBUILDING','IFCBUILDINGSTOREY','IFCSPACE']);
const ELEMENTS=new Set(['IFCWALL','IFCWALLSTANDARDCASE','IFCSLAB','IFCBEAM','IFCCOLUMN','IFCDOOR','IFCWINDOW','IFCROOF','IFCSTAIR','IFCFOOTING','IFCMEMBER','IFCPLATE','IFCCURTAINWALL','IFCPILE','IFCRAILING','IFCDISTRIBUTIONELEMENT','IFCDISTRIBUTIONCONTROLELEMENT','IFCFLOWSEGMENT','IFCFLOWFITTING','IFCFLOWTERMINAL','IFCELECTRICDISTRIBUTIONPOINT','IFCFURNISHINGELEMENT','IFCBUILDINGELEMENTPROXY']);
function splitArgs(raw){
 const out=[];let start=0,depth=0,quoted=false;
 for(let i=0;i<raw.length;i++){const ch=raw[i];if(ch==="'"){if(quoted&&raw[i+1]==="'"){i++;continue;}quoted=!quoted;continue;}if(quoted)continue;if(ch==='(')depth++;else if(ch===')')depth--;else if(ch===','&&depth===0){out.push(raw.slice(start,i).trim());start=i+1;}}
 out.push(raw.slice(start).trim());return out;
}
function stringValue(v){if(!v||v==='$'||v==='*')return null;if(v[0]==="'")return v.slice(1,-1).replace(/''/g,"'");return v;}
function refValue(v){const m=String(v||'').match(/^#(\d+)$/);return m?Number(m[1]):null;}
function parseIfc(text){
 const source=String(text||'');if(source.length>100*1024*1024)throw new Error('IFC file exceeds inspection limit.');
 if(!/^\s*ISO-10303-21;/i.test(source)||! /END-ISO-10303-21;\s*$/i.test(source.trim()))throw new Error('Invalid IFC STEP envelope.');
 const counts=Object.create(null),spatial=[],elements=[],recordMap=new Map();let records=0,quoted=false,depth=0,start=0;
 for(let i=0;i<source.length;i++){const ch=source[i];if(ch==="'"){if(quoted&&source[i+1]==="'"){i++;continue;}quoted=!quoted;continue;}if(quoted)continue;if(ch==='(')depth++;else if(ch===')')depth=Math.max(0,depth-1);else if(ch===';'&&depth===0){const record=source.slice(start,i+1).trim();start=i+1;const match=record.match(/^#(\d+)\s*=\s*(IFC[A-Z0-9_]+)\s*\(([\s\S]*)\)\s*;$/i);if(!match)continue;const id=Number(match[1]),type=match[2].toUpperCase(),args=splitArgs(match[3]);records++;counts[type]=(counts[type]||0)+1;recordMap.set(id,{type,args});if(SPATIAL.has(type)||ELEMENTS.has(type)){const item={type,entityId:id,guid:stringValue(args[0]),name:stringValue(args[2]),description:stringValue(args[3])};if(ELEMENTS.has(type)){item.objectType=stringValue(args[4]);item.placementRef=refValue(args[5]);item.representationRef=refValue(args[6]);item.tag=stringValue(args[7]);item.predefinedType=args[8]&&/^\.[A-Z0-9_]+\.$/i.test(args[8])?args[8].slice(1,-1):null;item.references=[...new Set(args.flatMap(a=>[...a.matchAll(/#(\d+)/g)].map(x=>Number(x[1]))))];elements.push(item);}else spatial.push(item);}}}
 if(quoted||depth!==0)throw new Error('IFC STEP has an unterminated string or entity argument list.');
 const lengthUnits=[];const unitPattern=/IFCSIUNIT\s*\(\s*[^,]*,\s*\.LENGTHUNIT\.\s*,\s*(\$|\.[A-Z]+\.)?\s*,\s*\.METRE\.\s*\)/gi;let um;while((um=unitPattern.exec(source)))lengthUnits.push(um[1]||'NONE');
 const unitScale=lengthUnits.includes('.MILLI.')?'mm':lengthUnits.includes('.CENTI.')?'cm':lengthUnits.length?'m':'unknown';
 const schema=((source.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i)||[])[1]||'unknown').toUpperCase();
 return {schema,records,entityTypeCount:Object.keys(counts).length,entityCounts:Object.fromEntries(Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,40)),spatialStructure:spatial.slice(0,250),buildingElements:elements.slice(0,500),buildingElementCount:elements.length,lengthUnit:unitScale,declaredLengthUnits:lengthUnits,geometryEntityCount:(counts.IFCCARTESIANPOINT||0)+(counts.IFCPOLYLINE||0)+(counts.IFCEXTRUDEDAREASOLID||0)+(counts.IFCFACETEDBREP||0)+(counts.IFCMAPPEDITEM||0),elementIdentityCoverage:{withGuid:elements.filter(x=>x.guid).length,withPlacement:elements.filter(x=>x.placementRef).length,withRepresentation:elements.filter(x=>x.representationRef).length},notice:'IFC entity inventory and identity/reference extraction only. Geometry reconstruction, quantity takeoff, and clash detection have not been performed.'};
}
module.exports={parseIfc};
