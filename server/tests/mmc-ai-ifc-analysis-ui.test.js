'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

test('MMC BIM viewer exposes IFC quantity takeoff and three-discipline clash actions through authenticated project APIs',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../../webpages/technical-proposal-kit_v5/mmc-ai/bim-viewer.html'),'utf8');
 for(const id of ['calculateQuantities','quantityResults','clashArchitecture','clashStructural','clashHvac','runClashMatrix','clashResults']) assert.match(html,new RegExp('id="'+id+'"'),'missing viewer control '+id);
 assert.match(html,/\/quantities/);
 assert.match(html,/\/clash-matrix\?modelIds=/);
 assert.match(html,/geometryCalculated/);
 assert.match(html,/ifcReported/);
 assert.match(html,/coordinateRegistration/);
 assert.match(html,/limited/);
 assert.match(html,/new Set\(selected\)\.size!==3/);
});
