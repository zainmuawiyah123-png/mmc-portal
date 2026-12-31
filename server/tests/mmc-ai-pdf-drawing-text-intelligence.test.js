'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {analyzePdfDrawingText}=require('../src/lib/mmc-ai/pdf-drawing-text-intelligence');

test('extracts drawing text clues without turning them into quantities',()=>{
 const result=analyzePdfDrawingText({
  engine:'test-text-layer',pageCount:1,characterCount:180,ocrPerformed:false,
  text:'STRUCTURAL FOUNDATION PLAN\nDRAWING NO: S-101\nREV: B\nSCALE: 1:100\nFOOTING F1 2000 mm x 2000 mm x 500 mm\nSECTION A-A'
 },{documentId:'doc-test',sheetOrPage:'S-101'});
 assert.ok(result.metadata.textualSheetNumberCandidates.includes('S-101'));
 assert.ok(result.metadata.textualRevisionCandidates.includes('B'));
 assert.ok(result.metadata.textualScaleCandidates.includes('1:100'));
 assert.ok(result.metadata.explicitDimensionCallouts.length>0);
 assert.ok(result.unresolved.some(x=>x.includes('No engineering element classification')));
 assert.equal(result.quantities,undefined);
});

test('does not invent scale or quantities when the drawing has no explicit scale',()=>{
 const result=analyzePdfDrawingText({engine:'test',pageCount:1,characterCount:45,text:'GROUND FLOOR PLAN\nFOUNDATION LAYOUT'}, {});
 assert.deepEqual(result.metadata.textualScaleCandidates,[]);
 assert.ok(['text_clues_found','insufficient_text_clues'].includes(result.status));
 assert.ok(result.unresolved.some(x=>x.includes('No engineering element classification')));
});

test('uses native PDF word boxes to locate dimension and element-label candidates without measuring geometry',()=>{
 const result=analyzePdfDrawingText({
  engine:'poppler-test',pageCount:1,characterCount:50,
  text:'FOUNDATION PLAN',
  nativeSpatialWords:[
   {text:'F1',box:{xMin:100,yMin:100,xMax:115,yMax:112}},
   {text:'2000',box:{xMin:120,yMin:100,xMax:145,yMax:112}},
   {text:'mm',box:{xMin:147,yMin:100,xMax:160,yMax:112}},
   {text:'x',box:{xMin:162,yMin:100,xMax:168,yMax:112}},
   {text:'2000',box:{xMin:170,yMin:100,xMax:195,yMax:112}},
   {text:'mm',box:{xMin:197,yMin:100,xMax:210,yMax:112}}
  ],nativeSpatialPageNumber:1,nativeSpatialPageWidth:1000,nativeSpatialPageHeight:700
 },{documentId:'doc-spatial'});
 assert.ok(result.metadata.nativeSpatialDimensionCandidates.length>=1);
 assert.ok(result.metadata.nativeSpatialElementCandidates.some(item=>item.elementTagCandidate==='F1'));
 assert.equal(result.metadata.nativeSpatialElementCandidates[0].measurementEligible,false);
 assert.ok(result.unresolved.some(item=>item.includes('Scale candidates are not applied')));
});
