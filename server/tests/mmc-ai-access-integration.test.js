'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'mmc-ai-access-'));
process.env.NODE_ENV='test';
process.env.MAIL_HOST='json';
process.env.DB_PATH=path.join(TMP,'access.db');
process.env.REQUIRE_ORG_VERIFICATION='false';
process.env.UPLOAD_DIR=path.join(TMP,'uploads');
process.env.JWT_SECRET='mmc-ai-access-integration-secret';
process.env.BCRYPT_ROUNDS='4';
const {migrate}=require('../src/migrate');
const {createApp}=require('../src/index');
const {closeDB,getDB}=require('../src/db');
const Auth=require('../src/lib/auth');
let server,base;
const cookies={};
async function call(key,method,url,body){
 const headers={...(cookies[key]?{Cookie:cookies[key]}:{})};
 let payload=body;
 if(body!==undefined&&!(body instanceof FormData)){headers['Content-Type']='application/json';payload=JSON.stringify(body);}
 const r=await fetch(base+url,{method,headers,body:payload,redirect:'manual'});
 for(const c of (r.headers.getSetCookie?r.headers.getSetCookie():[])){const first=c.split(';')[0];if(first.startsWith('tpkit_session='))cookies[key]=first;}
 const data=(r.headers.get('content-type')||'').includes('application/json')?await r.json():await r.text();
 return {status:r.status,data};
}
async function uploadReceipt(key,invoiceId){
 const form=new FormData();
 form.append('receipt',new Blob(['%PDF-1.4\n%%EOF'],{type:'application/pdf'}),'transfer.pdf');
 form.append('transferReference','MMC-TEST-TRANSFER');
 form.append('transferDate','2026-12-09');
 return call(key,'POST','/api/billing/invoices/'+invoiceId+'/receipt',form);
}
test.before(async()=>{
 migrate(process.env.DB_PATH);
 const passwordHash=await Auth.hashPassword('AdminPassword123');
 getDB().prepare("INSERT INTO users(id,email,password_hash,name,company,role,country,plan_key,account_status) VALUES('admin_test','admin@test.mmc.example',?,'MMC Admin','MMC','admin','JO','free','active')").run(passwordHash);
 const app=createApp();
 await new Promise(resolve=>{server=app.listen(0,'127.0.0.1',()=>{base='http://127.0.0.1:'+server.address().port;resolve();});});
});
test.after(async()=>{if(server)await new Promise(r=>server.close(r));closeDB();fs.rmSync(TMP,{recursive:true,force:true});});

