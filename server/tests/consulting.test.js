'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'mmc-consulting-test-'));
process.env.NODE_ENV='test';
process.env.MAIL_HOST='json'; // isolated in-memory mail transport for OTP tests
process.env.DB_PATH=path.join(TMP,'test.db');
process.env.UPLOAD_DIR=path.join(TMP,'uploads');
process.env.JWT_SECRET='consulting-test-secret-not-production';
process.env.BCRYPT_ROUNDS='4';
const {migrate}=require('../src/migrate');
const {runMigrations}=require('../src/migrations/runner');
const {createApp}=require('../src/index');
const {getDB,closeDB,uid}=require('../src/db');
const Auth=require('../src/lib/auth');
let server,base;const sessions={};
async function call(key,method,url,{body,headers}={}){
 const h=Object.assign({},headers||{});if(sessions[key])h.Cookie=sessions[key];
 let payload;if(body!==undefined){h['Content-Type']='application/json';payload=JSON.stringify(body);}
 const r=await fetch(base+url,{method,headers:h,body:payload,redirect:'manual'});
 const cookies=r.headers.getSetCookie?r.headers.getSetCookie():[];
 const jar=new Map((sessions[key]||'').split('; ').filter(Boolean).map(x=>[x.split('=')[0],x]));
 for(const c of cookies){const first=c.split(';')[0],name=first.split('=')[0];if(name==='tpkit_session'||name.startsWith('mmc_department_session_'))jar.set(name,first);}
 sessions[key]=[...jar.values()].join('; ');
 const type=r.headers.get('content-type')||'';return {status:r.status,data:type.includes('application/json')?await r.json():await r.text(),headers:r.headers};
}
async function grantConsultantDepartment(key,userId,department,role='department_admin'){return call(key,'POST','/api/erp-departments/memberships',{body:{audience:'consultant',department,userId,role}});}
async function callUpload(key,url,field,fileName,content,kind='technical'){
 const h={};if(sessions[key])h.Cookie=sessions[key];
 const form=new FormData();form.append('kind',kind);form.append('files',new Blob([content],{type:'application/pdf'}),fileName);
 const r=await fetch(base+url,{method:'POST',headers:h,body:form,redirect:'manual'});
 const type=r.headers.get('content-type')||'';return {status:r.status,data:type.includes('application/json')?await r.json():await r.text()};
}

