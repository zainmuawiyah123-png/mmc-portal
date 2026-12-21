'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Database=require('better-sqlite3');
test('contractor ERP migration creates isolated company, accounting and HR tables',()=>{
 const db=new Database(':memory:');db.pragma('foreign_keys=ON');
 db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT UNIQUE); INSERT INTO users(id,email) VALUES('u1','u1@test'),('u2','u2@test');");
 require('../src/migrations/011_contractor_erp_tenant').up(db);
 require('../src/migrations/012_contractor_erp_integrity').up(db);
 require('../src/migrations/017_contractor_inventory_assets').up(db);
 const tables=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name));
 for(const t of ['contractor_companies','contractor_company_members','contractor_erp_departments','contractor_erp_employees','contractor_erp_accounts','contractor_erp_journals','contractor_erp_journal_lines','contractor_payroll_compensation','contractor_payroll_runs','contractor_payroll_lines','contractor_erp_warehouses','contractor_erp_items','contractor_erp_stock_movements','contractor_erp_fixed_assets','contractor_erp_asset_depreciation']) assert.ok(tables.has(t),t);
 db.prepare("INSERT INTO contractor_companies(id,name,created_by) VALUES('c1','Contractor One','u1'),('c2','Contractor Two','u2')").run();
 db.prepare("INSERT INTO contractor_company_members(company_id,user_id,role) VALUES('c1','u1','manager'),('c2','u2','manager')").run();
 db.prepare("INSERT INTO contractor_erp_departments(id,company_id,name) VALUES('d1','c1','Finance')").run();
 db.prepare("INSERT INTO contractor_erp_employees(id,company_id,full_name,department_id) VALUES('e1','c1','Employee One','d1')").run();
 db.prepare("INSERT INTO contractor_erp_accounts(id,company_id,code,name,account_type) VALUES('a1','c1','1000','Cash','asset'),('a2','c2','1000','Cash','asset')").run();
 db.prepare("INSERT INTO contractor_erp_journals(id,company_id,journal_number,journal_date,description,currency,created_by) VALUES('j1','c1','J-1','2026-12-20','Opening','JOD','u1')").run();
 assert.throws(()=>db.prepare("INSERT INTO contractor_erp_journal_lines(id,company_id,journal_id,account_id,debit,credit) VALUES('bad','c1','j1','a2',10,0)").run(),/FOREIGN KEY constraint failed/);
 assert.throws(()=>db.prepare("INSERT INTO contractor_erp_employees(id,company_id,full_name,department_id) VALUES('bad','c2','Cross tenant','d1')").run(),/FOREIGN KEY constraint failed/);
 db.prepare("INSERT INTO contractor_erp_journals(id,company_id,journal_number,journal_date,description,currency,created_by,status) VALUES('jp','c1','JP','2026-12-20','Posted','JOD','u1','posted')").run();
 assert.throws(()=>db.prepare("UPDATE contractor_erp_journals SET description='x' WHERE id='jp'").run(),/immutable/);
 db.prepare("INSERT INTO contractor_payroll_runs(id,company_id,period,currency,created_by,status) VALUES('pr','c1','2026-12','JOD','u1','posted')").run();
 assert.throws(()=>db.prepare("UPDATE contractor_payroll_runs SET total_net=1 WHERE id='pr'").run(),/immutable/);

 // Contractor inventory and fixed assets are separate tenants from buyer ERP and each other.
 db.prepare("INSERT INTO contractor_erp_warehouses(id,company_id,code,name) VALUES('w1','c1','MAIN','Main'),('w2','c2','MAIN','Other')").run();
 db.prepare("INSERT INTO contractor_erp_items(id,company_id,sku,name) VALUES('i1','c1','MAT-1','Cement'),('i2','c2','MAT-1','Steel')").run();
 db.prepare("INSERT INTO contractor_erp_stock_movements(id,company_id,warehouse_id,item_id,movement_type,quantity,movement_date) VALUES('sm1','c1','w1','i1','receipt',10,'2026-12-20')").run();
 assert.throws(()=>db.prepare("INSERT INTO contractor_erp_stock_movements(id,company_id,warehouse_id,item_id,movement_type,quantity,movement_date) VALUES('sm-cross','c1','w1','i2','receipt',10,'2026-12-20')").run(),/FOREIGN KEY constraint failed|tenant mismatch/);
 db.prepare("INSERT INTO contractor_erp_fixed_assets(id,company_id,asset_code,name,acquisition_date,acquisition_cost,currency,useful_life_months) VALUES('fa1','c1','FA-1','Generator','2026-12-20',1000,'JOD',60)").run();
 db.prepare("INSERT INTO contractor_erp_journals(id,company_id,journal_number,journal_date,description,currency,created_by) VALUES('jdep','c1','DEP-1','2026-12-01','Depreciation','JOD','u1')").run();
 db.prepare("INSERT INTO contractor_erp_asset_depreciation(id,company_id,asset_id,period,amount,journal_id) VALUES('dep1','c1','fa1','2026-12',10,'jdep')").run();
 assert.throws(()=>db.prepare("INSERT INTO contractor_erp_asset_depreciation(id,company_id,asset_id,period,amount) VALUES('dep-cross','c2','fa1','2026-12',10)").run(),/FOREIGN KEY constraint failed|tenant mismatch/);
 assert.throws(()=>db.prepare("INSERT INTO contractor_erp_asset_depreciation(id,company_id,asset_id,period,amount) VALUES('dep-dup','c1','fa1','2026-12',10)").run(),/UNIQUE constraint failed/);
 db.close();
});
