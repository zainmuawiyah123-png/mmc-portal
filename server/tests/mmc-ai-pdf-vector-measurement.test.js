'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseSimplePathData,calibrateSvgScale,applyScaleToGeometry,extractSimpleSvgPathCandidates}=require('../src/lib/mmc-ai/pdf-vector-measurement');

test('measures a closed rectangle in drawing units without assigning engineering meaning',()=>{
 const g=parseSimplePathData('M0 0L100 0L100 50L0 50Z');
 assert.equal(g.supported,true);assert.equal(g.closed,true);
 assert.equal(g.lengthDrawingUnits,300);assert.equal(g.areaDrawingUnits2,5000);
});
test('supports relative straight commands and refuses curves',()=>{
 const g=parseSimplePathData('M10 10h20v10l-20 0z');
 assert.equal(g.areaDrawingUnits2,200);
 assert.equal(parseSimplePathData('M0 0 C1 2 3 4 5 6').supported,false);
});
test('requires two distinct anchors and an explicit user dimension for scale',()=>{
 assert.throws(()=>calibrateSvgScale({anchorA:{x:0,y:0},anchorB:{x:0,y:0},knownDistanceMm:5000}),/distinct/);
 const c=calibrateSvgScale({anchorA:{x:0,y:0},anchorB:{x:100,y:0},knownDistanceMm:5000});
 assert.equal(c.millimetresPerDrawingUnit,50);
 const m=applyScaleToGeometry(parseSimplePathData('M0 0L100 0L100 50L0 50Z'),c);
 assert.equal(m.lengthM,15);assert.equal(m.areaM2,1.25);
});
test('does not measure transformed SVG paths or claim they are engineering objects',()=>{
 const result=extractSimpleSvgPathCandidates('<svg><g transform="scale(2)"><path d="M0 0L10 0L10 10Z"/></g></svg>');
 assert.equal(result.status,'withheld_due_to_svg_transforms');
 assert.equal(result.candidates.length,0);
 const plain=extractSimpleSvgPathCandidates('<svg><path d="M0 0L10 0L10 10Z"/></svg>');
 assert.equal(plain.candidates[0].classification,'unclassified');
 assert.equal(plain.candidates[0].measurementEligible,false);
});
