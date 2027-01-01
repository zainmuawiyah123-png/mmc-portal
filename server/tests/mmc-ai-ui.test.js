'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

// Test the exact MMC AI page served by Docker's WEB_ROOT in production.
const webRoot=path.join(__dirname,'../../webpages/technical-proposal-kit_v5');
const html=fs.readFileSync(path.join(webRoot,'mmc-ai/index.html'),'utf8');
const bimStudio=fs.readFileSync(path.join(webRoot,'mmc-ai/bim-studio.html'),'utf8');
const homeAr=fs.readFileSync(path.join(webRoot,'index-ar.html'),'utf8');
const homeEn=fs.readFileSync(path.join(webRoot,'index.html'),'utf8');

test('MMC AI entry serves the local branch workspace instead of redirecting to staging',()=>{
 const index=fs.readFileSync(path.join(__dirname,'../src/index.js'),'utf8');
 assert.match(index,/app\.get\(\['\/mmc-ai', '\/mmc-ai\/', '\/mmc-ai\/index\.html'\], \(req, res, next\) =>/);
 assert.match(index,/sendFromWeb\('mmc-ai\/index\.html', res, next\)/);
 assert.doesNotMatch(index,/res\.redirect\(302, 'https:\/\/mmc-ai-staging\.onrender\.com\/mmc-ai\/index\.html/);
});

test('MMC AI is linked from both production-language home screens',()=>{
  assert.match(homeAr, /href="\/?mmc-ai\/index\.html"/);
  assert.match(homeEn, /href="\/?mmc-ai\/index\.html"/);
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
 assert.match(html,/bimIfcElementProperties/);
 assert.match(html,/materialFromPoint/);
 assert.match(html,/positionAndNormalFromPoint/);
 assert.match(html,/inspect\?elementId=/);
 assert.match(html,/MMC_IFC_EXPRESS_ID_/);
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

test('PDF vector evidence endpoint is mounted, project-scoped and integrity-checked',()=>{
 const routes=fs.readFileSync(path.join(__dirname,'../src/routes/mmc-ai-documents.js'),'utf8');
 const index=fs.readFileSync(path.join(__dirname,'../src/index.js'),'utf8');
 const extractor=fs.readFileSync(path.join(__dirname,'../src/lib/mmc-ai/pdf-vector-evidence.js'),'utf8');
 const dockerfile=fs.readFileSync(path.join(__dirname,'../../Dockerfile'),'utf8');
 assert.match(index,/app\.use\('\/api\/mmc-ai',\s*mmcAiDocumentRoutes\)/);
 assert.match(routes,/\/projects\/:projectId\/documents\/:documentId\/extract\/vector/);
 assert.match(routes,/timingSafeEqual/);
 assert.match(routes,/pdf_vector_evidence_extracted/);
 assert.match(extractor,/pdftocairo/);
 assert.match(dockerfile,/poppler-utils/);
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

test('MMC AI pricing shows the agreed public, Standard and Professional tiers without pretending checkout is active',()=>{
 assert.match(html,/id="openPlans"/);
 assert.match(html,/id="plansDialog"/);
 assert.match(html,/id="languageToggle"/);
 assert.match(html,/Free Plan/);
 assert.match(html,/PUBLIC VIEW/);
 assert.match(html,/Standard Plan/);
 assert.match(html,/\$30/);
 assert.match(html,/excludes drawing reading, quantity takeoff and BIM/i);
 assert.match(html,/Professional Plan/);
 assert.match(html,/\$50/);
 assert.match(html,/DXF \/ PDF quantity takeoff/);
 assert.match(html,/id="selectStandardPlan" disabled/);
 assert.match(html,/id="selectProPlan" disabled/);
 assert.match(html,/checkout and automatic account activation remain disabled/i);
 assert.doesNotMatch(html,/id="selectFreePlan"/);
});

test('MMC AI demo is a single verified account with DXF integrated in drawings',()=>{
 const index=fs.readFileSync(path.join(__dirname,'../src/index.js'),'utf8');
 const demo=fs.readFileSync(path.join(__dirname,'../src/routes/mmc-ai-demo.js'),'utf8');
 assert.match(index,/requireMmcAiAccess/);
 assert.match(index,/app\.use\('\/api\/mmc-ai', requireMmcAiApiAccess\)/);
 assert.match(index,/app\.get\(\['\/mmc-ai\/demo', '\/mmc-ai\/demo\/', '\/mmc-ai\/demo\.html'\], requireMmcAiAccess/);
 assert.doesNotMatch(index,/client-demo-preview|takeoff-workspace\.html/);
 assert.match(html,/href="\/portal\/pt-9f3c7a1e5b2d\/register\.html\?purpose=mmc_ai_demo"/);
 assert.equal((html.match(/purpose=mmc_ai_demo/g)||[]).length,1);
 assert.match(html,/id="mmcDxfLocked"/);
 assert.match(html,/Integrated in Engineering Drawings/);
 assert.match(html,/data-src="\/mmc-ai\/demo\//);
 assert.match(demo,/req\.user\.access_purpose!=='mmc_ai_demo'/);
 assert.match(demo,/router\.get\('\/status',A\.requireAuth/);
 assert.match(html,/fetch\('\/api\/mmc-ai-demo\/start',\{method:'POST'/);
 assert.doesNotMatch(html,/id="mmcDemoGate"/);
});

test('MMC AI paid tiers have isolated plan keys, PayPal audience and entitlement checks',()=>{
 const config=fs.readFileSync(path.join(__dirname,'../src/config.js'),'utf8');
 const migrate=fs.readFileSync(path.join(__dirname,'../src/migrate.js'),'utf8');
 const paypal=fs.readFileSync(path.join(__dirname,'../src/routes/paypal-billing.js'),'utf8');
 const index=fs.readFileSync(path.join(__dirname,'../src/index.js'),'utf8');
 const demo=fs.readFileSync(path.join(__dirname,'../src/routes/mmc-ai-demo.js'),'utf8');
 assert.match(config,/PAYPAL_PLAN_MMC_AI_STANDARD/);
 assert.match(config,/PAYPAL_PLAN_MMC_AI_PROFESSIONAL/);
 assert.match(migrate,/\['mmc_ai_standard'.*30/);
 assert.match(migrate,/\['mmc_ai_professional'.*50/);
 assert.match(migrate,/audience='mmc_ai'/);
 assert.match(paypal,/mmc_ai_standard: \{ audience: 'mmc_ai'/);
 assert.match(paypal,/mmc_ai_professional: \{ audience: 'mmc_ai'/);
 assert.match(paypal,/router\.get\('\/mmc-ai-plans'/);
 assert.match(paypal,/\['contractor','consultant','mmc_ai'\]/);
 assert.match(index,/hasActivePaidSubscription\(req\.user\.id,'mmc_ai'\)/);
 assert.match(demo,/hasActivePaidSubscription\(req\.user\.id,'mmc_ai'\)/);
});

test('MMC AI subscription status exposes independent configured tiers and Professional-only tools are guarded',()=>{
 const config=fs.readFileSync(path.join(__dirname,'../src/config.js'),'utf8');
 const paypal=fs.readFileSync(path.join(__dirname,'../src/routes/paypal-billing.js'),'utf8');
 const index=fs.readFileSync(path.join(__dirname,'../src/index.js'),'utf8');
 assert.match(config,/PAYPAL_PLAN_MMC_AI_STANDARD', ''/);
 assert.equal((paypal.match(/router\.get\('\/mmc-ai-plans'/g)||[]).length,1);
 assert.match(paypal,/activePlan/);
 assert.match(index,/function requireMmcAiProfessional/);
 assert.match(index,/MMC_AI_PROFESSIONAL_REQUIRED/);
 assert.match(index,/projects\/:projectId\/bim/);
 assert.match(index,/mmc_ai_professional/);
});

test('MMC AI production landing has no preview badge and keeps the demo, sign-in and DXF entry points',()=>{
 assert.doesNotMatch(html,/Preview Environment|بيئة معاينة/);
 assert.match(html,/purpose=mmc_ai_demo/);
 assert.match(html,/حساب الدخول \/ Sign in/);
 assert.match(html,/id="mmcDxfOpen"/);
 assert.match(html,/DXF Drawing Reader &amp; Quantity Takeoff/);
});


test('IFC BIM workspace exposes geometry preview, selectable IFC element properties, geometry quantities and cross-model clash actions',()=>{
 assert.match(html,/View IFC 3D/);
 assert.match(html,/IFC 3D model loaded/);
 assert.match(html,/IFC 3D model is still loading/);
 assert.match(html,/IFC 3D preview could not be loaded/);
 assert.ok(html.indexOf("viewer.setAttribute('src','/api/mmc-ai/projects/'+encodeURIComponent(id)+'/bim/models/'+encodeURIComponent(m.id)+'/ifc-preview');try{const rr=await fetch")<html.indexOf("Could not load IFC element properties."),'IFC geometry must begin loading before the full element inventory request finishes');
 assert.match(html,/delete viewer\.dataset\.ifcModelId/);
 assert.match(html,/Calculate IFC Quantities/);
 assert.match(html,/Detect Clashes/);
 assert.match(html,/Compare with IFC/);
 assert.match(html,/bimIfcAnalysis/);
 assert.match(html,/\/quantities/);
 assert.match(html,/\/clashes\//);
});

test('IFC analysis routes enforce project membership and active MMC AI entitlement',()=>{
 const routes=fs.readFileSync(path.join(__dirname,'../src/routes/mmc-ai-bim-models.js'),'utf8');
 assert.match(routes,/function requireBimOperations\(user\)/);
 assert.match(routes,/p\.key='mmc_ai_professional'/);
 const quantities=routes.slice(routes.indexOf("'/projects/:projectId/bim/models/:modelId/quantities'"),routes.indexOf("'/projects/:projectId/bim/models/:modelId/clashes/:otherModelId'"));
 const clashes=routes.slice(routes.indexOf("'/projects/:projectId/bim/models/:modelId/clashes/:otherModelId'"),routes.indexOf("'/projects/:projectId/bim/models/:modelId/download'"));
 assert.match(quantities,/requireBimOperations\(req\.user\)/);
 assert.match(quantities,/member\(req\.params\.projectId,req\.user\)/);
 assert.match(clashes,/requireBimOperations\(req\.user\)/);
 assert.match(clashes,/member\(req\.params\.projectId,req\.user\)/);
 assert.match(clashes,/a\.id===b\.id/);
});


test('IFC geometry preview and analysis are protected as Professional-only compute operations',()=>{
 const routes=fs.readFileSync(path.join(__dirname,'../src/routes/mmc-ai-bim-models.js'),'utf8');
 const preview=routes.slice(routes.indexOf("'/projects/:projectId/bim/models/:modelId/ifc-preview'"),routes.indexOf("'/projects/:projectId/bim/models/:modelId/quantities'"));
 assert.match(preview,/requireBimOperations\(req\.user\)/);
 assert.match(routes,/p\.key='mmc_ai_professional'/);
 assert.match(routes,/ifc-quantity-units/);
 const unitHelper=fs.readFileSync(path.join(__dirname,'../src/lib/mmc-ai/ifc-quantity-units.js'),'utf8');
 assert.match(unitHelper,/geometryCoordinateUnit/);
 assert.match(unitHelper,/sourceIfcLengthUnit/);
 assert.match(unitHelper,/conversionStatus/);
});

test('IFC quantities keep element identity and IFC-reported QTO separate from calculated mesh geometry',()=>{
 const routes=fs.readFileSync(path.join(__dirname,'../src/routes/mmc-ai-bim-models.js'),'utf8');
 const index=fs.readFileSync(path.join(__dirname,'../src/lib/mmc-ai/ifc-element-index.js'),'utf8');
 assert.match(routes,/includeAllElements:true/);
 assert.match(routes,/ifc-quantity-linker/);
 assert.match(routes,/linkIfcQuantitiesToGeometry/);
 assert.match(routes,/linkageSummary:linked\.summary/);
 assert.match(routes,/ifcReported:inspection\.reportedQuantities/);
 assert.match(routes,/approvedBoqModified:false/);
 assert.match(index,/options\.includeAllElements\?elements/);
 const linker=fs.readFileSync(path.join(__dirname,'../src/lib/mmc-ai/ifc-quantity-linker.js'),'utf8');
 assert.match(linker,/Duplicate IFC GlobalId/);
 assert.ok(linker.includes('reportedAndCalculatedKeptSeparate: true'));
 assert.match(linker,/semanticTakeoffStatus\s*:\s*openingAdjustedTakeoff\?\.status\s*\|\|\s*['"]generic_geometry_only_requires_discipline_rule['"]/);
  assert.match(linker,/deriveConservativeSemanticTakeoff/);
  assert.match(linker,/CONCRETE-SLAB-GROSS-DIMENSIONS/);
});

test('IFC clash UI displays metric clearance and inspectable spatial evidence',()=>{
 assert.match(html,/Show spatial evidence \(coordinates \/ triangle pair\)/);
 assert.match(html,/clearanceEvidence\.distance\*mapUnitToMetres/);
 assert.match(html,/areaSquareMetres/);
 assert.match(html,/coordinateUnit='projected map units'/);
 assert.match(html,/mapUnitToMetres=Number\(dd\.summary\.clearance/);
});


test('IFC element selection fetches the selected server record and renders its full property sets safely',()=>{
 const pick=html.indexOf("viewer.addEventListener('click',async event=>");
 assert.ok(pick>=0,'viewer must register an asynchronous element-pick handler');
 const handler=html.slice(pick,html.indexOf("viewer.setAttribute('src'",pick));
 assert.match(handler,/materialFromPoint\(event\.clientX,event\.clientY\)/);
 assert.match(handler,/MMC_IFC_EXPRESS_ID_/);
 assert.match(handler,/\/inspect\?elementId=/);
 assert.match(handler,/credentials:'same-origin'/);
 assert.match(handler,/cache:'no-store'/);
 assert.match(handler,/generation!==viewer\.dataset\.mmcModelGeneration/);
 assert.match(handler,/request!==viewer\.dataset\.mmcPickRequest/);
 assert.match(handler,/positionAndNormalFromPoint/);
 assert.match(handler,/row\.propertySets\|\|\[\]/);
 assert.match(handler,/set\.properties\|\|\[\]/);
 assert.match(handler,/details\.append\(title,value\)/);
});


test('DXF layer inventory includes declared layers and editable display names without losing originals',()=>{
 const dxf=fs.readFileSync(path.join(__dirname,'../src/lib/mmc-ai/dxf-takeoff.js'),'utf8');
 assert.ok(dxf.includes('function readLayerTable(pairs)'));
 assert.ok(dxf.includes('layers: Array.from(layerInventory.values())'));
 assert.ok(bimStudio.includes('S.layerInventory = t.layers || []'));
 assert.ok(bimStudio.includes('for (const layer of S.layerInventory || [])'));
 assert.ok(bimStudio.includes('موجودة — لا توجد كميات مقاسة'));
 assert.ok(bimStudio.includes('data-layer-name='));
 assert.ok(bimStudio.includes('function onLayerNameChange(ev)'));
 assert.ok(bimStudio.includes('S.layerNames[name] || name'));
 assert.ok(bimStudio.includes('const rows = layerStats();'));
});

test('PDF vector reader resolves CAD optional-content layer names from the document proxy',()=>{
 const start=bimStudio.indexOf('async function extractPagePaths(page, pdfjsLib, opts, ocConfig = null)');
 const end=bimStudio.indexOf('async function readPdfDrawing(data, options = {})');
 assert.ok(start>=0&&end>start,'PDF vector path extractor must accept the document OCG config');
 const extractor=bimStudio.slice(start,end);
 const reader=bimStudio.slice(end,bimStudio.indexOf('return { readPdfDrawing',end)>0?bimStudio.indexOf('return { readPdfDrawing',end):end+30000);
 assert.match(extractor,/ocConfig\.getGroup\(id\)/);
 assert.match(extractor,/OPS\.beginMarkedContentProps/);
 assert.match(extractor,/args\[0\]\s*===\s*'OC'/);
 assert.match(reader,/doc\.getOptionalContentConfig\(\)/);
 assert.match(reader,/extractPagePaths\(page, pdfjsLib, \{ maxPaths \}, documentOcConfig\)/);
 assert.doesNotMatch(extractor,/page\.pdfDocument/);
});
