'use strict';
function up(db){
 db.exec(`
  INSERT OR IGNORE INTO consulting_firm_member_permissions
   (firm_id,member_id,department,can_view,can_manage,updated_by)
  SELECT m.firm_id,m.id,d.department,1,1,m.user_id
  FROM consulting_firm_members m
  JOIN consulting_firms f ON f.id=m.firm_id
  CROSS JOIN (
   SELECT 'technical' department UNION ALL SELECT 'procurement' UNION ALL
   SELECT 'contracts' UNION ALL SELECT 'finance' UNION ALL
   SELECT 'hr' UNION ALL SELECT 'admin'
  ) d
  WHERE m.member_role='owner' AND m.status='active';
 `);
}
module.exports={name:'consulting_owner_permissions',up};
