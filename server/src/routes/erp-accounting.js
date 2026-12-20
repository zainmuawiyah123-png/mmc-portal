'use strict';
const express=require('express');
const {getDB,uid}=require('../db');
const {E,wrap}=require('../lib/errors');
const A=require('../lib/auth');
const O=require('../lib/org');
const {audit}=require('../lib/audit');
const router=express.Router();
router.use(A.requireAuth,A.requireRole('buyer'));
const clip=(v,n)=>String(v==null?'':v).trim().slice(0,n);
const TYPES=['asset','liability','equity','revenue','expense'];
const ROLES=['manager','finance'];
function ctx(req,write=false){const m=O.ensureOrg(req.user);if(!m||!ROLES.includes(m.role))throw E.forbidden('وحدة المحاسبة متاحة لمدير الجهة والمالية فقط.');if(write&&!ROLES.includes(m.role))throw E.forbidden();return m;}
function amt(v,label){const n=Number(v);if(!Number.isFinite(n)||n<=0||Math.round(n*100)!==n*100)throw E.validation(label+' يجب أن يكون رقماً موجباً بمنزلتين عشريتين كحد أقصى.');return Math.round(n*100)/100;}
function seed(db,orgId){
 const rows=[['1000','النقدية والبنوك','Cash and banks','asset'],['1100','الذمم المدينة','Accounts receivable','asset'],['1200','المخزون','Inventory','asset'],['2000','الذمم الدائنة','Accounts payable','liability'],['2100','المستحقات والاحتجازات','Accruals and retentions','liability'],['3000','رأس المال','Capital','equity'],['4000','إيرادات المشاريع','Project revenue','revenue'],['4100','إيرادات الخدمات','Service revenue','revenue'],['5000','تكلفة المشاريع','Project costs','expense'],['5100','المصاريف التشغيلية','Operating expenses','expense'],['5200','الرواتب والأجور','Salaries and wages','expense']];
 const ins=db.prepare('INSERT OR IGNORE INTO erp_accounts(id,org_id,code,name,name_en,account_type,is_system) VALUES(?,?,?,?,?,?,1)');
 for(const [code,name,en,type] of rows)ins.run('acct_'+orgId+'_'+code,orgId,code,name,en,type);
}
router.get('/overview',wrap(async(req,res)=>{const m=ctx(req),db=getDB();seed(db,m.org_id);
 const balances=db.prepare(`SELECT a.account_type,l.currency,
 SUM(l.debit) debit,SUM(l.credit) credit,COUNT(DISTINCT j.id) journals
 FROM erp_journal_lines l JOIN erp_journals j ON j.id=l.journal_id
 JOIN erp_accounts a ON a.id=l.account_id
 WHERE l.org_id=? AND j.status='posted' GROUP BY a.account_type,l.currency ORDER BY a.account_type,l.currency`).all(m.org_id);
 const invoices=db.prepare(`SELECT currency,COUNT(*) count,SUM(gross_amount) gross,SUM(retention_amount) retention
 FROM project_invoices WHERE org_id=? AND status NOT IN ('void','rejected') GROUP BY currency`).all(m.org_id);
 const payments=db.prepare('SELECT currency,SUM(amount) paid FROM project_payments WHERE org_id=? GROUP BY currency').all(m.org_id);
 res.json({balances,invoices,payments,counts:{accounts:db.prepare('SELECT COUNT(*) n FROM erp_accounts WHERE org_id=? AND is_active=1').get(m.org_id).n,journals:db.prepare('SELECT COUNT(*) n FROM erp_journals WHERE org_id=?').get(m.org_id).n,drafts:db.prepare("SELECT COUNT(*) n FROM erp_journals WHERE org_id=? AND status='draft'").get(m.org_id).n}});
}));
router.get('/accounts',wrap(async(req,res)=>{const m=ctx(req),db=getDB();seed(db,m.org_id);const rows=db.prepare('SELECT a.*,p.name parent_name FROM erp_accounts a LEFT JOIN erp_accounts p ON p.id=a.parent_id WHERE a.org_id=? ORDER BY a.code').all(m.org_id);res.json({accounts:rows});}));
router.post('/accounts',wrap(async(req,res)=>{const m=ctx(req,true),b=req.body||{},code=clip(b.code,30),name=clip(b.name,150),type=clip(b.type,20);if(!code||!name||!TYPES.includes(type))throw E.validation('رمز الحساب واسمه ونوعه مطلوبة.');const db=getDB(),id=uid('acct_');const parent=clip(b.parentId,100)||null;if(parent&&!db.prepare('SELECT 1 FROM erp_accounts WHERE id=? AND org_id=?').get(parent,m.org_id))throw E.validation('الحساب الأب غير تابع لجهتك.');db.prepare('INSERT INTO erp_accounts(id,org_id,code,name,name_en,account_type,parent_id) VALUES(?,?,?,?,?,?,?)').run(id,m.org_id,code,name,clip(b.nameEn,150)||null,type,parent);audit({action:'erp_account_create',entity:'erp_account',entityId:id,userId:req.user.id,ip:req.ip});res.status(201).json({account:db.prepare('SELECT * FROM erp_accounts WHERE id=?').get(id)});}));
router.get('/journals',wrap(async(req,res)=>{const m=ctx(req),rows=getDB().prepare(`SELECT j.*,COUNT(l.id) line_count,ROUND(SUM(l.debit),2) total_debit,ROUND(SUM(l.credit),2) total_credit
 FROM erp_journals j LEFT JOIN erp_journal_lines l ON l.journal_id=j.id
 WHERE j.org_id=? GROUP BY j.id ORDER BY j.journal_date DESC,j.created_at DESC LIMIT 200`).all(m.org_id);res.json({journals:rows});}));
