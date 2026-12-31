'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {linkIfcQuantitiesToGeometry}=require('../src/lib/mmc-ai/ifc-quantity-linker');

test('links geometry to IFC inventory and declared QTO by exact GlobalId',()=>{
 const inspection={elements:[{entityId:12,guid:'wall-guid',type:'IFCWALL',name:'Wall A',propertySets:[{name:'Pset_WallCommon'}]}],reportedQuantities:[{elementGuid:'wall-guid',quantityName:'NetVolume',value:4.2,source:'ifc-reported',approved:false}]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:12,guid:'wall-guid',surfaceArea:8,volume:3.9},{expressID:13,guid:'missing-guid',surfaceArea:2,volume:null}],inspection});
 assert.equal(result.rows[0].ifcEntityId,12);
 assert.equal(result.rows[0].ifcType,'IFCWALL');
 assert.equal(result.rows[0].ifcName,'Wall A');
 assert.equal(result.rows[0].ifcReportedQuantities[0].value,4.2);
 assert.equal(result.rows[0].volume,3.9);
 assert.equal(result.rows[1].ifcEntityId,null);
 assert.equal(result.rows[1].ifcReportedQuantities.length,0);
 assert.deepEqual(result.summary,{geometryRowCount:2,inventoryElementCount:1,linkedElementCount:1,globalIdMatchCount:1,expressIdFallbackCount:0,unlinkedGeometryCount:1,reportedQuantityLinkCount:1,reportedQuantityCount:1,semanticDisciplineTakeoffCount:0,semanticDisciplineReviewRequiredCount:1,semanticTakeoffNotCalculatedCount:1,reportedAndCalculatedKeptSeparate:true});
});
test('rejects duplicate IFC GlobalIds rather than silently joining ambiguous elements',()=>{
 assert.throws(()=>linkIfcQuantitiesToGeometry({geometryRows:[],inspection:{elements:[{guid:'dup'},{guid:'dup'}],reportedQuantities:[]}}),/Duplicate IFC GlobalId/);
});
test('requires complete inspection and geometry arrays',()=>{
 assert.throws(()=>linkIfcQuantitiesToGeometry({geometryRows:{},inspection:{elements:[],reportedQuantities:[]}}),/geometryRows/);
 assert.throws(()=>linkIfcQuantitiesToGeometry({geometryRows:[],inspection:{elements:[]}}),/complete IFC inspection/);
});

test('falls back to same-file ExpressID when geometry lacks GlobalId',()=>{
 const inspection={elements:[{entityId:77,guid:'wall-77',type:'IFCWALL',name:'Wall by ExpressID'}],reportedQuantities:[{elementGuid:'wall-77',quantityName:'NetArea',value:12,source:'ifc-reported',approved:false}]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:77,guid:null,surfaceArea:13}],inspection});
 assert.equal(result.rows[0].ifcEntityId,77);
 assert.equal(result.rows[0].ifcName,'Wall by ExpressID');
 assert.equal(result.rows[0].ifcReportedQuantities[0].value,12);
 assert.equal(result.summary.linkedElementCount,1);
});

test('derives conservative gross wall area and volume only from explicit IFC length properties',()=>{
 const propertySets=[{name:'Pset_WallCommon',properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:6000}},
  {name:'Height',value:{type:'IFCLENGTHMEASURE',value:3000}},
  {name:'Thickness',value:{type:'IFCLENGTHMEASURE',value:200}}
 ]}];
 const inspection={lengthUnit:'mm',elements:[{entityId:88,guid:'wall-88',type:'IFCWALL',name:'Wall 88',propertySets}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:88,guid:'wall-88',surfaceArea:20,volume:3.4}],inspection});
 const takeoff=result.rows[0].semanticTakeoff;
 assert.equal(takeoff.status,'calculated-gross-only-opening-deductions-not-applied');
 assert.equal(takeoff.grossAreaM2,18);
 assert.equal(takeoff.grossVolumeM3,3.6);
 assert.equal(takeoff.deductionsApplied,false);
 assert.equal(takeoff.reviewRequired,true);
 assert.equal(result.rows[0].ifcReportedQuantities.length,0);
 assert.equal(result.rows[0].surfaceArea,20);
});
test('does not infer semantic wall dimensions from mesh bounds or generic properties',()=>{
 const inspection={lengthUnit:'m',elements:[{entityId:89,guid:'wall-89',type:'IFCWALL',propertySets:[{properties:[{name:'Length',value:6},{name:'Height',value:3},{name:'Thickness',value:0.2}]}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:89,guid:'wall-89',dimensions:[6,0.2,3]}],inspection});
 assert.equal(result.rows[0].semanticTakeoff.status,'not-calculated-insufficient-explicit-dimensions');
});
test('does not apply wall or slab rules to unrelated IFC entities',()=>{
 const inspection={lengthUnit:'m',elements:[{entityId:90,guid:'slab-90',type:'IFCFLOWSEGMENT',propertySets:[]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:90,guid:'slab-90',volume:2}],inspection});
 assert.equal(result.rows[0].semanticTakeoff,null);
 assert.equal(result.rows[0].semanticTakeoffStatus,'generic_geometry_only_requires_discipline_rule');
});

