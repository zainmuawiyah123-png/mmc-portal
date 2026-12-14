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
const {SOURCE_HOSTS}=require('../src/lib/public-tender-documents');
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
  if(Object.values(SOURCE_HOSTS).flat().some(host=>new URL(url).hostname===host||new URL(url).hostname.endsWith('.'+host))){
   const pdf=Buffer.from('%PDF-1.4\\nMMC test tender attachment\\n%%EOF');
   return new Response(pdf,{status:200,headers:{'Content-Type':'application/pdf','Content-Length':String(pdf.length)}});
  }
  return originalFetch(input,options);
 };
});

test('public tender detail restores legacy public attachments for non-TED sources',async()=>{
 const db=getDB();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,details_json)
  VALUES('legacy-apc-tender','apc','legacy-apc-1','Legacy APC tender','https://arabpotash.com/EN/Modules/Tenders','open',?)`)
  .run(JSON.stringify({documents:[{label:'وثائق العطاء',url:'https://arabpotash.com/documents/legacy-tender.pdf'}]}));
 const detail=await get('/api/public/contractor/opportunities/legacy-apc-tender');
 assert.equal(detail.status,200);
 assert.equal(detail.data.documents.length,1);
 assert.equal(detail.data.documents[0].label,'وثائق العطاء');
 assert.equal(detail.data.documents[0].availability,'public-source-link');
 assert.match(detail.data.documents[0].downloadUrl,/\/api\/public\/contractor\/opportunities\/legacy-apc-tender\/documents\/.+\/download$/);
 const stored=db.prepare('SELECT document_url FROM tender_opportunity_public_documents WHERE opportunity_id=?').get('legacy-apc-tender');
 assert.equal(stored.document_url,'https://arabpotash.com/documents/legacy-tender.pdf');
});

test('legacy TED notice without saved link restores MMC PDF download and streams bytes',async()=>{
 const db=getDB();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,authority,country,tender_number,language,source_url,status,details_json)
  VALUES('legacy-ted-no-links','ted','222222-2026','Legacy TED notice','Test authority','JO','222222-2026','en','https://ted.europa.eu/en/notice/222222-2026/detail','open',?)`)
  .run(JSON.stringify({publicationNumber:'222222-2026',officialLanguage:'en'}));
 const detail=await get('/api/public/contractor/opportunities/legacy-ted-no-links');
 assert.equal(detail.status,200);
 assert.equal(detail.data.documents.length,1);
 assert.match(detail.data.documents[0].downloadUrl,/\/api\/public\/contractor\/opportunities\/legacy-ted-no-links\/documents\/.+\/download$/);
 const adminId='ted-download-regression-admin';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','Test Admin','admin','JO','free','active')`).run(adminId,'ted-download-admin@example.test');
 const response=await fetch(base+detail.data.documents[0].downloadUrl,{
  headers:{Cookie:'tpkit_session='+signToken({id:adminId,email:'ted-download-admin@example.test'})}
 });
 assert.equal(response.status,200);
 assert.ok((response.headers.get('content-type')||'').includes('application/pdf'));
 const bytes=Buffer.from(await response.arrayBuffer());
 assert.ok(bytes.subarray(0,8).toString().startsWith('%PDF-1.'));
 assert.ok(bytes.length>20);
 const saved=db.prepare('SELECT document_url FROM tender_opportunity_public_documents WHERE opportunity_id=?').get('legacy-ted-no-links');
 assert.equal(saved.document_url,'https://ted.europa.eu/en/notice/222222-2026/pdf');
});


