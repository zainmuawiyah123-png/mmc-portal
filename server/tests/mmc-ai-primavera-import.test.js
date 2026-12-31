'use strict';
require('../src/routes/mmc-ai-primavera'); // verifies route module loads
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseP6Xml}=require('../src/routes/mmc-ai-primavera');
const xml=`<?xml version="1.0" encoding="UTF-8"?>
<APIBusinessObjects xmlns="http://xmlns.oracle.com/Primavera/P6/V23.12/API/BusinessObjects">
 <Project><Id>MMC-P</Id><Name>Test P6</Name><ObjectId>1</ObjectId>
  <Activity><Id>A-1</Id><Name>Excavation</Name><ObjectId>100</ObjectId><PlannedDuration>16</PlannedDuration><PercentComplete>25</PercentComplete><PlannedStartDate>2026-01-05T08:00:00</PlannedStartDate></Activity>
  <Activity><Id>A-2</Id><Name>Concrete</Name><ObjectId>101</ObjectId><PlannedDuration>8</PlannedDuration><PercentComplete>0</PercentComplete></Activity>
  <Relationship><PredecessorActivityObjectId>100</PredecessorActivityObjectId><SuccessorActivityObjectId>101</SuccessorActivityObjectId><Type>Finish to Start</Type></Relationship>
 </Project>
</APIBusinessObjects>`;
test('parses P6 activities and FS relationships into MMC working days',()=>{
 const d=parseP6Xml(xml);
 assert.equal(d.projectId,'MMC-P');assert.equal(d.projectName,'Test P6');
 assert.equal(d.tasks[0].durationDays,2);assert.equal(d.tasks[0].percentComplete,25);
 assert.equal(d.tasks[0].plannedStart,'2026-01-05');
 assert.deepEqual(d.relationships,[{pred:'100',succ:'101',type:'Finish to Start'}]);
});
test('rejects P6 XML with external entities',()=>assert.throws(()=>parseP6Xml('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><APIBusinessObjects/>'),e=>e.code==='VALIDATION'));
test('rejects unsupported relationship types and missing activities',()=>{
 const bad=xml.replace('Finish to Start','Start to Start');
 assert.throws(()=>parseP6Xml(bad),e=>e.code==='VALIDATION');
 assert.throws(()=>parseP6Xml('<APIBusinessObjects><Project><Id>P</Id></Project></APIBusinessObjects>'),e=>e.code==='VALIDATION');
});