test('rejects wall dimensions with unresolved IFC property unit overrides',()=>{
 const inspection={lengthUnit:'mm',elements:[{entityId:91,guid:'wall-91',type:'IFCWALL',propertySets:[{properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:6000}},
  {name:'Height',value:{type:'IFCLENGTHMEASURE',value:3000}},
  {name:'Thickness',value:{type:'IFCLENGTHMEASURE',value:200},unitRef:999}
 ]}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:91,guid:'wall-91'}],inspection});
 assert.equal(result.rows[0].semanticTakeoff.status,'not-calculated-insufficient-explicit-dimensions');
 assert.ok(result.rows[0].semanticTakeoff.missingEvidence.includes('unresolved-property-unit-override'));
});
test('refuses conflicting explicit wall dimensions',()=>{
 const inspection={lengthUnit:'m',elements:[{entityId:92,guid:'wall-92',type:'IFCWALL',propertySets:[{properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:6}},
  {name:'OverallLength',value:{type:'IFCLENGTHMEASURE',value:7}},
  {name:'Height',value:{type:'IFCLENGTHMEASURE',value:3}},
  {name:'Thickness',value:{type:'IFCLENGTHMEASURE',value:0.2}}
 ]}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:92,guid:'wall-92'}],inspection});
 assert.equal(result.rows[0].semanticTakeoff.status,'not-calculated-insufficient-explicit-dimensions');
 assert.ok(result.rows[0].semanticTakeoff.missingEvidence.includes('conflicting-explicit-length-properties'));
});

test('derives conservative gross slab plan area and volume from explicit IFC dimensions',()=>{
 const inspection={lengthUnit:'mm',elements:[{entityId:93,guid:'slab-93',type:'IFCSLAB',propertySets:[{name:'Pset_SlabCommon',properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:8000}},
  {name:'Width',value:{type:'IFCLENGTHMEASURE',value:6000}},
  {name:'Thickness',value:{type:'IFCLENGTHMEASURE',value:250}}
 ]}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:93,guid:'slab-93',volume:11.8}],inspection});
 const takeoff=result.rows[0].semanticTakeoff;
 assert.equal(takeoff.status,'calculated-gross-slab-only-openings-and-voids-not-deducted');
 assert.equal(takeoff.grossAreaM2,48);
 assert.equal(takeoff.grossVolumeM3,12);
 assert.equal(takeoff.deductionsApplied,false);
 assert.equal(takeoff.reviewRequired,true);
});
test('does not calculate slab takeoff without an explicit thickness',()=>{
 const inspection={lengthUnit:'m',elements:[{entityId:94,guid:'slab-94',type:'IFCSLAB',propertySets:[{properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:8}},
  {name:'Width',value:{type:'IFCLENGTHMEASURE',value:6}}
 ]}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:94,guid:'slab-94',dimensions:[8,6,0.25]}],inspection});
 assert.equal(result.rows[0].semanticTakeoff.status,'not-calculated-insufficient-explicit-dimensions');
});

