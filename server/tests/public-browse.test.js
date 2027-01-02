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
let server,base;
const originalFetch=global.fetch;
async function get(url,options={}){const r=await fetch(base+url,{redirect:'manual',...options});const type=r.headers.get('content-type')||'';return {status:r.status,data:type.includes('application/json')?await r.json():await r.text(),headers:r.headers};}
function seedAdmin(){
 const id='public-browse-regression-admin',email='public-browse-admin@example.test';
 getDB().prepare(`INSERT OR IGNORE INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','Test Admin','admin','JO','free','active')`).run(id,email);
 return {Cookie:'tpkit_session='+signToken({id,email})};
}
async function getAsAdmin(url){return get(url,{headers:seedAdmin()});}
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

test('public tender detail restores legacy public attachments for non-TED sources',async()=>{
 const db=getDB();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at,details_json)
  VALUES('legacy-apc-tender','apc','legacy-apc-1','Legacy APC tender','https://arabpotash.com/EN/Modules/Tenders','open','2099-12-31',?)`)
  .run(JSON.stringify({documents:[{label:'وثائق العطاء',url:'https://arabpotash.com/documents/legacy-tender.pdf'}]}));
 const detail=await getAsAdmin('/api/public/contractor/opportunities/legacy-apc-tender');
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
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,authority,country,tender_number,language,source_url,status,closing_at,details_json)
  VALUES('legacy-ted-no-links','ted','222222-2026','Legacy TED notice','Test authority','JO','222222-2026','en','https://ted.europa.eu/en/notice/222222-2026/detail','open','2099-12-31',?)`)
  .run(JSON.stringify({publicationNumber:'222222-2026',officialLanguage:'en'}));
 const detail=await getAsAdmin('/api/public/contractor/opportunities/legacy-ted-no-links');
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

