'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const Database=require('better-sqlite3');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mmc-erp-'));
process.env.NODE_ENV='test';
process.env.DB_PATH=path.join(tmp,'portal.db');
process.env.JWT_SECRET='erp-test-secret';
const {migrate}=require('../src/migrate');
test('ERP foundation migrations create departments, employee profiles, partners and contracts',()=>{
 const db=migrate(path.join(tmp,'foundation.db'));
 const names=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name));
 for(const t of ['projects','erp_departments','erp_employee_profiles','erp_partners','erp_partner_contacts','erp_contracts','erp_accounts','erp_journals','erp_journal_lines','erp_cash_documents','schema_migrations','erp_warehouses','erp_inventory_items','erp_stock_movements','erp_fixed_assets','erp_asset_depreciation','erp_employee_compensation','erp_payroll_runs','erp_payroll_lines','buyer_department_entitlements','buyer_department_members','contractor_department_entitlements','contractor_department_members'])assert.ok(names.has(t),t+' exists');
 const applied=db.prepare('SELECT version,name FROM schema_migrations ORDER BY version').all();
 assert.deepEqual(applied.map(x=>x.version),Array.from({length:applied.length},(_,i)=>i+1),'all registered schema migrations must apply once in contiguous version order');
 db.prepare("INSERT INTO users(id,email,password_hash,name,role) VALUES('buyer','buyer@erp.test','x','Buyer','buyer')").run();
 db.prepare("INSERT INTO organizations(id,name,created_by) VALUES('org','Org','buyer')").run();
 db.prepare("INSERT INTO org_members(org_id,user_id,role) VALUES('org','buyer','manager')").run();
 db.prepare("INSERT INTO erp_departments(id,org_id,name,code) VALUES('dep','org','Projects','PRJ')").run();
 db.prepare("INSERT INTO erp_employee_profiles(user_id,org_id,employee_number,department_id) VALUES('buyer','org','EMP-1','dep')").run();
 db.prepare("INSERT INTO erp_partners(id,org_id,partner_type,legal_name) VALUES('supplier','org','supplier','Supplier Ltd')").run();
 db.prepare("INSERT INTO erp_contracts(id,org_id,contract_number,title) VALUES('contract','org','C-1','Works contract')").run();
 assert.equal(db.prepare('SELECT COUNT(*) n FROM erp_employee_profiles WHERE org_id=?').get('org').n,1);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM erp_partners WHERE org_id=? AND partner_type=?').get('org','supplier').n,1);

 assert.equal(db.prepare('SELECT COUNT(*) n FROM erp_contracts WHERE org_id=?').get('org').n,1);
 db.prepare("INSERT INTO erp_accounts(id,org_id,code,name,account_type) VALUES('cash','org','1000','Cash','asset')").run();
 db.prepare("INSERT INTO erp_accounts(id,org_id,code,name,account_type) VALUES('capital','org','3000','Capital','equity')").run();
 db.prepare("INSERT INTO erp_journals(id,org_id,journal_number,journal_date,description,currency,status) VALUES('j1','org','JV-1','2026-12-20','Opening entry','JOD','draft')").run();
 db.prepare("INSERT INTO erp_journal_lines(id,journal_id,org_id,account_id,debit,credit) VALUES('l1','j1','org','cash',100,0),('l2','j1','org','capital',0,100)").run();
 db.prepare("UPDATE erp_journals SET status='posted' WHERE id='j1'").run();
 assert.equal(db.prepare('SELECT COUNT(*) n FROM erp_journal_lines WHERE journal_id=?').get('j1').n,2);
 db.prepare("INSERT INTO erp_trade_invoices(id,org_id,invoice_number,invoice_type,partner_id,invoice_date,currency,subtotal,status) VALUES('inv','org','SI-1','sales','supplier','2026-12-20','JOD',100,'draft')").run();
 db.prepare("INSERT INTO erp_trade_invoice_lines(id,invoice_id,account_id,description,quantity,unit_price,line_total) VALUES('il','inv','capital','Test item',1,100,100)").run();
 assert.equal(db.prepare('SELECT COUNT(*) n FROM erp_trade_invoices WHERE org_id=?').get('org').n,1);

 // Payment allocation integrity: partial allocations are allowed, over-allocation and parent edits are rejected.
 db.prepare("INSERT INTO erp_partners(id,org_id,partner_type,legal_name) VALUES('customer','org','customer','Customer Ltd')").run();
 db.prepare("INSERT INTO erp_trade_invoices(id,org_id,invoice_number,invoice_type,partner_id,invoice_date,currency,subtotal,status) VALUES('inv-posted','org','SI-POSTED','sales','customer','2026-12-20','JOD',100,'posted')").run();
 db.prepare("INSERT INTO erp_trade_payments(id,org_id,payment_number,payment_type,partner_id,payment_date,currency,amount,cash_account_id,journal_id) VALUES('pay-1','org','RC-1','receipt','customer','2026-12-20','JOD',60,'cash','j1')").run();
 db.prepare("INSERT INTO erp_trade_payment_allocations(id,payment_id,invoice_id,amount) VALUES('alloc-1','pay-1','inv-posted',40)").run();
 assert.equal(db.prepare("SELECT SUM(amount) n FROM erp_trade_payment_allocations WHERE invoice_id='inv-posted'").get().n,40);
 db.prepare("INSERT INTO erp_trade_payments(id,org_id,payment_number,payment_type,partner_id,payment_date,currency,amount,cash_account_id,journal_id) VALUES('pay-2','org','RC-2','receipt','customer','2026-12-20','JOD',61,'cash','j1')").run();
 assert.throws(()=>db.prepare("INSERT INTO erp_trade_payment_allocations(id,payment_id,invoice_id,amount) VALUES('alloc-over','pay-2','inv-posted',61)").run(),/exceeds invoice or payment balance/);
 assert.throws(()=>db.prepare("UPDATE erp_trade_payment_allocations SET amount=61 WHERE id='alloc-1'").run(),/exceeds invoice or payment balance/);
 assert.throws(()=>db.prepare("UPDATE erp_trade_payments SET amount=30 WHERE id='pay-1'").run(),/existing allocations/);
 assert.throws(()=>db.prepare("UPDATE erp_trade_payments SET currency='USD' WHERE id='pay-1'").run(),/existing allocations/);
 assert.throws(()=>db.prepare("UPDATE erp_trade_invoices SET subtotal=30 WHERE id='inv-posted'").run(),/existing payment allocations|Posted ERP invoices are immutable/);
 assert.throws(()=>db.prepare("UPDATE erp_trade_invoices SET status='draft' WHERE id='inv-posted'").run(),/existing payment allocations|Posted ERP invoices are immutable/);
 // Posted journals, invoices and their detail lines are immutable.
 db.prepare("INSERT INTO erp_trade_invoices(id,org_id,invoice_number,invoice_type,partner_id,invoice_date,currency,subtotal,status) VALUES('inv-immutable','org','SI-IMMUTABLE','sales','customer','2026-12-20','JOD',100,'draft')").run();
 db.prepare("INSERT INTO erp_trade_invoice_lines(id,invoice_id,account_id,description,quantity,unit_price,line_total) VALUES('il-posted','inv-immutable','capital','Posted item',1,100,100)").run();
 db.prepare("UPDATE erp_trade_invoices SET status='posted' WHERE id='inv-immutable'").run();
 assert.throws(()=>db.prepare("UPDATE erp_journals SET description='rewritten' WHERE id='j1'").run(),/immutable/);
 assert.throws(()=>db.prepare("DELETE FROM erp_journals WHERE id='j1'").run(),/cannot be deleted/);
 assert.throws(()=>db.prepare("UPDATE erp_journal_lines SET debit=99 WHERE id='l1'").run(),/posted ERP journal/);
 assert.throws(()=>db.prepare("DELETE FROM erp_journal_lines WHERE id='l1'").run(),/posted ERP journal/);
 assert.throws(()=>db.prepare("UPDATE erp_trade_invoices SET subtotal=101 WHERE id='inv-immutable'").run(),/Posted ERP invoices are immutable/);
 assert.throws(()=>db.prepare("UPDATE erp_trade_invoice_lines SET line_total=99 WHERE id='il-posted'").run(),/posted ERP invoice/);
 assert.throws(()=>db.prepare("INSERT INTO erp_trade_invoice_lines(id,invoice_id,account_id,description,quantity,unit_price,line_total) VALUES('il-new','inv-immutable','capital','Late line',1,1,1)").run(),/posted ERP invoice/);
 assert.throws(()=>db.prepare("DELETE FROM erp_trade_invoice_lines WHERE id='il-posted'").run(),/posted ERP invoice/);
 assert.throws(()=>db.prepare("DELETE FROM erp_trade_payments WHERE id='pay-1'").run(),/Allocated ERP payments cannot be deleted/);

 // Cross-tenant journal lines must be rejected by the database, not merely by API filters.
 db.prepare("INSERT INTO users(id,email,password_hash,name,role) VALUES('buyer2','buyer2@erp.test','x','Buyer 2','buyer')").run();
 db.prepare("INSERT INTO organizations(id,name,created_by) VALUES('org2','Org 2','buyer2')").run();
 db.prepare("INSERT INTO org_members(org_id,user_id,role) VALUES('org2','buyer2','manager')").run();
 db.prepare("INSERT INTO erp_accounts(id,org_id,code,name,account_type) VALUES('cash2','org2','1000','Cash 2','asset')").run();
 db.prepare("INSERT INTO erp_journals(id,org_id,journal_number,journal_date,description,currency,status) VALUES('j2','org','JV-2','2026-12-20','Tenant isolation check','JOD','draft')").run();
 assert.throws(()=>db.prepare("INSERT INTO erp_journal_lines(id,journal_id,org_id,account_id,debit,credit) VALUES('cross-line','j2','org','cash2',25,0)").run(),/same organization/);
 assert.throws(()=>db.prepare("INSERT INTO erp_employee_profiles(user_id,org_id,employee_number) VALUES('buyer','org2','EMP-X')").run(),/same organization/);
 // Payroll is tenant-scoped, period-unique, and immutable after posting.
 db.prepare("INSERT INTO erp_employee_compensation(id,org_id,user_id,currency,basic_salary,allowances,deductions,effective_from) VALUES('comp1','org','buyer','JOD',1000,100,50,'2026-12-01')").run();
 db.prepare("INSERT INTO erp_employee_compensation(id,org_id,user_id,currency,basic_salary,allowances,deductions,effective_from) VALUES('comp-history','org','buyer','JOD',1200,100,60,'2027-01-01')").run();
 assert.equal(db.prepare("SELECT COUNT(*) n FROM erp_employee_compensation WHERE org_id='org' AND user_id='buyer'").get().n,2);
 assert.throws(()=>db.prepare("INSERT INTO erp_employee_compensation(id,org_id,user_id,currency,basic_salary,effective_from) VALUES('comp-duplicate','org','buyer','JOD',1300,'2027-01-01')").run(),/UNIQUE constraint failed/);
 db.prepare("INSERT INTO erp_payroll_runs(id,org_id,period,currency,total_gross,total_deductions,total_net) VALUES('payrun1','org','2026-12','JOD',1100,50,1050)").run();
 db.prepare("INSERT INTO erp_payroll_lines(id,org_id,run_id,user_id,basic_salary,allowances,deductions,net_salary) VALUES('payline1','org','payrun1','buyer',1000,100,50,1050)").run();
 assert.throws(()=>db.prepare("INSERT INTO erp_payroll_runs(id,org_id,period,currency) VALUES('payrun-duplicate','org','2026-12','JOD')").run(),/UNIQUE constraint failed/);
 assert.throws(()=>db.prepare("INSERT INTO erp_payroll_lines(id,org_id,run_id,user_id,basic_salary,allowances,deductions,net_salary) VALUES('payline-cross','org2','payrun1','buyer2',100,0,0,100)").run(),/same organization/);
 db.prepare("UPDATE erp_payroll_runs SET status='posted' WHERE id='payrun1'").run();
 assert.throws(()=>db.prepare("UPDATE erp_payroll_runs SET total_net=1 WHERE id='payrun1'").run(),/immutable/);
 assert.throws(()=>db.prepare("DELETE FROM erp_payroll_runs WHERE id='payrun1'").run(),/cannot be deleted/);
 assert.throws(()=>db.prepare("UPDATE erp_payroll_lines SET net_salary=1 WHERE id='payline1'").run(),/immutable/);
 assert.throws(()=>db.prepare("DELETE FROM erp_payroll_lines WHERE id='payline1'").run(),/immutable/);
 // Inventory movements and fixed-asset depreciation must never cross organization boundaries.
 db.prepare("INSERT INTO erp_warehouses(id,org_id,code,name) VALUES('wh1','org','MAIN','Main warehouse')").run();
 db.prepare("INSERT INTO erp_inventory_items(id,org_id,sku,name) VALUES('item1','org','MAT-1','Cement')").run();
 db.prepare("INSERT INTO erp_inventory_items(id,org_id,sku,name) VALUES('item2','org2','MAT-2','Steel')").run();
 assert.throws(()=>db.prepare("INSERT INTO erp_stock_movements(id,org_id,warehouse_id,item_id,movement_type,quantity,movement_date) VALUES('sm-cross','org','wh1','item2','receipt',5,'2026-12-20')").run(),/same organization/);
 db.prepare("INSERT INTO erp_stock_movements(id,org_id,warehouse_id,item_id,movement_type,quantity,movement_date) VALUES('sm1','org','wh1','item1','receipt',5,'2026-12-20')").run();
 db.prepare("INSERT INTO erp_fixed_assets(id,org_id,asset_code,name,acquisition_date,acquisition_cost,currency,useful_life_months) VALUES('asset1','org','FA-1','Generator','2026-12-20',1000,'JOD',60)").run();
 assert.throws(()=>db.prepare("INSERT INTO erp_asset_depreciation(id,org_id,asset_id,period,amount) VALUES('dep-cross','org2','asset1','2026-12',10)").run(),/same organization/);
 db.prepare("INSERT INTO erp_asset_depreciation(id,org_id,asset_id,period,amount) VALUES('dep1','org','asset1','2026-12',10)").run();
 assert.throws(()=>db.prepare("INSERT INTO erp_asset_depreciation(id,org_id,asset_id,period,amount) VALUES('dep-duplicate','org','asset1','2026-12',10)").run(),/UNIQUE constraint failed/);
 assert.throws(()=>db.prepare("UPDATE erp_asset_depreciation SET org_id='org2' WHERE id='dep1'").run(),/same organization/);
 assert.throws(()=>db.prepare("UPDATE erp_asset_depreciation SET asset_id='asset1',org_id='org2' WHERE id='dep1'").run(),/same organization/);
 assert.throws(()=>db.prepare("INSERT INTO erp_asset_depreciation(id,org_id,asset_id,period,amount) VALUES('dep-zero','org','asset1','2027-01',0)").run(),/CHECK constraint failed/);



 db.close();
});
test('ERP schema enforces unique department and contract identifiers per organization',()=>{
 const db=new Database(path.join(tmp,'constraints.db'));
 db.exec("PRAGMA foreign_keys=ON");
 db.exec("CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE organizations(id TEXT PRIMARY KEY,name TEXT,created_by TEXT); INSERT INTO users VALUES('u'); INSERT INTO organizations VALUES('o','Org','u');");
 const mig=require('../src/migrations/002_erp_foundation');
 // Provide referenced predecessor tables used by the ERP migration.
 db.exec("CREATE TABLE projects(id TEXT PRIMARY KEY); CREATE TABLE project_awards(id TEXT PRIMARY KEY);");
 mig.up(db);
 db.prepare("INSERT INTO erp_departments(id,org_id,name,code) VALUES('d1','o','Finance','FIN')").run();
 assert.throws(()=>db.prepare("INSERT INTO erp_departments(id,org_id,name,code) VALUES('d2','o','Finance','FIN2')").run());
 db.close();
});
