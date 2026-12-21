'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mmc-dept-access-'));
process.env.NODE_ENV='test';
process.env.DB_PATH=path.join(tmp,'department.db');
process.env.JWT_SECRET='department-access-test-secret';
const {migrate}=require('../src/migrate');
const db=migrate(process.env.DB_PATH);
const access=require('../src/lib/department-access');

test('department schema is additive and records separate buyer and contractor memberships',()=>{
 const names=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name));
 for(const name of ['buyer_department_entitlements','buyer_department_members','contractor_department_entitlements','contractor_department_members']) assert.ok(names.has(name),name);
 assert.ok(db.prepare('SELECT 1 FROM schema_migrations WHERE version=15 AND name=?').get('department_access_foundation'));
});

test('buyer department access requires both active entitlement and membership and cannot cross departments',()=>{
 db.prepare("INSERT INTO users(id,email,password_hash,name,role) VALUES('b1','b1@dept.test','x','Buyer One','buyer'),('b2','b2@dept.test','x','Buyer Two','buyer')").run();
 db.prepare("INSERT INTO organizations(id,name,created_by) VALUES('org1','Org One','b1'),('org2','Org Two','b2')").run();
 db.prepare("INSERT INTO org_members(org_id,user_id,role) VALUES('org1','b1','manager'),('org2','b2','manager')").run();
 db.prepare("INSERT INTO buyer_department_entitlements(org_id,department_key,status) VALUES('org1','finance','active'),('org1','hr','active'),('org2','finance','active')").run();
 db.prepare("INSERT INTO buyer_department_members(org_id,department_key,user_id,member_role,status) VALUES('org1','finance','b1','operator','active'),('org1','hr','b2','operator','active'),('org2','finance','b2','operator','active')").run();
 assert.equal(access.assertActiveAccess({id:'b1',role:'buyer'},'buyer','finance').tenantId,'org1');
 assert.throws(()=>access.assertActiveAccess({id:'b1',role:'buyer'},'buyer','hr'),/لا توجد عضوية نشطة/);
 assert.throws(()=>access.assertActiveAccess({id:'b1',role:'buyer'},'buyer','procurement'),/لا توجد عضوية نشطة/);
 assert.throws(()=>access.assertActiveAccess({id:'b2',role:'buyer'},'buyer','finance'),/لا توجد عضوية نشطة/);
});

test('contractor department access is isolated from buyer tenant and requires paid audience account role',()=>{
 db.prepare("INSERT INTO users(id,email,password_hash,name,role,access_purpose) VALUES('c1','c1@dept.test','x','Contractor One','contractor','workspace'),('t1','t1@dept.test','x','Tender Directory','contractor','tenders')").run();
 db.prepare("INSERT INTO contractor_companies(id,name,created_by) VALUES('co1','Contractor One','c1')").run();
 db.prepare("INSERT INTO contractor_company_members(company_id,user_id,role) VALUES('co1','c1','manager'),('co1','t1','employee')").run();
 db.prepare("INSERT INTO contractor_department_entitlements(company_id,department_key,status) VALUES('co1','hr','active'),('co1','accounting_inventory','active')").run();
 db.prepare("INSERT INTO contractor_department_members(company_id,department_key,user_id,member_role,status) VALUES('co1','hr','c1','department_admin','active')").run();
 assert.equal(access.assertActiveAccess({id:'c1',role:'contractor',access_purpose:'workspace'},'contractor','hr').tenantId,'co1');
 assert.throws(()=>access.assertActiveAccess({id:'c1',role:'contractor',access_purpose:'workspace'},'contractor','accounting_inventory'),/لا توجد عضوية نشطة/);
 assert.throws(()=>access.assertActiveAccess({id:'t1',role:'contractor',access_purpose:'tenders'},'contractor','hr'),/لا توجد عضوية نشطة/);
 assert.throws(()=>access.assertActiveAccess({id:'c1',role:'contractor'},'buyer','finance'),/لا توجد عضوية نشطة/);
});