test.after(async()=>{global.fetch=originalFetch;await new Promise(resolve=>server.close(resolve));closeDB();fs.rmSync(TMP,{recursive:true,force:true});});
test('Egypt World Bank legacy closed rows with future deadlines are shown as open only for Egypt',async()=>{
 const db=getDB(), today=new Date().toISOString().slice(0,10);
 const future=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
 const past=new Date(Date.now()-7*86400000).toISOString().slice(0,10);
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at,country)
  VALUES('egypt-legacy-future','egypt-worldbank','OP00477299','Egypt future deadline legacy row','https://www.worldbank.org/','closed',?,'EG')`).run(future);
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at,country)
  VALUES('egypt-legacy-past','egypt-worldbank','EG-PAST','Egypt past deadline legacy row','https://www.worldbank.org/','closed',?,'EG')`).run(past);
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at,country)
  VALUES('jordan-closed-control','joneps','JO-CLOSED','Jordan closed control','https://www.joneps.gov.jo/','closed',?,'JO')`).run(future);
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at,country)
  VALUES('egypt-draft-future','egypt-worldbank','EG-DRAFT','Egypt draft future row','https://www.worldbank.org/','draft',?,'EG')`).run(future);
 try {
  const all=await get('/api/public/contractor/opportunities?country=EG&source=egypt-worldbank');
  const active=await get('/api/public/contractor/opportunities?country=EG&source=egypt-worldbank&status=open');
  const closed=await get('/api/public/contractor/opportunities?country=EG&source=egypt-worldbank&status=closed');
  const allFuture=all.data.opportunities.find(x=>x.id==='egypt-legacy-future');
  assert.equal(allFuture.status,'open');
  assert.equal(active.data.opportunities.some(x=>x.id==='egypt-legacy-future'),true);
  assert.equal(active.data.opportunities.some(x=>x.id==='egypt-draft-future'),false);
  assert.equal(closed.data.opportunities.some(x=>x.id==='egypt-legacy-future'),false);
  assert.equal(all.data.opportunities.find(x=>x.id==='egypt-legacy-past').status,'closed');
  const jordan=await get('/api/public/contractor/opportunities?source=joneps');
  assert.equal(jordan.data.opportunities.find(x=>x.id==='jordan-closed-control').status,'closed');
 } finally {
  db.prepare("DELETE FROM tender_opportunities WHERE id IN ('egypt-legacy-future','egypt-legacy-past','egypt-draft-future','jordan-closed-control')").run();
 }
});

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
test('anonymous viewers can read tender details but cannot access official source links',async()=>{
 const db=getDB();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at,details_json)
  VALUES('subscription-gated-notice','apc','apc-gated-1','Subscription gated notice','https://arabpotash.com/EN/Modules/Tenders','open','2099-12-31',?)`)
  .run(JSON.stringify({remarks:'Public tender summary',officialNoticeUrl:'https://arabpotash.com/notice/123',submissionUrl:'https://arabpotash.com/submit/123',documents:[{label:'Tender PDF',url:'https://arabpotash.com/files/123.pdf'}]}));
 try {
  const response=await get('/api/public/contractor/opportunities/subscription-gated-notice');
  assert.equal(response.status,200);
  assert.equal(response.data.opportunity.title,'Subscription gated notice');
  assert.equal(response.data.opportunity.sourceUrl,null);
  assert.equal(response.data.details.remarks,'Public tender summary');
  assert.equal(response.data.details.officialNoticeUrl,undefined);
  assert.equal(response.data.details.submissionUrl,undefined);
  assert.equal(response.data.requiresSubscription,true,'public viewers must receive an explicit subscription state');
  assert.deepEqual(response.data.documents,[],'public viewers must not receive document metadata or download links');
  const entitled=await getAsAdmin('/api/public/contractor/opportunities/subscription-gated-notice');
  assert.equal(entitled.status,200);
  assert.equal(entitled.data.documents.length,1,'entitled administrators retain document metadata for authorized review');
  assert.match(entitled.data.documents[0].downloadUrl,/^\/api\/public\/contractor\/opportunities\/subscription-gated-notice\/documents\/.+\/download$/);
  assert.ok((response.headers.get('cache-control')||'').includes('no-store'));
  const serialized=JSON.stringify(response.data);
  assert.ok(!serialized.includes('https://arabpotash.com/notice/123'));
  assert.ok(!serialized.includes('https://arabpotash.com/submit/123'));
  assert.ok(!serialized.includes('https://arabpotash.com/files/123.pdf'));
 } finally {
  db.prepare("DELETE FROM tender_opportunities WHERE id='subscription-gated-notice'").run();
 }
});

test('external official-source navigation requires an active directory entitlement',async()=>{
 const denied=await get('/api/public/contractor/directory-access');
 assert.equal(denied.status,402);
 assert.equal(denied.data.error.code,'TENDER_SUBSCRIPTION_REQUIRED');
 const admin=await getAsAdmin('/api/public/contractor/directory-access');
 assert.equal(admin.status,204);
 const userId='external-source-subscriber';
 try {
  getDB().prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
   VALUES(?,?,'x','Tender Subscriber','contractor','JO','free','active')`).run(userId,'external-source-subscriber@example.test');
  getDB().prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,ends_at)
   VALUES('external-source-active-sub',?,'tenders_10','active','manual',?)`).run(userId,Math.floor(Date.now()/1000)+86400);
  const subscriber=await get('/api/public/contractor/directory-access',{
   headers:{Cookie:'tpkit_session='+signToken({id:userId,email:'external-source-subscriber@example.test'})}
  });
  assert.equal(subscriber.status,204);
 } finally {
  getDB().prepare("DELETE FROM subscriptions WHERE id='external-source-active-sub'").run();
  getDB().prepare("DELETE FROM users WHERE id=?").run(userId);
 }
});

test('authenticated contractors without a current Tender Directory subscription cannot open official sources',async()=>{
 const db=getDB();
 const noticeId='contractor-entitlement-regression-notice';
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES(?,'joneps','2026-ENTITLEMENT-1','Entitlement regression notice','https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?tendNo=2026&tendSeq=1','open','2099-12-31')`).run(noticeId);
 const users=[
  {id:'contractor-no-sub-regression',email:'contractor-no-sub-regression@example.test',subscription:null},
  {id:'contractor-expired-sub-regression',email:'contractor-expired-sub-regression@example.test',subscription:{id:'expired-tenders-regression',plan:'tenders_10',status:'active',endsAt:Math.floor(Date.now()/1000)-60}},
  {id:'contractor-inactive-sub-regression',email:'contractor-inactive-sub-regression@example.test',subscription:{id:'inactive-tenders-regression',plan:'tenders_10',status:'cancelled',endsAt:Math.floor(Date.now()/1000)+86400}}
 ];
 try {
  for(const user of users){
   db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
    VALUES(?,?,'x','Regression Contractor','contractor','JO','free','active')`).run(user.id,user.email);
   if(user.subscription){
    db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,ends_at)
     VALUES(?,?,?,?,'manual',?)`).run(user.subscription.id,user.id,user.subscription.plan,user.subscription.status,user.subscription.endsAt);
   }
   const headers={Cookie:'tpkit_session='+signToken({id:user.id,email:user.email})};
   const access=await get('/api/public/contractor/directory-access',{headers});
   assert.equal(access.status,402,user.id+' must not receive directory entitlement');
   assert.equal(access.data.error.code,'TENDER_SUBSCRIPTION_REQUIRED');
   const official=await get('/api/public/contractor/opportunities/'+noticeId+'/official-source',{headers});
   assert.equal(official.status,402,user.id+' must be blocked before any JONEPS fallback redirect');
   assert.equal(official.data.error.code,'TENDER_SUBSCRIPTION_REQUIRED');
  }
 } finally {
  db.prepare("DELETE FROM subscriptions WHERE id IN ('expired-tenders-regression','inactive-tenders-regression')").run();
  for(const user of users)db.prepare('DELETE FROM users WHERE id=?').run(user.id);
  db.prepare('DELETE FROM tender_opportunities WHERE id=?').run(noticeId);
 }
});