test('actual MMC download route streams a validated PDF for every configured public source key',async()=>{
 const db=getDB();
 const sourceKeys=[
  'gtd','gtd_results','gtd_referrals','gpd','aseza','adc','mpwh','mola','jrms',
  'apc','modee','ideco','ssc','moehrd','moa','freetender_jo','gam','amman',
  'jpmc','nepco','jepco','sepco','jprc','jppmc','jordan_bromine','memr','mwi',
  'emrc','unicef_jo','unhcr_jo','joneps','austender','vendorpanel-australia',
  'bahrain-tender-board','ted','findatender','contractsfinder','sell2wales',
  'pcs','iraq-itp','egypt-eoneps','ungm','worldbank'
 ];
 const adminId='all-source-download-regression-admin';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','Test Admin','admin','JO','free','active')`)
  .run(adminId,'all-source-download-admin@example.test');
 const cookie='tpkit_session='+signToken({id:adminId,email:'all-source-download-admin@example.test'});
 for(const sourceKey of sourceKeys){
  assert.ok(Array.isArray(SOURCE_HOSTS[sourceKey])&&SOURCE_HOSTS[sourceKey].length,'missing host allowlist for '+sourceKey);
  const id='all-source-'+sourceKey.replace(/[^a-z0-9]/g,'-');
  const docId='doc-'+id;
  const host=SOURCE_HOSTS[sourceKey][0];
  const url=sourceKey==='ted'
   ? 'https://'+host+'/en/notice/777777-2026/pdf'
   : 'https://'+host+'/download?id='+encodeURIComponent(id);
  db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status)
   VALUES(?,?,?,?,?,'open')`).run(id,sourceKey,id,'Source route test '+sourceKey,'https://'+host+'/');
  db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
   VALUES(?,?,?,?,'public-source-link')`).run(docId,id,'Test PDF '+sourceKey,url);
  const response=await fetch(base+'/api/public/contractor/opportunities/'+encodeURIComponent(id)+'/documents/'+encodeURIComponent(docId)+'/download',{
   headers:{Cookie:cookie}
  });
  assert.equal(response.status,200,'MMC route failed for source '+sourceKey);
  assert.match(response.headers.get('content-type')||'',/application\/pdf/i,'wrong MIME for '+sourceKey);
  const bytes=Buffer.from(await response.arrayBuffer());
  assert.ok(bytes.length>20&&bytes.subarray(0,1024).includes(Buffer.from('%PDF-')),'invalid PDF bytes for '+sourceKey);
 }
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



test('paid Tender Directory subscriber downloads a public attachment through the MMC route',async()=>{
 const db=getDB();
 const userId='paid-tender-download-regression';
 const email='paid-tender-download-regression@example.test';
 assert.ok(db.prepare("SELECT 1 FROM plans WHERE key='tenders_10' AND audience='tenders'").get(),
  'Tender Directory plan must exist and be assigned to the tenders audience');
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status,access_purpose)
  VALUES(?,?,'x','Paid Tender Subscriber','contractor','JO','tenders_10','active','tenders')`)
  .run(userId,email);
 db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,started_at,ends_at)
  VALUES(?,?,?,'active','test',unixepoch(),NULL)`)
  .run('sub-paid-tender-download-regression',userId,'tenders_10');
 const opportunityId='paid-tender-download-opportunity';
 const documentId='paid-tender-download-document';
 const host=SOURCE_HOSTS.apc[0];
 const url='https://'+host+'/download?id=paid-tender-download-regression';
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status)
  VALUES(?,'apc',?,'Paid subscriber route regression',?,'open')`)
  .run(opportunityId,opportunityId,'https://'+host+'/tenders');
 db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
  VALUES(?,?,?,?,'public-source-link')`)
  .run(documentId,opportunityId,'Official public PDF',url);
 const response=await fetch(base+'/api/public/contractor/opportunities/'+opportunityId+
  '/documents/'+documentId+'/download',{
   headers:{Cookie:'tpkit_session='+signToken({id:userId,email})}
  });
 assert.equal(response.status,200,'an active tenders_10 subscriber must not receive 402/403');
 assert.ok(String(response.headers.get('content-type')||'').toLowerCase().includes('application/pdf'), 'subscriber download must return PDF MIME');
 const bytes=Buffer.from(await response.arrayBuffer());
 assert.ok(bytes.length>20 && bytes.subarray(0,8).toString().startsWith('%PDF-1.'));
});


