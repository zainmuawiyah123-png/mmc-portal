'use strict';
function up(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS consulting_firm_tender_entitlements(
   firm_id TEXT PRIMARY KEY REFERENCES consulting_firms(id) ON DELETE CASCADE,
   first_tender_id TEXT NOT NULL UNIQUE REFERENCES consulting_firm_tenders(id) ON DELETE RESTRICT,
   claimed_at INTEGER NOT NULL DEFAULT(unixepoch())
  );
  INSERT OR IGNORE INTO consulting_firm_tender_entitlements(firm_id,first_tender_id,claimed_at)
  SELECT t.firm_id,t.id,t.created_at FROM consulting_firm_tenders t
  WHERE t.id=(SELECT x.id FROM consulting_firm_tenders x WHERE x.firm_id=t.firm_id ORDER BY x.created_at,x.id LIMIT 1);
 `);
}
module.exports={name:'consulting_first_tender_entitlement',up};