test('derives conservative gross prismatic beam volume from explicit section dimensions',()=>{
 const inspection={lengthUnit:'mm',elements:[{entityId:95,guid:'beam-95',type:'IFCBEAM',propertySets:[{name:'Pset_BeamCommon',properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:6000}},
  {name:'Width',value:{type:'IFCLENGTHMEASURE',value:300}},
  {name:'Height',value:{type:'IFCLENGTHMEASURE',value:500}}
 ]}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:95,guid:'beam-95'}],inspection});
 const q=result.rows[0].semanticTakeoff;
 assert.equal(q.status,'calculated-gross-prismatic-member-volume-only');
 assert.equal(q.grossAreaM2,0.15);
 assert.equal(q.grossVolumeM3,0.9);
 assert.equal(q.inputs.lengthM,6);
 assert.equal(q.inputs.crossSectionWidthM,0.3);
 assert.equal(q.inputs.thicknessM,0.5);
 assert.equal(q.reviewRequired,true);
});
test('derives conservative gross prismatic column volume from explicit section dimensions',()=>{
 const inspection={lengthUnit:'m',elements:[{entityId:96,guid:'column-96',type:'IFCCOLUMN',propertySets:[{properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:3.2}},
  {name:'Width',value:{type:'IFCLENGTHMEASURE',value:0.4}},
  {name:'Height',value:{type:'IFCLENGTHMEASURE',value:0.4}}
 ]}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:96,guid:'column-96'}],inspection});
 assert.equal(result.rows[0].semanticTakeoff.grossAreaM2,0.16);
 assert.equal(result.rows[0].semanticTakeoff.grossVolumeM3,0.512);
});
test('does not derive prismatic member quantities when section dimensions are incomplete',()=>{
 const inspection={lengthUnit:'m',elements:[{entityId:97,guid:'beam-97',type:'IFCBEAM',propertySets:[{properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:6}},
  {name:'Width',value:{type:'IFCLENGTHMEASURE',value:0.3}}
 ]}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:97,guid:'beam-97',volume:0.8}],inspection});
 assert.equal(result.rows[0].semanticTakeoff.status,'not-calculated-insufficient-explicit-dimensions');
});

test('derives rectangular duct external surface and envelope volume for straight runs only',()=>{
 const inspection={lengthUnit:'mm',elements:[{entityId:98,guid:'duct-98',type:'IFCDUCTSEGMENT',propertySets:[{properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:5000}},
  {name:'Width',value:{type:'IFCLENGTHMEASURE',value:400}},
  {name:'Height',value:{type:'IFCLENGTHMEASURE',value:250}}
 ]}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:98,guid:'duct-98'}],inspection});
 const q=result.rows[0].semanticTakeoff;
 assert.equal(q.status,'calculated-rectangular-duct-external-surface-only');
 assert.equal(q.externalSurfaceAreaM2,6.5);
 assert.equal(q.envelopeVolumeM3,0.5);
 assert.equal(q.fittingsIncluded,false);
 assert.equal(q.insulationIncluded,false);
});
test('derives pipe lateral external surface from explicit outer diameter and straight length',()=>{
 const inspection={lengthUnit:'m',elements:[{entityId:99,guid:'pipe-99',type:'IFCPIPESEGMENT',propertySets:[{properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:10}},
  {name:'OuterDiameter',value:{type:'IFCLENGTHMEASURE',value:0.2}}
 ]}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:99,guid:'pipe-99'}],inspection});
 const q=result.rows[0].semanticTakeoff;
 assert.equal(q.status,'calculated-pipe-external-surface-only');
 assert.equal(q.externalSurfaceAreaM2,Number((Math.PI*2).toFixed(6)));
 assert.equal(q.envelopeVolumeM3,Number((Math.PI*0.1*0.1*10).toFixed(6)));
});
test('does not derive duct or pipe takeoff when explicit section dimensions are missing',()=>{
 const inspection={lengthUnit:'m',elements:[{entityId:100,guid:'duct-100',type:'IFCDUCTSEGMENT',propertySets:[{properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:5}},
  {name:'Width',value:{type:'IFCLENGTHMEASURE',value:0.4}}
 ]}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:100,guid:'duct-100'}],inspection});
 assert.equal(result.rows[0].semanticTakeoff.status,'not-calculated-insufficient-explicit-dimensions');
});


test('surfaces IFC void-opening evidence in semantic takeoff without silently deducting it',()=>{
 const inspection={lengthUnit:'m',elements:[{entityId:101,guid:'wall-with-opening',type:'IFCWALL',propertySets:[{properties:[
  {name:'Length',value:{type:'IFCLENGTHMEASURE',value:6}},
  {name:'Height',value:{type:'IFCLENGTHMEASURE',value:3}},
  {name:'Thickness',value:{type:'IFCLENGTHMEASURE',value:0.2}}
 ]}],voidOpenings:[{entityId:102,guid:'opening-102',type:'IFCOPENINGELEMENT',name:'Door opening'}]}],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:101,guid:'wall-with-opening'}],inspection});
 const row=result.rows[0];
 assert.equal(row.ifcVoidOpenings.length,1);
 assert.equal(row.semanticTakeoff.grossAreaM2,18);
 assert.equal(row.semanticTakeoff.openingCount,1);
 assert.equal(row.semanticTakeoff.openingDeductionStatus,'reported-by-IFCRELVOIDSELEMENT-not-deducted');
 assert.equal(row.semanticTakeoff.deductionsApplied,false);
 assert.ok(row.semanticTakeoff.limitations.some(x=>x.includes('IFCRELVOIDSELEMENT')));
});

