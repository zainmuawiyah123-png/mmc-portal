'use strict';
require('../src/routes/mmc-ai-ms-project'); // verifies route module loads
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseMspXml,parseMspDuration}=require('../src/routes/mmc-ai-ms-project');

const xml=`<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
 <UID>MMC-PROJECT-1</UID><Name>Test Project</Name>
 <Tasks>
  <Task><UID>1</UID><Name>Excavation &amp; shoring</Name><WBS>EXC-01</WBS><Duration>PT16H0M0S</Duration><PercentComplete>25</PercentComplete><Start>2026-01-05T08:00:00</Start></Task>
  <Task><UID>2</UID><Name>Concrete</Name><WBS>CON-02</WBS><Duration>PT8H0M0S</Duration><PercentComplete>0</PercentComplete><PredecessorLink><PredecessorUID>1</PredecessorUID></PredecessorLink></Task>
 </Tasks>
</Project>`;

test('parses MS Project XML activities, escaped text, dates and predecessor links',()=>{
 const parsed=parseMspXml(xml);
 assert.equal(parsed.projectUid,'MMC-PROJECT-1');
 assert.equal(parsed.projectName,'Test Project');
 assert.equal(parsed.tasks.length,2);
 assert.equal(parsed.tasks[0].name,'Excavation & shoring');
 assert.equal(parsed.tasks[0].durationDays,2);
 assert.equal(parsed.tasks[0].percentComplete,25);
 assert.equal(parsed.tasks[0].plannedStart,'2026-01-05');
 assert.deepEqual(parsed.tasks[1].predecessorUids,['1']);
});

test('converts supported ISO working durations to eight-hour days',()=>{
 assert.equal(parseMspDuration('PT8H0M0S'),1);
 assert.equal(parseMspDuration('PT16H0M0S'),2);
 assert.equal(parseMspDuration('P2D'),2);
 assert.equal(parseMspDuration('bad'),null);
});

test('rejects XML with external entity declarations',()=>{
 assert.throws(()=>parseMspXml('<!DOCTYPE Project [<!ENTITY x SYSTEM "file:///etc/passwd">]><Project/>'),e=>e.code==='VALIDATION');
});

test('rejects duplicate task UIDs and dangling predecessor links',()=>{
 const duplicate=xml.replace('<Task><UID>2</UID>','<Task><UID>1</UID>');
 assert.throws(()=>parseMspXml(duplicate),e=>e.code==='VALIDATION');
 const dangling=xml.replace('<PredecessorUID>1</PredecessorUID>','<PredecessorUID>999</PredecessorUID>');
 assert.throws(()=>parseMspXml(dangling),e=>e.code==='VALIDATION');
});

test('rejects non-project XML and missing task collections',()=>{
 assert.throws(()=>parseMspXml('<root/>'),e=>e.code==='VALIDATION');
 assert.throws(()=>parseMspXml('<Project><Name>Empty</Name><Tasks/></Project>'),e=>e.code==='VALIDATION');
});
