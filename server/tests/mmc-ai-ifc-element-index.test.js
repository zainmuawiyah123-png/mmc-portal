'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const {inspectIfc}=require('../src/lib/mmc-ai/ifc-element-index');
const wrap=b=>"ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n"+b+"\nENDSEC;\nEND-ISO-10303-21;";
test('indexes IFC product identity, placement, representation and units',()=>{const r=inspectIfc(wrap("#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);\n#2=IFCCARTESIANPOINT((0.,0.,0.));\n#3=IFCAXIS2PLACEMENT3D(#2,$,$);\n#4=IFCPRODUCTDEFINITIONSHAPE($,$,());\n#5=IFCWALL('2XQ$n5SLP5MBLyLNEw7z3A',#99,'External wall','Wall description','Masonry',#3,#4,'W-01',.STANDARD.);\n#6=IFCBUILDINGSTOREY('storey',#99,'Level 01',$,$,#3,$,$,.ELEMENT.,3.0);"));assert.equal(r.schema,'IFC4');assert.equal(r.elementCount,1);const e=r.elements[0];assert.equal(e.guid,'2XQ$n5SLP5MBLyLNEw7z3A');assert.equal(e.name,'External wall');assert.equal(e.objectType,'Masonry');assert.equal(e.placementRef,3);assert.equal(e.representationRef,4);assert.equal(e.predefinedType,'STANDARD');assert.equal(r.lengthUnit,'mm');assert.equal(r.spatialStructure[0].name,'Level 01');assert.equal(r.capabilities.clashDetection,false);});
test('handles nested STEP args and escaped apostrophes',()=>{const r=inspectIfc(wrap("#1=IFCWALL('g',#2,'Wall''s name','description (nested)','type',#3,#4,$,.NOTDEFINED.);"));assert.equal(r.elements[0].name,"Wall's name");assert.equal(r.elements[0].description,'description (nested)');});
test('rejects a broken STEP envelope',()=>assert.throws(()=>inspectIfc('not an IFC file'),/Invalid IFC STEP envelope/));


test('extracts IFC reported physical quantities using schema-specific value attributes',()=>{
 const body=[
 "#1=IFCWALL('wall-guid',$,'Wall',$,$,$,$,$,$);",
 "#2=IFCRELDEFINESBYPROPERTIES('rel-guid',$,$,$,(#1),#20);",
 "#20=IFCELEMENTQUANTITY('qto-guid',$,'BaseQuantities',$,$,(#21,#22,#23,#24,#25,#26));",
 "#21=IFCQUANTITYLENGTH('Length',$,$,12.5,$);",
 "#22=IFCQUANTITYAREA('Area',$,$,25.5,$);",
 "#23=IFCQUANTITYVOLUME('Volume',$,$,7.25,$);",
 "#24=IFCQUANTITYCOUNT('Count',$,4,$);",
 "#25=IFCQUANTITYWEIGHT('Weight',$,$,900.0,$);",
 "#26=IFCQUANTITYTIME('Time',$,$,3.5,$);"
 ].join('\n');
 const r=inspectIfc(wrap(body));
 assert.equal(r.reportedQuantities.length,6);
 const byType=Object.fromEntries(r.reportedQuantities.map(q=>[q.quantityType,q]));
 assert.equal(byType.length.value,12.5);assert.equal(byType.area.value,25.5);assert.equal(byType.volume.value,7.25);
 assert.equal(byType.count.value,4);assert.equal(byType.count.unitRef,null);
 assert.equal(byType.weight.value,900);assert.equal(byType.time.value,3.5);
 assert.ok(r.reportedQuantities.every(q=>q.elementGuid==='wall-guid'&&q.approved===false));
 assert.ok(r.reportedQuantities.filter(q=>q.quantityType!=='count').every(q=>['unresolved-not-normalized','unresolved-unsupported-quantity-unit'].includes(q.unitResolution)),'reported QTO values with unknown or unsupported units must not be presented as converted or comparable');
 assert.equal(r.reportedQuantities.find(q=>q.quantityType==='count').unitResolution,'not-applicable');
});

test('does not guess a project length unit when multiple length units are assigned',()=>{
 const r=inspectIfc(wrap([
  "#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);",
  "#2=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);",
  "#3=IFCUNITASSIGNMENT((#1,#2));",
  "#4=IFCPROJECT('project-ambiguous',$,'Project',$,$,$,$,$,#3);"
 ].join('\\n')));
 assert.equal(r.lengthUnit,'unknown');
 assert.equal(r.lengthUnitToMetres,null);
});
test('does not guess a project unit when IfcProject references a missing unit assignment',()=>{
 const r=inspectIfc(wrap([
  "#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);",
  "#2=IFCPROJECT('project-missing',$,'Project',$,$,$,$,$,#99);"
 ].join('\\n')));
 assert.equal(r.lengthUnit,'unknown');
 assert.equal(r.lengthUnitToMetres,null);
});

