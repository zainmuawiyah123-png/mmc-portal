'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('fs'),path=require('path');
const Database=require('better-sqlite3');
test('site operations migration creates all project-scoped tables and is idempotent',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../src/migrate.js'),'utf8');
 const a=src.indexOf('function upgradeMmcAiSiteOperations(db) {'),b=src.indexOf('\nfunction migrate(',a);
 assert.ok(a>=0&&b>a);const body=src.slice(a,b);
 assert.doesNotMatch(body,/db\.exec\(\\`/);
 assert.match(src,/upgradeMmcAiSiteOperations\(db\)/);
 const db=new Database(':memory:');
 try{
  db.exec("CREATE TABLE ai_projects(id TEXT PRIMARY KEY); CREATE TABLE users(id TEXT PRIMARY KEY);");
  new Function('db',body.replace('function upgradeMmcAiSiteOperations(db) {','').replace(/\n}\s*$/,'')+';')(db);
  const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name);
  for(const name of ['ai_site_requests','ai_site_diaries','ai_site_meetings','ai_site_meeting_actions','ai_delay_events','ai_bim_clash_runs'])assert.ok(tables.includes(name),name);
  new Function('db',body.replace('function upgradeMmcAiSiteOperations(db) {','').replace(/\n}\s*$/,'')+';')(db);
 }finally{db.close();}
});