test('MMC AI official email registration, OTP, account approval and paid plan approval work end to end',async()=>{
 const personal=await call('anon','POST','/api/mmc-ai/access/register',{name:'Test Person',company:'Test Firm',email:'personal@gmail.com',country:'JO',password:'Password1234'});
 assert.equal(personal.status,422);
 const registration=await call('anon','POST','/api/mmc-ai/access/register',{name:'Test Person',company:'Test Firm',email:'engineer@mmc-test.example',country:'JO',password:'Password1234'});
 assert.equal(registration.status,201,JSON.stringify(registration.data));
 assert.equal(registration.data.mailSent,true);
 const user=getDB().prepare("SELECT id FROM users WHERE email='engineer@mmc-test.example'").get();
 assert.ok(user);
 assert.equal(getDB().prepare('SELECT role FROM users WHERE id=?').get(user.id).role,'ai_user');
 const mail=getDB().prepare("SELECT body FROM email_outbox WHERE to_email='engineer@mmc-test.example' ORDER BY created_at DESC LIMIT 1").get();
 const otp=(mail.body.match(/\b\d{6}\b/)||[])[0];
 assert.ok(otp,'OTP must be queued for delivery');
 const verify=await call('anon','POST','/api/auth/verify-email',{email:'engineer@mmc-test.example',code:otp});
 assert.equal(verify.status,200,JSON.stringify(verify.data));
 let login=await call('ai','POST','/api/auth/login',{email:'engineer@mmc-test.example',password:'Password1234'});
 assert.equal(login.status,403,'Email verification alone must not activate a pending account');
 await call('admin','POST','/api/auth/login',{email:'admin@test.mmc.example',password:'AdminPassword123'});
 const approved=await call('admin','PATCH','/api/auth/admin/accounts/'+user.id+'/status',{status:'active',note:'Verified MMC AI company registration'});
 assert.equal(approved.status,200,JSON.stringify(approved.data));
 login=await call('ai','POST','/api/auth/login',{email:'engineer@mmc-test.example',password:'Password1234'});
 assert.equal(login.status,200,JSON.stringify(login.data));
 const free=await call('ai','GET','/api/mmc-ai/access/me');
 assert.equal(free.status,200);assert.equal(free.data.access.tier,'free');
 const paypalConfigGate=await call('ai','POST','/api/mmc-ai/paypal/create-subscription',{planKey:'mmc_ai_standard'});
 assert.equal(paypalConfigGate.status,409,'PayPal checkout must be registered but fail closed until live credentials and webhook are configured.');
 const blocked=await call('ai','POST','/api/mmc-ai/projects',{name:'Free plan project'});
 assert.equal(blocked.status,403,'Free plan must not create projects');

 const invoice=await call('ai','POST','/api/billing/invoices',{planKey:'mmc_ai_standard',billingCycle:'monthly',currency:'USD',paymentMethod:'bank_transfer'});
 assert.equal(invoice.status,201,JSON.stringify(invoice.data));assert.equal(invoice.data.invoice.amount,30);
 const receipt=await uploadReceipt('ai',invoice.data.invoice.id);
 assert.equal(receipt.status,201,JSON.stringify(receipt.data));
 const beforeApproval=await call('ai','GET','/api/mmc-ai/access/me');
 assert.equal(beforeApproval.data.access.tier,'free','Receipt upload alone must not activate Standard');
 const paid=await call('admin','POST','/api/billing/admin/invoices/'+invoice.data.invoice.id+'/approve',{});
 assert.equal(paid.status,200,JSON.stringify(paid.data));
 const standard=await call('ai','GET','/api/mmc-ai/access/me');
 assert.equal(standard.data.access.tier,'standard');
 const project=await call('ai','POST','/api/mmc-ai/projects',{name:'Standard tier project',country:'JO',currency:'USD'});
 assert.equal(project.status,201,JSON.stringify(project.data));
 const pid=project.data.project.project_id||project.data.project.id;
 const noTakeoff=await call('ai','POST','/api/mmc-ai/projects/'+pid+'/documents/doc_fake/takeoff/pdf',{});
 assert.equal(noTakeoff.status,403,'Standard must block Quantity Takeoff');
 const noBim=await call('ai','GET','/api/mmc-ai/projects/'+pid+'/bim/models');
 assert.equal(noBim.status,403,'Standard must block BIM');
 const noDrawingAnalysis=await call('ai','POST','/api/mmc-ai/projects/'+pid+'/documents/doc_fake/extract/text',{});
 assert.equal(noDrawingAnalysis.status,403,'Standard must block drawing extraction');

 const proInvoice=await call('ai','POST','/api/billing/invoices',{planKey:'mmc_ai_professional',billingCycle:'monthly',currency:'USD',paymentMethod:'bank_transfer'});
 assert.equal(proInvoice.status,201,JSON.stringify(proInvoice.data));assert.equal(proInvoice.data.invoice.amount,50);
 const proReceipt=await uploadReceipt('ai',proInvoice.data.invoice.id);
 assert.equal(proReceipt.status,201,JSON.stringify(proReceipt.data));
 const proPaid=await call('admin','POST','/api/billing/admin/invoices/'+proInvoice.data.invoice.id+'/approve',{});
 assert.equal(proPaid.status,200,JSON.stringify(proPaid.data));
 const professional=await call('ai','GET','/api/mmc-ai/access/me');
 assert.equal(professional.data.access.tier,'professional');
 const fullTakeoff=await call('ai','POST','/api/mmc-ai/projects/'+pid+'/documents/doc_fake/takeoff/pdf',{});
 assert.equal(fullTakeoff.status,404,'Professional should pass the plan gate and reach project/document validation');
 const fullBim=await call('ai','GET','/api/mmc-ai/projects/'+pid+'/bim/models');
 assert.equal(fullBim.status,200,JSON.stringify(fullBim.data));
});


