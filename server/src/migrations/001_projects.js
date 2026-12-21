'use strict';
const crypto=require('crypto');
const STATUSES="('planning','tendering','awarded','in_progress','completed','closed','cancelled')";
function hasCol(db,table,col){return db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===col);}
function year(ts){return new Date((ts||Math.floor(Date.now()/1000))*1000).getUTCFullYear();}
function up(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects(
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      name_en TEXT,
      status TEXT NOT NULL DEFAULT 'planning' CHECK(status IN ${STATUSES}),
      currency TEXT,budget REAL,country TEXT,location TEXT,
      request_id TEXT REFERENCES project_requests(id) ON DELETE SET NULL,
      tender_id TEXT REFERENCES tenders(id) ON DELETE SET NULL,
      ai_project_id TEXT REFERENCES ai_projects(id) ON DELETE SET NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(org_id,code)
    );
    CREATE INDEX IF NOT EXISTS idx_projects_org ON projects(org_id,status,updated_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_request ON projects(request_id) WHERE request_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_tender ON projects(tender_id) WHERE tender_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_ai ON projects(ai_project_id) WHERE ai_project_id IS NOT NULL;
  `);
  for(const t of ['project_awards','purchase_orders','project_invoices']){
    if(!hasCol(db,t,'project_id')) db.exec(`ALTER TABLE ${t} ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_project ON ${t}(project_id)`);
  }
  const seq=new Map();
  function code(org,ts){
    const y=year(ts),key=org+'|'+y;
    if(!seq.has(key)) seq.set(key,db.prepare('SELECT COUNT(*) n FROM projects WHERE org_id=? AND code LIKE ?').get(org,`PRJ-${y}-%`).n);
    seq.set(key,seq.get(key)+1);
    return `PRJ-${y}-${String(seq.get(key)).padStart(4,'0')}`;
  }
  const insert=db.prepare(`INSERT INTO projects(id,org_id,code,name,name_en,status,currency,budget,country,location,request_id,tender_id,created_by,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const id=()=> 'prj_'+crypto.randomUUID();
  const hasAward=db.prepare('SELECT 1 FROM project_awards WHERE tender_id=? LIMIT 1');
  const tenderExists=db.prepare('SELECT 1 FROM tenders WHERE id=?');
  for(const r of db.prepare('SELECT * FROM project_requests ORDER BY created_at,id').all()){
    const tid=r.tender_id&&tenderExists.get(r.tender_id)?r.tender_id:null;
    const status=r.status==='cancelled'?'cancelled':tid?(hasAward.get(tid)?'awarded':'tendering'):'planning';
    insert.run(id(),r.org_id,code(r.org_id,r.created_at),r.title,r.title_en||null,status,r.currency||null,r.budget??null,r.country||null,r.location||null,r.id,tid,r.requester_id||null,r.created_at,r.updated_at||r.created_at);
  }
  const orphan=db.prepare(`SELECT t.* FROM tenders t WHERE t.org_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM projects p WHERE p.tender_id=t.id)
    AND (COALESCE(t.procurement_status,'private')<>'private' OR EXISTS(SELECT 1 FROM project_awards a WHERE a.tender_id=t.id))
    ORDER BY t.created_at,t.id`).all();
  for(const t of orphan){
    const status=hasAward.get(t.id)?'awarded':'tendering';
    insert.run(id(),t.org_id,code(t.org_id,t.created_at),t.name,t.name_en||null,status,null,null,t.country||null,null,null,t.id,t.user_id||null,t.created_at,t.updated_at||t.created_at);
  }
  db.exec(`
    UPDATE project_awards SET project_id=(SELECT p.id FROM projects p WHERE p.tender_id=project_awards.tender_id AND p.org_id=project_awards.org_id) WHERE project_id IS NULL;
    UPDATE purchase_orders SET project_id=(SELECT a.project_id FROM project_awards a WHERE a.id=purchase_orders.award_id) WHERE project_id IS NULL;
    UPDATE project_invoices SET project_id=(SELECT a.project_id FROM project_awards a WHERE a.id=project_invoices.award_id) WHERE project_id IS NULL;
  `);
}
module.exports={name:'projects',up};
