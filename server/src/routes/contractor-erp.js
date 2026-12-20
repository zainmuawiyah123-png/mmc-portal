'use strict';
const express=require('express');
const {getDB,uid}=require('../db');
const {E,wrap}=require('../lib/errors');
const A=require('../lib/auth');
const {audit}=require('../lib/audit');
const router=express.Router();
router.use(A.requireAuth,A.requireRole('contractor'));
const clip=(v,n)=>String(v==null?'':v).trim().slice(0,n);
function companyContext(req,roles=['manager','finance','hr']) {
  const db=getDB();
  let member=db.prepare(`SELECT m.company_id,m.role,c.name company_name,c.country
    FROM contractor_company_members m JOIN contractor_companies c ON c.id=m.company_id
    WHERE m.user_id=?`).get(req.user.id);
  if(!member) {
    const id=uid('cc_');
    const name=clip(req.user.company||req.user.name||'شركة مقاولات',160);
    db.transaction(()=>{
      db.prepare('INSERT INTO contractor_companies(id,name,country,created_by) VALUES(?,?,?,?)')
        .run(id,name,req.user.country||'JO',req.user.id);
      db.prepare("INSERT INTO contractor_company_members(company_id,user_id,role) VALUES(?,?,'manager')")
        .run(id,req.user.id);
    })();
    member={company_id:id,role:'manager',company_name:name,country:req.user.country||'JO'};
  }
  if(!roles.includes(member.role)) throw E.forbidden('ليس لديك صلاحية لهذه الوحدة في شركة المقاولات.');
  return member;
}
function seedAccounts(db,companyId) {
  const rows=[['1000','النقدية والبنوك','asset'],['1100','الذمم المدينة','asset'],['1500','الأصول الثابتة','asset'],['2000','الذمم الدائنة','liability'],['2100','رواتب مستحقة','liability'],['3000','رأس المال','equity'],['4000','إيرادات المشاريع','revenue'],['5000','تكلفة المشاريع','expense'],['5100','المصاريف التشغيلية','expense'],['5200','الرواتب والأجور','expense']];
  const ins=db.prepare('INSERT OR IGNORE INTO contractor_erp_accounts(id,company_id,code,name,account_type,is_system) VALUES(?,?,?,?,?,1)');
  for(const [code,name,type] of rows) ins.run('cacc_'+companyId+'_'+code,companyId,code,name,type);
}
router.get('/overview',wrap(async(req,res)=>{
  const m=companyContext(req),db=getDB();
  res.json({company:{id:m.company_id,name:m.company_name,country:m.country,role:m.role},counts:{
    departments:db.prepare('SELECT COUNT(*) n FROM contractor_erp_departments WHERE company_id=? AND is_active=1').get(m.company_id).n,
    employees:db.prepare("SELECT COUNT(*) n FROM contractor_erp_employees WHERE company_id=? AND status='active'").get(m.company_id).n,
    accounts:db.prepare('SELECT COUNT(*) n FROM contractor_erp_accounts WHERE company_id=? AND is_active=1').get(m.company_id).n,
    journals:db.prepare('SELECT COUNT(*) n FROM contractor_erp_journals WHERE company_id=?').get(m.company_id).n,
    payrollRuns:db.prepare('SELECT COUNT(*) n FROM contractor_payroll_runs WHERE company_id=?').get(m.company_id).n
  }});
}));
router.get('/departments',wrap(async(req,res)=>{const m=companyContext(req),rows=getDB().prepare('SELECT * FROM contractor_erp_departments WHERE company_id=? ORDER BY name').all(m.company_id);res.json({departments:rows});}));
router.post('/departments',wrap(async(req,res)=>{
  const m=companyContext(req,['manager','hr']),b=req.body||{},name=clip(b.name,100),code=clip(b.code,30)||null;
  if(!name) throw E.validation('اسم القسم مطلوب.');
  const db=getDB(),id=uid('cdept_');
  db.prepare('INSERT INTO contractor_erp_departments(id,company_id,name,code) VALUES(?,?,?,?)').run(id,m.company_id,name,code);
  audit({action:'contractor_erp_department_create',entity:'contractor_erp_department',entityId:id,userId:req.user.id,ip:req.ip});
  res.status(201).json({department:db.prepare('SELECT * FROM contractor_erp_departments WHERE id=? AND company_id=?').get(id,m.company_id)});
}));
router.get('/employees',wrap(async(req,res)=>{
  const m=companyContext(req),rows=getDB().prepare('SELECT * FROM contractor_erp_employees WHERE company_id=? ORDER BY full_name').all(m.company_id);
  res.json({employees:rows});
}));
router.post('/employees',wrap(async(req,res)=>{
  const m=companyContext(req,['manager','hr']),b=req.body||{},name=clip(b.fullName,160),dept=clip(b.departmentId,100)||null;
  if(!name) throw E.validation('اسم الموظف مطلوب.');
  const db=getDB();
  if(dept&&!db.prepare('SELECT 1 FROM contractor_erp_departments WHERE id=? AND company_id=?').get(dept,m.company_id)) throw E.validation('القسم المحدد لا يتبع لشركة المقاولات.');
  const id=uid('cemp_');
  db.prepare('INSERT INTO contractor_erp_employees(id,company_id,employee_number,full_name,email,phone,department_id,job_title,employment_type,start_date) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id,m.company_id,clip(b.employeeNumber,50)||null,name,clip(b.email,160)||null,clip(b.phone,40)||null,dept,clip(b.jobTitle,120)||null,clip(b.employmentType,30)||'employee',clip(b.startDate,10)||null);
  audit({action:'contractor_erp_employee_create',entity:'contractor_erp_employee',entityId:id,userId:req.user.id,ip:req.ip});
  res.status(201).json({employee:db.prepare('SELECT * FROM contractor_erp_employees WHERE id=? AND company_id=?').get(id,m.company_id)});
}));
router.get('/accounts',wrap(async(req,res)=>{const m=companyContext(req,['manager','finance']),db=getDB();seedAccounts(db,m.company_id);res.json({accounts:db.prepare('SELECT * FROM contractor_erp_accounts WHERE company_id=? AND is_active=1 ORDER BY code').all(m.company_id)});}));
router.post('/accounts',wrap(async(req,res)=>{
  const m=companyContext(req,['manager','finance']),b=req.body||{},code=clip(b.code,30),name=clip(b.name,150),type=clip(b.type,20);
  if(!code||!name||!['asset','liability','equity','revenue','expense'].includes(type)) throw E.validation('رمز الحساب واسمه ونوعه مطلوبة.');
  const db=getDB(),id=uid('cacc_');
  db.prepare('INSERT INTO contractor_erp_accounts(id,company_id,code,name,account_type) VALUES(?,?,?,?,?)').run(id,m.company_id,code,name,type);
  audit({action:'contractor_erp_account_create',entity:'contractor_erp_account',entityId:id,userId:req.user.id,ip:req.ip});
  res.status(201).json({account:db.prepare('SELECT * FROM contractor_erp_accounts WHERE id=? AND company_id=?').get(id,m.company_id)});
}));
router.get('/journals',wrap(async(req,res)=>{const m=companyContext(req,['manager','finance']);res.json({journals:getDB().prepare('SELECT j.*,COUNT(l.id) line_count,ROUND(SUM(l.debit),2) total_debit,ROUND(SUM(l.credit),2) total_credit FROM contractor_erp_journals j LEFT JOIN contractor_erp_journal_lines l ON l.journal_id=j.id AND l.company_id=j.company_id WHERE j.company_id=? GROUP BY j.id ORDER BY j.journal_date DESC LIMIT 200').all(m.company_id)});}));
router.post('/journals',wrap(async(req,res)=>{
  const m=companyContext(req,['manager','finance']),b=req.body||{},date=clip(b.date,10),currency=clip(b.currency,3).toUpperCase(),description=clip(b.description,400),lines=Array.isArray(b.lines)?b.lines:[];
  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)||!/^[A-Z]{3}$/.test(currency)||!description||lines.length<2||lines.length>100) throw E.validation('بيانات القيد غير مكتملة.');
  const db=getDB();seedAccounts(db,m.company_id);let debit=0,credit=0;
  const clean=lines.map(l=>{const accountId=clip(l.accountId,100),account=db.prepare('SELECT id FROM contractor_erp_accounts WHERE id=? AND company_id=? AND is_active=1').get(accountId,m.company_id);if(!account)throw E.validation('الحساب لا يتبع لشركة المقاولات.');const d=Number(l.debit||0),c=Number(l.credit||0);if(!Number.isFinite(d)||!Number.isFinite(c)||d<0||c<0||((d>0)===(c>0))||Math.round(d*100)!==d*100||Math.round(c*100)!==c*100)throw E.validation('كل سطر يجب أن يحتوي مديناً أو دائناً فقط.');debit+=d;credit+=c;return {accountId,d,c,description:clip(l.description,250)||null};});
  if(debit<=0||Math.abs(debit-credit)>0.0001) throw E.validation('القيد غير متوازن.');
  const id=uid('cjrnl_'),number=clip(b.number,60)||'CJV-'+date.replaceAll('-','')+'-'+id.slice(-6);
  db.transaction(()=>{db.prepare('INSERT INTO contractor_erp_journals(id,company_id,journal_number,journal_date,description,currency,created_by) VALUES(?,?,?,?,?,?,?)').run(id,m.company_id,number,date,description,currency,req.user.id);const ins=db.prepare('INSERT INTO contractor_erp_journal_lines(id,company_id,journal_id,account_id,description,debit,credit) VALUES(?,?,?,?,?,?,?)');for(const l of clean)ins.run(uid('cjl_'),m.company_id,id,l.accountId,l.description,l.d,l.c);})();
  audit({action:'contractor_erp_journal_create',entity:'contractor_erp_journal',entityId:id,userId:req.user.id,ip:req.ip});
  res.status(201).json({journal:db.prepare('SELECT * FROM contractor_erp_journals WHERE id=? AND company_id=?').get(id,m.company_id)});
}));
module.exports=router;