test('paid Tender Directory subscriber downloads TED original PDF through MMC after official 202 fallback',async()=>{
 const db=getDB();
 const userId='paid-ted-fallback-subscriber';
 const email='paid-ted-fallback-subscriber@example.test';
 assert.ok(db.prepare("SELECT 1 FROM plans WHERE key='tenders_10' AND audience='tenders'").get());
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status,access_purpose)
  VALUES(?,?,'x','Paid TED Subscriber','contractor','JO','tenders_10','active','tenders')`)
  .run(userId,email);
 db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,started_at,ends_at)
  VALUES(?,?,?,'active','test',unixepoch(),NULL)`)
  .run('sub-paid-ted-fallback-subscriber',userId,'tenders_10');
 const opportunityId='paid-ted-fallback-opportunity';
 const documentId='paid-ted-fallback-document';
 const url='https://ted.europa.eu/en/notice/564613-2023/pdf';
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status)
  VALUES(?,'ted',?,'Paid TED subscriber fallback regression',?,'open')`)
  .run(opportunityId,opportunityId,'https://ted.europa.eu/en/notice/564613-2023/detail');
 db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
  VALUES(?,?,?,?,'public-source-link')`)
  .run(documentId,opportunityId,'Official TED PDF',url);
 const requested=[];
 const pdf=Buffer.from('%PDF-1.7\\nOfficial TED PDF fixture\\n%%EOF');
 global.fetch=async(input,options)=>{
  const target=new URL(String(input));
  if(target.origin==='http://127.0.0.1' && target.pathname.startsWith('/api/'))
   return originalFetch(input,options);
  if(target.hostname==='ted.europa.eu'){
   requested.push(target.pathname);
   if(target.pathname.endsWith('/pdf'))
    return new Response('',{status:202,headers:{'content-type':'text/html'}});
   if(target.pathname.endsWith('/pdfs'))
    return new Response(pdf,{status:200,headers:{'content-type':'application/pdf','content-length':String(pdf.length)}});
  }
  throw new Error('Unexpected outbound request in paid TED regression: '+target.toString());
 };
 try{
  const response=await originalFetch(base+'/api/public/contractor/opportunities/'+opportunityId+
   '/documents/'+documentId+'/download',{
    headers:{Cookie:'tpkit_session='+signToken({id:userId,email})}
   });
  assert.equal(response.status,200,'active Tender Directory subscriber must receive the TED original through MMC');
   assert.ok(String(response.headers.get('content-type')||'').toLowerCase().includes('application/pdf'), 'TED download must return PDF MIME');
  const bytes=Buffer.from(await response.arrayBuffer());
  assert.ok(bytes.length>20&&bytes.subarray(0,8).toString().startsWith('%PDF-1.'));
  assert.ok(requested.filter(path=>path.endsWith('/pdf')).length>=4,'MMC must exhaust bounded retries on the first TED URL');
  assert.ok(requested.includes('/en/notice/564613-2023/pdfs'),'MMC must try TED official alternate PDF URL');
 }finally{
  global.fetch=async(input,options)=>{
   const target=new URL(String(input));
   if(Object.values(SOURCE_HOSTS).flat().some(host=>target.hostname===host||target.hostname.endsWith('.'+host))){
    const fallbackPdf=Buffer.from('%PDF-1.4\\nMMC test tender attachment\\n%%EOF');
    return new Response(fallbackPdf,{status:200,headers:{'Content-Type':'application/pdf','Content-Length':String(fallbackPdf.length)}});
   }
   return originalFetch(input,options);
  };
 }
});

test('extensionless APC public PDF passes HEAD preflight and downloads through MMC',async()=>{
 const db=getDB();
 const id='apc-extensionless-head-regression';
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,authority,country,tender_number,language,source_url,status,details_json)
  VALUES(?,'apc',?,'APC extensionless notice','شركة البوتاس العربية','JO','APC-TEST','ar','https://arabpotash.com/EN/Modules/Tenders','open','{}')`)
  .run(id,id);
 const docId='doc-apc-extensionless-head-regression';
 const url='https://arabpotash.com/EN/Modules/Tenders/Download?id=123';
 db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
  VALUES(?,?,? ,?,'public-source-link')`).run(docId,id,'Shareholder Announcement',url);
 const cookie='tpkit_session='+signToken({id:'ted-download-regression-admin',email:'ted-download-admin@example.test'});
 const endpoint='/api/public/contractor/opportunities/'+id+'/documents/'+docId+'/download';
 const head=await fetch(base+endpoint,{method:'HEAD',headers:{Cookie:cookie}});
 assert.equal(head.status,200,'HEAD must not reject an extensionless public source URL');
 assert.match(head.headers.get('content-disposition')||'',/Shareholder_Announcement|Shareholder Announcement/);
 const response=await fetch(base+endpoint,{headers:{Cookie:cookie}});
 assert.equal(response.status,200,'GET should stream the public PDF inside MMC');
 assert.ok((response.headers.get('content-type')||'').includes('application/pdf'));
 const bytes=Buffer.from(await response.arrayBuffer());
 assert.ok(bytes.subarray(0,8).toString().startsWith('%PDF-1.'));
 assert.ok(bytes.length>20);
});
