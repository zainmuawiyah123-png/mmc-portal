'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

// Test the exact MMC AI page served by Docker's WEB_ROOT in production.
const webRoot=path.join(__dirname,'../../webpages/technical-proposal-kit_v5');
const html=fs.readFileSync(path.join(webRoot,'mmc-ai/index.html'),'utf8');
const homeAr=fs.readFileSync(path.join(webRoot,'index-ar.html'),'utf8');
const homeEn=fs.readFileSync(path.join(webRoot,'index.html'),'utf8');

test('MMC AI is linked from both production-language home screens',()=>{
 assert.match(homeAr,/href="mmc-ai\/index\.html"/);
 assert.match(homeAr,/بوابة الذكاء الهندسي وإدارة المشاريع/);
 assert.match(homeEn,/href="mmc-ai\/index\.html"/);
 assert.match(homeEn,/MMC AI — Construction Intelligence/);
});

test('MMC AI page exposes Arabic and English language switching',()=>{
 assert.match(html,/<html lang="en" dir="ltr">/);
 assert.match(html,/id="languageToggle"/);
 assert.match(html,/mmc-ai-language-switch/);
 assert.match(html,/'Welcome to MMC AI':'مرحباً بك في MMC AI'/);
});

test('project documents upload to the selected project through the authenticated API',()=>{
 assert.match(html,/id="drawingFile"/);
 assert.match(html,/loadProjectDocuments/);
 assert.match(html,/\/documents/);
 assert.match(html,/credentials:'same-origin'/);
});

