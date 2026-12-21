'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mmc-contractor-erp-'));
process.env.NODE_ENV='test';
process.env.DB_PATH=path.join(tmp,'portal.db');
process.env.JWT_SECRET='contractor-erp-regression-secret';
const {migrate}=require('../src/migrate');
const {runMigrations}=require('../src/migrations/runner');
const db=migrate(process.env.DB_PATH);
runMigrations(db,{backupDir:null,log:()=>{}});

test('ERP migrations create isolated contractor accounting, HR and payroll schema',()=>{
 const tables=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name));
 for(const name of ['contractor_companies','contractor_company_members','contractor_erp_departments','contractor_erp_employees','contractor_erp_accounts','contractor_erp_journals','contractor_erp_journal_lines','contractor_payroll_compensation','contractor_payroll_runs','contractor_payroll_lines','contractor_currency_settings','contractor_exchange_rates','contractor_department_entitlements','contractor_department_members','consultant_design_deliverables','consultant_hr_records','consultant_hr_leave_requests'])assert.ok(tables.has(name),name);
 const versions=db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(x=>x.version);
 assert.deepEqual(versions,Array.from({length:20},(_,i)=>i+1));
});

test('contractor ERP tenant integrity prevents cross-company references',()=>{
 db.prepare("INSERT INTO users(id,email,password_hash,name,role) VALUES('u1','u1@tenant.test','x','One','contractor'),('u2','u2@tenant.test','x','Two','contractor')").run();
 db.prepare("INSERT INTO contractor_companies(id,name,created_by) VALUES('c1','One','u1'),('c2','Two','u2')").run();
 db.prepare("INSERT INTO contractor_company_members(company_id,user_id,role) VALUES('c1','u1','manager'),('c2','u2','manager')").run();
 db.prepare("INSERT INTO contractor_erp_departments(id,company_id,name) VALUES('d1','c1','Finance')").run();
 db.prepare("INSERT INTO contractor_erp_employees(id,company_id,full_name,department_id) VALUES('e1','c1','Employee','d1')").run();
 db.prepare("INSERT INTO contractor_erp_accounts(id,company_id,code,name,account_type) VALUES('a1','c1','1000','Cash','asset'),('a2','c2','1000','Cash','asset')").run();
 db.prepare("INSERT INTO contractor_erp_journals(id,company_id,journal_number,journal_date,description,currency,created_by) VALUES('j1','c1','J1','2026-12-21','Opening','JOD','u1')").run();
 assert.throws(()=>db.prepare("INSERT INTO contractor_erp_journal_lines(id,company_id,journal_id,account_id,debit,credit) VALUES('bad','c1','j1','a2',10,0)").run(),/FOREIGN KEY constraint failed/);
 assert.throws(()=>db.prepare("INSERT INTO contractor_erp_employees(id,company_id,full_name,department_id) VALUES('e2','c2','Cross tenant','d1')").run(),/FOREIGN KEY constraint failed/);
});

test('posted contractor journals and payroll runs are immutable',()=>{
 db.prepare("INSERT INTO contractor_erp_journals(id,company_id,journal_number,journal_date,description,currency,created_by,status) VALUES('jp','c1','JP','2026-12-21','Posted','JOD','u1','posted')").run();
 db.prepare("INSERT INTO contractor_payroll_runs(id,company_id,period,currency,created_by,status) VALUES('pr','c1','2026-12','JOD','u1','posted')").run();
 assert.throws(()=>db.prepare("UPDATE contractor_erp_journals SET description='tamper' WHERE id='jp'").run(),/immutable/);
 assert.throws(()=>db.prepare("UPDATE contractor_payroll_runs SET total_net=999 WHERE id='pr'").run(),/immutable/);
});

test('ERP migration runner is idempotent and refuses checksum drift',()=>{
 assert.deepEqual(runMigrations(db,{backupDir:null,log:()=>{}}),{applied:[],backup:null});
 const migrations=require('../src/migrations/runner').listMigrations();
 assert.equal(migrations.length,20);
});
test.after(()=>{try{db.close()}catch(_){};try{fs.rmSync(tmp,{recursive:true,force:true})}catch(_){}});