test('active trial subscriptions never unlock the paid Tender Directory',async()=>{
 const db=getDB();
 const userId='tender-trial-never-paid';
 const email='tender-trial-never-paid@example.test';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status,access_purpose)
  VALUES(?,?,'x','Trial Contractor','contractor','JO','free','active','tenders')`).run(userId,email);
 db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,ends_at)
  VALUES('tender-trial-never-paid-sub',?,'tenders_10','active','trial',?)`).run(userId,Math.floor(Date.now()/1000)+86400);
 try {
  const headers={Cookie:'tpkit_session='+signToken({id:userId,email})};
  const access=await get('/api/public/contractor/directory-access',{headers});
  assert.equal(access.status,402,'an active trial is not a paid entitlement');
  const listing=await get('/api/public/contractor/opportunities',{headers});
  assert.equal(listing.status,200,'public summaries remain browseable without paid access');
  const notice=await get('/api/public/contractor/opportunities/does-not-matter/official-source',{headers});
  assert.equal(notice.status,402,'official source navigation must reject trial access before lookup or redirect');
 } finally {
  db.prepare("DELETE FROM subscriptions WHERE id='tender-trial-never-paid-sub'").run();
  db.prepare('DELETE FROM users WHERE id=?').run(userId);
 }
});

test('public directory detail stays open while official notice links require entitlement',async()=>{
 const db=getDB();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('subscription-entitled-notice','joneps','2026004851-01','Entitled JONEPS notice','https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do','open','2099-12-31')`).run();
 const userId='active-tender-directory-user';
 try {
  const admin=await getAsAdmin('/api/public/contractor/opportunities/subscription-entitled-notice');
  assert.equal(admin.status,200);
  assert.equal(admin.data.opportunity.sourceUrl,null,'legacy GoodsDetails route is not a verified current notice');
  db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
   VALUES(?,?,'x','Tender Subscriber','contractor','JO','free','active')`).run(userId,'active-tender-user@example.test');
  db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,ends_at)
   VALUES('active-tenders-subscription',?,'tenders_10','active','manual',?)`).run(userId,Math.floor(Date.now()/1000)+86400);
  const subscriber=await get('/api/public/contractor/opportunities/subscription-entitled-notice',{
   headers:{Cookie:'tpkit_session='+signToken({id:userId,email:'active-tender-user@example.test'})}
  });
  assert.equal(subscriber.status,200);
  assert.equal(subscriber.data.opportunity.sourceUrl,null,'subscriber detail follows the same strict verification rule');
  const anonymous=await get('/api/public/contractor/opportunities/subscription-entitled-notice');
  assert.equal(anonymous.status,200,'anonymous viewer can read the public tender details');
  assert.equal(anonymous.data.opportunity.title,'Entitled JONEPS notice');
  assert.equal(anonymous.data.opportunity.sourceUrl,null,'anonymous viewer must not receive the individual official notice URL');
  assert.equal(anonymous.data.requiresSubscription,true,'anonymous viewers must be told that full details require subscription');
  assert.deepEqual(anonymous.data.documents,[],'anonymous viewers must not receive protected document download links');
  assert.ok(!JSON.stringify(anonymous.data.documents).includes('joneps.gov.jo'));
  assert.ok((anonymous.headers.get('cache-control')||'').includes('no-store'));
 } finally {
  db.prepare("DELETE FROM subscriptions WHERE id='active-tenders-subscription'").run();
  db.prepare("DELETE FROM users WHERE id=?").run(userId);
  db.prepare("DELETE FROM tender_opportunities WHERE id='subscription-entitled-notice'").run();
 }
});

test('public tender detail exposes only current verified JONEPS notice URLs and falls back for legacy routes',async()=>{
 const db=getDB();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('joneps-detail-link','joneps','2026-7777','JONEPS individual notice','https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?tendNo=2026&tendSeq=7777','open','2099-12-31')`).run();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('joneps-list-only','joneps','2026-7778','JONEPS list only','https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do','open','2099-12-31')`).run();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('joneps-untrusted-link','joneps','2026-7779','JONEPS untrusted','https://evil.example/notice/7779','open','2099-12-31')`).run();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('joneps-mapped-notice','joneps','2026004851-01','JONEPS mapped notice','https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do','open','2026-12-16')`).run();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('joneps-de-invt-detail','joneps','2026002350-00','JONEPS de-invt individual notice','https://www.joneps.gov.jo/ep/de-invt/selectDetailTendInvit.do?tendNo=2026002350&tendSeq=00&workType=&tendMthodCd=EP0024','open','2099-12-31')`).run();
 const publicDetail=await get('/api/public/contractor/opportunities/joneps-detail-link');
 assert.equal(publicDetail.status,200,'anonymous viewer can read the tender summary');
 assert.equal(publicDetail.data.opportunity.sourceUrl,null,'anonymous detail response must not reveal the official URL');
 const blockedSource=await get('/api/public/contractor/opportunities/joneps-detail-link/official-source');
 assert.equal(blockedSource.status,402,'anonymous viewers cannot open the JONEPS listing from a tender title');
 assert.equal(blockedSource.data.error.code,'TENDER_SUBSCRIPTION_REQUIRED');
 const blockedListingRedirect=await get('/api/public/contractor/opportunities/joneps-detail-link/official-source?redirect=1&listing=1&fallbackUrl='+encodeURIComponent('https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do'));
 assert.equal(blockedListingRedirect.status,402,'anonymous viewers cannot open the official listing');
 const titleClickRedirect=await getAsAdmin('/api/public/contractor/opportunities/joneps-detail-link/official-source?redirect=1&listing=1&fallbackUrl='+encodeURIComponent('https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do'));
 assert.equal(titleClickRedirect.status,302,'title click opens the official listing in the current tab');
 assert.equal(titleClickRedirect.headers.get('location'),'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do');
 const publicListing=await getAsAdmin('/api/public/contractor/opportunities/joneps-detail-link/official-source');
 assert.equal(publicListing.status,404,'entitled users retain the public JONEPS listing fallback');
 assert.equal(publicListing.data.error.code,'INDIVIDUAL_NOTICE_UNAVAILABLE');
 assert.equal(publicListing.data.error.fallbackUrl,'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do');
 const individual=await getAsAdmin('/api/public/contractor/opportunities/joneps-detail-link');
 assert.equal(individual.status,200);
 assert.equal(individual.data.opportunity.sourceUrl,null,'legacy GoodsDetails URLs must not be exposed as working individual notices');
 const official=await getAsAdmin('/api/public/contractor/opportunities/joneps-detail-link/official-source');
 assert.equal(official.status,404);
 assert.equal(official.data.error.code,'INDIVIDUAL_NOTICE_UNAVAILABLE');
 assert.equal(official.data.error.fallbackUrl,'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do');
 assert.equal(official.data.error.tenderTitle,'JONEPS individual notice');
 const subscriberId='joneps-official-source-subscriber';
 try {
  db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
   VALUES(?,?,'x','Tender Subscriber','contractor','JO','free','active')`).run(subscriberId,'joneps-official-subscriber@example.test');
  db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,ends_at)
   VALUES('joneps-official-active-sub',?,'tenders_10','active','manual',?)`).run(subscriberId,Math.floor(Date.now()/1000)+86400);
  const subscriberOfficial=await get('/api/public/contractor/opportunities/joneps-detail-link/official-source',{
   headers:{Cookie:'tpkit_session='+signToken({id:subscriberId,email:'joneps-official-subscriber@example.test'})}
  });
  assert.equal(subscriberOfficial.status,404);
  assert.equal(subscriberOfficial.data.error.fallbackUrl,'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do');
  assert.equal(subscriberOfficial.data.error.tenderTitle,'JONEPS individual notice');
 } finally {
  db.prepare("DELETE FROM subscriptions WHERE id='joneps-official-active-sub'").run();
  db.prepare("DELETE FROM users WHERE id=?").run(subscriberId);
 }
 assert.equal(individual.data.opportunity.applicationUrl,null);
 const listOnly=await getAsAdmin('/api/public/contractor/opportunities/joneps-list-only');
 assert.equal(listOnly.data.opportunity.sourceUrl,null);
 const listOnlyOfficial=await getAsAdmin('/api/public/contractor/opportunities/joneps-list-only/official-source');
 assert.equal(listOnlyOfficial.status,404,'list-only rows must not be presented as individual notices');
 assert.equal(listOnlyOfficial.data.error.code,'INDIVIDUAL_NOTICE_UNAVAILABLE');
 assert.equal(listOnlyOfficial.data.error.fallbackUrl,'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do');
 assert.equal(listOnlyOfficial.data.error.tenderTitle,'JONEPS list only');
 const untrusted=await getAsAdmin('/api/public/contractor/opportunities/joneps-untrusted-link');
 assert.equal(untrusted.data.opportunity.sourceUrl,null);
 const untrustedOfficial=await getAsAdmin('/api/public/contractor/opportunities/joneps-untrusted-link/official-source');
 assert.equal(untrustedOfficial.status,404);
  assert.equal(untrustedOfficial.data.error.code,'INDIVIDUAL_NOTICE_UNAVAILABLE');
  assert.equal(untrustedOfficial.data.error.tenderTitle,'JONEPS untrusted');
 const deInvtViewer=await get('/api/public/contractor/opportunities/joneps-de-invt-detail');
 assert.equal(deInvtViewer.status,200);
 assert.equal(deInvtViewer.data.opportunity.sourceUrl,null,'anonymous viewer must not receive the individual JONEPS URL');
 const deInvtDenied=await get('/api/public/contractor/opportunities/joneps-de-invt-detail/official-source');
 assert.equal(deInvtDenied.status,402,'the de-invt official notice remains subscription-gated');
 const deInvtOfficial=await getAsAdmin('/api/public/contractor/opportunities/joneps-de-invt-detail/official-source');
 assert.equal(deInvtOfficial.status,200);
 assert.equal(deInvtOfficial.data.url,'https://www.joneps.gov.jo/ep/de-invt/selectDetailTendInvit.do?tendNo=2026002350&tendSeq=00&workType=&tendMthodCd=EP0024');
  assert.equal(deInvtOfficial.data.fallback,'verified-individual-notice');
 const mapped=await getAsAdmin('/api/public/contractor/opportunities/joneps-mapped-notice');
 assert.equal(mapped.status,200);
 assert.equal(mapped.data.opportunity.sourceUrl,null,'legacy mapped GoodsDetails links must not be exposed');
 db.prepare("DELETE FROM tender_opportunities WHERE id IN ('joneps-detail-link','joneps-list-only','joneps-untrusted-link','joneps-mapped-notice','joneps-de-invt-detail')").run();
});

