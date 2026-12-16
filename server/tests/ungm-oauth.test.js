'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'mmc-ungm-oauth-'));
process.env.NODE_ENV='test';
process.env.DB_PATH=path.join(TMP,'test.db');
process.env.UPLOAD_DIR=path.join(TMP,'uploads');
process.env.BACKUP_DIR=path.join(TMP,'backups');
process.env.JWT_SECRET='ungm-oauth-test-secret';
process.env.UNGM_CLIENT_ID='test-client';
process.env.UNGM_CLIENT_SECRET='test-secret';
process.env.UNGM_REDIRECT_URI='https://mmc.example/api/opportunities/admin/ungm/oauth/callback';
process.env.UNGM_TOKEN_ENCRYPTION_KEY=Buffer.alloc(32,7).toString('base64');
const {migrate}=require('../src/migrate');
const {getDB,closeDB}=require('../src/db');
migrate(process.env.DB_PATH);
const db=getDB();
const oauth=require('../src/lib/ungm-oauth');
const adminId='admin-ungm-test';
db.prepare("INSERT INTO users (id,email,password_hash,name,role,account_status) VALUES (?,?,?,?,?,?)")
 .run(adminId,'admin-ungm@example.test','not-a-real-password-hash','Test Admin','admin','active');

test('UNGM OAuth authorization is admin-bound, single-use and stores rotated credentials encrypted',async()=>{
 const originalFetch=global.fetch;
 const calls=[];
 global.fetch=async(url,options)=>{
  calls.push({url,body:String(options.body)});
  return new Response(JSON.stringify({access_token:'access-secret-value',refresh_token:'refresh-secret-value',expires_in:3600}),{status:200,headers:{'content-type':'application/json'}});
 };
 try{
  const authorizationUrl=oauth.beginAuthorization(adminId);
  const authUrl=new URL(authorizationUrl);
  assert.equal(authUrl.origin,'https://www.ungm.org');
  assert.ok(authUrl.searchParams.get('state'));
  assert.equal(authUrl.searchParams.get('redirect_uri'),process.env.UNGM_REDIRECT_URI);
  const state=authUrl.searchParams.get('state');
  assert.equal(await oauth.completeAuthorization(state,'authorization-code-test'),adminId);
  assert.equal(calls.length,1);
  assert.match(calls[0].body,/grant_type=authorization_code/);
  const stored=db.prepare('SELECT access_token_enc,refresh_token_enc FROM ungm_oauth_tokens WHERE id=?').get('primary');
  assert.ok(stored.access_token_enc&&!stored.access_token_enc.includes('access-secret-value'));
  assert.ok(stored.refresh_token_enc&&!stored.refresh_token_enc.includes('refresh-secret-value'));
  assert.equal(await oauth.getValidAccessToken(),'access-secret-value');
  await assert.rejects(()=>oauth.completeAuthorization(state,'authorization-code-replay'),/invalid, expired, or already used/);
 }finally{global.fetch=originalFetch;}
});

test('UNGM OAuth rejects an inactive or non-admin initiating account',()=>{
 db.prepare("UPDATE users SET role='contractor' WHERE id=?").run(adminId);
 assert.throws(()=>oauth.beginAuthorization(adminId),/administrator/i);
});

test.after(()=>{closeDB();fs.rmSync(TMP,{recursive:true,force:true});});
