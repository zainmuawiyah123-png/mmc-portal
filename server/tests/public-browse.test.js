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
let server,base,tedResponseMode='pdf';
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
   if(tedResponseMode==='challenge') return new Response('<html>TED browser verification</html>',{status:202,headers:{'Content-Type':'text/html'}});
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
 assert.ok(c.data.opportunities.every(item=>item.sourceUrl==null&&item.applicationUrl==null),'anonymous opportunity feed must not expose official source/application URLs');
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

test('public tender directory requires a paid subscription for every document',async()=>{
 const page=await get('/tender-opportunities/');
 assert.equal(page.status,200);
 assert.ok(page.data.includes('لا يوجد تنزيل مجاني لأول عطاء'));
 assert.ok(page.data.includes('There is no free first download.'));
 assert.ok(!page.data.includes('أول عطاء وتنزيل مرفقاته مجاناً'));
 assert.ok(!page.data.includes('view one tender with its attachments for free'));
});

test('anonymous users cannot read award, purchase order, invoice, committee or contractor market APIs', async () => {
 for (const url of ['/api/project-finance/awards','/api/project-finance/purchase-orders','/api/project-finance/invoices','/api/committee/my-assignments','/api/opportunities/feed']) {
  const r=await get(url); assert.equal(r.status,401,'expected authentication for '+url);
 }
});

test('public tender attachments require paid subscription; admin and preview demo stay unrestricted',async()=>{
 const db=getDB();
 function seedOpportunity(id,number){
  db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status)
    VALUES(?,'ted',?,?,?,'open')`).run(id,'test-'+id,'Test tender '+id,'https://ted.europa.eu/en/notice/'+number+'/pdf');
  db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
    VALUES(?,?,? ,?,'public-source-link')`).run('doc-'+id,id,'Notice '+id,'https://ted.europa.eu/en/notice/'+number+'/pdf');
 }
 seedOpportunity('trial-tender-a','111111-2026');
 seedOpportunity('trial-tender-b','222222-2026');
 // Public details must not leak the upstream TED PDF URL or direct-link metadata.
 const detail=await get('/api/public/contractor/opportunities/trial-tender-a');
 assert.equal(detail.status,200);
 assert.ok(Array.isArray(detail.data.documents));
 assert.equal(detail.data.opportunity.sourceUrl,null,'anonymous tender detail must not expose the official notice URL');
 assert.equal(detail.data.opportunity.applicationUrl,null,'anonymous tender detail must not expose the application URL');
 assert.ok(detail.data.documents.every(doc=>!Object.prototype.hasOwnProperty.call(doc,'officialUrl')));
 assert.ok(!JSON.stringify(detail.data.details).includes('officialLinks'));
 db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
  VALUES('doc-trial-tender-a-extra','trial-tender-a','Second attachment','https://ted.europa.eu/en/notice/111111-2026/annex-2.pdf','public-source-link')`).run();
 const first=await fetch(base+'/api/public/contractor/opportunities/trial-tender-a/documents/doc-trial-tender-a/download');
 assert.equal(first.status,402,'anonymous viewers cannot download the first attachment for free');
 const firstDenied=await first.json();
 assert.equal(firstDenied.error.code,'TENDER_SUBSCRIPTION_REQUIRED');
 const secondAttachment=await fetch(base+'/api/public/contractor/opportunities/trial-tender-a/documents/doc-trial-tender-a-extra/download');
 assert.equal(secondAttachment.status,402,'additional attachments also require a paid tender subscription');
 const otherTender=await fetch(base+'/api/public/contractor/opportunities/trial-tender-b/documents/doc-trial-tender-b/download');
 assert.equal(otherTender.status,402,'a different tender also requires a paid subscription');

 // Seed a paid Tender Directory subscriber entirely inside this isolated test DB.
 // No real account, payment, or admin-dashboard activation is required.
 const paidUserId='test-public-download-paid-contractor';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','Paid Test Contractor','contractor','JO','tenders_10','active')`).run(paidUserId,'paid-contractor@example.test');
 db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,started_at,ends_at)
  VALUES(?,?,'tenders_10','active','test',unixepoch(),unixepoch()+86400)`).run('test-paid-tender-subscription',paidUserId);
 const paid=await fetch(base+'/api/public/contractor/opportunities/trial-tender-a/documents/doc-trial-tender-a/download',{
  headers:{Cookie:'tpkit_session='+signToken({id:paidUserId,email:'paid-contractor@example.test'})}
 });
 assert.equal(paid.status,200,'active paid Tender Directory subscriber can download the tender PDF');
 assert.match(paid.headers.get('content-type')||'',/application\/pdf/);
 const paidBytes=Buffer.from(await paid.arrayBuffer());
 assert.ok(paidBytes.subarray(0,5).equals(Buffer.from('%PDF-')),'subscriber receives actual PDF bytes');

 // If TED responds with its anti-bot HTML page, MMC must send the already-authorized
 // subscriber to the exact official TED document URL. Anonymous viewers were denied above.
 tedResponseMode='challenge';
 const tedFallback=await fetch(base+'/api/public/contractor/opportunities/trial-tender-b/documents/doc-trial-tender-b/download',{
  headers:{Cookie:'tpkit_session='+signToken({id:paidUserId,email:'paid-contractor@example.test'})},
  redirect:'manual'
 });
 assert.equal(tedFallback.status,302,'TED anti-bot response triggers official-source navigation fallback');
 assert.equal(tedFallback.headers.get('location'),'https://ted.europa.eu/en/notice/222222-2026/pdf','fallback preserves the exact official TED PDF URL');
 tedResponseMode='pdf';

 const adminId='test-public-download-admin';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','Test Admin','admin','JO','free','active')`).run(adminId,'download-admin@example.test');
 const admin=await fetch(base+'/api/public/contractor/opportunities/trial-tender-b/documents/doc-trial-tender-b/download',{
  headers:{Cookie:'tpkit_session='+signToken({id:adminId,email:'download-admin@example.test'})}
 });
 assert.equal(admin.status,200,'administrator is unrestricted');

 // The allowlisted presenter remains unrestricted even with a legacy stored ID.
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
  assert.equal(demoOutsidePreview.status,200,'demo presenter remains exempt when the public directory is opened outside DEMO_MODE');
 } finally { demoConfig.DEMO_MODE=previousDemoMode; }
});