test('public contractor market returns per-source status distribution for the full archive',async()=>{
 const db=getDB();
 const rows=[
  ['ssc-open','ssc','open','2099-12-31'],
  ['ssc-closed','ssc','closed','2020-01-01'],
  ['ssc-undated','ssc','open',null],
  ['ssc-undated-closed','ssc','closed',null],
  ['mutah-open','mutah','open','2099-12-31'],
  ['mutah-undated','mutah','open',null]
 ];
 for(const [id,source,status,closing] of rows){
  db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,authority,country,closing_at,source_url,status)
   VALUES(?,?,?,?,?,?,?,?,?)`).run(id,source,id,id,'Test authority','JO',closing,'https://example.gov.jo/tenders',status);
 }
 try{
  const all=await get('/api/public/contractor/opportunities');
  assert.deepEqual(all.data.statusCountsBySource.ssc,{total:4,open:1,closed:1,cancelled:0,undated:2});
  assert.deepEqual(all.data.statusCountsBySource.mutah,{total:2,open:1,closed:0,cancelled:0,undated:1});
 }finally{
  db.prepare("DELETE FROM tender_opportunities WHERE id IN ('ssc-open','ssc-closed','ssc-undated','ssc-undated-closed','mutah-open','mutah-undated')").run();
 }
});
test('public contractor market supports open, closed, cancelled and undated archive filters',async()=>{
 const db=getDB();
 const rows=[
  ['active-future','open','2099-12-31'],
  ['open-no-deadline','open',null],
  ['closed-no-deadline','closed',null],
  ['expired-but-stale-open','open','2020-01-01'],
  ['closed-record','closed','2020-01-01'],
  ['cancelled-record','cancelled','2099-12-31']
 ];
 try {
  for(const [id,status,closing] of rows){
   db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,authority,country,closing_at,source_url,status)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(id,'test-source',id,id,'Test authority','JO',closing,'https://example.gov.jo/tenders',status);
  }
  // Scope every assertion to this test's source. The public feed also contains
  // the intentional JONEPS JSON fallback rows, which are unrelated fixtures.
  const all=await get('/api/public/contractor/opportunities?source=test-source');
  assert.equal(all.data.opportunities.find(item=>item.id==='closed-no-deadline').status,'undated','legacy closed rows without a verified closing date must display as undated');
  assert.deepEqual(all.data.opportunities.map(item=>item.id).sort(),[
   'active-future','cancelled-record','closed-no-deadline','closed-record','expired-but-stale-open','open-no-deadline'
  ].sort(),'default directory includes the full archive for the selected source');
  const open=await get('/api/public/contractor/opportunities?source=test-source&status=open');
  assert.deepEqual(open.data.opportunities.map(item=>item.id).sort(),['active-future']);
  const closed=await get('/api/public/contractor/opportunities?source=test-source&status=closed');
  assert.deepEqual(closed.data.opportunities.map(item=>item.id).sort(),['closed-record','expired-but-stale-open']);
  const cancelled=await get('/api/public/contractor/opportunities?source=test-source&status=cancelled');
  assert.deepEqual(cancelled.data.opportunities.map(item=>item.id),['cancelled-record']);
  const undated=await get('/api/public/contractor/opportunities?source=test-source&status=undated');
  assert.deepEqual(undated.data.opportunities.map(item=>item.id).sort(),['closed-no-deadline','open-no-deadline'].sort());
  assert.equal(all.data.facets.sources['test-source'],6,'source facets count the full archive');
  for(const id of ['active-future','closed-record','cancelled-record','open-no-deadline']){
   const detail=await getAsAdmin('/api/public/contractor/opportunities/'+id);
   assert.equal(detail.status,200,'published archive detail remains available: '+id);
  }
 } finally {
  db.prepare("DELETE FROM tender_opportunities WHERE id IN ('active-future','open-no-deadline','closed-no-deadline','expired-but-stale-open','closed-record','cancelled-record')").run();
 }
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
 assert.ok(ar.data.includes('href="/contractor-erp/index.html"'),'Arabic contractor gateway must open contractor ERP');
 assert.ok(ar.data.includes('href="/erp/buyer-workspace.html"'),'Arabic procurement gateway must open buyer ERP');
 assert.ok(en.data.includes('href="/contractor-erp/index.html"'),'English contractor gateway must open contractor ERP');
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
 assert.ok(page.data.includes('تصفح القوائم والملخصات العامة متاح للجميع'));
 assert.ok(page.data.includes('يتطلب اشتراكاً فعالاً في دليل العطاءات'));
 assert.ok(page.data.includes('Opening an individual notice at its official source'));
 // Copy-button and navigation implementation are covered by source-level regression tests.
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
  db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
    VALUES(?,'ted',?,?,?,'open','2099-12-31')`).run(id,'test-'+id,'Test tender '+id,'https://ted.europa.eu/en/notice/'+number+'/pdf');
  db.prepare(`INSERT INTO tender_opportunity_public_documents(id,opportunity_id,label,document_url,availability)
    VALUES(?,?,? ,?,'public-source-link')`).run('doc-'+id,id,'Notice '+id,'https://ted.europa.eu/en/notice/'+number+'/pdf');
 }
 seedOpportunity('trial-tender-a','111111-2026');
 seedOpportunity('trial-tender-b','222222-2026');
 // Anonymous viewers can read the tender summary, but receive no document metadata or links.
 const detail=await get('/api/public/contractor/opportunities/trial-tender-a');
 assert.equal(detail.status,200);
 assert.equal(detail.data.opportunity.title,'Test tender trial-tender-a');
 assert.equal(detail.data.opportunity.sourceUrl,null);
 assert.deepEqual(detail.data.documents,[]);
 assert.equal(detail.data.requiresSubscription,true);
 assert.equal(detail.data.details.officialNoticeUrl,undefined);
 assert.ok((detail.headers.get('cache-control')||'').includes('no-store'));
 // Admin access retains the full detail payload for operational verification.
 const adminDetail=await getAsAdmin('/api/public/contractor/opportunities/trial-tender-a');
 assert.equal(adminDetail.status,200);
 assert.ok(Array.isArray(adminDetail.data.documents));
 assert.ok(adminDetail.data.documents.every(doc=>!Object.prototype.hasOwnProperty.call(doc,'officialUrl')));
 assert.ok(!JSON.stringify(adminDetail.data.details).includes('officialLinks'));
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

 const subscriberId='test-public-download-subscriber';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','Tender Subscriber','contractor','JO','free','active')`).run(subscriberId,'download-subscriber@example.test');
 db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,ends_at)
  VALUES('test-download-tenders-subscription',?,'tenders_10','active','manual',?)`).run(subscriberId,Math.floor(Date.now()/1000)+86400);
 try {
  const subscriber=await fetch(base+'/api/public/contractor/opportunities/trial-tender-b/documents/doc-trial-tender-b/download',{
   headers:{Cookie:'tpkit_session='+signToken({id:subscriberId,email:'download-subscriber@example.test'})}
  });
  assert.equal(subscriber.status,200,'active Tender Directory subscribers can download available PDFs');
  const pdf=Buffer.from(await subscriber.arrayBuffer());
  assert.ok(pdf.subarray(0,8).toString().startsWith('%PDF-1.'));
  assert.ok(pdf.length>20);
 } finally {
  db.prepare("DELETE FROM subscriptions WHERE id='test-download-tenders-subscription'").run();
  db.prepare("DELETE FROM users WHERE id=?").run(subscriberId);
 }

 // A preview/demo presenter identity is not a paid entitlement.
 const presenterId='legacy_demo_presenter_for_test', presenterEmail='demo-presenter@example.test';
 db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
  VALUES(?,?,'x','MMC Demo Presenter','contractor','JO','free','active')`).run(presenterId,presenterEmail);
 const previousDemoMode=demoConfig.DEMO_MODE;
 try {
  for (const demoMode of [true,false]) {
   demoConfig.DEMO_MODE=demoMode;
   const demoDenied=await fetch(base+'/api/public/contractor/opportunities/trial-tender-b/documents/doc-trial-tender-b/download',{
    headers:{Cookie:'tpkit_session='+signToken({id:presenterId,email:presenterEmail})}
   });
   assert.equal(demoDenied.status,402,'a demo/presenter account without a paid Tender Directory subscription must be denied');
  }
 } finally { demoConfig.DEMO_MODE=previousDemoMode; }
});


