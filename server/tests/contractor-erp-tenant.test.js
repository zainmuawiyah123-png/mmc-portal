'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Database=require('better-sqlite3');

function setup(){
 const db=new Database(':memory:');db.pragma('foreign_keys=ON');
 db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT UNIQUE); INSERT INTO users(id,email) VALUES('u1','u1@test'),('u2','u2@test');");
 for(const n of [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]) {
  const mod=require('../src/migrations/'+String(n).padStart(3,'0')+'_'+({
   1:'projects',2:'erp_foundation',3:'erp_accounting',4:'erp_trade_billing',5:'erp_tenant_integrity',6:'erp_accounting_integrity',7:'erp_allocation_parent_integrity',8:'erp_posted_record_immutability',9:'erp_inventory_assets',10:'erp_payroll',11:'contractor_erp_tenant',12:'contractor_erp_integrity',13:'erp_multi_currency',14:'contractor_payroll_multi_currency',15:'department_access_foundation',16:'contractor_payroll_employee_approval'
  })[n]);
  mod.up(db);
 }
 return db;
}
test('contractor ERP data cannot cross company tenant boundaries',()=>{
 const db=setup();
 db.prepare("INSERT INTO contractor_companies(id,name,created_by) VALUES('c1','One','u1'),('c2','Two','u2')").run();
 db.prepare("INSERT INTO contractor_company_members(company_id,user_id,role) VALUES('c1','u1','manager'),('c2','u2','manager')").run();
 db.prepare("INSERT INTO contractor_erp_departments(id,company_id,name) VALUES('d1','c1','Finance')").run();
 db.prepare("INSERT INTO contractor_erp_employees(id,company_id,full_name,department_id) VALUES('e1','c1','Employee','d1')").run();
 db.prepare("INSERT INTO contractor_erp_accounts(id,company_id,code,name,account_type) VALUES('a1','c1','1000','Cash','asset'),('a2','c2','1000','Cash','asset')").run();
 db.prepare("INSERT INTO contractor_erp_journals(id,company_id,journal_number,journal_date,description,currency,created_by) VALUES('j1','c1','J1','2026-12-21','Opening','JOD','u1')").run();
 assert.throws(()=>db.prepare("INSERT INTO contractor_erp_journal_lines(id,company_id,journal_id,account_id,debit,credit) VALUES('bad','c1','j1','a2',10,0)").run(),/FOREIGN KEY constraint failed/);
 assert.throws(()=>db.prepare("INSERT INTO contractor_erp_employees(id,company_id,full_name,department_id) VALUES('e2','c2','Cross','d1')").run(),/FOREIGN KEY constraint failed/);
 db.close();
});
test('posted journals and payroll runs are immutable',()=>{
 const db=setup();
 db.prepare("INSERT INTO contractor_companies(id,name,created_by) VALUES('c1','One','u1')").run();
 db.prepare("INSERT INTO contractor_company_members(company_id,user_id,role) VALUES('c1','u1','manager')").run();
 db.prepare("INSERT INTO contractor_erp_journals(id,company_id,journal_number,journal_date,description,currency,created_by,status) VALUES('j1','c1','J1','2026-12-21','Posted','JOD','u1','posted')").run();
 db.prepare("INSERT INTO contractor_payroll_runs(id,company_id,period,currency,created_by,status) VALUES('p1','c1','2026-12','JOD','u1','posted')").run();
 assert.throws(()=>db.prepare("UPDATE contractor_erp_journals SET description='tamper' WHERE id='j1'").run(),/immutable/);
 assert.throws(()=>db.prepare("UPDATE contractor_payroll_runs SET total_net=999 WHERE id='p1'").run(),/immutable/);
 db.close();
});
