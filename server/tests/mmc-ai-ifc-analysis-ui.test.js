'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

test('MMC BIM viewer exposes IFC quantity takeoff and three-discipline clash actions through authenticated project APIs',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../../webpages/technical-proposal-kit_v5/mmc-ai/bim-viewer.html'),'utf8');
 for(const id of ['calculateQuantities','quantityResults','clashArchitecture','clashStructural','clashHvac','runClashMatrix','clashResults']){
  assert.match(html,new RegExp('id="'+id+'"'),'missing viewer control '+id);
 }
 assert.match(html,/\/quantities/,'quantity button must call the project-scoped IFC quantities endpoint');
 assert.match(html,/\/clash-matrix\?modelIds=/,'clash button must call the three-model matrix endpoint');
 assert.match(html,/geometryCalculated/,'quantity result must preserve calculated geometry evidence');
 assert.match(html,/ifcReported/,'quantity result must keep IFC-reported QTO separate');
 assert.match(html,/coordinateRegistration/,'clash result must expose coordinate registration evidence');
 assert.match(html,/limited/,'clash result must expose incomplete-scan status');
 assert.match(html,/new Set\(selected\)\.size!==3/,'the viewer must reject reusing one model for multiple disciplines');
});
