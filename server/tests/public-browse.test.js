'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'mmc-public-browse-'));
process.env.NODE_ENV='test';
process.env.DB_PATH=path.join(TMP,'test.db');
process.env.UPLOAD_DIR=path.join(TMP,'uploads');
process.env.JWT_SECRET='public-browse-test-secret';
process.env.DEMO_MODE='true';
process.env.BCRYPT_ROUNDS='4';
const {migrate}=require('../src/migrate');
const {createApp}=require('../src/index');
const {closeDB,getDB}=require('../src/db');
const {signToken}=require('../src/lib/auth');
const demoConfig=require('../src/config');
const {ALLOWED_EMAIL}=require('../src/lib/demo-sso');
let server,base;
const originalFetch=global.fetch;
async function get(url){const r=await fetch(base+url,{redirect:'manual'});const type=r.headers.get('content-type')||'';return {status:r.status,data:type.includes('application/json')?await r.json():await r.text(),headers:r.headers};}
test.before(async()=>{
 migrate(process.env.DB_PATH);
 const app=createApp();
 await new Promise(resolve=>{server=app.listen(0,'127.0.0.1',()=>{base='http://127.0.0.1:'+server.address().port;resolve();});});
 // Stub TED's outbound fetch with a tiny valid PDF so entitlement coverage
 // does not depend on TED's live website, WAF, or rate limits.
 global.fetch=async (input,options)=>{
  const url=String(input);
  if(new URL(url).hostname==='ted.europa.eu'){
   const pdf=Buffer.from('%PDF-1.4\\nMMC test tender attachment\\n%%EOF');
   return new Response(pdf,{status:200,headers:{'Content-Type':'application/pdf','Content-Length':String(pdf.length)}});
  }
  return originalFetch(input,options);
 };
});

