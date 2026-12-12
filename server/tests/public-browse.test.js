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

test('anonymous users cannot read award, purchase order, invoice, committee or contractor market APIs', async () => {
 for (const url of ['/api/project-finance/awards','/api/project-finance/purchase-orders','/api/project-finance/invoices','/api/committee/my-assignments','/api/opportunities/feed']) {
  const r=await get(url); assert.equal(r.status,401,'expected authentication for '+url);
 }
});

test('all anonymous tender downloads require the paid subscription; admin and preview demo stay unrestricted',async()=>{
 const db=getDB();
 function seedOpportunity(id,number){
  db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status)
    VALUES(?,'ted',?,?,?,'open')`).run(id,'test-'+id,'Test tender '+id,'https://ted.europa.eu/en/notice/'+number+'/pdf');
  db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
    VALUES(?,?,? ,?,'public-source-link')`).run('doc-'+id,id,'Notice '+id,'https://ted.europa.eu/en/notice/'+number+'/pdf');
 }
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,authority,country,source_url,status,details_json)
  VALUES('apc-detail-leak','apc','apc-leak','APC tender','Arab Potash','JO','https://arabpotash.com/tenders','open',?)`)
  .run(JSON.stringify({attachments:[{label:'Tender book',url:'https://arabpotash.com/files/tender-book.pdf'}],officialLinks:['https://arabpotash.com/files/annex.pdf'],description:'Public notice'}));
 db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
  VALUES('apc-detail-doc','apc-detail-leak','Tender book','https://arabpotash.com/files/tender-book.pdf','public-source-link')`).run();
 seedOpportunity('trial-tender-a','111111-2026');
 seedOpportunity('trial-tender-b','222222-2026');
 // Public details must not leak upstream document URLs or direct-link metadata.
 const apcDetail=await get('/api/public/contractor/opportunities/apc-detail-leak');
 assert.equal(apcDetail.status,200);
 assert.ok(!JSON.stringify(apcDetail.data.details).includes('arabpotash.com'),'APC source document URLs must not leak from raw details JSON');
 assert.ok(apcDetail.data.documents.every(doc=>doc.downloadUrl===null || doc.downloadUrl.startsWith('/api/public/')),'only gated internal download routes may be exposed');
 const detail=await get('/api/public/contractor/opportunities/trial-tender-a');
 assert.equal(detail.status,200);
 assert.ok(Array.isArray(detail.data.documents));
 assert.equal(detail.data.opportunity.sourceUrl,null,'anonymous tender detail must not expose the official notice URL');
 assert.equal(detail.data.opportunity.applicationUrl,null,'anonymous tender detail must not expose the application URL');
 assert.ok(detail.data.documents.every(doc=>!Object.prototype.hasOwnProperty.call(doc,'officialUrl')));
 assert.ok(!JSON.stringify(detail.data.details).includes('officialLinks'));
 db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
  VALUES('doc-trial-tender-a-extra','trial-tender-a','Second attachment','https://ted.europa.eu/en/notice/111111-2026/annex-2.pdf','public-source-link')`).run();
 const guestCookies = new Map();
 const guestCookieHeader = () => Array.from(guestCookies.entries()).map(([k,v])=>k+'='+v).join('; ');
 const rememberGuestCookies = response => {
  const values = response.headers.getSetCookie ? response.headers.getSetCookie() : [response.headers.get('set-cookie')].filter(Boolean);
  for (const value of values) { const pair=value.split(';')[0], eq=pair.indexOf('='); if(eq>0) guestCookies.set(pair.slice(0,eq),pair.slice(eq+1)); }
 };
 const downloadAsGuest = async path => {
  const response=await fetch(base+path,{headers:guestCookies.size?{Cookie:guestCookieHeader()}: {},redirect:'manual'});
  rememberGuestCookies(response); return response;
 };
 const first=await downloadAsGuest('/api/public/contractor/opportunities/trial-tender-a/documents/doc-trial-tender-a/download');
 assert.equal(first.status,402,'anonymous visitors must subscribe before any attachment download');
 const firstDenial=await first.json();
 assert.equal(firstDenial.error.code,'TENDER_SUBSCRIPTION_REQUIRED');
 const secondAttachment=await downloadAsGuest('/api/public/contractor/opportunities/trial-tender-a/documents/doc-trial-tender-a-extra/download');
 assert.equal(secondAttachment.status,402,'a second attachment is also blocked without a Tender Directory subscription');
 const otherTender=await downloadAsGuest('/api/public/contractor/opportunities/trial-tender-b/documents/doc-trial-tender-b/download');
 assert.equal(otherTender.status,402,'every tender download requires the independent USD 10 directory subscription');
 const head=await fetch(base+'/api/public/contractor/opportunities/trial-tender-a/documents/doc-trial-tender-a/download',{method:'HEAD',redirect:'manual'});
 assert.equal(head.status,402,'HEAD preflight must enforce the same subscription gate');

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
 db.prepare('DELETE FROM tender_opportunities WHERE id IN (?,?,?)').run('apc-detail-leak','trial-tender-a','trial-tender-b');
});


test('registered contractors cannot use guest trial or contractor plans to access the paid Tender Directory', async () => {
 const db=getDB();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,authority,country,source_url,status,details_json)
  VALUES('registered-gate-test','apc','registered-gate-test','Gate test','APC','JO','https://arabpotash.com/tenders','open',?)`)
  .run(JSON.stringify({attachments:[{url:'https://arabpotash.com/files/private.pdf'}]}));
 db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
  VALUES('registered-gate-doc','registered-gate-test','Gate test PDF','https://arabpotash.com/files/private.pdf','public-source-link')`).run();
 const userId='registered-unpaid-contractor';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','Unpaid Contractor','contractor','JO','contractor_pro','active')`).run(userId,'unpaid-contractor@example.test');
 const headers={Cookie:'tpkit_session='+signToken({id:userId,email:'unpaid-contractor@example.test'})};
 const publicDetail=await fetch(base+'/api/public/contractor/opportunities/registered-gate-test',{headers});
 assert.equal(publicDetail.status,200,'public listing/details remain browseable');
 const publicBody=await publicDetail.json();
 assert.ok(!JSON.stringify(publicBody.details).includes('arabpotash.com'),'official document URLs are stripped from public details');
 const publicDownload=await fetch(base+'/api/public/contractor/opportunities/registered-gate-test/documents/registered-gate-doc/download',{headers,redirect:'manual'});
 assert.equal(publicDownload.status,402,'signed-in unpaid contractor cannot consume anonymous free trial');
 const feed=await fetch(base+'/api/opportunities/feed',{headers});
 assert.equal(feed.status,200,'contractor plan does not block public directory browsing');
 const details=await fetch(base+'/api/opportunities/registered-gate-test',{headers});
 assert.equal(details.status,200,'contractor plan does not block tender details browsing');
 const internalDownload=await fetch(base+'/api/opportunities/registered-gate-test/documents/registered-gate-doc/download',{headers,redirect:'manual'});
 assert.equal(internalDownload.status,402,'contractor workspace plan cannot download through authenticated MMC route');
 db.prepare('DELETE FROM tender_opportunities WHERE id=?').run('registered-gate-test');
 db.prepare('DELETE FROM users WHERE id=?').run(userId);
});