test('calculates explicit IFC door and window geometric area without silently deducting host walls',()=>{
 const inspection={lengthUnit:'mm',elements:[
  {entityId:103,guid:'door-103',type:'IFCDOOR',propertySets:[{properties:[
   {name:'OverallWidth',value:{type:'IFCLENGTHMEASURE',value:1000}},
   {name:'OverallHeight',value:{type:'IFCLENGTHMEASURE',value:2100}}
  ]}]},
  {entityId:104,guid:'window-104',type:'IFCWINDOW',propertySets:[{properties:[
   {name:'Width',value:{type:'IFCLENGTHMEASURE',value:1500}},
   {name:'Height',value:{type:'IFCLENGTHMEASURE',value:1200}}
  ]}]}
 ],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[
  {expressID:103,guid:'door-103'},{expressID:104,guid:'window-104'}
 ],inspection});
 assert.equal(result.rows[0].semanticTakeoff.grossAreaM2,2.1);
 assert.equal(result.rows[1].semanticTakeoff.grossAreaM2,1.8);
 assert.equal(result.rows[0].semanticTakeoff.deductionsApplied,false);
 assert.equal(result.rows[0].semanticTakeoff.reviewRequired,true);
});


test('does not deduct an IFC opening from a host wall when opening dimensions are absent', () => {
 const inspection={lengthUnit:'m',elements:[
  {entityId:201,guid:'host-wall-201',type:'IFCWALL',propertySets:[{name:'Pset_WallCommon',properties:[
   {name:'Length',value:{type:'IFCLENGTHMEASURE',value:8}},
   {name:'Height',value:{type:'IFCLENGTHMEASURE',value:3}},
   {name:'Thickness',value:{type:'IFCLENGTHMEASURE',value:0.25}}
  ]}],voidOpenings:[{entityId:202,guid:'opening-202',type:'IFCOPENINGELEMENT',name:'Unmeasured opening'}]},
  {entityId:202,guid:'opening-202',type:'IFCOPENINGELEMENT',propertySets:[]}
 ],reportedQuantities:[]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:201,guid:'host-wall-201'}],inspection});
 const takeoff=result.rows[0].semanticTakeoff;
 assert.equal(takeoff.grossAreaM2,24);
 assert.equal(takeoff.deductionsApplied,false);
 assert.equal(takeoff.openingCount,1);
 assert.equal(takeoff.openingDeductionStatus,'reported-by-IFCRELVOIDSELEMENT-not-deducted');
 assert.ok(takeoff.reviewRequired);
});

test('keeps reported net IFC quantities separate from gross dimensions and opening evidence', () => {
 const inspection={lengthUnit:'m',elements:[
  {entityId:211,guid:'wall-net-211',type:'IFCWALL',propertySets:[{properties:[
   {name:'Length',value:{type:'IFCLENGTHMEASURE',value:5}},
   {name:'Height',value:{type:'IFCLENGTHMEASURE',value:3}},
   {name:'Thickness',value:{type:'IFCLENGTHMEASURE',value:0.2}}
  ]}],voidOpenings:[{entityId:212,guid:'opening-212',type:'IFCOPENINGELEMENT'}]}
 ],reportedQuantities:[{elementId:211,elementGuid:'wall-net-211',quantityName:'NetVolume',quantityType:'volume',value:2.4,normalizedValue:2.4,normalizedUnit:'m³',source:'ifc-reported',approved:false}]};
 const result=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:211,guid:'wall-net-211',volume:3}],inspection});
 const row=result.rows[0];
 assert.equal(row.semanticTakeoff.grossAreaM2,15);
 assert.equal(row.semanticTakeoff.grossVolumeM3,3);
 assert.equal(row.semanticTakeoff.deductionsApplied,false);
 assert.equal(row.ifcReportedQuantities[0].normalizedValue,2.4);
 assert.equal(row.ifcReportedQuantities[0].approved,false);
 assert.equal(row.volume,3,'mesh volume remains distinct from semantic and reported quantities');
});