test.after(async()=>{global.fetch=originalFetch;await new Promise(resolve=>server.close(resolve));closeDB();fs.rmSync(TMP,{recursive:true,force:true});});
test('public browse feeds preserve free procurement and consultant views but lock the paid contractor directory',async()=>{
 const p=await get('/api/public/procurement/tenders');
 const c=await get('/api/public/contractor/opportunities');
 const sc=await get('/api/public/consulting/requests');
 const sf=await get('/api/public/consulting/firm-tenders');
 assert.equal(p.status,200);assert.ok(Array.isArray(p.data.tenders));
 assert.equal(c.status,402,'unpaid contractor directory listing is locked');
 assert.equal(c.data.error.code,'TENDER_SUBSCRIPTION_REQUIRED');
 assert.equal(sc.status,200);assert.ok(Array.isArray(sc.data.requests));
 assert.equal(sf.status,200);assert.ok(Array.isArray(sf.data.tenders));
 const db=getDB(),now=Math.floor(Date.now()/1000),id='public-paid-market-user';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','Paid Market User','contractor','JO','free','active')`).run(id,'public-paid-market@example.test');
 db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,started_at,ends_at)
  VALUES(?,?,'tenders_10','active','manual',?,?)`).run('sub-public-paid-market',id,now,now+30*86400);
 const paid=await fetch(base+'/api/public/contractor/opportunities',{headers:{Cookie:'tpkit_session='+signToken({id,email:'public-paid-market@example.test'})}});
 assert.equal(paid.status,200,'active subscription permits the directory feed');
});
test('public browse feeds do not expose protected submission or identity routes',async()=>{
 for(const url of ['/api/public/procurement/tenders','/api/public/contractor/opportunities','/api/public/consulting/requests','/api/public/consulting/firm-tenders']){
  const r=await get(url);const body=JSON.stringify(r.data);
  for(const secret of ['password_hash','financial_amount','contractor_id','submitted_ip','storage_key','contact_email','registration_number','owner_email'])assert.ok(!body.includes(secret),'leaked '+secret);
 }
});
test('anonymous portal entry URLs serve the original portal screens without redirecting',async()=>{
 for(const [url,marker] of [['/procurement/','إنشاء عطاء إلكتروني'],['/bid/','العطاءات المتاحة'],['/consulting/','لوحة إدارة المكتب الاستشاري']]){
  const r=await get(url);assert.equal(r.status,200);assert.equal(r.headers.get('location'),null);assert.match(r.data,new RegExp(marker));
 }
});
test('main portal gateways lead to public browse first and the full consultant office portal',async()=>{
 const ar=await get('/index-ar.html'),en=await get('/index.html');
 assert.equal(ar.status,200);assert.equal(en.status,200);
 assert.ok(ar.data.includes('href="/bid/"'),'Arabic contractor gateway must open public contractor portal');
 assert.ok(ar.data.includes('href="/procurement/"'),'Arabic procurement gateway must open public procurement view');
 assert.ok(en.data.includes('href="/bid/"'),'English contractor gateway must open public contractor portal');
 assert.ok(en.data.includes('href="/consulting/"'),'English consultant gateway must open full office portal');
 const legacy=await get('/public-browse/consultant.html');
 assert.equal(legacy.status,302);assert.equal(legacy.headers.get('location'),'/consulting/');
 const full=await get('/consulting/');assert.equal(full.status,200);assert.match(full.data,/لوحة إدارة المكتب الاستشاري/);
});

test('write and submission operations remain protected for anonymous visitors',async()=>{
 for(const [url,method] of [['/api/procurement/tenders','POST'],['/api/consulting/requests','POST'],['/api/procurement/tenders/example/submit','POST'],['/api/public/procurement/tenders','POST'],['/api/project-finance/awards','POST'],['/api/project-finance/awards','GET'],['/api/committee/my-assignments','GET'],['/api/opportunities/feed','GET'],['/api/opportunities/admin','GET']]){
  const options={method,headers:{'Content-Type':'application/json'},redirect:'manual'};
  if(!['GET','HEAD'].includes(method)) options.body='{}';
  const r=await fetch(base+url,options);
  assert.ok([401,403,404].includes(r.status),'unexpected anonymous write response '+method+' '+url+': '+r.status);
 }
});
test('original portal screens and contractor market expose their intended public browse feeds',async()=>{
 const p=await get('/procurement/'),b=await get('/bid/'),s=await get('/consulting/'),market=await get('/bid/market.html');
 assert.match(p.data,/publicLoad/);assert.ok(p.data.includes('/public/procurement/tenders'));
 assert.match(b.data,/publicLoad/);assert.ok(b.data.includes('/public/procurement/tenders'));
 assert.ok(market.data.includes('/public/contractor/opportunities'),'contractor market page must use the public opportunities feed');
 assert.match(s.data,/publicLoad/);assert.ok(s.data.includes('/api/public/consulting/requests'));
});

test('anonymous users cannot read award, purchase order, invoice, committee or contractor market APIs', async () => {
 for (const url of ['/api/project-finance/awards','/api/project-finance/purchase-orders','/api/project-finance/invoices','/api/committee/my-assignments','/api/opportunities/feed']) {
  const r=await get(url); assert.equal(r.status,401,'expected authentication for '+url);
 }
});

test('Tender Directory attachments require paid subscription; admin and demo stay unrestricted',async()=>{
 const db=getDB();
 function seedOpportunity(id,number){
  db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status)
    VALUES(?,'ted',?,?,?,'open')`).run(id,'test-'+id,'Test tender '+id,'https://ted.europa.eu/en/notice/'+number+'/pdf');
  db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
    VALUES(?,?,? ,?,'public-source-link')`).run('doc-'+id,id,'Notice '+id,'https://ted.europa.eu/en/notice/'+number+'/pdf');
 }
 seedOpportunity('trial-tender-a','111111-2026');
 seedOpportunity('trial-tender-b','222222-2026');
 const detail=await get('/api/public/contractor/opportunities/trial-tender-a');
 assert.equal(detail.status,402,'unpaid user cannot open tender details');
 const path='/api/public/contractor/opportunities/trial-tender-a/documents/doc-trial-tender-a/download';
 const guest=await fetch(base+path);
 assert.equal(guest.status,402,'viewer cannot download even the first attachment for free');
 const denial=await guest.json();
 assert.equal(denial.error.code,'PUBLIC_TENDER_TRIAL_USED');
 assert.equal((guest.headers.getSetCookie?.()||[]).some(x=>x.startsWith('mmc_public_tender_trial=')),false,
   'no free-trial identity should be issued');

 const paidId='test-paid-directory-user',now=Math.floor(Date.now()/1000);
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','Paid Directory User','contractor','JO','free','active')`).run(paidId,'paid-directory@example.test');
 db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,started_at,ends_at)
  VALUES(?,?,'tenders_10','active','manual',?,?)`).run('sub-paid-directory',paidId,now,now+30*86400);
 const paid=await fetch(base+path,{headers:{Cookie:'tpkit_session='+signToken({id:paidId,email:'paid-directory@example.test'})}});
 assert.equal(paid.status,200,'active Tender Directory subscription permits download');

 const adminId='test-public-download-admin';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','Test Admin','admin','JO','free','active')`).run(adminId,'download-admin@example.test');
 const admin=await fetch(base+'/api/public/contractor/opportunities/trial-tender-b/documents/doc-trial-tender-b/download',{
  headers:{Cookie:'tpkit_session='+signToken({id:adminId,email:'download-admin@example.test'})}
 });
 assert.equal(admin.status,200,'administrator is unrestricted');

 const presenterId='legacy_demo_presenter_for_test';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','MMC Demo Presenter','contractor','JO','free','active')`).run(presenterId,ALLOWED_EMAIL);
 const demo=await fetch(base+'/api/public/contractor/opportunities/trial-tender-b/documents/doc-trial-tender-b/download',{
  headers:{Cookie:'tpkit_session='+signToken({id:presenterId,email:ALLOWED_EMAIL})}
 });
 assert.equal(demo.status,200,'isolated preview demo presenter is unrestricted');
 const previousDemoMode=demoConfig.DEMO_MODE;
 demoConfig.DEMO_MODE=false;
 try {
  const demoOutsidePreview=await fetch(base+'/api/public/contractor/opportunities/trial-tender-a/documents/doc-trial-tender-a/download',{
   headers:{Cookie:'tpkit_session='+signToken({id:presenterId,email:ALLOWED_EMAIL})}
  });
  assert.equal(demoOutsidePreview.status,200,'demo presenter remains exempt outside DEMO_MODE');
 } finally { demoConfig.DEMO_MODE=previousDemoMode; }
});
