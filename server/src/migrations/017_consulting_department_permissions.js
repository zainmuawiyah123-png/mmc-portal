'use strict';
function up(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS consulting_firm_member_permissions (
   firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
   member_id TEXT NOT NULL REFERENCES consulting_firm_members(id) ON DELETE CASCADE,
   department TEXT NOT NULL CHECK(department IN ('technical','procurement','contracts','finance','hr','admin')),
   can_view INTEGER NOT NULL DEFAULT 0 CHECK(can_view IN (0,1)),
   can_manage INTEGER NOT NULL DEFAULT 0 CHECK(can_manage IN (0,1)),
   updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
   PRIMARY KEY(member_id,department),
   CHECK(can_manage=0 OR can_view=1)
  );
  CREATE INDEX IF NOT EXISTS idx_consulting_member_permissions_firm ON consulting_firm_member_permissions(firm_id,department);
 `);
}
module.exports={name:'consulting_department_permissions',up};
