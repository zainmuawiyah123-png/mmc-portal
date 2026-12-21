'use strict';
const express=require('express');
const {getDB,uid}=require('../db');
const {E,wrap}=require('../lib/errors');
const A=require('../lib/auth'),O=require('../lib/org');
const D=require('../lib/department-access');
const {audit}=require('../lib/audit');
const router=express.Router();
router.use(A.requireAuth,A.requireRole('buyer'));
router.use(D.requireDepartmentSession('buyer','finance'));
const CURRENCIES=['JOD','SAR','AED','KWD','QAR','BHD','OMR','USD','EUR','GBP','AUD'];
const clip=(v,n)=>String(v==null?'':v).trim().slice(0,n);
function ctx(req,write=false){
 const m=O.ensureOrg(req.user);
 if(!m||(!req.department&&!['manager','finance'].includes(m.role))||(req.department&&(req.department.audience!=='buyer'||req.department.tenantId!==m.org_id||req.department.key!=='finance')))throw E.forbidden('إعدادات العملات متاحة لموظفي دائرة المالية المخولين فقط.');
 if(write&&req.department&&req.department.role==='viewer')throw E.forbidden('صلاحية المشاهدة لا تسمح بالتعديل.');
 if(write&&!req.department&&m.role!=='manager')throw E.forbidden('تعديل إعدادات العملات متاح لمدير الجهة فقط.');
 return m;
}
function settings(db,orgId){
 let s=db.prepare('SELECT * FROM erp_currency_settings WHERE org_id=?').get(orgId);
 if(!s){const org=db.prepare('SELECT country FROM organizations WHERE id=?').get(orgId);const map={JO:'JOD',SA:'SAR',AE:'AED',KW:'KWD',QA:'QAR',BH:'BHD',OM:'OMR',AU:'AUD',GB:'GBP',US:'USD'};const base=map[org?.country]||'USD';db.prepare('INSERT OR IGNORE INTO erp_currency_settings(org_id,base_currency) VALUES(?,?)').run(orgId,base);s=db.prepare('SELECT * FROM erp_currency_settings WHERE org_id=?').get(orgId);}
 return s;
}
router.get('/settings',wrap(async(req,res)=>{const m=ctx(req),db=getDB(),s=settings(db,m.org_id);res.json({settings:s,supportedCurrencies:CURRENCIES});}));
router.patch('/settings',wrap(async(req,res)=>{const m=ctx(req,true),db=getDB(),currency=clip(req.body?.baseCurrency,3).toUpperCase();if(!CURRENCIES.includes(currency))throw E.validation('اختر عملة أساسية من العملات المدعومة.');const current=settings(db,m.org_id);if(current.base_currency!==currency){const used=db.prepare("SELECT (SELECT COUNT(*) FROM erp_journals WHERE org_id=? AND status='posted')+(SELECT COUNT(*) FROM erp_payroll_runs WHERE org_id=? AND status='posted')+(SELECT COUNT(*) FROM purchase_orders WHERE org_id=? AND status NOT IN ('cancelled','void')) n").get(m.org_id,m.org_id,m.org_id).n;if(used)throw E.conflict('لا يمكن تغيير العملة الأساسية بعد وجود حركات مالية مرحلة أو أوامر شراء. استخدم أسعار الصرف والتقارير متعددة العملات.');}db.prepare('INSERT INTO erp_currency_settings(org_id,base_currency,updated_by,updated_at) VALUES(?,?,?,unixepoch()) ON CONFLICT(org_id) DO UPDATE SET base_currency=excluded.base_currency,updated_by=excluded.updated_by,updated_at=unixepoch()').run(m.org_id,currency,req.user.id);audit({action:'erp_base_currency_update',entity:'erp_currency_settings',entityId:m.org_id,userId:req.user.id,ip:req.ip,detail:{baseCurrency:currency}});res.json({settings:settings(db,m.org_id)});}));
router.get('/rates',wrap(async(req,res)=>{const m=ctx(req),from=clip(req.query.from,3).toUpperCase(),to=clip(req.query.to,3).toUpperCase(),db=getDB();const rows=db.prepare('SELECT * FROM erp_exchange_rates WHERE org_id=? AND (?="" OR from_currency=?) AND (?="" OR to_currency=?) ORDER BY effective_date DESC,created_at DESC LIMIT 500').all(m.org_id,from,from,to,to);res.json({rates:rows});}));
router.post('/rates',wrap(async(req,res)=>{const m=ctx(req,true),b=req.body||{},from=clip(b.fromCurrency,3).toUpperCase(),to=clip(b.toCurrency,3).toUpperCase(),rate=Number(b.rate),date=clip(b.effectiveDate,10),source=clip(b.source,80)||'manual',note=clip(b.note,500);if(!CURRENCIES.includes(from)||!CURRENCIES.includes(to)||from===to||!Number.isFinite(rate)||rate<=0||rate>100000000||!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date+'T00:00:00.000Z').toISOString().slice(0,10)!==date)throw E.validation('أدخل عملتين مختلفتين وسعر صرف موجباً وتاريخ سريان صحيحاً.');const db=getDB(),id=uid('fx_');db.prepare('INSERT INTO erp_exchange_rates(id,org_id,from_currency,to_currency,rate,effective_date,source,note,created_by) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(org_id,from_currency,to_currency,effective_date) DO UPDATE SET rate=excluded.rate,source=excluded.source,note=excluded.note,created_by=excluded.created_by').run(id,m.org_id,from,to,rate,date,source,note||null,req.user.id);const saved=db.prepare('SELECT * FROM erp_exchange_rates WHERE org_id=? AND from_currency=? AND to_currency=? AND effective_date=?').get(m.org_id,from,to,date);audit({action:'erp_exchange_rate_save',entity:'erp_exchange_rate',entityId:saved.id,userId:req.user.id,ip:req.ip,detail:{from,to,rate,effectiveDate:date}});res.status(201).json({rate:saved});}));
module.exports=router;