router.get('/journals/:id',wrap(async(req,res)=>{const m=ctx(req),db=getDB(),j=db.prepare('SELECT * FROM erp_journals WHERE id=? AND org_id=?').get(req.params.id,m.org_id);if(!j)throw E.notFound('القيد غير موجود.');const lines=db.prepare(`SELECT l.*,a.code account_code,a.name account_name FROM erp_journal_lines l JOIN erp_accounts a ON a.id=l.account_id WHERE l.journal_id=? ORDER BY l.rowid`).all(j.id);res.json({journal:j,lines});}));
router.post('/journals',wrap(async(req,res)=>{const m=ctx(req,true),b=req.body||{},date=clip(b.date,10),currency=clip(b.currency,3).toUpperCase(),description=clip(b.description,500),lines=Array.isArray(b.lines)?b.lines:[];if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!description||!/^[A-Z]{3}$/.test(currency)||lines.length<2||lines.length>100)throw E.validation('أدخل تاريخاً صحيحاً ووصفاً وعملة وثانيتين على الأقل في القيد.');const db=getDB();seed(db,m.org_id);let debit=0,credit=0;const clean=lines.map((l)=>{const accountId=clip(l.accountId,100),a=db.prepare('SELECT id FROM erp_accounts WHERE id=? AND org_id=? AND is_active=1').get(accountId,m.org_id);if(!a)throw E.validation('يوجد حساب غير صالح في القيد.');const d=Number(l.debit||0),c=Number(l.credit||0);if(!Number.isFinite(d)||!Number.isFinite(c)||d<0||c<0||((d>0)===(c>0))||Math.round(d*100)!==d*100||Math.round(c*100)!==c*100)throw E.validation('كل سطر يجب أن يحتوي مديناً أو دائناً فقط وبمنزلتين كحد أقصى.');debit+=d;credit+=c;const projectId=clip(l.projectId,100)||null,partnerId=clip(l.partnerId,100)||null;if(projectId&&!db.prepare('SELECT 1 FROM projects WHERE id=? AND org_id=?').get(projectId,m.org_id))throw E.validation('المشروع غير تابع لجهتك.');if(partnerId&&!db.prepare('SELECT 1 FROM erp_partners WHERE id=? AND org_id=?').get(partnerId,m.org_id))throw E.validation('الشريك غير تابع لجهتك.');return {accountId,d,c,description:clip(l.description,300)||null,projectId,partnerId};});if(Math.abs(debit-credit)>0.0001||debit<=0)throw E.validation('القيد غير متوازن: مجموع المدين يجب أن يساوي مجموع الدائن.');const id=uid('jrnl_'),number=clip(b.number,60)||'JV-'+date.replaceAll('-','')+'-'+id.slice(-6);db.transaction(()=>{db.prepare('INSERT INTO erp_journals(id,org_id,journal_number,journal_date,description,reference,currency,created_by) VALUES(?,?,?,?,?,?,?,?)').run(id,m.org_id,number,date,description,clip(b.reference,100)||null,currency,req.user.id);const ins=db.prepare('INSERT INTO erp_journal_lines(id,journal_id,org_id,account_id,description,debit,credit,project_id,partner_id) VALUES(?,?,?,?,?,?,?,?,?)');for(const l of clean)ins.run(uid('line_'),id,m.org_id,l.accountId,l.description,l.d,l.c,l.projectId,l.partnerId);})();audit({action:'erp_journal_create',entity:'erp_journal',entityId:id,userId:req.user.id,ip:req.ip,detail:{number,currency,debit,credit}});res.status(201).json({journal:db.prepare('SELECT * FROM erp_journals WHERE id=?').get(id)});}));
router.post('/journals/:id/post',wrap(async(req,res)=>{const m=ctx(req,true),db=getDB(),j=db.prepare('SELECT * FROM erp_journals WHERE id=? AND org_id=?').get(req.params.id,m.org_id);if(!j)throw E.notFound('القيد غير موجود.');if(j.status!=='draft')throw E.conflict('لا يمكن ترحيل قيد غير مسودة.');const sum=db.prepare('SELECT COALESCE(SUM(debit),0) debit,COALESCE(SUM(credit),0) credit,COUNT(*) n FROM erp_journal_lines WHERE journal_id=?').get(j.id);if(sum.n<2||sum.debit<=0||Math.abs(sum.debit-sum.credit)>0.0001)throw E.validation('القيد غير مكتمل أو غير متوازن.');db.prepare("UPDATE erp_journals SET status='posted',posted_by=?,posted_at=unixepoch(),updated_at=unixepoch() WHERE id=? AND org_id=? AND status='draft'").run(req.user.id,j.id,m.org_id);audit({action:'erp_journal_post',entity:'erp_journal',entityId:j.id,userId:req.user.id,ip:req.ip});res.json({ok:true,status:'posted'});}));
router.get('/trial-balance',wrap(async(req,res)=>{const m=ctx(req),db=getDB();seed(db,m.org_id);const currency=clip(req.query.currency,3).toUpperCase();const rows=db.prepare(`SELECT a.id,a.code,a.name,a.account_type,j.currency,SUM(l.debit) debit,SUM(l.credit) credit
 FROM erp_accounts a LEFT JOIN erp_journal_lines l ON l.account_id=a.id AND l.org_id=a.org_id
 LEFT JOIN erp_journals j ON j.id=l.journal_id AND j.status='posted'
 WHERE a.org_id=? AND a.is_active=1 AND (l.id IS NULL OR j.id IS NOT NULL) AND (?='' OR j.currency=?)
 GROUP BY a.id,j.currency ORDER BY a.code,j.currency`).all(m.org_id,currency,currency);res.json({rows});}));

