'use strict';
function hasCol(db,table,column){return db.prepare(`PRAGMA table_info(${table})`).all().some(x=>x.name===column);}
function up(db){
 if(!hasCol(db,'contractor_erp_employees','payroll_approved_at')) db.exec('ALTER TABLE contractor_erp_employees ADD COLUMN payroll_approved_at INTEGER');
 if(!hasCol(db,'contractor_erp_employees','payroll_approved_by')) db.exec('ALTER TABLE contractor_erp_employees ADD COLUMN payroll_approved_by TEXT REFERENCES users(id) ON DELETE SET NULL');
}
module.exports={name:'contractor_payroll_employee_approval',up};