test('Mutah official-source endpoint returns the official listing fallback, while detail metadata is canonicalized',async()=>{
 const db=getDB();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('mutah-www-canonical','mutah','mutah-www-canonical','Mutah test tender','https://mutah.edu.jo/Lists/Tenders/Tenders.aspx','open','2099-12-31')`).run();
 try{
  const denied=await get('/api/public/contractor/opportunities/mutah-www-canonical/official-source');
  assert.equal(denied.status,402,'anonymous viewers cannot open the Mutah listing from a tender title');
  assert.equal(denied.data.error.code,'TENDER_SUBSCRIPTION_REQUIRED');
  const official=await getAsAdmin('/api/public/contractor/opportunities/mutah-www-canonical/official-source');
  assert.equal(official.status,404,'entitled users retain the Mutah public listing fallback');
  assert.equal(official.data.error.code,'INDIVIDUAL_NOTICE_UNAVAILABLE');
  assert.equal(official.data.error.fallbackUrl,'https://www.mutah.edu.jo/Lists/Tenders/Tenders.aspx');
  const detail=await getAsAdmin('/api/public/contractor/opportunities/mutah-www-canonical');
  assert.equal(detail.status,200);
  assert.equal(detail.data.opportunity.sourceUrl,'https://www.mutah.edu.jo/Lists/Tenders/Tenders.aspx');
 }finally{
  db.prepare("DELETE FROM tender_opportunities WHERE id='mutah-www-canonical'").run();
 }
});

test('title-click listing redirects use server-owned allowlisted destinations when the browser sends no fallback',async()=>{
 const db=getDB();
 const listings=[
  ['dgmarket_jo','https://www.dgmarket.in/NoticeList?country=jo'],
  ['jprc','https://www.jopetrol.com.jo/ar/modules/tenders'],
  ['apc','https://arabpotash.com/EN/Modules/Tenders'],
  ['joneps','https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do'],
  ['mutah','https://www.mutah.edu.jo/Lists/Tenders/Tenders.aspx'],
  ['modee','https://modee.gov.jo/AR/Modules/AdvancedTenders'],
  ['moa','https://www.moa.gov.jo/ar/modules/tenders'],
  ['yu','https://tendering.yu.edu.jo/tendering/'],
  ['moj','https://www.moj.gov.jo/AR/List/%D8%A7%D9%84%D8%A7%D8%B9%D9%84%D8%A7%D9%86%D8%A7%D8%AA'],
  ['mol','https://www.mol.gov.jo/En/Modules/Tenders'],
  ['moh','https://www.moh.gov.jo/ar/modules/tenders']
 ];
 for(const [key] of listings){
  db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
   VALUES(?,?,?,?,'https://example.invalid/source','open','2099-12-31')`).run('listing-fallback-'+key,key,'listing-'+key,'Listing fallback '+key);
 }
 try{
  const anonymous=await get('/api/public/contractor/opportunities/listing-fallback-apc/official-source?redirect=1&listing=1');
  assert.equal(anonymous.status,402,'listing fallback remains behind the Tender Directory subscription gate');
  for(const [key,expected] of listings){
   const usesTitleCopyListing=['joneps','mutah','modee','moa','yu','moj','mol'].includes(key);
   const query=usesTitleCopyListing?'&listing=1':'&fallbackUrl='+encodeURIComponent(expected);
   const response=await getAsAdmin('/api/public/contractor/opportunities/listing-fallback-'+key+'/official-source?redirect=1'+query);
   assert.equal(response.status,302,key+(usesTitleCopyListing?' must use its official listing so the copied tender title can be pasted into source search':' must use its source-specific fallback only when no individual notice is available'));
   assert.equal(response.headers.get('location'),expected,key+' must use its allowlisted official destination');
  }
  const invalidClientFallback=await getAsAdmin('/api/public/contractor/opportunities/listing-fallback-apc/official-source?redirect=1&fallbackUrl='+encodeURIComponent('https://evil.example/'));
  assert.equal(invalidClientFallback.status,404,'an invalid client URL must never be used as an official-source fallback');
 }finally{
  db.prepare("DELETE FROM tender_opportunities WHERE id LIKE 'listing-fallback-%'").run();
 }
});