test('site photo upload captures caption and construction date',()=>{
 assert.match(html,/id="projectPhotoFile"/);
 assert.match(html,/id="projectPhotoCaption"/);
 assert.match(html,/id="projectPhotoDate"/);
 assert.match(html,/fd\.append\('caption'/);
 assert.match(html,/fd\.append\('capturedAt'/);
});

test('project gallery supports project-scoped images and cover selection',()=>{
 assert.match(html,/projectGalleryItems/);
 assert.match(html,/\/images\//);
 assert.match(html,/\/cover/);
});

test('executive dashboard connects project risks and claims workspaces',()=>{
 assert.match(html,/id="executiveDashboard"/);
 assert.match(html,/loadExecutiveDashboard/);
 assert.match(html,/id="riskPanel"/);
 assert.match(html,/\/risks/);
 assert.match(html,/id="claimsPanel"/);
 assert.match(html,/\/contract-events/);
});

test('BIM workspace supports issues, IFC and GLB uploads, inspection and preview',()=>{
 assert.match(html,/id="bimPanel"/);
 assert.match(html,/\/bim\/issues/);
 assert.match(html,/id="bimModelFile"/);
 assert.match(html,/id="bimModelUpload"/);
 assert.match(html,/\/bim\/models/);
 assert.match(html,/\/inspect/);
 assert.match(html,/<model-viewer id="bimModelCanvas"/);
 assert.match(html,/download\?inline=1/);
 assert.match(html,/id="bimViewerClose"/);
});

test('project schedule updates progress and refreshes executive indicators',()=>{
 assert.match(html,/percentComplete:value,status:status\.value/);
 assert.match(html,/loadExecutiveDashboard\(id\)/);
});

test('contract events capture the event date and refresh project claims',()=>{
 assert.match(html,/id="claimEventDate"/);
 assert.match(html,/eventDate:document\.getElementById\('claimEventDate'\)\.value/);
 assert.match(html,/loadProjectClaims\(id\)/);
});

test('project assistant renders answers with their source records',()=>{
 assert.match(html,/id="assistantResponse"/);
 assert.match(html,/\/assistant/);
 assert.match(html,/Answer sources:/);
});

test('PDF preflight and preliminary text extraction are separate actions',()=>{
 assert.match(html,/preflight\/pdf/);
 assert.match(html,/extract\/text/);
 assert.match(html,/PDF Preflight/);
 assert.match(html,/Extract Text/);
 assert.match(html,/Drawing indicators:/);
 assert.match(html,/Raw PDF coordinate range:/);
 assert.match(html,/This check validates file integrity only/);
});

test('PDF structural takeoff is a separately labeled pilot and exposes source calculations and engineering review',()=>{
 assert.match(html,/PDF Concrete \+ Rebar Takeoff \(Pilot\)/);
 assert.match(html,/\/takeoff\/pdf/);
 assert.match(html,/Preliminary PDF Takeoff — Pending Engineering Review/);
 assert.match(html,/Calculation \/ source/);
 assert.match(html,/Add to BOQ/);
});

test('complete project data register supports search, audit sections and JSON export',()=>{
 assert.match(html,/id="allProjectDataPanel"/);
 assert.match(html,/id="allProjectDataSearch"/);
 assert.match(html,/id="allProjectDataSections"/);
 assert.match(html,/id="exportAllProjectData"/);
 assert.match(html,/mmc-ai-project-data\.json/);
 assert.match(html,/auditLog:'Audit Log'/);
 assert.match(html,/document\.createElement\('details'\)/);
 assert.match(html,/document\.createElement\('pre'\)/);
});

test('MMC AI plans expose view-only Free, $30 Standard and $50 Professional tiers',()=>{
 assert.match(html,/id="openPlans"/);
 assert.match(html,/id="plansDialog"/);
 assert.match(html,/id="languageToggle"/);
 assert.match(html,/FREE · VIEW ONLY/);
 assert.match(html,/Standard/);
 assert.match(html,/Professional/);
 assert.match(html,/\$30/);
 assert.match(html,/\$50/);
 assert.match(html,/data-ai-plan="mmc_ai_standard"/);
 assert.match(html,/data-ai-plan="mmc_ai_professional"/);
 assert.match(html,/MMC AI SUBSCRIPTIONS/);
 assert.match(html,/\/api\/billing\/invoices/);
 assert.match(html,/mmcAiReceiptForm/);
 assert.match(html,/No subscription is activated by uploading a receipt/);
});
test('MMC AI registration requires official email and shared OTP verification',()=>{
 const registration=fs.readFileSync(path.join(webRoot,'mmc-ai/register.html'),'utf8');
 assert.match(registration,/\/api\/mmc-ai\/access\/register/);
 assert.match(registration,/\/api\/auth\/verify-email/);
 assert.match(registration,/official company email/i);
 assert.match(registration,/account remains view-only until MMC administration approves it/i);
});

test('DXF discipline proposals are shown with source evidence and gated BOQ transfer',()=>{
 assert.match(html,/Discipline quantities · Engineer review/);
 assert.match(html,/Layers:/);
 assert.match(html,/Missing information:/);
 assert.match(html,/category\.formula/);
 assert.match(html,/Approve the takeoff run before creating BOQ items/);
 assert.match(html,/\/boq\/from-takeoff/);
 assert.match(html,/Unit rate is still missing/);
});
test('BOQ item details expose takeoff provenance and calculation assumptions',()=>{
 assert.match(html,/item\.source_takeoff_run_id/);
 assert.match(html,/item\.sourceDetail\?\.formula/);
 assert.match(html,/item\.sourceDetail\?\.assumptions/);
});

test('server only transfers complete proposals from reviewer-approved runs and preserves provenance',()=>{
 const boqRoute=fs.readFileSync(path.join(__dirname,'../src/routes/mmc-ai-boq.js'),'utf8');
 const migration=fs.readFileSync(path.join(__dirname,'../src/migrate.js'),'utf8');
 assert.match(boqRoute,/run\.status!=='approved'/);
 assert.match(boqRoute,/categoryResult\.status!=='proposed'/);
 assert.match(boqRoute,/source_takeoff_run_id,source_proposal_key,source_detail_json/);
 assert.match(boqRoute,/boq_item_created_from_takeoff/);
 assert.match(migration,/idx_ai_boq_takeoff_proposal/);
 assert.match(migration,/source_takeoff_run_id TEXT REFERENCES ai_takeoff_runs/);
});

test('DXF takeoff route persists discipline proposals and CAD source details in the reviewable run',()=>{
 const route=fs.readFileSync(path.join(__dirname,'../src/routes/mmc-ai-takeoff.js'),'utf8');
 assert.match(route,/proposeDisciplineQuantities\(classifiedRows/);
 assert.match(route,/summary:enrichedSummary/);
 assert.match(route,/JSON\.stringify\(row\)/);
 assert.match(route,/status:'needs_review'/);
 assert.match(route,/disciplineSummary,quantityProposals/);
});
test('DXF reviewer approval unlocks proposal transfer controls in the UI',()=>{
 const dxfHandler=html.slice(html.indexOf("if(d.file_ext==='.dxf')"),html.indexOf("row.append(meta,actions)",html.indexOf("if(d.file_ext==='.dxf')")));
 assert.match(dxfHandler,/setProposalApproval\(choice\.status==='approved'\)/);
 assert.match(dxfHandler,/setProposalApproval\(enabled\)/);
 assert.match(dxfHandler,/button\.disabled=!enabled/);
});

test('DXF raw geometry rows cannot bypass discipline proposal review into BOQ',()=>{
 const start=html.indexOf("if(d.file_ext==='.dxf')");
 const end=html.indexOf("row.append(meta,actions)",start);
 const dxf=html.slice(start,end);
 assert.match(dxf,/Use discipline proposal below/);
 assert.doesNotMatch(dxf,/selectedTakeoffSourceId=item\.id/);
 assert.match(dxf,/textContent='Add to BOQ'/);
 assert.match(dxf,/add\.disabled=true/);
 assert.match(dxf,/button\.disabled=!enabled/);
});


test('Free view-only mode keeps the service catalogue visible and hides the operational workspace',()=>{
 const start=html.indexOf('<style id="mmc-ai-view-only-style">');
 const end=html.indexOf('</style>',start);
 const css=html.slice(start,end);
 assert.match(css,/body\.mmc-ai-view-only \.content>\s*\*:not\(#plans\):not\(\.view-only-notice\):not\(\.activity-illustrations\):not\(\.construction-visual\):not\(\.footer\)/);
 assert.ok(css.includes('body.mmc-ai-view-only #plans{display:block!important;margin-top:20px}'));
 const mode=html.slice(html.indexOf('<script id="mmc-ai-view-only-mode">'),html.indexOf('</script>',html.indexOf('<script id="mmc-ai-view-only-mode">')));
 assert.match(mode,/d\.access\?\.tier==='free'/);
 assert.match(mode,/mmc-ai-view-only/);
 assert.match(html,/View service descriptions and demonstrations/);
 assert.match(html,/No project creation or workspace use/);
});
test('Standard plan access gate explicitly blocks drawing analysis, extraction, takeoff, CAD and BIM aliases',()=>{
 const gate=fs.readFileSync(path.join(__dirname,'../src/routes/mmc-ai-access.js'),'utf8');
 for(const token of ['takeoff','drawing','extract','preflight','ocr','ifc','dxf','cad','analy[sz]e']) assert.ok(gate.includes(token),token);
 assert.ok(gate.includes("user.plan_key === 'mmc_ai_standard'"));
});
