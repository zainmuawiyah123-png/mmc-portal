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
process.env.BCRYPT_ROUNDS='4';
process.env.TED_RELAY_URL='http://ted-relay.test/fetch';
process.env.TED_RELAY_TOKEN='test-relay-token';
const {migrate}=require('../src/migrate');
const {createApp}=require('../src/index');
const {getDB,closeDB}=require('../src/db');
let server,base;
async function get(url){const r=await fetch(base+url,{redirect:'manual'});const type=r.headers.get('content-type')||'';return {status:r.status,data:type.includes('application/json')?await r.json():await r.text(),headers:r.headers};}
test.before(async()=>{migrate(process.env.DB_PATH);const app=createApp();await new Promise(resolve=>{server=app.listen(0,'127.0.0.1',()=>{base='http://127.0.0.1:'+server.address().port;resolve();});});});
test.after(async()=>{await new Promise(resolve=>server.close(resolve));closeDB();fs.rmSync(TMP,{recursive:true,force:true});});
test('public browse feeds are readable without a session and return safe collection shapes',async()=>{
 const p=await get('/api/public/procurement/tenders');
 const c=await get('/api/public/contractor/opportunities');
 const s=await get('/api/public/consulting/requests');
 const sf=await get('/api/public/consulting/firm-tenders');
 assert.equal(p.status,200);assert.ok(Array.isArray(p.data.tenders));assert.equal(typeof p.data.count,'number');
 assert.equal(c.status,200);assert.ok(Array.isArray(c.data.opportunities));assert.equal(typeof c.data.count,'number');
 assert.equal(s.status,200);assert.ok(Array.isArray(s.data.requests));assert.equal(typeof s.data.count,'number');
 assert.equal(sf.status,200);assert.ok(Array.isArray(sf.data.tenders));assert.equal(typeof sf.data.count,'number');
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
 assert.ok(ar.data.includes('href="/bid/"'));assert.ok(ar.data.includes('href="/procurement/"'));
 assert.ok(en.data.includes('href="/bid/"'));assert.ok(en.data.includes('href="/consulting/"'));
 const legacy=await get('/public-browse/consultant.html');assert.equal(legacy.status,302);assert.equal(legacy.headers.get('location'),'/consulting/');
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


test('public TED opportunity details hide restricted document and submission URLs',async()=>{
 const db=getDB(),id='ted-public-details-'+Date.now(),url='https://ted.europa.eu/en/notice/900003-2026/pdf';
 const details={source:'TED',officialLinks:[{title:'Official TED notice PDF',url,format:'pdf'}],
  procurementDocuments:[
   {title:'Public document',url:'https://ted.europa.eu/en/notice/900003-2026/pdf',access:'public'},
   {title:'Restricted document',url:'https://ted.europa.eu/restricted/private-file',access:'restricted'}
  ],submissionUrl:'https://ted.europa.eu/submission/private'};
 db.prepare(`INSERT INTO tender_opportunities (id,source_key,external_id,title,authority,country,source_url,status,language,details_json)
  VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id,'ted',id,'TED privacy fixture','TED','INT',url,'open','en',JSON.stringify(details));
 try{
  const response=await get('/api/public/contractor/opportunities/'+id);
  assert.equal(response.status,200);
  const serialized=JSON.stringify(response.data.details);
  assert.ok(!serialized.includes('restricted/private-file'));
  assert.ok(!serialized.includes('submission/private'));
  assert.equal(response.data.details.procurementDocuments.length,1);
  assert.equal(response.data.details.procurementDocuments[0].access,'public');
 }finally{db.prepare('DELETE FROM tender_opportunities WHERE id=?').run(id);}
});

test('TED public download uses Frankfurt relay once, stores a real PDF, and serves cache on repeat',async()=>{
 const db=getDB(), token='ted-public-'+Date.now(), opportunityId='ted-opp-'+token, documentId='ted-doc-'+token;
 const documentUrl='https://ted.europa.eu/en/notice/806685-2026/pdf', bytes=Buffer.from('%PDF-1.7\nTED relay fixture\n');
 db.prepare(`INSERT INTO tender_opportunities (id,source_key,external_id,title,authority,country,source_url,status,language) VALUES (?,?,?,?,?,?,?,?,?)`).run(opportunityId,'ted',token,'TED public fixture','TED','INT',documentUrl,'open','en');
 db.prepare(`INSERT INTO tender_opportunity_public_documents (id,opportunity_id,label,document_url,availability) VALUES (?,?,?,?,?)`).run(documentId,opportunityId,'TED notice PDF',documentUrl,'public-source-link');
 const originalFetch=global.fetch; let relayRequests=0;
 global.fetch=async(url,options)=>{if(String(url)===process.env.TED_RELAY_URL){relayRequests++;assert.equal(options.method,'POST');assert.equal(options.headers.Authorization,'Bearer test-relay-token');return new Response(bytes,{status:200,headers:{'content-type':'application/pdf'}});}return originalFetch(url,options);};
 const downloadPath='/api/public/contractor/opportunities/'+opportunityId+'/documents/'+documentId+'/download';
 try {
  const head=await fetch(base+downloadPath,{method:'HEAD',redirect:'manual'});assert.equal(head.status,200);assert.equal(head.headers.get('x-mmc-document-cache'),'stored');assert.equal((await head.arrayBuffer()).byteLength,0);
  const stored=db.prepare('SELECT storage_key,storage_driver,content_type,file_size,checksum_sha256,downloaded_at FROM tender_opportunity_public_documents WHERE id=?').get(documentId);
  assert.equal(stored.storage_key,'public-tenders/ted/'+documentId+'.pdf');assert.ok(stored.storage_driver);assert.equal(stored.content_type,'application/pdf');assert.equal(stored.file_size,bytes.length);assert.ok(stored.checksum_sha256);assert.ok(stored.downloaded_at);
  const first=await fetch(base+downloadPath,{redirect:'manual'});assert.equal(first.status,200);assert.equal(first.headers.get('x-mmc-document-cache'),'hit');const firstBytes=Buffer.from(await first.arrayBuffer());assert.ok(firstBytes.subarray(0,5).equals(Buffer.from('%PDF-')));assert.deepEqual(firstBytes,bytes);
  const second=await fetch(base+downloadPath,{redirect:'manual'});assert.equal(second.status,200);assert.equal(second.headers.get('x-mmc-document-cache'),'hit');assert.deepEqual(Buffer.from(await second.arrayBuffer()),bytes);assert.equal(relayRequests,1);
 } finally {global.fetch=originalFetch;db.prepare('DELETE FROM tender_opportunities WHERE id=?').run(opportunityId);}
});
test('TED HEAD does not report success when relay is missing or returns non-PDF',async()=>{
 const db=getDB(), token='ted-head-'+Date.now(), opportunityId='ted-head-opp-'+token, documentId='ted-head-doc-'+token;
 const documentUrl='https://ted.europa.eu/en/notice/806685-2026/pdf';
 db.prepare(`INSERT INTO tender_opportunities (id,source_key,external_id,title,authority,country,source_url,status,language) VALUES (?,?,?,?,?,?,?,?,?)`).run(opportunityId,'ted',token,'TED HEAD fixture','TED','INT',documentUrl,'open','en');
 db.prepare(`INSERT INTO tender_opportunity_public_documents (id,opportunity_id,label,document_url,availability) VALUES (?,?,?,?,?)`).run(documentId,opportunityId,'TED HEAD PDF',documentUrl,'public-source-link');
 const originalFetch=global.fetch, downloadPath='/api/public/contractor/opportunities/'+opportunityId+'/documents/'+documentId+'/download';
 try {
  delete process.env.TED_RELAY_URL;delete process.env.TED_RELAY_TOKEN;const missing=await fetch(base+downloadPath,{method:'HEAD',redirect:'manual'});assert.equal(missing.status,503);assert.notEqual(missing.status,200);
  process.env.TED_RELAY_URL='http://ted-relay.test/fetch';process.env.TED_RELAY_TOKEN='test-relay-token';global.fetch=async(url)=>String(url)===process.env.TED_RELAY_URL?new Response('<html>waf challenge</html>',{status:200,headers:{'content-type':'text/html'}}):originalFetch(url);
  const invalid=await fetch(base+downloadPath,{method:'HEAD',redirect:'manual'});assert.equal(invalid.status,502);assert.notEqual(invalid.status,200);assert.equal(db.prepare('SELECT storage_key FROM tender_opportunity_public_documents WHERE id=?').get(documentId).storage_key,null);
 } finally {process.env.TED_RELAY_URL='http://ted-relay.test/fetch';process.env.TED_RELAY_TOKEN='test-relay-token';global.fetch=originalFetch;db.prepare('DELETE FROM tender_opportunities WHERE id=?').run(opportunityId);}
});