test('MMC AI gate isolates portal roles, enforces Free view-only and expires paid access immediately',async()=>{
 const hash=await Auth.hashPassword('Password1234');
 const db=getDB();
 for(const role of ['contractor','consultant','buyer']){
  const id='gate_'+role;
  db.prepare("INSERT INTO users(id,email,password_hash,name,company,role,country,plan_key,account_status) VALUES(?,?,?,?,?,?,?,'pro','active')")
   .run(id,id+'@gate-test.example',hash,'Gate '+role,'Gate Test Co',role,'JO');
  db.prepare("INSERT INTO subscriptions(id,user_id,plan_key,status,source) VALUES(?,?,?,'active','manual')")
   .run('sub_'+id,id,'pro');
  const login=await call(id,'POST','/api/auth/login',{email:id+'@gate-test.example',password:'Password1234'});
  assert.equal(login.status,200,role+' login should remain unaffected');
  const blocked=await call(id,'GET','/api/mmc-ai/projects');
  assert.equal(blocked.status,403,role+' must not inherit portal subscription access');
 }
 const freeId='gate_ai_free';
 db.prepare("INSERT INTO users(id,email,password_hash,name,company,role,country,plan_key,account_status) VALUES(?,?,?,?,?,'ai_user','JO','free','active')")
  .run(freeId,'free@gate-test.example',hash,'Free AI','Gate Test Co');
 db.prepare("INSERT INTO subscriptions(id,user_id,plan_key,status,source) VALUES(?,?,'free','active','system')")
  .run('sub_'+freeId,freeId);
 const freeLogin=await call(freeId,'POST','/api/auth/login',{email:'free@gate-test.example',password:'Password1234'});
 assert.equal(freeLogin.status,200);
 const freeRead=await call(freeId,'GET','/api/mmc-ai/projects');
 assert.equal(freeRead.status,403,'Free account cannot enter the authenticated workspace');
 const freeWrite=await call(freeId,'POST','/api/mmc-ai/projects',{name:'Not allowed'});
 assert.equal(freeWrite.status,403,'Free account cannot create projects');

 const expiredId='gate_ai_expired',now=Math.floor(Date.now()/1000);
 db.prepare("INSERT INTO users(id,email,password_hash,name,company,role,country,plan_key,account_status) VALUES(?,?,?,?,?,'ai_user','JO','mmc_ai_standard','active')")
  .run(expiredId,'expired@gate-test.example',hash,'Expired AI','Gate Test Co');
 db.prepare("INSERT INTO subscriptions(id,user_id,plan_key,status,source,started_at,ends_at) VALUES(?,?, 'mmc_ai_standard','active','manual',?,?)")
  .run('sub_'+expiredId,expiredId,now-40*86400,now-10);
 const expiredLogin=await call(expiredId,'POST','/api/auth/login',{email:'expired@gate-test.example',password:'Password1234'});
 assert.equal(expiredLogin.status,200);
 const expiredAccess=await call(expiredId,'POST','/api/mmc-ai/projects',{name:'Expired access'});
 assert.equal(expiredAccess.status,403,'Expired subscription is blocked in an existing valid session');
 assert.equal(db.prepare('SELECT plan_key FROM users WHERE id=?').get(expiredId).plan_key,'free');

 const adminAccess=await call('admin','GET','/api/mmc-ai/projects');
 assert.equal(adminAccess.status,200,'Admin retains MMC AI full access');
});