router.get('/ledger/:accountId',wrap(async(req,res)=>{const m=ctx(req),db=getDB(),account=db.prepare('SELECT id,code,name,account_type FROM erp_accounts WHERE id=? AND org_id=?').get(req.params.accountId,m.org_id);if(!account)throw E.notFound('الحساب غير موجود.');const currency=clip(req.query.currency,3).toUpperCase(),from=clip(req.query.from,10),to=clip(req.query.to,10);const rows=db.prepare(`SELECT j.id journal_id,j.journal_number,j.journal_date,j.description journal_description,j.currency,j.status,l.description line_description,l.debit,l.credit,l.project_id,l.partner_id
 FROM erp_journal_lines l JOIN erp_journals j ON j.id=l.journal_id
 WHERE l.org_id=? AND l.account_id=? AND j.status='posted' AND (?='' OR j.currency=?) AND (?='' OR j.journal_date>=?) AND (?='' OR j.journal_date<=?)
 ORDER BY j.journal_date,j.created_at,l.rowid`).all(m.org_id,account.id,currency,currency,from,from,to,to);
 const totals={debit:0,credit:0};for(const x of rows){totals.debit+=x.debit;totals.credit+=x.credit;}res.json({account,rows,totals,net:totals.debit-totals.credit});}));
router.get('/cash-documents',wrap(async(req,res)=>{const m=ctx(req),type=clip(req.query.type,10),db=getDB();const docs=db.prepare(`SELECT d.*,p.legal_name partner_name,j.journal_number FROM erp_cash_documents d LEFT JOIN erp_partners p ON p.id=d.partner_id LEFT JOIN erp_journals j ON j.id=d.journal_id WHERE d.org_id=? AND (?='' OR d.document_type=?) ORDER BY d.document_date DESC,d.created_at DESC LIMIT 250`).all(m.org_id,type,type);res.json({documents:docs});}));
router.post('/cash-documents',wrap(async(req,res)=>{const m=ctx(req,true),b=req.body||{},type=clip(b.type,10),date=clip(b.date,10),currency=clip(b.currency,3).toUpperCase(),description=clip(b.description,500),amount=amt(b.amount,'المبلغ'),cashId=clip(b.cashAccountId,100),counterId=clip(b.counterpartAccountId,100),partnerId=clip(b.partnerId,100)||null,projectId=clip(b.projectId,100)||null,reference=clip(b.reference,100)||null;
 if(!['receipt','payment'].includes(type)||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^[A-Z]{3}$/.test(currency)||!description||!cashId||!counterId||cashId===counterId)throw E.validation('بيانات سند القبض أو الصرف غير مكتملة.');
 const db=getDB(),account=db.prepare('SELECT id,code FROM erp_accounts WHERE id=? AND org_id=? AND is_active=1').get(cashId,m.org_id),counter=db.prepare('SELECT id,code FROM erp_accounts WHERE id=? AND org_id=? AND is_active=1').get(counterId,m.org_id);
 if(!account||!counter)throw E.validation('الحساب المحدد غير موجود ضمن دليل حسابات جهتك.');
 if(partnerId&&!db.prepare('SELECT 1 FROM erp_partners WHERE id=? AND org_id=?').get(partnerId,m.org_id))throw E.validation('الشريك غير تابع لجهتك.');
 if(projectId&&!db.prepare('SELECT 1 FROM projects WHERE id=? AND org_id=?').get(projectId,m.org_id))throw E.validation('المشروع غير تابع لجهتك.');
 const id=uid('cash_'),journalId=uid('jrnl_'),number=clip(b.number,60)||((type==='receipt'?'RV-':'PV-')+date.replaceAll('-','')+'-'+id.slice(-6)),journalNumber='JV-'+number;
 const cashDebit=type==='receipt'?amount:0,cashCredit=type==='payment'?amount:0,otherDebit=type==='payment'?amount:0,otherCredit=type==='receipt'?amount:0;
 db.transaction(()=>{db.prepare(`INSERT INTO erp_journals(id,org_id,journal_number,journal_date,description,reference,currency,status,created_by,posted_by,posted_at) VALUES(?,?,?,?,?,?,?,'posted',?,?,unixepoch())`).run(journalId,m.org_id,journalNumber,date,description,reference,currency,req.user.id,req.user.id);
 const line=db.prepare('INSERT INTO erp_journal_lines(id,journal_id,org_id,account_id,description,debit,credit,project_id,partner_id) VALUES(?,?,?,?,?,?,?,?,?)');
 line.run(uid('line_'),journalId,m.org_id,cashId,description,cashDebit,cashCredit,projectId,partnerId);line.run(uid('line_'),journalId,m.org_id,counterId,description,otherDebit,otherCredit,projectId,partnerId);
 db.prepare('INSERT INTO erp_cash_documents(id,org_id,document_number,document_type,document_date,currency,amount,description,reference,partner_id,project_id,cash_account_id,counterpart_account_id,journal_id,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,m.org_id,number,type,date,currency,amount,description,reference,partnerId,projectId,cashId,counterId,journalId,req.user.id);
 })();
 audit({action:'erp_cash_document_create',entity:'erp_cash_document',entityId:id,userId:req.user.id,ip:req.ip,detail:{type,number,currency,amount,journalId}});
 res.status(201).json({document:db.prepare('SELECT * FROM erp_cash_documents WHERE id=? AND org_id=?').get(id,m.org_id)});
}));

module.exports=router;