test('deducts explicit IFCRELVOIDSELEMENT opening width and height from host wall net face area',()=>{
 const props=(items)=>[{name:'Pset',properties:items.map(([name,value])=>({name,value:{type:'IFCLENGTHMEASURE',value}}))}];
 const inspection={lengthUnit:'mm',lengthUnitToMetres:0.001,elements:[
  {entityId:301,guid:'wall-301',type:'IFCWALL',propertySets:props([['Length',6000],['Height',3000],['Thickness',200]]),voidOpenings:[{entityId:302,guid:'opening-302',type:'IFCOPENINGELEMENT'}]},
  {entityId:302,guid:'opening-302',type:'IFCOPENINGELEMENT',propertySets:props([['Width',1000],['Height',2100],['Depth',200]])}
 ],reportedQuantities:[]};
 const row=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:301,guid:'wall-301'}],inspection}).rows[0];
 const q=row.semanticTakeoff;
 assert.equal(q.grossAreaM2,18);
 assert.equal(q.deductedOpeningAreaM2,2.1);
 assert.equal(q.netAreaM2,15.9);
 assert.equal(q.deductedOpeningVolumeM3,0.42);
 assert.equal(q.netVolumeM3,3.18);
 assert.equal(q.deductionsApplied,true);
 assert.equal(q.volumeDeductionsApplied,true);
 assert.equal(q.appliedOpeningDeductions.length,1);
 assert.equal(q.openingDeductionStatus,'applied-explicit-ifc-opening-dimensions');
});

test('deducts wall face area but preserves gross volume when opening depth is missing',()=>{
 const props=(items)=>[{properties:items.map(([name,value])=>({name,value:{type:'IFCLENGTHMEASURE',value}}))}];
 const inspection={lengthUnit:'m',elements:[
  {entityId:311,guid:'wall-311',type:'IFCWALL',propertySets:props([['Length',5],['Height',3],['Thickness',0.2]]),voidOpenings:[{entityId:312,guid:'opening-312'}]},
  {entityId:312,guid:'opening-312',type:'IFCOPENINGELEMENT',propertySets:props([['Width',1],['Height',2]])}
 ],reportedQuantities:[]};
 const q=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:311,guid:'wall-311'}],inspection}).rows[0].semanticTakeoff;
 assert.equal(q.netAreaM2,13);
 assert.equal(q.deductedOpeningVolumeM3,0);
 assert.equal(q.netVolumeM3,3);
 assert.equal(q.volumeDeductionsApplied,false);
 assert.equal(q.deductionsApplied,true);
});

test('does not deduct an opening with missing or conflicting dimensions and reports it',()=>{
 const props=(items)=>[{properties:items.map(([name,value])=>({name,value:{type:'IFCLENGTHMEASURE',value}}))}];
 const inspection={lengthUnit:'m',elements:[
  {entityId:321,guid:'wall-321',type:'IFCWALL',propertySets:props([['Length',5],['Height',3],['Thickness',0.2]]),voidOpenings:[{entityId:322,guid:'opening-322'}]},
  {entityId:322,guid:'opening-322',type:'IFCOPENINGELEMENT',propertySets:props([['Width',1],['OverallWidth',1.2],['Height',2]])}
 ],reportedQuantities:[]};
 const q=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:321,guid:'wall-321'}],inspection}).rows[0].semanticTakeoff;
 assert.equal(q.deductionsApplied,false);
 assert.equal(q.netAreaM2,15);
 assert.equal(q.skippedOpeningDeductions[0].reason,'missing-or-ambiguous-explicit-opening-width-height');
});

test('does not allow opening deductions to exceed remaining gross host wall area',()=>{
 const props=(items)=>[{properties:items.map(([name,value])=>({name,value:{type:'IFCLENGTHMEASURE',value}}))}];
 const inspection={lengthUnit:'m',elements:[
  {entityId:331,guid:'wall-331',type:'IFCWALL',propertySets:props([['Length',2],['Height',2],['Thickness',0.2]]),voidOpenings:[{entityId:332,guid:'opening-332'}]},
  {entityId:332,guid:'opening-332',type:'IFCOPENINGELEMENT',propertySets:props([['Width',3],['Height',2]])}
 ],reportedQuantities:[]};
 const q=linkIfcQuantitiesToGeometry({geometryRows:[{expressID:331,guid:'wall-331'}],inspection}).rows[0].semanticTakeoff;
 assert.equal(q.deductionsApplied,false);
 assert.equal(q.netAreaM2,4);
 assert.equal(q.skippedOpeningDeductions[0].reason,'opening-area-exceeds-remaining-host-wall-area');
});
