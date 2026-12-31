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
 assert.deepEqual(result.summary,{geometryRowCount:2,inventoryElementCount:1,linkedElementCount:1,unlinkedGeometryCount:1,reportedQuantityLinkCount:1,reportedQuantityCount:1,reportedAndCalculatedKeptSeparate:true});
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
