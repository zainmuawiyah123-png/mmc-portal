'use strict';
const express=require('express');
const {getDB,uid}=require('../db');
const {E,wrap}=require('../lib/errors');
const A=require('../lib/auth');
const D=require('../lib/department-access');
const {audit}=require('../lib/audit');
const router=express.Router();
router.use(A.requireAuth,A.requireRole('contractor'),A.requirePaidContractorSubscription());
router.use('/departments',D.requireDepartmentSession('contractor','hr'));
router.use('/employees',D.requireDepartmentSession('contractor','hr'));
router.use('/accounts',D.requireDepartmentSession('contractor','accounting_inventory'));
router.use('/journals',D.requireDepartmentSession('contractor','accounting_inventory'));
router.use('/trial-balance',D.requireDepartmentSession('contractor','accounting_inventory'));
router.use('/payroll',D.requireDepartmentSession('contractor','hr'));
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
  if (req.department) {
    if (req.department.audience !== 'contractor' || req.department.tenantId !== member.company_id) throw E.forbidden('جلسة الدائرة لا تتبع هذه الشركة.');
    const departmentAllows = req.department.role === 'department_admin' ||
      (req.department.role !== 'viewer' && req.department.key === 'hr' && (roles.includes('hr') || roles.includes('manager'))) ||
      (req.department.role !== 'viewer' && req.department.key === 'accounting_inventory' && (roles.includes('finance') || roles.includes('manager')));
    if (!departmentAllows) throw E.forbidden('صلاحية الموظف لا تسمح بهذه العملية داخل الدائرة.');
  } else if (!roles.includes(member.role)) throw E.forbidden('يلزم الدخول من الدائرة الداخلية المصرح بها.');
  return member;
}
function seedAccounts(db,companyId) {
  const rows=[['1000','النقدية والبنوك','asset'],['1100','الذمم المدينة','asset'],['1500','الأصول الثابتة','asset'],['2000','الذمم الدائنة','liability'],['2100','رواتب مستحقة','liability'],['3000','رأس المال','equity'],['4000','إيرادات المشاريع','revenue'],['5000','تكلفة المشاريع','expense'],['5100','المصاريف التشغيلية','expense'],['5200','الرواتب والأجور','expense'],['2200','استقطاعات رواتب مستحقة','liability']];
  const ins=db.prepare('INSERT OR IGNORE INTO contractor_erp_accounts(id,company_id,code,name,account_type,is_system) VALUES(?,?,?,?,?,1)');
  for(const [code,name,type] of rows) ins.run('cacc_'+companyId+'_'+code,companyId,code,name,type);
}
router.get('/overview',wrap(async(req,res)=>{
  const m=companyContext(req),db=getDB();
  res.json({company:{id:m.company_id,name:m.company_name,country:m.country,role:m.role,department:req.department?.key||null,departmentRole:req.department?.role||null},counts:{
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
router.post('/employees/:id/payroll-approval',wrap(async(req,res)=>{
 const m=companyContext(req,['manager']),db=getDB();
 if(req.department&&req.department.role!=='department_admin')throw E.forbidden('اعتماد بيانات الرواتب متاح لمدير الدائرة فقط.');
 if(!req.department&&m.role!=='manager')throw E.forbidden('اعتماد بيانات الرواتب متاح لمدير الشركة فقط.');
 const employee=db.prepare('SELECT id,full_name,status FROM contractor_erp_employees WHERE id=? AND company_id=?').get(req.params.id,m.company_id);
 if(!employee)throw E.notFound('ملف الموظف غير موجود.');
 if(employee.status!=='active')throw E.validation('لا يمكن اعتماد بيانات موظف غير نشط.');
 db.prepare('UPDATE contractor_erp_employees SET payroll_approved_at=unixepoch(),payroll_approved_by=?,updated_at=unixepoch() WHERE id=? AND company_id=?').run(req.user.id,employee.id,m.company_id);
 audit({action:'contractor_employee_payroll_approve',entity:'contractor_erp_employee',entityId:employee.id,userId:req.user.id,ip:req.ip});
 res.json({ok:true,employee:db.prepare('SELECT id,full_name,payroll_approved_at,payroll_approved_by FROM contractor_erp_employees WHERE id=? AND company_id=?').get(employee.id,m.company_id)});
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
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^[A-Z]{3}$/.test(currency)||!description||lines.length<2||lines.length>100) throw E.validation('بيانات القيد غير مكتملة.');
  const db=getDB();seedAccounts(db,m.company_id);let debit=0,credit=0;
  const clean=lines.map(l=>{const accountId=clip(l.accountId,100),account=db.prepare('SELECT id FROM contractor_erp_accounts WHERE id=? AND company_id=? AND is_active=1').get(accountId,m.company_id);if(!account)throw E.validation('الحساب لا يتبع لشركة المقاولات.');const d=Number(l.debit||0),c=Number(l.credit||0);if(!Number.isFinite(d)||!Number.isFinite(c)||d<0||c<0||((d>0)===(c>0))||Math.round(d*100)!==d*100||Math.round(c*100)!==c*100)throw E.validation('كل سطر يجب أن يحتوي مديناً أو دائناً فقط.');debit+=d;credit+=c;return {accountId,d,c,description:clip(l.description,250)||null};});
  if(debit<=0||Math.abs(debit-credit)>0.0001) throw E.validation('القيد غير متوازن.');
  const id=uid('cjrnl_'),number=clip(b.number,60)||'CJV-'+date.replaceAll('-','')+'-'+id.slice(-6);
  db.transaction(()=>{db.prepare('INSERT INTO contractor_erp_journals(id,company_id,journal_number,journal_date,description,currency,created_by) VALUES(?,?,?,?,?,?,?)').run(id,m.company_id,number,date,description,currency,req.user.id);const ins=db.prepare('INSERT INTO contractor_erp_journal_lines(id,company_id,journal_id,account_id,description,debit,credit) VALUES(?,?,?,?,?,?,?)');for(const l of clean)ins.run(uid('cjl_'),m.company_id,id,l.accountId,l.description,l.d,l.c);})();
  audit({action:'contractor_erp_journal_create',entity:'contractor_erp_journal',entityId:id,userId:req.user.id,ip:req.ip});
  res.status(201).json({journal:db.prepare('SELECT * FROM contractor_erp_journals WHERE id=? AND company_id=?').get(id,m.company_id)});
}));

router.patch('/employees/:id',wrap(async(req,res)=>{
 const m=companyContext(req,['manager','hr']),b=req.body||{},db=getDB();
 const cur=db.prepare('SELECT * FROM contractor_erp_employees WHERE id=? AND company_id=?').get(req.params.id,m.company_id);
 if(!cur)throw E.notFound('ملف الموظف غير موجود.');
 const dept=clip(b.departmentId,100)||null;
 if(dept&&!db.prepare('SELECT 1 FROM contractor_erp_departments WHERE id=? AND company_id=?').get(dept,m.company_id))throw E.validation('القسم لا يتبع للشركة.');
 db.prepare('UPDATE contractor_erp_employees SET employee_number=?,full_name=?,email=?,phone=?,department_id=?,job_title=?,employment_type=?,start_date=?,status=?,payroll_approved_at=NULL,payroll_approved_by=NULL,updated_at=unixepoch() WHERE id=? AND company_id=?')
 .run(clip(b.employeeNumber,50)||null,clip(b.fullName,160)||cur.full_name,clip(b.email,160)||null,clip(b.phone,40)||null,dept,clip(b.jobTitle,120)||null,clip(b.employmentType,30)||'employee',clip(b.startDate,10)||null,['active','on_leave','suspended','ended'].includes(b.status)?b.status:cur.status,req.params.id,m.company_id);
 audit({action:'contractor_erp_employee_update',entity:'contractor_erp_employee',entityId:req.params.id,userId:req.user.id,ip:req.ip});
 res.json({employee:db.prepare('SELECT * FROM contractor_erp_employees WHERE id=? AND company_id=?').get(req.params.id,m.company_id)});
}));
router.get('/trial-balance',wrap(async(req,res)=>{
 const m=companyContext(req,['manager','finance']);
 const rows=getDB().prepare("SELECT a.id,a.code,a.name,a.account_type,j.currency,ROUND(SUM(l.debit),2) debit,ROUND(SUM(l.credit),2) credit FROM contractor_erp_accounts a JOIN contractor_erp_journal_lines l ON l.account_id=a.id AND l.company_id=a.company_id JOIN contractor_erp_journals j ON j.id=l.journal_id AND j.company_id=l.company_id AND j.status='posted' WHERE a.company_id=? GROUP BY a.id,j.currency ORDER BY a.code,j.currency").all(m.company_id);
 res.json({rows});
}));
router.post('/journals/:id/post',wrap(async(req,res)=>{
 const m=companyContext(req,['manager','finance']),db=getDB();
 const j=db.prepare('SELECT * FROM contractor_erp_journals WHERE id=? AND company_id=?').get(req.params.id,m.company_id);
 if(!j)throw E.notFound('القيد غير موجود.');
 if(j.status!=='draft')throw E.validation('القيد ليس مسودة.');
 const t=db.prepare('SELECT COUNT(*) n,ROUND(SUM(debit),2) debit,ROUND(SUM(credit),2) credit FROM contractor_erp_journal_lines WHERE journal_id=? AND company_id=?').get(j.id,m.company_id);
 if(t.n<2||t.debit<=0||Math.abs(t.debit-t.credit)>0.0001)throw E.validation('القيد غير متوازن.');
 db.prepare("UPDATE contractor_erp_journals SET status='posted' WHERE id=? AND company_id=? AND status='draft'").run(j.id,m.company_id);
 audit({action:'contractor_erp_journal_post',entity:'contractor_erp_journal',entityId:j.id,userId:req.user.id,ip:req.ip});
 res.json({journal:db.prepare('SELECT * FROM contractor_erp_journals WHERE id=? AND company_id=?').get(j.id,m.company_id)});
}));
router.get('/payroll/employees',wrap(async(req,res)=>{
 const m=companyContext(req,['manager','finance','hr']);
 const rows=getDB().prepare("SELECT e.id,e.employee_number,e.full_name,e.email,e.department_id,e.job_title,e.employment_type,e.start_date,e.status,c.currency,c.basic_salary,c.allowances,c.deductions,c.effective_from FROM contractor_erp_employees e LEFT JOIN contractor_payroll_compensation c ON c.company_id=e.company_id AND c.employee_id=e.id AND c.is_active=1 AND c.effective_from=(SELECT MAX(c2.effective_from) FROM contractor_payroll_compensation c2 WHERE c2.company_id=e.company_id AND c2.employee_id=e.id AND c2.is_active=1 AND c2.effective_from<=date('now')) WHERE e.company_id=? ORDER BY e.full_name").all(m.company_id);
 const mayReadCompensation = m.role==='manager' || m.role==='finance' ||
   (req.department && req.department.key==='hr' && req.department.role==='department_admin');
 res.json({employees:mayReadCompensation?rows:rows.map(({basic_salary,allowances,deductions,currency,effective_from,...e})=>e)});
}));
router.put('/payroll/employees/:id/compensation',wrap(async(req,res)=>{
 const m=companyContext(req,['manager','finance']),b=req.body||{},db=getDB();
 if(!db.prepare('SELECT id FROM contractor_erp_employees WHERE id=? AND company_id=?').get(req.params.id,m.company_id))throw E.notFound('ملف الموظف غير موجود.');
 const currency=clip(b.currency,3).toUpperCase(),effective=clip(b.effectiveFrom,10),basic=Number(b.basicSalary),allow=Number(b.allowances||0),ded=Number(b.deductions||0);
 if(!/^[A-Z]{3}$/.test(currency)||!/^\d{4}-\d{2}-\d{2}$/.test(effective)||!Number.isFinite(basic)||basic<=0||!Number.isFinite(allow)||allow<0||!Number.isFinite(ded)||ded<0||ded>basic+allow)throw E.validation('بيانات الاستحقاقات غير صحيحة.');
 db.prepare("INSERT INTO contractor_payroll_compensation(id,company_id,employee_id,currency,basic_salary,allowances,deductions,effective_from,created_by) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(company_id,employee_id,effective_from) DO UPDATE SET currency=excluded.currency,basic_salary=excluded.basic_salary,allowances=excluded.allowances,deductions=excluded.deductions,is_active=1")
 .run(uid('ccomp_'),m.company_id,req.params.id,currency,basic,allow,ded,effective,req.user.id);
 audit({action:'contractor_erp_compensation_update',entity:'contractor_erp_employee',entityId:req.params.id,userId:req.user.id,ip:req.ip});res.json({ok:true});
}));
router.get('/payroll/runs',wrap(async(req,res)=>{
 const m=companyContext(req,['manager','finance','hr']);
 res.json({runs:getDB().prepare('SELECT r.*,COUNT(l.id) employee_count FROM contractor_payroll_runs r LEFT JOIN contractor_payroll_lines l ON l.run_id=r.id AND l.company_id=r.company_id WHERE r.company_id=? GROUP BY r.id ORDER BY r.period DESC').all(m.company_id)});
}));
router.post('/payroll/runs',wrap(async(req,res)=>{
 const m=companyContext(req,['manager','finance']),b=req.body||{},period=clip(b.period,7),currency=clip(b.currency,3).toUpperCase(),db=getDB();
 if(req.department&&req.department.role!=='department_admin')throw E.forbidden('إنشاء مسودة مسير الرواتب يتطلب اعتماد مدير الدائرة.');
 if(!req.department&&m.role!=='manager')throw E.forbidden('إنشاء مسير الرواتب متاح لمدير الشركة فقط.');
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)||!/^[A-Z]{3}$/.test(currency))throw E.validation('حدد فترة الرواتب والعملة بشكل صحيح.');
 const lastDay=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),0)).toISOString().slice(0,10);
 const unapproved=db.prepare("SELECT COUNT(*) n FROM contractor_erp_employees WHERE company_id=? AND status='active' AND payroll_approved_at IS NULL").get(m.company_id).n;
 if(unapproved)throw E.conflict('لا يمكن إنشاء المسير قبل اعتماد ملفات جميع الموظفين النشطين. عدد الملفات غير المعتمدة: '+unapproved);
 const emps=db.prepare("SELECT e.id,c.basic_salary,c.allowances,c.deductions FROM contractor_erp_employees e JOIN contractor_payroll_compensation c ON c.company_id=e.company_id AND c.employee_id=e.id WHERE e.company_id=? AND e.status='active' AND e.payroll_approved_at IS NOT NULL AND c.is_active=1 AND c.currency=? AND c.effective_from<=? AND c.effective_from=(SELECT MAX(c2.effective_from) FROM contractor_payroll_compensation c2 WHERE c2.company_id=e.company_id AND c2.employee_id=e.id AND c2.currency=? AND c2.is_active=1 AND c2.effective_from<=?)").all(m.company_id,currency,lastDay,currency,lastDay);
 if(!emps.length)throw E.validation('لا يوجد موظفون نشطون معتمدون لديهم استحقاقات مسجلة لهذه الفترة والعملة.');
 const existing=db.prepare('SELECT id FROM contractor_payroll_runs WHERE company_id=? AND period=? AND currency=?').get(m.company_id,period,currency);
 if(existing)throw E.conflict('يوجد مسير لهذه الفترة والعملة بالفعل؛ افتح المسير الموجود بدلاً من إنشاء نسخة مكررة.');
 const settings=db.prepare('SELECT base_currency FROM contractor_currency_settings WHERE company_id=?').get(m.company_id);
 const baseCurrency=settings?.base_currency||({JO:'JOD',SA:'SAR',AE:'AED',KW:'KWD',QA:'QAR',BH:'BHD',OM:'OMR',AU:'AUD',GB:'GBP',US:'USD'}[m.country]||'USD');
 const fx=currency===baseCurrency?1:db.prepare('SELECT rate FROM contractor_exchange_rates WHERE company_id=? AND from_currency=? AND to_currency=? AND effective_date<=? ORDER BY effective_date DESC,created_at DESC LIMIT 1').get(m.company_id,currency,baseCurrency,lastDay)?.rate;
 if(!fx)throw E.validation('لا يوجد سعر صرف مسجل من '+currency+' إلى '+baseCurrency+' بتاريخ الفترة أو قبله. أضف سعر الصرف أولاً.');
 const fxRate=Number(fx);
 const id=uid('cprun_');let gross=0,deductions=0,net=0;
 const lines=emps.map(e=>{const g=Number(e.basic_salary)+Number(e.allowances),d=Number(e.deductions),n=g-d;if(n<0)throw E.validation('الاستقطاعات تتجاوز إجمالي الاستحقاق.');gross+=g;deductions+=d;net+=n;return {employeeId:e.id,basicSalary:e.basic_salary,allowances:e.allowances,deductions:d,netSalary:n};});
 const baseGross=Math.round(gross*fxRate*100)/100,baseDeductions=Math.round(deductions*fxRate*100)/100,baseNet=Math.round(net*fxRate*100)/100;
 db.transaction(()=>{db.prepare('INSERT INTO contractor_payroll_runs(id,company_id,period,currency,total_gross,total_deductions,total_net,created_by,base_currency,fx_rate,base_total_gross,base_total_deductions,base_total_net) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,m.company_id,period,currency,gross,deductions,net,req.user.id,baseCurrency,fxRate,baseGross,baseDeductions,baseNet);const ins=db.prepare('INSERT INTO contractor_payroll_lines(id,company_id,run_id,employee_id,basic_salary,allowances,deductions,net_salary) VALUES(?,?,?,?,?,?,?,?)');for(const l of lines)ins.run(uid('cpline_'),m.company_id,id,l.employeeId,l.basicSalary,l.allowances,l.deductions,l.netSalary);})();
 audit({action:'contractor_erp_payroll_draft_create',entity:'contractor_payroll_run',entityId:id,userId:req.user.id,ip:req.ip});
 res.status(201).json({run:db.prepare('SELECT * FROM contractor_payroll_runs WHERE id=? AND company_id=?').get(id,m.company_id),lines});
}));
router.post('/payroll/runs/:id/post',wrap(async(req,res)=>{
 const m=companyContext(req,['manager']),db=getDB();
 if(req.department&&req.department.role!=='department_admin')throw E.forbidden('ترحيل مسير الرواتب يتطلب اعتماد مدير الدائرة.');
 if(!req.department&&m.role!=='manager')throw E.forbidden('ترحيل مسير الرواتب متاح لمدير الشركة فقط.');
 const run=db.prepare("SELECT * FROM contractor_payroll_runs WHERE id=? AND company_id=? AND status='draft'").get(req.params.id,m.company_id);
 if(!run)throw E.notFound('مسير الرواتب غير موجود أو سبق ترحيله.');
 const lines=db.prepare('SELECT * FROM contractor_payroll_lines WHERE run_id=? AND company_id=?').all(run.id,m.company_id);
 if(!lines.length)throw E.validation('مسير الرواتب فارغ.');
 seedAccounts(db,m.company_id);
 const expense=db.prepare("SELECT id FROM contractor_erp_accounts WHERE company_id=? AND code='5200'").get(m.company_id);
 const payable=db.prepare("SELECT id FROM contractor_erp_accounts WHERE company_id=? AND code='2100'").get(m.company_id);
 const deductionsAccount=db.prepare("SELECT id FROM contractor_erp_accounts WHERE company_id=? AND code='2200'").get(m.company_id);
 const jid=uid('cjrnl_'),number='PAY-'+run.period.replace('-','')+'-'+run.id.slice(-6);
 db.transaction(()=>{
  db.prepare('INSERT INTO contractor_erp_journals(id,company_id,journal_number,journal_date,description,currency,created_by,status) VALUES(?,?,?,?,?,?,?,?)').run(jid,m.company_id,number,run.period+'-01','مسير رواتب '+run.period,run.currency,req.user.id,'draft');
  const ins=db.prepare('INSERT INTO contractor_erp_journal_lines(id,company_id,journal_id,account_id,description,debit,credit) VALUES(?,?,?,?,?,?,?)');
  if(run.total_gross>0)ins.run(uid('cjl_'),m.company_id,jid,expense.id,'إجمالي الرواتب',run.total_gross,0);
  if(run.total_net>0)ins.run(uid('cjl_'),m.company_id,jid,payable.id,'صافي الرواتب المستحقة',0,run.total_net);
  if(run.total_deductions>0)ins.run(uid('cjl_'),m.company_id,jid,deductionsAccount.id,'استقطاعات الرواتب',0,run.total_deductions);
  db.prepare("UPDATE contractor_erp_journals SET status='posted' WHERE id=? AND company_id=?").run(jid,m.company_id);
  db.prepare("UPDATE contractor_payroll_runs SET status='posted' WHERE id=? AND company_id=? AND status='draft'").run(run.id,m.company_id);
 })();
 audit({action:'contractor_erp_payroll_post',entity:'contractor_payroll_run',entityId:run.id,userId:req.user.id,ip:req.ip});
 res.json({run:db.prepare('SELECT * FROM contractor_payroll_runs WHERE id=? AND company_id=?').get(run.id,m.company_id),journal:db.prepare('SELECT * FROM contractor_erp_journals WHERE id=? AND company_id=?').get(jid,m.company_id)});
}));

module.exports=router;
