'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const FILE_RE = /^(\d{3,})_([a-z0-9_-]+)\.js$/i;
function listMigrations(dir=__dirname) {
  return fs.readdirSync(dir).map(f=>({f,m:FILE_RE.exec(f)})).filter(x=>x.m).map(x=>{
    const file=path.join(dir,x.f), mod=require(file);
    if(typeof mod.up!=='function') throw new Error('Migration must export up(db): '+x.f);
    return {version:Number(x.m[1]),name:x.m[2],file,up:mod.up,checksum:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
  }).sort((a,b)=>a.version-b.version);
}
function ensureTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL,
    applied_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`);
}
function backupBefore(db,backupDir,version) {
  if(!backupDir) return null;
  fs.mkdirSync(backupDir,{recursive:true});
  const stamp=new Date().toISOString().replace(/[:.]/g,'-');
  const target=path.join(backupDir,`pre-migration-${String(version).padStart(3,'0')}-${stamp}.db`);
  db.exec(`VACUUM INTO '${target.replace(/'/g,"''")}'`);
  const old=fs.readdirSync(backupDir).filter(f=>f.startsWith('pre-migration-')).sort();
  old.slice(0,Math.max(0,old.length-5)).forEach(f=>{try{fs.unlinkSync(path.join(backupDir,f));}catch(_){}});
  return target;
}
function runMigrations(db,opts={}) {
  const log=opts.log||(()=>{});
  ensureTable(db);
  const all=listMigrations(opts.dir);
  const done=new Map(db.prepare('SELECT version,checksum,name FROM schema_migrations').all().map(r=>[r.version,r]));
  for(const m of all) {
    const prev=done.get(m.version);
    if(prev&&prev.checksum!==m.checksum) throw new Error(`Migration ${m.version} was changed after application; add a new migration.`);
  }
  const pending=all.filter(m=>!done.has(m.version));
  if(!pending.length) return {applied:[],backup:null};
  const backup=backupBefore(db,opts.backupDir,pending[0].version);
  if(backup) log('[migrations] backup: '+backup);
  const applied=[];
  for(const m of pending) {
    db.exec('BEGIN IMMEDIATE');
    try {
      m.up(db);
      db.prepare('INSERT INTO schema_migrations(version,name,checksum) VALUES(?,?,?)').run(m.version,m.name,m.checksum);
      db.exec('COMMIT'); applied.push(m.version); log('[migrations] applied '+m.version+'_'+m.name);
    } catch(e) {
      try{db.exec('ROLLBACK');}catch(_){}
      e.message=`Migration ${m.version}_${m.name} rolled back: ${e.message}`;
      throw e;
    }
  }
  return {applied,backup};
}
module.exports={runMigrations,listMigrations};