test('DGMarket Jordan official notice route opens the exact verified individual page for an entitled subscriber',async()=>{
 const db=getDB();
 const officialUrl='https://www.dgmarket.in/Notice/119334089';
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('dgmarket-jo-official-route','dgmarket_jo','119334089','Jordan DGMarket official notice',?,'open','2099-12-31')`).run(officialUrl);
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('dgmarket-jo-untrusted-route','dgmarket_jo','119334090','Untrusted DGMarket link','https://evil.example/Notice/119334090','open','2099-12-31')`).run();
 const anonymous=await get('/api/public/contractor/opportunities/dgmarket-jo-official-route/official-source');
 assert.equal(anonymous.status,402,'official notice navigation remains subscription gated');
 assert.equal(anonymous.data.error.code,'TENDER_SUBSCRIPTION_REQUIRED');
 const admin=await getAsAdmin('/api/public/contractor/opportunities/dgmarket-jo-official-route/official-source');
 assert.equal(admin.status,200,'administrator can resolve the official DGMarket notice');
 assert.equal(admin.data.url,officialUrl,'route must return the exact saved individual notice URL');
 assert.equal(admin.data.fallback,'verified-aggregator-notice');
 assert.equal(admin.data.noticeType,'aggregator');
 assert.equal(admin.data.sourceName,'DGMarket');
 const subscriberId='dgmarket-official-route-subscriber';
 try {
  db.prepare(`INSERT INTO users(id,email,password_hash,name,role,country,plan_key,account_status)
   VALUES(?,?,'x','DGMarket Subscriber','contractor','JO','free','active')`).run(subscriberId,'dgmarket-official-route@example.test');
  db.prepare(`INSERT INTO subscriptions(id,user_id,plan_key,status,source,ends_at)
   VALUES('dgmarket-official-route-sub',?,'tenders_10','active','manual',?)`).run(subscriberId,Math.floor(Date.now()/1000)+86400);
  const subscriber=await get('/api/public/contractor/opportunities/dgmarket-jo-official-route/official-source',{
   headers:{Cookie:'tpkit_session='+signToken({id:subscriberId,email:'dgmarket-official-route@example.test'})}
  });
  assert.equal(subscriber.status,200,'active subscriber must not receive OFFICIAL_NOTICE_UNAVAILABLE');
  assert.equal(subscriber.data.url,officialUrl);
 } finally {
  db.prepare("DELETE FROM subscriptions WHERE id='dgmarket-official-route-sub'").run();
  db.prepare("DELETE FROM users WHERE id=?").run(subscriberId);
 }
 const untrusted=await getAsAdmin('/api/public/contractor/opportunities/dgmarket-jo-untrusted-route/official-source');
 assert.equal(untrusted.status,404,'untrusted hosts must remain blocked');
 assert.equal(untrusted.data.error.code,'OFFICIAL_NOTICE_UNAVAILABLE');
 db.prepare("DELETE FROM tender_opportunities WHERE id IN ('dgmarket-jo-official-route','dgmarket-jo-untrusted-route')").run();
});