test('reads SI length units from parsed IFC records and handles absent prefixes',()=>{
 const mm=inspectIfc(wrap("#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);\n#2=IFCUNITASSIGNMENT((#1));\n#3=IFCPROJECT('project-mm',$,'Project',$,$,$,$,$,#2);"));
 const cm=inspectIfc(wrap("#1=IFCSIUNIT(*,.LENGTHUNIT.,.CENTI.,.METRE.);\n#2=IFCUNITASSIGNMENT((#1));\n#3=IFCPROJECT('project-cm',$,'Project',$,$,$,$,$,#2);"));
 const m=inspectIfc(wrap("#1=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);\n#2=IFCUNITASSIGNMENT((#1));\n#3=IFCPROJECT('project-m',$,'Project',$,$,$,$,$,#2);"));
 assert.equal(mm.lengthUnit,'mm');assert.equal(cm.lengthUnit,'cm');assert.equal(m.lengthUnit,'m');
 const area=inspectIfc(wrap([
  "#1=IFCSIUNIT(*,.AREAUNIT.,.MILLI.,.SQUARE_METRE.);",
  "#2=IFCUNITASSIGNMENT((#1));",
  "#3=IFCPROJECT('project-area',$,'Project',$,$,$,$,$,#2);",
  "#4=IFCWALL('wall-area',$,'Wall',$,$,$,$,$,$);",
  "#5=IFCRELDEFINESBYPROPERTIES('rel-area',$,$,$,(#4),#6);",
  "#6=IFCELEMENTQUANTITY('qto-area',$,'BaseQuantities',$,$,(#7));",
  "#7=IFCQUANTITYAREA('NetArea',$,$,2500000.,#1);"
 ].join('\n')));
 const volume=inspectIfc(wrap([
  "#1=IFCSIUNIT(*,.VOLUMEUNIT.,.MILLI.,.CUBIC_METRE.);",
  "#2=IFCUNITASSIGNMENT((#1));",
  "#3=IFCPROJECT('project-volume',$,'Project',$,$,$,$,$,#2);",
  "#4=IFCWALL('wall-volume',$,'Wall',$,$,$,$,$,$);",
  "#5=IFCRELDEFINESBYPROPERTIES('rel-volume',$,$,$,(#4),#6);",
  "#6=IFCELEMENTQUANTITY('qto-volume',$,'BaseQuantities',$,$,(#7));",
  "#7=IFCQUANTITYVOLUME('NetVolume',$,$,3000000000.,#1);"
 ].join('\n')));
 assert.equal(area.reportedQuantities[0].normalizedUnit,'m²');
 assert.equal(area.reportedQuantities[0].normalizedValue,2.5);
 assert.equal(volume.reportedQuantities[0].normalizedUnit,'m³');
 assert.equal(volume.reportedQuantities[0].normalizedValue,3);

});

test('targeted element lookup resolves IFC product records outside the quantity whitelist',()=>{
 const body=[
 "#1=IFCDISTRIBUTIONPORT('distribution-guid',$,'Air terminal',$,'Supply terminal',$,$,'AT-01',.NOTDEFINED.);",
 "#2=IFCSPACE('space-guid',$,'Room 01',$,$,$,$,$,.INTERNAL.,$);"
 ].join('\n');
 const r=inspectIfc(wrap(body),{elementId:1});
 assert.equal(r.elements.length,1);
 assert.equal(r.elements[0].entityId,1);
 assert.equal(r.elements[0].type,'IFCDISTRIBUTIONPORT');
 assert.equal(r.elements[0].guid,'distribution-guid');
 assert.equal(r.elements[0].predefinedType,'NOTDEFINED');
 const spatial=inspectIfc(wrap(body),{elementId:2});
 assert.equal(spatial.elements.length,0);
});

test('preserves IFC opening relationships on the host element without guessing deductions',()=>{
 const body=[
  "#1=IFCWALL('wall-guid',$,'External wall',$,$,$,$,$,.STANDARD.);",
  "#2=IFCOPENINGELEMENT('opening-guid',$,'Window opening',$,$,$,$,$,.OPENING.);",
  "#3=IFCRELVOIDSELEMENT('void-rel',$,'Window void',$,#1,#2);"
 ].join(String.fromCharCode(10));
 const r=inspectIfc(wrap(body),{elementId:1});
 assert.equal(r.elements.length,1);
 assert.deepEqual(r.elements[0].voidOpenings,[{entityId:2,guid:'opening-guid',type:'IFCOPENINGELEMENT',name:'Window opening'}]);
 assert.equal(r.capabilities.quantityCalculation,false,'opening linkage is evidence, not an approved deduction rule');
});