const unique=()=>Math.random().toString(36).slice(2,10);
async function register(key,role){const email=key+'-'+unique()+'@example.test';const created=await call(key,'POST','/api/auth/register',{body:{name:'Consulting Test '+key,email,password:'Password123',company:'Test firm',role,country:'JO'}});if(created.status!==201)return created;const db=getDB();const user=db.prepare('SELECT id FROM users WHERE email=?').get(email);const now=Math.floor(Date.now()/1000);db.prepare('UPDATE email_verifications SET verified_at=? WHERE user_id=?').run(now,user.id);db.prepare("UPDATE users SET account_status='active' WHERE id=?").run(user.id);const login=await call(key,'POST','/api/auth/login',{body:{email,password:'Password123'}});return {status:created.status,data:{...created.data,user:login.data.user}};}
test.before(async()=>{const db=migrate(process.env.DB_PATH);runMigrations(db,{backupDir:null,log:()=>{}});const app=createApp();await new Promise(resolve=>{server=app.listen(0,'127.0.0.1',()=>{base='http://127.0.0.1:'+server.address().port;resolve();});});});
test.after(async()=>{await new Promise(resolve=>server.close(resolve));closeDB();fs.rmSync(TMP,{recursive:true,force:true});});
test('consulting migrations are additive and idempotent',()=>{const db=getDB();for(const t of ['consulting_firms','consulting_firm_members','consulting_firm_verification_events','consulting_documents'])assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t));migrate(process.env.DB_PATH).close();});
test('consultant registration receives free base without an automatic trial',async()=>{const r=await register('firmOwner','consultant');assert.equal(r.status,201);assert.equal(r.data.user.planKey,'free');const sub=getDB().prepare('SELECT source,plan_key FROM subscriptions WHERE user_id=?').get(r.data.user.id);assert.equal(sub.source,'system');assert.equal(sub.plan_key,'free');});
test('firm onboarding is isolated by legal identity and tenant',async()=>{const owner=await call('firmOwner','GET','/api/consulting/me');assert.equal(owner.status,200);assert.equal(owner.data.firm,null);const created=await call('firmOwner','POST','/api/consulting/firms',{body:{legalName:'Engineering Consultants LLC',country:'JO',registrationNumber:'REG-2026-001',contactEmail:'office@example.test',contactPhone:'+962790000001',specializations:['Infrastructure','Structural'],experienceSummary:'Infrastructure design and supervision'}});assert.equal(created.status,201,JSON.stringify(created.data));assert.equal(created.data.firm.verificationStatus,'pending');const own=await call('firmOwner','GET','/api/consulting/me');assert.equal(own.data.firm.legalName,'Engineering Consultants LLC');const other=await register('otherFirm','consultant');assert.equal(other.status,201);const duplicate=await call('otherFirm','POST','/api/consulting/firms',{body:{legalName:'Duplicate Firm',country:'JO',registrationNumber:'reg 2026-001',contactEmail:'other@example.test',contactPhone:'+962790000002'}});assert.equal(duplicate.status,409);const isolated=await call('otherFirm','GET','/api/consulting/me');assert.equal(isolated.data.firm,null);});
test('non-consultant users cannot create consulting firms',async()=>{const r=await register('contractorUser','contractor');assert.equal(r.status,201);const denied=await call('contractorUser','POST','/api/consulting/firms',{body:{legalName:'No Access Ltd',country:'JO',registrationNumber:'NA-100',contactEmail:'no@example.test',contactPhone:'+962790000003'}});assert.equal(denied.status,403);});
test('consulting public browse is open while the consultant workspace remains role-protected',async()=>{const anon=await call('anon','GET','/consulting/');assert.equal(anon.status,200);assert.match(anon.data,/publicLoad/);assert.match(anon.data,/api\/public\/consulting\/requests/);const denied=await call('contractorUser','GET','/consulting/');assert.equal(denied.status,200);assert.match(denied.data,/publicLoad|استعرض/);const allowed=await call('firmOwner','GET','/consulting/');assert.equal(allowed.status,200);assert.match(allowed.data,/بوابة المكاتب الاستشارية/);const evaluator=await call('firmOwner','GET','/api/committee/my-assignments');assert.equal(evaluator.status,200);});
test('consulting verification is admin-only and auditable',async()=>{const db=getDB(),adminId=uid('usr_'),hash=await Auth.hashPassword('AdminPassword123');db.prepare("INSERT INTO users (id,email,password_hash,name,role,country,plan_key) VALUES (?,?,?,?,?,?, 'free')").run(adminId,'consulting-admin@example.test',hash,'Consulting Admin','admin','JO');const login=await call('adminUser','POST','/api/auth/login',{body:{email:'consulting-admin@example.test',password:'AdminPassword123'}});assert.equal(login.status,200);const firm=db.prepare('SELECT id FROM consulting_firms LIMIT 1').get();const nonAdmin=await call('firmOwner','PATCH','/api/consulting/admin/firms/'+firm.id+'/verification',{body:{status:'verified'}});assert.equal(nonAdmin.status,403);const approved=await call('adminUser','PATCH','/api/consulting/admin/firms/'+firm.id+'/verification',{body:{status:'verified',note:'تمت مطابقة المستندات القانونية'}});assert.equal(approved.status,200);const own=await call('firmOwner','GET','/api/consulting/me');assert.equal(own.data.firm.verificationStatus,'verified');const events=db.prepare('SELECT action FROM consulting_firm_verification_events WHERE firm_id=? ORDER BY created_at,id').all(firm.id).map(x=>x.action);assert.ok(events.includes('submitted'));assert.ok(events.includes('verified'));});
test('consultant billing cannot fall through to contractor plans or invoices',async()=>{
 const plans=await call('firmOwner','GET','/api/billing/plans?audience=consultant');assert.equal(plans.status,200);assert.deepEqual(plans.data.plans.map(p=>p.key),['consultant_20']);assert.equal(plans.data.plans[0].priceMonth,20);
 const consultantDefaultPlans=await call('firmOwner','GET','/api/billing/plans');assert.deepEqual(consultantDefaultPlans.data.plans.map(p=>p.key),['consultant_20']);
 const publicContractorPlans=await call('anon','GET','/api/billing/plans');assert.ok(publicContractorPlans.data.plans.length>0);
 const trial=await call('firmOwner','POST','/api/billing/trial',{body:{planKey:'pro'}});assert.equal(trial.status,403);
 const wrongInvoice=await call('firmOwner','POST','/api/billing/invoices',{body:{planKey:'pro',audience:'contractor',billingCycle:'monthly',currency:'USD'}});assert.equal(wrongInvoice.status,403);
 const invoice=await call('firmOwner','POST','/api/billing/invoices',{body:{planKey:'consultant_20',audience:'consultant',billingCycle:'monthly',currency:'USD',paymentMethod:'cliq'}});assert.equal(invoice.status,201,JSON.stringify(invoice.data));assert.equal(invoice.data.invoice.audience,'consultant');assert.equal(invoice.data.invoice.paymentMethod,'cliq');
 const consultantInvoices=await call('firmOwner','GET','/api/billing/invoices?audience=consultant');assert.deepEqual(consultantInvoices.data.invoices.map(x=>x.id),[invoice.data.invoice.id]);
 const contractorInvoices=await call('firmOwner','GET','/api/billing/invoices');assert.equal(contractorInvoices.data.invoices.some(x=>x.id===invoice.data.invoice.id),false);
 const detail=await call('firmOwner','GET','/api/billing/invoices/'+invoice.data.invoice.id+'?audience=consultant');assert.equal(detail.status,200);assert.equal(detail.data.invoice.id,invoice.data.invoice.id);
 assert.equal(getDB().prepare('SELECT status FROM invoices WHERE id=?').get(invoice.data.invoice.id).status,'pending');
 const ownerId=getDB().prepare("SELECT id FROM users WHERE email LIKE 'firmOwner-%@example.test'").get().id;
 assert.equal(getDB().prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE user_id=? AND plan_key='consultant_20' AND status='active'").get(ownerId).n,0);
 const accountPlans=await call('firmOwner','GET','/api/plans');assert.equal(accountPlans.data.consultantBaseFree,true);assert.deepEqual(accountPlans.data.plans.map(x=>x.key),['free']);
 const contractorAccountPlans=await call('contractorUser','GET','/api/plans');assert.ok(contractorAccountPlans.data.plans.some(x=>x.key==='starter'));
 const manualPlan=await call('firmOwner','POST','/api/plan',{body:{planKey:'free'}});assert.equal(manualPlan.status,403);
 const upgradeInterest=await call('firmOwner','POST','/api/upgrade-interest',{body:{planKey:'pro'}});assert.equal(upgradeInterest.status,403);
 const evaluatorOnly=await register('evaluatorOnly','consultant');assert.equal(evaluatorOnly.status,201);
 const evaluatorMe=await call('evaluatorOnly','GET','/api/consulting/me');assert.equal(evaluatorMe.data.firm,null);
 const evaluatorPlans=await call('evaluatorOnly','GET','/api/plans');assert.ok(evaluatorPlans.data.plans.some(x=>x.key==='starter'));
 const evaluatorBilling=await call('evaluatorOnly','GET','/api/billing/plans');assert.ok(evaluatorBilling.data.plans.length>0);
 const evaluatorPayPal=await call('evaluatorOnly','POST','/api/billing/paypal/create-plan-subscription',{body:{planKey:'consultant_20'}});assert.equal(evaluatorPayPal.status,403);
});
test('consulting marketplace isolates requester, proposals, award and contract between firms',async()=>{
 const buyer=await register('requesterBuyer','buyer');assert.equal(buyer.status,201);const requesterPage=await call('requesterBuyer','GET','/consulting/requester/');assert.equal(requesterPage.status,200);const contractorPage=await call('contractorUser','GET','/consulting/requester/');assert.equal(contractorPage.status,403);
 const entity=await call('requesterBuyer','POST','/api/consulting/requester/entities',{body:{legalName:'Independent Project Owner LLC',country:'JO',registrationNumber:'BUYER-REG-2201',contactEmail:'owner@example.test',contactPhone:'+962790000101'}});
 assert.equal(entity.status,201,JSON.stringify(entity.data));const entityId=entity.data.requester.id;
 const pending=await call('adminUser','PATCH','/api/consulting/admin/requesters/'+entityId+'/verification',{body:{status:'verified',note:'تمت مطابقة رقم تسجيل الجهة في السجل الرسمي'}});
 assert.equal(pending.status,200);
 const unrelated=await call('requesterBuyer','POST','/api/consulting/requests',{body:{title:'General construction works',discipline:'Construction works',country:'JO',description:'This is a contractor construction package and not a consultancy service.',currency:'USD'}});assert.equal(unrelated.status,422);
 const req=await call('requesterBuyer','POST','/api/consulting/requests',{body:{title:'Structural and infrastructure design services',discipline:'Civil Engineering',country:'JO',location:'Amman',description:'Design review, structural calculations and infrastructure engineering supervision for a mixed-use development.',scope:['Structural design review','Infrastructure drawings','Site supervision'],currency:'USD',budgetMin:18000,budgetMax:30000,closingDate:'2099-01-01'}});
 assert.equal(req.status,201,JSON.stringify(req.data));const requestId=req.data.request.id;
 const briefDoc=await callUpload('requesterBuyer','/api/consulting/documents/request/'+requestId,'files','scope.pdf','consulting scope test pdf');assert.equal(briefDoc.status,201,JSON.stringify(briefDoc.data));

 const second=await register('secondConsultant','consultant');assert.equal(second.status,201);
 const secondFirm=await call('secondConsultant','POST','/api/consulting/firms',{body:{legalName:'Second Engineering Office',country:'SA',registrationNumber:'SA-REG-9022',contactEmail:'office2@example.test',contactPhone:'+966500000202',specializations:['Structural']}});assert.equal(secondFirm.status,201,JSON.stringify(secondFirm.data));
 const firmId=secondFirm.data.firm.id;
 const verifyFirm=await call('adminUser','PATCH','/api/consulting/admin/firms/'+firmId+'/verification',{body:{status:'verified',note:'تمت مطابقة رقم التسجيل في السجل التجاري'}});
 assert.equal(verifyFirm.status,200);
 await grantConsultantDepartment('firmOwner',getDB().prepare("SELECT id FROM users WHERE email LIKE 'firmOwner-%@example.test'").get().id,'tenders');
 const firmTenderSession=await call('firmOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'tenders'}});assert.equal(firmTenderSession.status,200);
 await grantConsultantDepartment('secondConsultant',second.data.user.id,'tenders');
 const secondTenderSession=await call('secondConsultant','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'tenders'}});assert.equal(secondTenderSession.status,200);
 const briefList=await call('firmOwner','GET','/api/consulting/documents/request/'+requestId);assert.equal(briefList.status,200);const forbiddenBriefUpload=await callUpload('firmOwner','/api/consulting/documents/request/'+requestId,'files','extra-scope.pdf','not allowed');assert.equal(forbiddenBriefUpload.status,403);assert.equal(briefList.data.documents.length,1);assert.equal(briefList.data.documents[0].kind,'technical');
 const briefDownload=await call('firmOwner','GET','/api/consulting/documents/'+briefList.data.documents[0].id+'/download');assert.equal(briefDownload.status,200);assert.equal(briefDownload.data,'consulting scope test pdf');
 const firmCannotUploadRequestDoc=await callUpload('firmOwner','/api/consulting/documents/request/'+requestId,'files','unauthorized.pdf','should not be accepted');assert.equal(firmCannotUploadRequestDoc.status,403);

 const feed=await call('firmOwner','GET','/api/consulting/requests/open');assert.equal(feed.status,200);assert.ok(feed.data.requests.some(x=>x.id===requestId));
 const proposalA=await call('firmOwner','POST','/api/consulting/requests/'+requestId+'/proposals',{body:{technicalSummary:'We propose a qualified civil engineering team with relevant infrastructure and building design experience.',methodology:'Review design criteria, perform calculations, issue coordinated drawings and supervise site implementation.',teamSummary:'Project director, structural engineer, infrastructure engineer and site inspector.',financialAmount:24000,currency:'USD',durationDays:120,validityUntil:'2099-02-01'}});
 assert.equal(proposalA.status,201,JSON.stringify(proposalA.data));
 const proposalDoc=await callUpload('firmOwner','/api/consulting/documents/proposal/'+proposalA.data.proposal.id,'files','methodology.pdf','confidential proposal file');assert.equal(proposalDoc.status,201,JSON.stringify(proposalDoc.data));
 const competitorDocs=await call('secondConsultant','GET','/api/consulting/documents/proposal/'+proposalA.data.proposal.id);assert.equal(competitorDocs.status,404);
 const requesterPreAward=await call('requesterBuyer','GET','/api/consulting/documents/proposal/'+proposalA.data.proposal.id);assert.equal(requesterPreAward.status,200);assert.equal(requesterPreAward.data.documents.length,1);const requesterCannotUploadCompetitorProposal=await callUpload('requesterBuyer','/api/consulting/documents/proposal/'+proposalA.data.proposal.id,'files','buyer-note.pdf','not allowed before award');assert.equal(requesterCannotUploadCompetitorProposal.status,403);

 const proposalB=await call('secondConsultant','POST','/api/consulting/requests/'+requestId+'/proposals',{body:{technicalSummary:'Our multidisciplinary office will deliver structural design review and infrastructure engineering services.',methodology:'Kickoff, design audit, technical submissions, coordination and supervision reporting.',teamSummary:'Technical manager, two design engineers and resident inspector.',financialAmount:22500,currency:'USD',durationDays:135}});
 assert.equal(proposalB.status,201,JSON.stringify(proposalB.data));
 const hiddenA=await call('firmOwner','GET','/api/consulting/requests/'+requestId+'/proposals');assert.equal(hiddenA.status,403);
 const mineA=await call('firmOwner','GET','/api/consulting/proposals/mine');assert.equal(mineA.status,200);assert.equal(mineA.data.proposals.length,1);assert.equal(mineA.data.proposals[0].id,proposalA.data.proposal.id);
 const mineB=await call('secondConsultant','GET','/api/consulting/proposals/mine');assert.equal(mineB.status,200);assert.equal(mineB.data.proposals.length,1);assert.equal(mineB.data.proposals[0].id,proposalB.data.proposal.id);
 const ownerView=await call('requesterBuyer','GET','/api/consulting/requests/'+requestId+'/proposals');assert.equal(ownerView.status,200);assert.equal(ownerView.data.proposals.length,2);
 const awarded=await call('requesterBuyer','POST','/api/consulting/requests/'+requestId+'/award',{body:{proposalId:proposalA.data.proposal.id,contractReference:'CONS-TEST-001'}});assert.equal(awarded.status,201,JSON.stringify(awarded.data));
 const selectedDocs=await call('requesterBuyer','GET','/api/consulting/documents/proposal/'+proposalA.data.proposal.id);assert.equal(selectedDocs.status,200);assert.equal(selectedDocs.data.documents.length,1);
 await grantConsultantDepartment('firmOwner',getDB().prepare("SELECT id FROM users WHERE email LIKE 'firmOwner-%@example.test'").get().id,'contracts');
 const firmContractSession=await call('firmOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'contracts'}});assert.equal(firmContractSession.status,200);await grantConsultantDepartment('secondConsultant',second.data.user.id,'contracts');const secondContractSession=await call('secondConsultant','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'contracts'}});assert.equal(secondContractSession.status,200);
 const contractDoc=await callUpload('requesterBuyer','/api/consulting/documents/contract/'+awarded.data.contract.id,'files','signed-contract.pdf','signed consulting contract');assert.equal(contractDoc.status,201,JSON.stringify(contractDoc.data));
 const contractDocFirm=await call('firmOwner','GET','/api/consulting/documents/contract/'+awarded.data.contract.id);assert.equal(contractDocFirm.status,200);assert.equal(contractDocFirm.data.documents.length,1);
 const closedRequestCompetitor=await call('secondConsultant','GET','/api/consulting/documents/request/'+requestId);assert.equal(closedRequestCompetitor.status,404);
 const selectedFirmRequestDocs=await call('firmOwner','GET','/api/consulting/documents/request/'+requestId);assert.equal(selectedFirmRequestDocs.status,200);assert.equal(selectedFirmRequestDocs.data.documents.length,1);
 const buyerCannotUploadAfterAward=await callUpload('requesterBuyer','/api/consulting/documents/request/'+requestId,'files','late-addendum.pdf','late addendum');assert.equal(buyerCannotUploadAfterAward.status,403);
 const contractA=await call('firmOwner','GET','/api/consulting/contracts');assert.equal(contractA.status,200);assert.equal(contractA.data.contracts.length,1);assert.equal(contractA.data.contracts[0].contract_reference,'CONS-TEST-001');
 const contractB=await call('secondConsultant','GET','/api/consulting/contracts');assert.equal(contractB.status,200);assert.equal(contractB.data.contracts.length,0);
 const contractBuyer=await call('requesterBuyer','GET','/api/consulting/contracts');assert.equal(contractBuyer.status,200);assert.equal(contractBuyer.data.contracts.length,1);const update=await call('firmOwner','POST','/api/consulting/contracts/'+awarded.data.contract.id+'/updates',{body:{type:'progress',progressPercent:35,note:'تم إنجاز مراجعة التصميم الأولية وإرسال الملاحظات الفنية.'}});assert.equal(update.status,201);const buyerUpdates=await call('requesterBuyer','GET','/api/consulting/contracts/'+awarded.data.contract.id+'/updates');assert.equal(buyerUpdates.status,200);assert.equal(buyerUpdates.data.updates.length,1);assert.equal(buyerUpdates.data.updates[0].progress_percent,35);const activate=await call('firmOwner','PATCH','/api/consulting/contracts/'+awarded.data.contract.id+'/status',{body:{status:'active',note:'بدأ المكتب تنفيذ نطاق الخدمة المتفق عليه.'}});assert.equal(activate.status,200);
    const designGrant=await grantConsultantDepartment('firmOwner',getDB().prepare("SELECT id FROM users WHERE email LIKE 'firmOwner-%@example.test'").get().id,'design');assert.equal(designGrant.status,201,JSON.stringify(designGrant.data));
  const designSession=await call('firmOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'design'}});assert.equal(designSession.status,200);
  const designOverview=await call('firmOwner','GET','/api/consulting/design/overview');assert.equal(designOverview.status,200);assert.ok(designOverview.data.contracts.some(x=>x.id===awarded.data.contract.id));
  const designItem=await call('firmOwner','POST','/api/consulting/design/deliverables',{body:{contractId:awarded.data.contract.id,title:'Structural design package',type:'drawing',description:'Issued structural drawings and coordinated design notes for review.',revision:'A',dueDate:'2099-02-01'}});assert.equal(designItem.status,201,JSON.stringify(designItem.data));
  const designList=await call('firmOwner','GET','/api/consulting/design/overview');assert.equal(designList.data.deliverables.length,1);
  const started=await call('firmOwner','PATCH','/api/consulting/design/deliverables/'+designItem.data.deliverable.id+'/status',{body:{status:'in_progress'}});assert.equal(started.status,200);
  const submittedDesign=await call('firmOwner','PATCH','/api/consulting/design/deliverables/'+designItem.data.deliverable.id+'/status',{body:{status:'submitted'}});assert.equal(submittedDesign.status,200);
  const approvedDesign=await call('firmOwner','PATCH','/api/consulting/design/deliverables/'+designItem.data.deliverable.id+'/status',{body:{status:'approved',note:'تمت مراجعة المخططات واعتمادها للاختبار.'}});assert.equal(approvedDesign.status,200);
  const peerDesignDenied=await call('officeTenderPeer','GET','/api/consulting/design/overview');assert.equal(peerDesignDenied.status,401);
  const invalidDesignTransition=await call('firmOwner','PATCH','/api/consulting/design/deliverables/'+designItem.data.deliverable.id+'/status',{body:{status:'planned'}});assert.equal(invalidDesignTransition.status,409);
  const hrGrant=await grantConsultantDepartment('firmOwner',getDB().prepare("SELECT id FROM users WHERE email LIKE 'firmOwner-%@example.test'").get().id,'hr');assert.equal(hrGrant.status,201,JSON.stringify(hrGrant.data));
  const hrSession=await call('firmOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'hr'}});assert.equal(hrSession.status,200);
  const hrOverview=await call('firmOwner','GET','/api/consulting/hr/overview');assert.equal(hrOverview.status,200);
  const hrEmployee=await call('firmOwner','POST','/api/consulting/hr/employees',{body:{userId:getDB().prepare("SELECT id FROM users WHERE email LIKE 'firmOwner-%@example.test'").get().id,employeeCode:'HR-OWNER-01',jobTitle:'Managing Consultant',specialty:'Civil Engineering',startDate:'2026-01-01',notes:'HR regression test employee'}});assert.equal(hrEmployee.status,201,JSON.stringify(hrEmployee.data));
  const hrLeave=await call('firmOwner','POST','/api/consulting/hr/leaves',{body:{type:'annual',startDate:'2099-03-01',endDate:'2099-03-05',reason:'Annual leave regression test request'}});assert.equal(hrLeave.status,201,JSON.stringify(hrLeave.data));
  const hrReview=await call('firmOwner','PATCH','/api/consulting/hr/leaves/'+hrLeave.data.leave.id+'/review',{body:{status:'approved',note:'Approved by HR administrator in regression test'}});assert.equal(hrReview.status,200,JSON.stringify(hrReview.data));
  const hrFinal=await call('firmOwner','GET','/api/consulting/hr/overview');assert.equal(hrFinal.data.employees.length,1);assert.equal(hrFinal.data.leaves[0].status,'approved');
  const peerHrDenied=await call('secondConsultant','GET','/api/consulting/hr/overview');assert.equal(peerHrDenied.status,401);


 await grantConsultantDepartment('firmOwner',getDB().prepare("SELECT id FROM users WHERE email LIKE 'firmOwner-%@example.test'").get().id,'finance');
 const financeSession=await call('firmOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'finance'}});assert.equal(financeSession.status,200,JSON.stringify(financeSession.data));
 const financeOverview=await call('firmOwner','GET','/api/consulting/finance/overview');assert.equal(financeOverview.status,200);assert.equal(financeOverview.data.contracts.length,1);
 const order=await call('firmOwner','POST','/api/consulting/finance/orders',{body:{contractId:awarded.data.contract.id,orderNumber:'SO-CONS-001',description:'Initial consulting service order',currency:'USD',amount:10000}});assert.equal(order.status,201,JSON.stringify(order.data));
 const orderApproved=await call('firmOwner','PATCH','/api/consulting/finance/orders/'+order.data.id+'/status',{body:{status:'approved'}});assert.equal(orderApproved.status,200);
 const overOrder=await call('firmOwner','POST','/api/consulting/finance/orders',{body:{contractId:awarded.data.contract.id,orderNumber:'SO-CONS-OVER',description:'Must exceed contract cap',currency:'USD',amount:15000}});assert.equal(overOrder.status,409);
 const invoice=await call('firmOwner','POST','/api/consulting/finance/invoices',{body:{contractId:awarded.data.contract.id,orderId:order.data.id,invoiceNumber:'INV-CONS-001',invoiceDate:'2026-12-21',dueDate:'2027-01-20',currency:'USD',amount:8000,notes:'First progress invoice'}});assert.equal(invoice.status,201,JSON.stringify(invoice.data));
 const invoiceApproved=await call('firmOwner','PATCH','/api/consulting/finance/invoices/'+invoice.data.id+'/review',{body:{status:'approved',note:'Reviewed'}});assert.equal(invoiceApproved.status,200);
 const partialPayment=await call('firmOwner','POST','/api/consulting/finance/payments',{body:{invoiceId:invoice.data.id,paymentReference:'PAY-CONS-001',paymentDate:'2026-12-21',currency:'USD',amount:3000,method:'bank_transfer'}});assert.equal(partialPayment.status,201,JSON.stringify(partialPayment.data));
 const excessPayment=await call('firmOwner','POST','/api/consulting/finance/payments',{body:{invoiceId:invoice.data.id,paymentReference:'PAY-CONS-OVER',paymentDate:'2026-12-21',currency:'USD',amount:6000,method:'bank_transfer'}});assert.equal(excessPayment.status,409);
 const finalPayment=await call('firmOwner','POST','/api/consulting/finance/payments',{body:{invoiceId:invoice.data.id,paymentReference:'PAY-CONS-002',paymentDate:'2026-12-22',currency:'USD',amount:5000,method:'bank_transfer'}});assert.equal(finalPayment.status,201);
 const financeFinal=await call('firmOwner','GET','/api/consulting/finance/overview');assert.equal(financeFinal.status,200);const finalInvoice=financeFinal.data.invoices.find(x=>x.id===invoice.data.id);assert.equal(finalInvoice.status,'paid');assert.equal(finalInvoice.paid_amount,8000);
 const ledger=await call('firmOwner','GET','/api/consulting/finance/ledger/overview');assert.equal(ledger.status,200);assert.equal(ledger.data.journals.length,3);
 const invoiceJournal=ledger.data.journals.find(x=>x.journal_number==='INV-INV-CONS-001');assert.ok(invoiceJournal);assert.equal(invoiceJournal.status,'posted');assert.equal(invoiceJournal.debit_total,8000);assert.equal(invoiceJournal.credit_total,8000);
 const paymentJournal1=ledger.data.journals.find(x=>x.journal_number==='PAY-PAY-CONS-001');assert.ok(paymentJournal1);assert.equal(paymentJournal1.debit_total,3000);assert.equal(paymentJournal1.credit_total,3000);
 const trial=await call('firmOwner','GET','/api/consulting/finance/ledger/trial-balance');assert.equal(trial.status,200);assert.equal(trial.data.totalsByCurrency.USD.debit,16000);assert.equal(trial.data.totalsByCurrency.USD.credit,16000);assert.equal(trial.data.balanced,true);
 const unbalanced=await call('firmOwner','POST','/api/consulting/finance/ledger/journals',{body:{journalNumber:'BAD-001',journalDate:'2026-12-21',description:'Unbalanced journal test',currency:'USD',lines:[{accountId:ledger.data.accounts[0].id,debit:100,credit:0},{accountId:ledger.data.accounts[1].id,debit:0,credit:90}]}});assert.equal(unbalanced.status,422);
 const crossFirmLedger=await call('secondConsultant','GET','/api/consulting/finance/ledger/overview');assert.equal(crossFirmLedger.status,401);
 const financeViewerLedgerWrite=await call('departmentStaff','POST','/api/consulting/finance/ledger/journals',{body:{}});assert.equal(financeViewerLedgerWrite.status,403);

 const peerFinance=await call('secondConsultant','GET','/api/consulting/finance/overview');assert.equal(peerFinance.status,401);
const consultantComplete=await call('firmOwner','PATCH','/api/consulting/contracts/'+awarded.data.contract.id+'/status',{body:{status:'completed',note:'محاولة إغلاق غير مخولة من المكتب.'}});assert.equal(consultantComplete.status,409);const complete=await call('requesterBuyer','PATCH','/api/consulting/contracts/'+awarded.data.contract.id+'/status',{body:{status:'completed',note:'تم استلام المخرجات واعتماد اكتمال الخدمة.'}});assert.equal(complete.status,200);const competitorUpdates=await call('secondConsultant','GET','/api/consulting/contracts/'+awarded.data.contract.id+'/updates');assert.equal(competitorUpdates.status,404);
 const finalProposals=await call('requesterBuyer','GET','/api/consulting/requests/'+requestId+'/proposals');assert.equal(finalProposals.data.proposals.find(x=>x.id===proposalA.data.proposal.id).status,'selected');assert.equal(finalProposals.data.proposals.find(x=>x.id===proposalB.data.proposal.id).status,'rejected');
});

test('consultant, requester and admin page inline scripts parse',()=>{
 const root=path.resolve(__dirname,'../../webpages/technical-proposal-kit_v5');
 for(const file of ['consulting/index.html','consulting/requester/index.html','admin/index.html']){
  const html=fs.readFileSync(path.join(root,file),'utf8');
  const scripts=[...html.matchAll(/(?<!\/)<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(match=>match[1]).filter(source=>source.trim());
  assert.ok(scripts.length>0,file+' should contain application logic');
  scripts.forEach((source,index)=>new vm.Script(source,{filename:file+'#script-'+index}));
 }
});

test('consultant office tender desk keeps financial bids sealed until technical qualification',async()=>{
 const owner=await register('officeTenderOwner','consultant');assert.equal(owner.status,201);
 const ownerFirm=await call('officeTenderOwner','POST','/api/consulting/firms',{body:{legalName:'Office Tender Owner LLC',country:'JO',registrationNumber:'OFFICE-TENDER-1001',contactEmail:'owner-office@example.test',contactPhone:'+962790001001',specializations:['engineering_design']}});
 assert.equal(ownerFirm.status,201,JSON.stringify(ownerFirm.data));const ownerId=ownerFirm.data.firm.id;
 const peer=await register('officeTenderPeer','consultant');assert.equal(peer.status,201);
 const peerFirm=await call('officeTenderPeer','POST','/api/consulting/firms',{body:{legalName:'Office Tender Peer LLC',country:'SA',registrationNumber:'OFFICE-TENDER-2002',contactEmail:'peer-office@example.test',contactPhone:'+966500002002',specializations:['engineering_design']}});
 assert.equal(peerFirm.status,201,JSON.stringify(peerFirm.data));const peerId=peerFirm.data.firm.id;
 const adminLogin=await call('adminUser','POST','/api/auth/login',{body:{email:'consulting-admin@example.test',password:'AdminPassword123'}});assert.equal(adminLogin.status,200);
 const ownerDoc=await callUpload('officeTenderOwner','/api/consulting/firms/me/documents','files','registration.pdf','official registration file','registration');assert.equal(ownerDoc.status,201,JSON.stringify(ownerDoc.data));
 const adminQueue=await call('adminUser','GET','/api/consulting/admin/firms?status=pending');assert.equal(adminQueue.status,200);const listed=adminQueue.data.firms.find(x=>x.id===ownerId);assert.ok(listed);assert.equal(listed.documents.length,1);assert.equal(listed.owner_email,owner.data.user.email);
 const adminDoc=await call('adminUser','GET','/api/consulting/admin/firms/'+ownerId+'/documents/'+ownerDoc.data.documents[0].id);assert.equal(adminDoc.status,200);assert.equal(adminDoc.data,'official registration file');
 const verifyOwner=await call('adminUser','PATCH','/api/consulting/admin/firms/'+ownerId+'/verification',{body:{status:'verified',note:'تم التحقق من رقم التسجيل والوثيقة الرسمية'}});assert.equal(verifyOwner.status,200);
 const verifyPeer=await call('adminUser','PATCH','/api/consulting/admin/firms/'+peerId+'/verification',{body:{status:'verified',note:'تم التحقق من رقم التسجيل والوثيقة الرسمية'}});assert.equal(verifyPeer.status,200);
 await grantConsultantDepartment('officeTenderOwner',owner.data.user.id,'tenders');
 const ownerTenderSession=await call('officeTenderOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'tenders'}});assert.equal(ownerTenderSession.status,200);await grantConsultantDepartment('officeTenderPeer',peer.data.user.id,'tenders');
 const peerTenderSession=await call('officeTenderPeer','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'tenders'}});assert.equal(peerTenderSession.status,200);
 const created=await call('officeTenderOwner','POST','/api/consulting/firm-tenders',{body:{title:'Geotechnical investigation and reporting',discipline:'geotechnical',country:'JO',location:'Amman',description:'Provide borehole investigations, laboratory tests, geotechnical interpretation and a signed design report.',scope:['Boreholes','Laboratory testing','Final report'],currency:'JOD',budgetMin:3000,budgetMax:6000,closingDate:'2099-01-01',technicalThreshold:50}});
 assert.equal(created.status,201,JSON.stringify(created.data));const tenderId=created.data.tender.id;
 const tenderDoc=await callUpload('officeTenderOwner','/api/consulting/firm-tenders/'+tenderId+'/documents','files','scope.pdf','consultant tender scope','scope');assert.equal(tenderDoc.status,201,JSON.stringify(tenderDoc.data));
 const ownMarket=await call('officeTenderOwner','GET','/api/consulting/firm-tenders/market');assert.equal(ownMarket.status,200);assert.ok(!ownMarket.data.tenders.some(x=>x.id===tenderId));
 const peerMarket=await call('officeTenderPeer','GET','/api/consulting/firm-tenders/market');assert.ok(peerMarket.data.tenders.some(x=>x.id===tenderId));
 const marketDocs=await call('officeTenderPeer','GET','/api/consulting/firm-tenders/'+tenderId+'/documents');assert.equal(marketDocs.status,200);assert.equal(marketDocs.data.documents.length,1);const marketDoc=await call('officeTenderPeer','GET','/api/consulting/firm-tenders/'+tenderId+'/documents/'+tenderDoc.data.documents[0].id+'/download');assert.equal(marketDoc.status,200);assert.equal(marketDoc.data,'consultant tender scope');
 const submitted=await call('officeTenderPeer','POST','/api/consulting/firm-tenders/'+tenderId+'/proposals',{body:{technicalSummary:'Our geotechnical team has relevant investigation and design experience for major infrastructure projects.',methodology:'Execute field investigations, laboratory tests, engineering interpretation and prepare the signed report.',teamSummary:'Geotechnical lead, drilling supervisor and laboratory engineer.',financialAmount:4200,currency:'JOD',durationDays:30}});
 assert.equal(submitted.status,201,JSON.stringify(submitted.data));
 const techDoc=await callUpload('officeTenderPeer','/api/consulting/firm-tender-proposals/'+submitted.data.proposal.id+'/documents','files','technical.pdf','technical submission attachment','technical');assert.equal(techDoc.status,201,JSON.stringify(techDoc.data));
 const financialDoc=await callUpload('officeTenderPeer','/api/consulting/firm-tender-proposals/'+submitted.data.proposal.id+'/documents','files','financial.pdf','confidential financial attachment','financial');assert.equal(financialDoc.status,201,JSON.stringify(financialDoc.data));
 const bidderDocs=await call('officeTenderPeer','GET','/api/consulting/firm-tender-proposals/'+submitted.data.proposal.id+'/documents');assert.equal(bidderDocs.status,200);assert.equal(bidderDocs.data.documents.length,2);
 const competitorCannotSee=await call('officeTenderPeer','GET','/api/consulting/firm-tenders/'+tenderId+'/proposals');assert.equal(competitorCannotSee.status,404);
 let bids=await call('officeTenderOwner','GET','/api/consulting/firm-tenders/'+tenderId+'/proposals');assert.equal(bids.status,200);assert.equal(bids.data.proposals.length,1);assert.equal(bids.data.proposals[0].financialOpened,false);assert.equal(bids.data.proposals[0].financial_amount,undefined);
 let ownerBidDocs=await call('officeTenderOwner','GET','/api/consulting/firm-tender-proposals/'+submitted.data.proposal.id+'/documents');assert.equal(ownerBidDocs.status,200);assert.equal(ownerBidDocs.data.documents.length,1);assert.equal(ownerBidDocs.data.documents[0].document_kind,'technical');
 const fail=await call('officeTenderOwner','PATCH','/api/consulting/firm-tender-proposals/'+submitted.data.proposal.id+'/evaluation',{body:{technicalScore:45}});assert.equal(fail.status,200);assert.equal(fail.data.status,'rejected');
 bids=await call('officeTenderOwner','GET','/api/consulting/firm-tenders/'+tenderId+'/proposals');assert.equal(bids.data.proposals[0].financialOpened,false);assert.equal(bids.data.proposals[0].financial_amount,undefined);
 ownerBidDocs=await call('officeTenderOwner','GET','/api/consulting/firm-tender-proposals/'+submitted.data.proposal.id+'/documents');assert.equal(ownerBidDocs.data.documents.length,1);
 const pass=await call('officeTenderOwner','PATCH','/api/consulting/firm-tender-proposals/'+submitted.data.proposal.id+'/evaluation',{body:{technicalScore:82}});assert.equal(pass.status,200);assert.equal(pass.data.status,'qualified');assert.equal(pass.data.financialOpened,true);
 bids=await call('officeTenderOwner','GET','/api/consulting/firm-tenders/'+tenderId+'/proposals');assert.equal(bids.data.proposals[0].financialOpened,true);assert.equal(bids.data.proposals[0].financial_amount,4200);
 ownerBidDocs=await call('officeTenderOwner','GET','/api/consulting/firm-tender-proposals/'+submitted.data.proposal.id+'/documents');assert.equal(ownerBidDocs.data.documents.length,2);
 const award=await call('officeTenderOwner','POST','/api/consulting/firm-tenders/'+tenderId+'/award',{body:{proposalId:submitted.data.proposal.id,contractReference:'SUB-TEST-1001'}});assert.equal(award.status,201,JSON.stringify(award.data));
 await grantConsultantDepartment('officeTenderOwner',owner.data.user.id,'contracts');
 const ownerContractsSession=await call('officeTenderOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'contracts'}});assert.equal(ownerContractsSession.status,200);await grantConsultantDepartment('officeTenderPeer',peer.data.user.id,'contracts');
 const peerContractsSession=await call('officeTenderPeer','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'contracts'}});assert.equal(peerContractsSession.status,200);
 const ownerContracts=await call('officeTenderOwner','GET','/api/consulting/firm-subcontracts');assert.equal(ownerContracts.status,200);assert.equal(ownerContracts.data.contracts.length,1);
 const peerContracts=await call('officeTenderPeer','GET','/api/consulting/firm-subcontracts');assert.equal(peerContracts.status,200);assert.equal(peerContracts.data.contracts.length,1);
 const closedMarket=await call('officeTenderPeer','GET','/api/consulting/firm-tenders/market');assert.ok(!closedMarket.data.tenders.some(x=>x.id===tenderId));
});

test('consultant office team, reporting and subcontract documents/progress are tenant-scoped',async()=>{
 const team=await register('officeTeamMember','consultant');assert.equal(team.status,201);
 await grantConsultantDepartment('officeTenderOwner',getDB().prepare("SELECT id FROM users WHERE email LIKE 'officeTenderOwner-%@example.test'").get().id,'hr');
 const hrSession=await call('officeTenderOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'hr'}});assert.equal(hrSession.status,200,JSON.stringify(hrSession.data));
 const added=await call('officeTenderOwner','POST','/api/consulting/firms/me/members',{body:{email:team.data.user.email,role:'staff'}});assert.equal(added.status,201,JSON.stringify(added.data));
 const list=await call('officeTenderOwner','GET','/api/consulting/firms/me/members');assert.equal(list.status,200);assert.ok(list.data.members.some(x=>x.user_id===team.data.user.id&&x.member_role==='staff'));
 const grantTenders=await call('officeTenderOwner','POST','/api/erp-departments/memberships',{body:{audience:'consultant',department:'tenders',userId:team.data.user.id,role:'viewer'}});assert.equal(grantTenders.status,201);const staffTenderSession=await call('officeTeamMember','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'tenders'}});assert.equal(staffTenderSession.status,200);const staffTenders=await call('officeTeamMember','GET','/api/consulting/firm-tenders/mine');assert.equal(staffTenders.status,200);
 const staffHrSession=await call('officeTeamMember','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'hr'}});assert.equal(staffHrSession.status,403);
 const staffCannotAdd=await call('officeTeamMember','POST','/api/consulting/firms/me/members',{body:{email:'someone@example.test',role:'staff'}});assert.equal(staffCannotAdd.status,404);
 const staffCannotViewMemberList=await call('officeTeamMember','GET','/api/consulting/firms/me/members');assert.equal(staffCannotViewMemberList.status,403);
 const roleUpdate=await call('officeTenderOwner','PATCH','/api/consulting/firms/me/members/'+added.data.member.id,{body:{role:'manager'}});assert.equal(roleUpdate.status,200);assert.equal(roleUpdate.data.role,'manager');
 const managerNoImplicitProjects=await call('officeTeamMember','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'projects'}});assert.equal(managerNoImplicitProjects.status,403);
 const managerCannotGrantAdmin=await call('officeTeamMember','POST','/api/erp-departments/memberships',{body:{audience:'consultant',department:'projects',userId:team.data.user.id,role:'department_admin'}});assert.equal(managerCannotGrantAdmin.status,403);
 const managerCanListTeam=await call('officeTeamMember','GET','/api/consulting/firms/me/members');assert.equal(managerCanListTeam.status,200);
 await grantConsultantDepartment('officeTenderOwner',getDB().prepare("SELECT id FROM users WHERE email LIKE 'officeTenderOwner-%@example.test'").get().id,'projects','operator');
 const projectSession=await call('officeTenderOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'projects'}});assert.equal(projectSession.status,200);const report=await call('officeTenderOwner','GET','/api/consulting/reports/summary');assert.equal(report.status,200);assert.ok(report.data.summary.ownSubconsultantTenders>=1);assert.ok(report.data.summary.receivedSubconsultantProposals>=1);
 const ownerContractsSession=await call('officeTenderOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'contracts'}});assert.equal(ownerContractsSession.status,200);const peerContractsSession=await call('officeTenderPeer','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'contracts'}});assert.equal(peerContractsSession.status,200);const ownerList=await call('officeTenderOwner','GET','/api/consulting/firm-subcontracts');assert.equal(ownerList.status,200);assert.equal(ownerList.data.contracts.length,1);const contractId=ownerList.data.contracts[0].id;
 const doc=await callUpload('officeTenderPeer','/api/consulting/firm-subcontracts/'+contractId+'/documents','files','subcontract.pdf','subcontract document','contract');assert.equal(doc.status,201,JSON.stringify(doc.data));
 const ownerDocs=await call('officeTenderOwner','GET','/api/consulting/firm-subcontracts/'+contractId+'/documents');assert.equal(ownerDocs.status,200);assert.equal(ownerDocs.data.documents.length,1);
 const downloaded=await call('officeTenderOwner','GET','/api/consulting/firm-subcontracts/'+contractId+'/documents/'+doc.data.documents[0].id+'/download');assert.equal(downloaded.status,200);assert.equal(downloaded.data,'subcontract document');
 const progress=await call('officeTenderPeer','POST','/api/consulting/firm-subcontracts/'+contractId+'/updates',{body:{type:'progress',progressPercent:40,note:'تم البدء في إعداد المخرجات الاستشارية المتفق عليها.'}});assert.equal(progress.status,201);
 const updates=await call('officeTenderOwner','GET','/api/consulting/firm-subcontracts/'+contractId+'/updates');assert.equal(updates.status,200);assert.equal(updates.data.updates.length,1);assert.equal(updates.data.updates[0].progress_percent,40);
 const activate=await call('officeTenderPeer','PATCH','/api/consulting/firm-subcontracts/'+contractId+'/status',{body:{status:'active',note:'أكد المكتب المختار بدء العمل في نطاق الخدمة.'}});assert.equal(activate.status,200);
 const finish=await call('officeTenderOwner','PATCH','/api/consulting/firm-subcontracts/'+contractId+'/status',{body:{status:'completed',note:'تم استلام التقرير والمخرجات واعتماد اكتمال الخدمة.'}});assert.equal(finish.status,200);
 const closedUpdate=await call('officeTenderPeer','POST','/api/consulting/firm-subcontracts/'+contractId+'/updates',{body:{type:'progress',note:'لا ينبغي قبول هذا التحديث بعد الإغلاق.'}});assert.equal(closedUpdate.status,409);
});


test('consulting ERP department sessions are firm-isolated and role-scoped',async()=>{
 const owner=await register('departmentOwner','consultant');assert.equal(owner.status,201);
 const created=await call('departmentOwner','POST','/api/consulting/firms',{body:{legalName:'Department Access Office LLC',country:'JO',registrationNumber:'DEPT-ACCESS-1001',contactEmail:'dept-owner@example.test',contactPhone:'+962790000501'}});
 assert.equal(created.status,201,JSON.stringify(created.data));const firmId=created.data.firm.id;
 // Reuse the administrator authenticated by the earlier verification test; avoid duplicate fixture identities.
 const db=getDB();
 const verified=await call('adminUser','PATCH','/api/consulting/admin/firms/'+firmId+'/verification',{body:{status:'verified',note:'Department access test verification'}});
 assert.equal(verified.status,200);
 const staff=await register('departmentStaff','consultant');assert.equal(staff.status,201);
 const ownerUnassignedHr=await call('departmentOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'hr'}});assert.equal(ownerUnassignedHr.status,403);
 const ownerHrGrant=await grantConsultantDepartment('departmentOwner',owner.data.user.id,'hr');assert.equal(ownerHrGrant.status,201,JSON.stringify(ownerHrGrant.data));
 const ownerHrSession=await call('departmentOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'hr'}});assert.equal(ownerHrSession.status,200,JSON.stringify(ownerHrSession.data));
 const added=await call('departmentOwner','POST','/api/consulting/firms/me/members',{body:{email:staff.data.user.email,role:'staff'}});assert.equal(added.status,201);
 const mine=await call('departmentOwner','GET','/api/erp-departments/my-departments');assert.equal(mine.status,200);assert.equal(mine.data.audience,'consultant');assert.deepEqual(mine.data.departments.map(x=>x.key),['hr']);
 const grant=await call('departmentOwner','POST','/api/erp-departments/memberships',{body:{audience:'consultant',department:'projects',userId:staff.data.user.id,role:'viewer'}});
 assert.equal(grant.status,201,JSON.stringify(grant.data));
 const staffMine=await call('departmentStaff','GET','/api/erp-departments/my-departments');assert.equal(staffMine.status,200);assert.deepEqual(staffMine.data.departments.map(x=>x.key),['projects']);
 const opened=await call('departmentStaff','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'projects'}});assert.equal(opened.status,200,JSON.stringify(opened.data));
 assert.equal(opened.data.role,'viewer');
 const projectViewerHrRead=await call('departmentStaff','GET','/api/consulting/firms/me/members');assert.equal(projectViewerHrRead.status,403);
 // Team administration is firm-role based and must not require an HR department grant.
 const ownerTeamList=await call('departmentOwner','GET','/api/consulting/firms/me/members');assert.equal(ownerTeamList.status,200);
 // Owner team-management access is independent from HR membership; listing above must succeed without an HR grant.
 // A suspended department entitlement must block the firm owner/manager too.
 db.prepare("UPDATE consultant_department_entitlements SET status='suspended' WHERE firm_id=? AND department_key='projects'").run(firmId);
 const suspendedOwner=await call('departmentOwner','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'projects'}});
 assert.equal(suspendedOwner.status,403);
 db.prepare("UPDATE consultant_department_entitlements SET status='active' WHERE firm_id=? AND department_key='projects'").run(firmId);
 const otherFirm=await register('departmentOtherOffice','consultant');assert.equal(otherFirm.status,201);
 const otherCreated=await call('departmentOtherOffice','POST','/api/consulting/firms',{body:{legalName:'Other Department Office LLC',country:'SA',registrationNumber:'DEPT-ACCESS-2002',contactEmail:'dept-other@example.test',contactPhone:'+966500000502'}});
 assert.equal(otherCreated.status,201);
 const otherSession=await call('departmentOtherOffice','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'projects'}});
 assert.equal(otherSession.status,403);
 const revoke=await call('departmentOwner','DELETE','/api/erp-departments/memberships',{body:{audience:'consultant',department:'projects',userId:staff.data.user.id}});
 assert.equal(revoke.status,200);
 const afterRevoke=await call('departmentStaff','GET','/api/erp-departments/session?audience=consultant&department=projects');assert.equal(afterRevoke.status,403);
 const manager=await call('departmentStaff','POST','/api/erp-departments/memberships',{body:{audience:'consultant',department:'finance',userId:staff.data.user.id,role:'operator'}});
 assert.equal(manager.status,403);
 const financeViewerGrant=await call('departmentOwner','POST','/api/erp-departments/memberships',{body:{audience:'consultant',department:'finance',userId:staff.data.user.id,role:'viewer'}});
 assert.equal(financeViewerGrant.status,201,JSON.stringify(financeViewerGrant.data));
 const financeViewerSession=await call('departmentStaff','POST','/api/erp-departments/session',{body:{audience:'consultant',department:'finance'}});
 assert.equal(financeViewerSession.status,200,JSON.stringify(financeViewerSession.data));assert.equal(financeViewerSession.data.role,'viewer');
 const financeViewerRead=await call('departmentStaff','GET','/api/consulting/finance/overview');assert.equal(financeViewerRead.status,200,JSON.stringify(financeViewerRead.data));
 const financeViewerWrite=await call('departmentStaff','POST','/api/consulting/finance/orders',{body:{}});assert.equal(financeViewerWrite.status,403);
});