test('DGMarket title navigation ignores listing mode and redirects to the verified individual notice',async()=>{
 const db=getDB();
 const individual='https://www.dgmarket.in/Notice/119334089';
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('dgmarket-title-click','dgmarket_jo','119334089','DGMarket title-click regression',?,'open','2099-12-31')`).run(individual);
 try{
  const response=await fetch(base+'/api/public/contractor/opportunities/dgmarket-title-click/official-source?redirect=1&listing=1',{headers:seedAdmin(),redirect:'manual'});
  assert.equal(response.status,302);
  assert.equal(response.headers.get('location'),individual,'DGMarket title click must preserve the individual notice even if a listing flag is supplied');
 }finally{
  db.prepare("DELETE FROM tender_opportunities WHERE id='dgmarket-title-click'").run();
 }
});

test('native official-source redirects preserve public listings and block paid individual notices',async()=>{
 const db=getDB();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('redirect-joneps-list','joneps','redirect-joneps-list','Redirect JONEPS listing','https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do','open','2099-12-31')`).run();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('redirect-mutah-list','mutah','redirect-mutah-list','Redirect Mutah listing','https://www.mutah.edu.jo/Lists/Tenders/Tenders.aspx','open','2099-12-31')`).run();
 db.prepare(`INSERT INTO tender_opportunities(id,source_key,external_id,title,source_url,status,closing_at)
  VALUES('redirect-dgmarket-notice','dgmarket_jo','119334089','Redirect DGMarket notice','https://www.dgmarket.in/Notice/119334089','open','2099-12-31')`).run();
 try{
  const joneps=await fetch(base+'/api/public/contractor/opportunities/redirect-joneps-list/official-source?redirect=1',{redirect:'manual'});
  assert.equal(joneps.status,402,'anonymous viewers must not reach the JONEPS listing through a tender title');
  assert.match(joneps.headers.get('content-type')||'',/text\/html/);
  const mutah=await fetch(base+'/api/public/contractor/opportunities/redirect-mutah-list/official-source?redirect=1',{redirect:'manual'});
  assert.equal(mutah.status,402,'anonymous viewers must not reach the Mutah listing through a tender title');
  assert.match(mutah.headers.get('content-type')||'',/text\/html/);
  const protectedNotice=await fetch(base+'/api/public/contractor/opportunities/redirect-dgmarket-notice/official-source?redirect=1',{redirect:'manual'});
  assert.equal(protectedNotice.status,402,'public viewers must not be redirected to a paid individual notice');
  assert.match(protectedNotice.headers.get('content-type')||'',/text\/html/);
  const html=await protectedNotice.text();
  assert.match(html,/يتطلب فتح الإعلان اشتراك دليل العطاءات/);
  assert.match(html,/register\.html\?purpose=tenders/);
  assert.doesNotMatch(html,/dgmarket\.in\/Notice/);

  const adminHeaders=seedAdmin();
  const entitledJoneps=await fetch(base+'/api/public/contractor/opportunities/redirect-joneps-list/official-source?redirect=1',{headers:adminHeaders,redirect:'manual'});
  assert.equal(entitledJoneps.status,302,'entitled users must be redirected to the JONEPS fallback');
  assert.equal(entitledJoneps.headers.get('location'),'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do');
  const entitledMutah=await fetch(base+'/api/public/contractor/opportunities/redirect-mutah-list/official-source?redirect=1',{headers:adminHeaders,redirect:'manual'});
  assert.equal(entitledMutah.status,302,'entitled users must be redirected to the Mutah fallback');
  assert.equal(entitledMutah.headers.get('location'),'https://www.mutah.edu.jo/Lists/Tenders/Tenders.aspx');
  const entitledNotice=await fetch(base+'/api/public/contractor/opportunities/redirect-dgmarket-notice/official-source?redirect=1',{headers:adminHeaders,redirect:'manual'});
  assert.equal(entitledNotice.status,302,'entitled users must be redirected to the verified individual notice');
  assert.equal(entitledNotice.headers.get('location'),'https://www.dgmarket.in/Notice/119334089');
 }finally{
  db.prepare("DELETE FROM tender_opportunities WHERE id IN ('redirect-joneps-list','redirect-mutah-list','redirect-dgmarket-notice')").run();
 }
});
