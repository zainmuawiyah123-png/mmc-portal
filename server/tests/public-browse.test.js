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
  if(['ted.europa.eu','arabpotash.com','projects.worldbank.org','www.ungm.org'].includes(new URL(url).hostname)){
   const pdf=Buffer.from('%PDF-1.4\\nMMC test tender attachment\\n%%EOF');
   return new Response(pdf,{status:200,headers:{'Content-Type':'application/pdf','Content-Length':String(pdf.length)}});
  }
  return originalFetch(input,options);
 };
});

test.after(async()=>{global.fetch=originalFetch;await new Promise(resolve=>server.close(resolve));closeDB();fs.rmSync(TMP,{recursive:true,force:true});});
test('public browse feeds are readable without a session and return safe collection shapes',async()=>{
 const p=await get('/api/public/procurement/tenders');
 const c=await get('/api/public/contractor/opportunities');
 const s=await get('/api/public/consulting/requests');
 const sf=await get('/api/public/consulting/firm-tenders');
 assert.equal(p.status,200);assert.ok(Array.isArray(p.data.tenders));assert.equal(typeof p.data.count,'number');
 assert.equal(c.status,200);assert.ok(Array.isArray(c.data.opportunities));assert.equal(typeof c.data.count,'number');
 assert.equal(s.status,200);assert.ok(Array.isArray(s.data.requests));assert.equal(typeof s.data.count,'number');
 assert.equal(sf.status,200);assert.ok(Array.isArray(sf.data.tenders));assert.equal(typeof sf.data.count,'number');
 // The contractor opportunities feed is intentionally not cacheable because it is a live market listing.
 assert.match(c.headers.get('cache-control')||'',/no-store/);
 for(const r of [p,s,sf])assert.match(r.headers.get('cache-control')||'',/public/);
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

test('all tender sources require paid subscription; notices stay public and paid access remains functional',async()=>{
 const db=getDB();
 function seedOpportunity(id,source,number){
  const urls={
   ted:'https://ted.europa.eu/en/notice/'+number+'/pdf',
   apc:'https://arabpotash.com/files/'+number+'.pdf',
   worldbank:'https://projects.worldbank.org/en/projects-operations/procurement-detail/'+number,
   ungm:'https://www.ungm.org/Public/Notice/'+number
  };
  const url=urls[source];
  db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,details_json,tender_number)
    VALUES(?,?,?,?,?,'open',?,?)`).run(id,source,'test-'+id,'Test tender '+id,url,
      JSON.stringify({officialLinks:[{url}]}),number);
  db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
    VALUES(?,?,? ,?,'public-source-link')`).run('doc-'+id,id,'Notice '+id,url);
 }
 seedOpportunity('paid-tender-a','ted','111111-2026');
 seedOpportunity('paid-tender-b','ted','222222-2026');
 seedOpportunity('public-source-c','worldbank','333333-2026');
 seedOpportunity('potash-source-d','apc','444444');
 seedOpportunity('ungm-source-e','ungm','555555');

 const publicDetails=await get('/api/public/contractor/opportunities/paid-tender-a');
 assert.equal(publicDetails.status,200,'public TED notice metadata remains visible');
 assert.equal(publicDetails.data.documents[0].downloadUrl,null,'unpaid visitors do not receive MMC download URLs');
 assert.equal(publicDetails.data.documents[0].officialUrl,null,'unpaid visitors do not receive direct TED PDF URLs');
 assert.ok(!JSON.stringify(publicDetails.data.details).includes('officialLinks'),'raw official PDF links are stripped');
 for (const id of ['paid-tender-a','public-source-c','potash-source-d','ungm-source-e']) {
  const head=await fetch(base+'/api/public/contractor/opportunities/'+id+'/documents/doc-'+id+'/download',{method:'HEAD'});
  assert.equal(head.status,402,'anonymous HEAD blocked for '+id);
  const download=await fetch(base+'/api/public/contractor/opportunities/'+id+'/documents/doc-'+id+'/download');
  assert.equal(download.status,402,'anonymous GET blocked for '+id);
  assert.equal((await download.json()).error.code,'TENDER_SUBSCRIPTION_REQUIRED');
  const details=await get('/api/public/contractor/opportunities/'+id);
  assert.equal(details.data.documents[0].downloadUrl,null,'no MMC link for '+id);
  assert.equal(details.data.opportunity.sourceUrl,null,'no direct source link for '+id);
  assert.ok(!JSON.stringify(details.data.details).includes('https://'),'no embedded external document URLs for '+id);
 }

 function seedUser(id,email,role='contractor'){
  db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
    VALUES(?,?,'x','Test User',?,'JO','free','active')`).run(id,email,role);
  return {Cookie:'tpkit_session='+signToken({id,email})};
 }
 const unpaidHeaders=seedUser('unpaid-tender-user','unpaid-tender@example.test');
 const unpaid=await fetch(base+'/api/public/contractor/opportunities/paid-tender-a/documents/doc-paid-tender-a/download',{headers:unpaidHeaders});
 assert.equal(unpaid.status,402,'active account without a paid tender subscription is blocked');

 const pendingHeaders=seedUser('pending-tender-user','pending-tender@example.test');
 db.prepare(`INSERT INTO invoices(id,invoice_number,user_id,plan_key,billing_cycle,currency,amount,status,payment_method,created_at)
   VALUES('inv-pending','MMC-TEST-PENDING','pending-tender-user','tenders_10','monthly','USD',10,'pending','bank_transfer',unixepoch())`).run();
 const pending=await fetch(base+'/api/public/contractor/opportunities/paid-tender-a/documents/doc-paid-tender-a/download',{headers:pendingHeaders});
 assert.equal(pending.status,402,'pending invoice or receipt approval is not a paid entitlement');

 const paidHeaders=seedUser('paid-tender-user','paid-tender@example.test');
 const now=Math.floor(Date.now()/1000);
 db.prepare(`INSERT INTO invoices(id,invoice_number,user_id,plan_key,billing_cycle,currency,amount,status,payment_method,paid_at,created_at)
   VALUES('inv-paid-tender','MMC-TEST-PAID','paid-tender-user','tenders_10','monthly','USD',10,'paid','bank_transfer',?,?)`).run(now,now);
 db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,started_at,ends_at,invoice_id)
   VALUES('sub-paid-tender','paid-tender-user','tenders_10','active','manual',?,?, 'inv-paid-tender')`).run(now,now+30*86400);
 const paidHead=await fetch(base+'/api/public/contractor/opportunities/paid-tender-a/documents/doc-paid-tender-a/download',{method:'HEAD',headers:paidHeaders});
 assert.equal(paidHead.status,200,'paid subscriber HEAD preflight works');
 const paid=await fetch(base+'/api/public/contractor/opportunities/paid-tender-a/documents/doc-paid-tender-a/download',{headers:paidHeaders});
 assert.equal(paid.status,200,'paid subscriber can download TED PDF');
 assert.match(paid.headers.get('content-type')||'',/application\\/pdf/);

 const adminHeaders=seedUser('test-public-download-admin','download-admin@example.test','admin');
 const admin=await fetch(base+'/api/public/contractor/opportunities/paid-tender-b/documents/doc-paid-tender-b/download',{headers:adminHeaders});
 assert.equal(admin.status,200,'administrator is unrestricted');

 const presenterId='legacy_demo_presenter_for_test';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','MMC Demo Presenter','contractor','JO','free','active')`).run(presenterId,ALLOWED_EMAIL);
 const demo=await fetch(base+'/api/public/contractor/opportunities/paid-tender-b/documents/doc-paid-tender-b/download',{
  headers:{Cookie:'tpkit_session='+signToken({id:presenterId,email:ALLOWED_EMAIL})}
 });
 assert.equal(demo.status,200,'isolated preview demo presenter remains unrestricted');

 const otherSource=await fetch(base+'/api/public/contractor/opportunities/public-source-c/documents/doc-public-source-c/download',{headers:paidHeaders});
 assert.equal(otherSource.status,200,'paid subscriber can download World Bank documents');
 const potashPaid=await fetch(base+'/api/public/contractor/opportunities/potash-source-d/documents/doc-potash-source-d/download',{headers:paidHeaders});
 assert.equal(potashPaid.status,200,'paid subscriber can download Arab Potash documents');
});