test('normalizes IFC-reported length, area and volume quantities using referenced SI units',()=>{
 const body=[
  "#100=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);",
  "#101=IFCSIUNIT(*,.AREAUNIT.,.MILLI.,.SQUARE_METRE.);",
  "#102=IFCSIUNIT(*,.VOLUMEUNIT.,.MILLI.,.CUBIC_METRE.);",
  "#1=IFCWALL('wall-unit-guid',$,'Wall',$,$,$,$,$,$);",
  "#2=IFCRELDEFINESBYPROPERTIES('rel-unit-guid',$,$,$,(#1),#20);",
  "#20=IFCELEMENTQUANTITY('qto-unit-guid',$,'BaseQuantities',$,$,(#21,#22,#23));",
  "#21=IFCQUANTITYLENGTH('Length',$,#100,1250.,$);",
  "#22=IFCQUANTITYAREA('Area',$,#101,250000.,$);",
  "#23=IFCQUANTITYVOLUME('Volume',$,#102,750000000.,$);"
 ].join(String.fromCharCode(10));
 const r=inspectIfc(wrap(body));
 const byType=Object.fromEntries(r.reportedQuantities.map(q=>[q.quantityType,q]));
 assert.equal(byType.length.unitResolution,'resolved-si');
 assert.equal(byType.length.normalizedValue,1.25);
 assert.equal(byType.length.normalizedUnit,'m');
 assert.equal(byType.area.normalizedValue,0.25);
 assert.equal(byType.area.normalizedUnit,'m²');
 assert.equal(byType.volume.normalizedValue,0.75);
 assert.equal(byType.volume.normalizedUnit,'m³');
 assert.equal(byType.length.value,1250,'raw IFC quantity remains available');
});

test('normalizes IFC conversion-based length units from explicit SI conversion factors',()=>{
 const body=[
  "#1=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);",
  "#2=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);",
  "#3=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.3048),#1);",
  "#4=IFCCONVERSIONBASEDUNIT(#2,.LENGTHUNIT.,'FOOT',#3);",
  "#5=IFCUNITASSIGNMENT((#4));",
  "#6=IFCPROJECT('project-feet',$,'Project',$,$,$,$,$,#5);",
  "#10=IFCWALL('wall-feet',$,'Wall',$,$,$,$,$,$);",
  "#11=IFCRELDEFINESBYPROPERTIES('rel-feet',$,$,$,(#10),#20);",
  "#20=IFCELEMENTQUANTITY('qto-feet',$,'BaseQuantities',$,$,(#21));",
  "#21=IFCQUANTITYLENGTH('Length',$,$,10.,#4);"
 ].join('\n');
 const r=inspectIfc(wrap(body));
 assert.equal(r.lengthUnit,'ft');
 assert.equal(r.lengthUnitToMetres,0.3048);
 assert.equal(r.reportedQuantities[0].unitResolution,'resolved-si');
 assert.equal(r.reportedQuantities[0].normalizedValue,3.048);
 assert.equal(r.reportedQuantities[0].normalizedUnit,'m');
});

test('uses the IFC project unit assignment when an element quantity omits its unit override',()=>{
 const body=[
  "#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);",
  "#2=IFCSIUNIT(*,.AREAUNIT.,.MILLI.,.SQUARE_METRE.);",
  "#3=IFCUNITASSIGNMENT((#1,#2));",
  "#4=IFCPROJECT('project-defaults',$,'Project',$,$,$,$,$,#3);",
  "#10=IFCWALL('wall-defaults',$,'Wall',$,$,$,$,$,$);",
  "#11=IFCRELDEFINESBYPROPERTIES('rel-defaults',$,$,$,(#10),#20);",
  "#20=IFCELEMENTQUANTITY('qto-defaults',$,'BaseQuantities',$,$,(#21,#22));",
  "#21=IFCQUANTITYLENGTH('Length',$,$,2000.,$);",
  "#22=IFCQUANTITYAREA('Area',$,$,5000000.,$);"
 ].join(String.fromCharCode(10));
 const r=inspectIfc(wrap(body));
 const byType=Object.fromEntries(r.reportedQuantities.map(q=>[q.quantityType,q]));
 assert.equal(byType.length.normalizedValue,2);
 assert.equal(byType.length.normalizedUnit,'m');
 assert.equal(byType.area.normalizedValue,5);
 assert.equal(byType.area.normalizedUnit,'m²');
});
