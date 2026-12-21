'use strict';

const express = require('express');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { getDB, uid } = require('../db');
const A = require('./auth');
const { E, wrap } = require('./errors');

const COOKIE_PREFIX = 'mmc_department_session';
const COOKIE = (audience, department) => `${COOKIE_PREFIX}_${audience}_${department}`;
const ALL_COOKIES = Object.entries(DEPARTMENTS).flatMap(([audience, keys]) => [...keys].map(department => COOKIE(audience, department)));
const ISSUER = 'mmc-department-access';
const DEPARTMENTS = {
  buyer: new Set(['requesting', 'procurement', 'finance', 'hr']),
  contractor: new Set(['tendering', 'accounting_inventory', 'hr', 'projects']),
  consultant: new Set(['projects', 'design', 'contracts', 'hr', 'finance', 'tenders'])
};

function ensureContractorCompany(user) {
  const db = getDB();
  let member = db.prepare('SELECT company_id FROM contractor_company_members WHERE user_id=?').get(user.id);
  if (member) return member.company_id;
  const existing = db.prepare('SELECT id FROM contractor_companies WHERE created_by=?').get(user.id);
  if (existing) {
    db.prepare("INSERT OR IGNORE INTO contractor_company_members(company_id,user_id,role) VALUES(?,?,'manager')").run(existing.id,user.id);
    return existing.id;
  }
  const id = uid('cc_');
  const name = String(user.company || user.name || 'شركة مقاولات').trim().slice(0,160);
  const country = String(user.country || 'JO').trim().slice(0,2) || 'JO';
  db.transaction(() => {
    db.prepare('INSERT INTO contractor_companies(id,name,country,created_by) VALUES(?,?,?,?)').run(id,name,country,user.id);
    db.prepare("INSERT INTO contractor_company_members(company_id,user_id,role) VALUES(?,?,'manager')").run(id,user.id);
  })();
  return id;
}

function resolveMembership(user, audience, department) {
  const db = getDB();
  if (!user || !DEPARTMENTS[audience] || !DEPARTMENTS[audience].has(department)) return null;
  if (audience === 'consultant') {
    if (user.role !== 'consultant') return null;
    const firm = db.prepare(`SELECT f.id,f.verification_status,m.member_role,m.status member_status FROM consulting_firm_members m JOIN consulting_firms f ON f.id=m.firm_id WHERE m.user_id=?`).get(user.id);
    if (!firm || firm.member_status !== 'active' || firm.verification_status !== 'verified') return null;
    const entitlement = db.prepare('SELECT status, NULL expires_at FROM consultant_department_entitlements WHERE firm_id=? AND department_key=?').get(firm.id,department) || {status:'active',expires_at:null};
    const member = ['owner','manager'].includes(firm.member_role) ? {member_role:'department_admin',status:'active'} : db.prepare('SELECT member_role,status FROM consultant_department_members WHERE firm_id=? AND department_key=? AND user_id=?').get(firm.id,department,user.id);
    return {tenantId:firm.id,entitlement,member,firmRole:firm.member_role};
  }
  if (audience === 'buyer') {
    if (user.role !== 'buyer') return null;
    const tenant = db.prepare('SELECT org_id FROM org_members WHERE user_id=?').get(user.id);
    if (!tenant) return null;
    const entitlement = db.prepare(`
      SELECT status, expires_at FROM buyer_department_entitlements
      WHERE org_id=? AND department_key=?
    `).get(tenant.org_id, department);
    const member = db.prepare(`
      SELECT member_role,status FROM buyer_department_members
      WHERE org_id=? AND department_key=? AND user_id=?
    `).get(tenant.org_id, department, user.id);
    return { tenantId: tenant.org_id, entitlement, member };
  }
  if (user.role !== 'contractor' || user.access_purpose === 'tenders') return null;
  const companyId = ensureContractorCompany(user);
  const tenant = { company_id: companyId };
  const entitlement = db.prepare(`
    SELECT status, expires_at FROM contractor_department_entitlements
    WHERE company_id=? AND department_key=?
  `).get(tenant.company_id, department);
  const member = db.prepare(`
    SELECT member_role,status FROM contractor_department_members
    WHERE company_id=? AND department_key=? AND user_id=?
  `).get(tenant.company_id, department, user.id);
  return { tenantId: tenant.company_id, entitlement, member };
}

function assertActiveAccess(user, audience, department) {
  const found = resolveMembership(user, audience, department);
  if (!found) throw E.forbidden('لا تنتمي إلى هذه الجهة أو الشركة.');
  // Entitlement status applies to managers as well as staff; no role may bypass a suspended unit.
  if (!found.entitlement || found.entitlement.status !== 'active' || (found.entitlement.expires_at && found.entitlement.expires_at <= Math.floor(Date.now()/1000))) throw E.forbidden('هذه الدائرة غير مفعّلة ضمن مساحة الجهة. راجع مدير الجهة.');
  // The tenant manager administers all active internal units; staff need an explicit grant.
  const isBuyerManager = audience === 'buyer' && !!getDB().prepare("SELECT 1 FROM org_members WHERE org_id=? AND user_id=? AND role='manager'").get(found.tenantId, user.id);
  const isConsultantManager = audience === 'consultant' && ['owner','manager'].includes(found.firmRole);
  const isContractorManager = audience === 'contractor' && !!getDB().prepare("SELECT 1 FROM contractor_company_members WHERE company_id=? AND user_id=? AND role='manager'").get(found.tenantId, user.id);
  if (isBuyerManager || isContractorManager || isConsultantManager) {
    return { tenantId: found.tenantId, memberRole: 'department_admin' };
  }
  if (!found.member || found.member.status !== 'active') throw E.forbidden('لم يمنحك مدير الجهة صلاحية دخول هذه الدائرة أو أن صلاحيتك موقوفة.');
  return { tenantId: found.tenantId, memberRole: found.member.member_role };
}
function setDepartmentCookie(res, audience, department, token) {
  res.cookie(COOKIE(audience, department), token, {
    httpOnly: true,
    sameSite: config.CORS_ORIGIN ? 'none' : 'lax',
    secure: config.COOKIE_SECURE || !!config.CORS_ORIGIN,
    maxAge: 4 * 60 * 60 * 1000,
    path: '/'
  });
}
function clearDepartmentCookie(res, audience, department) {
  const options = { httpOnly: true, sameSite: config.CORS_ORIGIN ? 'none' : 'lax', secure: config.COOKIE_SECURE || !!config.CORS_ORIGIN, path: '/' };
  if (audience && department && DEPARTMENTS[audience]?.has(department)) return res.clearCookie(COOKIE(audience, department), options);
  for (const name of ALL_COOKIES) res.clearCookie(name, options);
}

function routerFactory() {
  const router = express.Router();

  // Internal department permissions are granted by the organization/company manager.
  router.get('/my-departments', A.requireAuth, (req, res, next) => {
    if (req.user.role === 'contractor') return A.requirePaidContractorSubscription()(req, res, next);
    if (req.user.role === 'buyer' || req.user.role === 'consultant') return next();
    return next(E.forbidden('هذا الحساب لا يملك مساحة ERP داخلية.'));
  }, wrap(async (req, res) => {
    const db = getDB();
    if (req.user.role === 'buyer') {
      const tenant = db.prepare('SELECT org_id,role FROM org_members WHERE user_id=?').get(req.user.id);
      if (!tenant) throw E.forbidden('حسابك غير مرتبط بجهة مشترية.');
      const departments = tenant.role === 'manager'
        ? [...DEPARTMENTS.buyer].map(key => ({key,role:'department_admin',status:'active'}))
        : db.prepare("SELECT department_key key,member_role role,status FROM buyer_department_members WHERE org_id=? AND user_id=? AND status='active' ORDER BY department_key").all(tenant.org_id,req.user.id);
      return res.json({audience:'buyer',tenantId:tenant.org_id,departments});
    }
    if (req.user.role === 'contractor' && req.user.access_purpose !== 'tenders') {
      const companyId = ensureContractorCompany(req.user);
      const tenant = db.prepare('SELECT company_id,role FROM contractor_company_members WHERE user_id=?').get(req.user.id) || {company_id:companyId,role:'manager'};
      const departments = tenant.role === 'manager'
        ? [...DEPARTMENTS.contractor].map(key => ({key,role:'department_admin',status:'active'}))
        : db.prepare("SELECT department_key key,member_role role,status FROM contractor_department_members WHERE company_id=? AND user_id=? AND status='active' ORDER BY department_key").all(tenant.company_id,req.user.id);
      return res.json({audience:'contractor',tenantId:tenant.company_id,departments});
    }
    if (req.user.role === 'consultant') {
      const firm = db.prepare("SELECT f.id,f.verification_status,m.member_role,m.status member_status FROM consulting_firm_members m JOIN consulting_firms f ON f.id=m.firm_id WHERE m.user_id=?").get(req.user.id);
      if (!firm || firm.member_status !== 'active' || firm.verification_status !== 'verified') throw E.forbidden('يجب اعتماد المكتب قانونياً قبل دخول ERP.');
      const departments = ['owner','manager'].includes(firm.member_role)
        ? [...DEPARTMENTS.consultant].map(key => {
            const entitlement = db.prepare('SELECT status FROM consultant_department_entitlements WHERE firm_id=? AND department_key=?').get(firm.id,key);
            return { key, role:'department_admin', status: entitlement?.status || 'active' };
          }).filter(item => item.status === 'active')
        : db.prepare(`SELECT m.department_key key,m.member_role role,m.status
            FROM consultant_department_members m
            LEFT JOIN consultant_department_entitlements e ON e.firm_id=m.firm_id AND e.department_key=m.department_key
            WHERE m.firm_id=? AND m.user_id=? AND m.status='active' AND COALESCE(e.status,'active')='active'
            ORDER BY m.department_key`).all(firm.id,req.user.id);
      return res.json({audience:'consultant',tenantId:firm.id,departments});
    }
    throw E.forbidden('هذا الحساب لا يملك مساحة ERP داخلية.');
  }));
  // Departments are included in the tenant ERP; no per-department subscription exists.
  router.get('/directory', A.requireAuth, wrap(async (req, res) => {
    const db = getDB();
    if (req.user.role === 'buyer') {
      const manager = db.prepare("SELECT org_id FROM org_members WHERE user_id=? AND role='manager'").get(req.user.id);
      if (!manager) throw E.forbidden('دليل الموظفين متاح لمدير الجهة فقط.');
      const members = db.prepare('SELECT u.id,u.name,u.email,om.role FROM org_members om JOIN users u ON u.id=om.user_id WHERE om.org_id=? ORDER BY om.joined_at').all(manager.org_id);
      return res.json({audience:'buyer',members});
    }
    if (req.user.role === 'contractor' && req.user.access_purpose !== 'tenders') {
      const manager = db.prepare("SELECT company_id FROM contractor_company_members WHERE user_id=? AND role='manager'").get(req.user.id);
      if (!manager) throw E.forbidden('دليل الموظفين متاح لمدير الشركة فقط.');
      const members = db.prepare('SELECT u.id,u.name,u.email,cm.role FROM contractor_company_members cm JOIN users u ON u.id=cm.user_id WHERE cm.company_id=? ORDER BY cm.joined_at').all(manager.company_id);
      return res.json({audience:'contractor',members});
    }
    if (req.user.role === 'consultant') {
      const firm = db.prepare("SELECT firm_id FROM consulting_firm_members WHERE user_id=? AND member_role IN ('owner','manager') AND status='active'").get(req.user.id);
      if (!firm) throw E.forbidden('دليل فريق المكتب متاح للمالك والمدير فقط.');
      const members = db.prepare('SELECT u.id,u.name,u.email,m.member_role role FROM consulting_firm_members m JOIN users u ON u.id=m.user_id WHERE m.firm_id=? ORDER BY m.created_at').all(firm.firm_id);
      return res.json({audience:'consultant',members});
    }
    throw E.forbidden('لا تملك صلاحية عرض دليل موظفي الجهة.');
  }));
  router.get('/memberships', A.requireAuth, wrap(async (req, res) => {
    const audience = String(req.query?.audience || '');
    const department = String(req.query?.department || '');
    if (!DEPARTMENTS[audience] || !DEPARTMENTS[audience].has(department)) throw E.validation('الدائرة غير صحيحة.');
    const db = getDB();
    let tenantId;
    if (audience === 'buyer') {
      if (req.user.role !== 'buyer') throw E.forbidden();
      const manager = db.prepare("SELECT org_id FROM org_members WHERE user_id=? AND role='manager'").get(req.user.id);
      if (!manager) throw E.forbidden('إدارة عضويات الدوائر متاحة لمسؤول الجهة فقط.');
      tenantId = manager.org_id;
      const rows = db.prepare(`
        SELECT m.user_id,u.name,u.email,m.member_role,m.status,m.created_at
        FROM buyer_department_members m JOIN users u ON u.id=m.user_id
        WHERE m.org_id=? AND m.department_key=? ORDER BY m.created_at
      `).all(tenantId, department);
      const entitlement = db.prepare('SELECT status,expires_at FROM buyer_department_entitlements WHERE org_id=? AND department_key=?').get(tenantId, department);
      res.json({ audience, department, entitlement: entitlement || { status: 'included', expires_at: null }, members: rows });
      return;
    }
    if (audience === 'consultant') {
      if (req.user.role !== 'consultant') throw E.forbidden();
      const firm = db.prepare("SELECT firm_id FROM consulting_firm_members WHERE user_id=? AND member_role IN ('owner','manager') AND status='active'").get(req.user.id);
      if (!firm) throw E.forbidden('إدارة عضويات الدوائر متاحة لمالك المكتب أو مديره فقط.');
      const rows = db.prepare('SELECT m.user_id,u.name,u.email,m.member_role,m.status,m.created_at FROM consultant_department_members m JOIN users u ON u.id=m.user_id WHERE m.firm_id=? AND m.department_key=? ORDER BY m.created_at').all(firm.firm_id,department);
      const entitlement = db.prepare('SELECT status FROM consultant_department_entitlements WHERE firm_id=? AND department_key=?').get(firm.firm_id,department);
      return res.json({audience,department,entitlement:entitlement||{status:'active'},members:rows});
    }
    if (req.user.role !== 'contractor' || req.user.access_purpose === 'tenders') throw E.forbidden();
    const manager = db.prepare("SELECT company_id FROM contractor_company_members WHERE user_id=? AND role='manager'").get(req.user.id);
    if (!manager) throw E.forbidden('إدارة عضويات الدوائر متاحة لمسؤول شركة المقاولات فقط.');
    tenantId = manager.company_id;
    const rows = db.prepare(`
      SELECT m.user_id,u.name,u.email,m.member_role,m.status,m.created_at
      FROM contractor_department_members m JOIN users u ON u.id=m.user_id
      WHERE m.company_id=? AND m.department_key=? ORDER BY m.created_at
    `).all(tenantId, department);
    const entitlement = db.prepare('SELECT status,expires_at FROM contractor_department_entitlements WHERE company_id=? AND department_key=?').get(tenantId, department);
    res.json({ audience, department, entitlement: entitlement || { status: 'included', expires_at: null }, members: rows });
  }));

  router.post('/memberships', A.requireAuth, wrap(async (req, res) => {
    const audience = String(req.body?.audience || '');
    const department = String(req.body?.department || '');
    const userId = String(req.body?.userId || '').trim();
    const role = String(req.body?.role || 'operator');
    if (!DEPARTMENTS[audience] || !DEPARTMENTS[audience].has(department)) throw E.validation('الدائرة غير صحيحة.');
    if (!userId || !['department_admin','operator','viewer'].includes(role)) throw E.validation('المستخدم والدور الداخلي مطلوبان.');
    const db = getDB();
    if (audience === 'buyer') {
      if (req.user.role !== 'buyer') throw E.forbidden();
      const manager = db.prepare("SELECT org_id FROM org_members WHERE user_id=? AND role='manager'").get(req.user.id);
      if (!manager) throw E.forbidden('إدارة عضويات الدوائر متاحة لمسؤول الجهة فقط.');
      const tenantId = manager.org_id;
      if (!db.prepare("SELECT 1 FROM org_members WHERE org_id=? AND user_id=?").get(tenantId,userId)) throw E.validation('المستخدم ليس عضواً في الجهة المشترية.');
      db.transaction(()=>{
        db.prepare("INSERT OR IGNORE INTO buyer_department_entitlements(org_id,department_key,status) VALUES(?,?,'active')").run(tenantId,department);
        db.prepare(`INSERT INTO buyer_department_members(org_id,department_key,user_id,member_role,status,invited_by)
          VALUES(?,?,?,?,'active',?) ON CONFLICT(org_id,department_key,user_id)
          DO UPDATE SET member_role=excluded.member_role,status='active',invited_by=excluded.invited_by,activated_at=unixepoch(),updated_at=unixepoch()`)
          .run(tenantId,department,userId,role,req.user.id);
      })();
      res.status(201).json({ok:true,audience,department,userId,role,status:'active',entitlement:'included'});
      return;
    }
    if (audience === 'consultant') {
      if (req.user.role !== 'consultant') throw E.forbidden();
      const firm = db.prepare("SELECT m.firm_id,m.member_role,f.verification_status FROM consulting_firm_members m JOIN consulting_firms f ON f.id=m.firm_id WHERE m.user_id=? AND m.member_role IN ('owner','manager') AND m.status='active'").get(req.user.id);
      if (!firm || firm.verification_status !== 'verified') throw E.forbidden('إدارة صلاحيات الدوائر متاحة لمالك المكتب أو مديره بعد اعتماد المكتب.');
      if (role === 'department_admin' && firm.member_role !== 'owner') throw E.forbidden('تعيين مدير دائرة متاح لمالك المكتب فقط.');
      if (!db.prepare("SELECT 1 FROM consulting_firm_members WHERE firm_id=? AND user_id=? AND status='active'").get(firm.firm_id,userId)) throw E.validation('المستخدم ليس عضواً فعالاً في المكتب الاستشاري.');
      db.transaction(()=>{
        db.prepare("INSERT OR IGNORE INTO consultant_department_entitlements(firm_id,department_key,status) VALUES(?,?,'active')").run(firm.firm_id,department);
        db.prepare(`INSERT INTO consultant_department_members(id,firm_id,department_key,user_id,member_role,status,invited_by) VALUES(?,?,?,?,?,'active',?) ON CONFLICT(firm_id,department_key,user_id) DO UPDATE SET member_role=excluded.member_role,status='active',invited_by=excluded.invited_by,activated_at=unixepoch(),updated_at=unixepoch()`).run(uid('cdm_'),firm.firm_id,department,userId,role,req.user.id);
      })();
      return res.status(201).json({ok:true,audience,department,userId,role,status:'active',entitlement:'included'});
    }
    if (req.user.role !== 'contractor' || req.user.access_purpose === 'tenders') throw E.forbidden();
    const manager = db.prepare("SELECT company_id FROM contractor_company_members WHERE user_id=? AND role='manager'").get(req.user.id);
    if (!manager) throw E.forbidden('إدارة عضويات الدوائر متاحة لمسؤول شركة المقاولات فقط.');
    const tenantId = manager.company_id;
    if (!db.prepare("SELECT 1 FROM contractor_company_members WHERE company_id=? AND user_id=?").get(tenantId,userId)) throw E.validation('المستخدم ليس عضواً في شركة المقاولات.');
    db.transaction(()=>{
      db.prepare("INSERT OR IGNORE INTO contractor_department_entitlements(company_id,department_key,status) VALUES(?,?,'active')").run(tenantId,department);
      db.prepare(`INSERT INTO contractor_department_members(company_id,department_key,user_id,member_role,status,invited_by)
        VALUES(?,?,?,?,'active',?) ON CONFLICT(company_id,department_key,user_id)
        DO UPDATE SET member_role=excluded.member_role,status='active',invited_by=excluded.invited_by,activated_at=unixepoch(),updated_at=unixepoch()`)
        .run(tenantId,department,userId,role,req.user.id);
    })();
    res.status(201).json({ok:true,audience,department,userId,role,status:'active',entitlement:'included'});
  }));

  router.delete('/memberships', A.requireAuth, wrap(async (req, res) => {
    const audience = String(req.body?.audience || '');
    const department = String(req.body?.department || '');
    const userId = String(req.body?.userId || '').trim();
    if (!DEPARTMENTS[audience] || !DEPARTMENTS[audience].has(department) || !userId) throw E.validation('حدد الجهة والدائرة والموظف بشكل صحيح.');
    const db = getDB();
    if (audience === 'buyer') {
      if (req.user.role !== 'buyer') throw E.forbidden();
      const manager = db.prepare("SELECT org_id FROM org_members WHERE user_id=? AND role='manager'").get(req.user.id);
      if (!manager || !db.prepare('SELECT 1 FROM org_members WHERE org_id=? AND user_id=?').get(manager.org_id,userId)) throw E.forbidden('لا تملك صلاحية إدارة عضوية هذا الموظف.');
      const result = db.prepare("UPDATE buyer_department_members SET status='revoked',updated_at=unixepoch() WHERE org_id=? AND department_key=? AND user_id=?").run(manager.org_id,department,userId);
      if (!result.changes) throw E.notFound('عضوية الموظف غير موجودة.');
      return res.json({ok:true,status:'revoked',audience,department,userId});
    }
    if (audience === 'consultant') {
      if (req.user.role !== 'consultant') throw E.forbidden();
      const firm = db.prepare("SELECT m.firm_id,m.member_role,f.verification_status FROM consulting_firm_members m JOIN consulting_firms f ON f.id=m.firm_id WHERE m.user_id=? AND m.member_role IN ('owner','manager') AND m.status='active'").get(req.user.id);
      if (!firm || firm.verification_status !== 'verified' || !db.prepare("SELECT 1 FROM consulting_firm_members WHERE firm_id=? AND user_id=? AND status='active'").get(firm.firm_id,userId)) throw E.forbidden('لا تملك صلاحية إدارة عضوية هذا الموظف.');
      const target = db.prepare("SELECT member_role FROM consultant_department_members WHERE firm_id=? AND department_key=? AND user_id=? AND status='active'").get(firm.firm_id,department,userId);
      if (target?.member_role === 'department_admin' && firm.member_role !== 'owner') throw E.forbidden('إلغاء صلاحية مدير الدائرة متاح لمالك المكتب فقط.');
      const result = db.prepare("UPDATE consultant_department_members SET status='revoked',updated_at=unixepoch() WHERE firm_id=? AND department_key=? AND user_id=?").run(firm.firm_id,department,userId);
      if (!result.changes) throw E.notFound('عضوية الموظف غير موجودة.');
      return res.json({ok:true,status:'revoked',audience,department,userId});
    }
    if (req.user.role !== 'contractor' || req.user.access_purpose === 'tenders') throw E.forbidden();
    const manager = db.prepare("SELECT company_id FROM contractor_company_members WHERE user_id=? AND role='manager'").get(req.user.id);
    if (!manager || !db.prepare('SELECT 1 FROM contractor_company_members WHERE company_id=? AND user_id=?').get(manager.company_id,userId)) throw E.forbidden('لا تملك صلاحية إدارة عضوية هذا الموظف.');
    const result = db.prepare("UPDATE contractor_department_members SET status='revoked',updated_at=unixepoch() WHERE company_id=? AND department_key=? AND user_id=?").run(manager.company_id,department,userId);
    if (!result.changes) throw E.notFound('عضوية الموظف غير موجودة.');
    res.json({ok:true,status:'revoked',audience,department,userId});
  }));
  router.post('/session', A.requireAuth, wrap(async (req, res) => {
    const audience = String(req.body?.audience || '');
    const department = String(req.body?.department || '');
    const access = assertActiveAccess(req.user, audience, department);
    const token = jwt.sign({
      sub: req.user.id, aud: audience, department,
      tenantId: access.tenantId, memberRole: access.memberRole, scope: 'erp_department'
    }, config.JWT_SECRET, { expiresIn: '4h', issuer: ISSUER });
    setDepartmentCookie(res, audience, department, token);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, audience, department, role: access.memberRole, expiresIn: 14400 });
  }));
  router.get('/session', A.requireAuth, wrap(async (req, res) => {
    const audience = String(req.query?.audience || '');
    const department = String(req.query?.department || '');
    if (!DEPARTMENTS[audience]?.has(department)) throw E.validation('حدد الجهة والدائرة للتحقق من الجلسة.');
    const token = req.cookies && req.cookies[COOKIE(audience, department)];
    if (!token) throw E.unauthorized('يلزم تسجيل الدخول إلى الدائرة.');
    let payload;
    try { payload = jwt.verify(token, config.JWT_SECRET, { issuer: ISSUER }); }
    catch (_) { throw E.unauthorized('انتهت جلسة الدائرة. سجّل الدخول من جديد.'); }
    if (payload.sub !== req.user.id || payload.scope !== 'erp_department') throw E.unauthorized();
    const access = assertActiveAccess(req.user, payload.aud, payload.department);
    if (access.tenantId !== payload.tenantId || access.memberRole !== payload.memberRole) {
      throw E.forbidden('تغيّرت صلاحيات عضوية الدائرة. أعد تسجيل الدخول.');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, audience: payload.aud, department: payload.department, role: access.memberRole });
  }));
  router.delete('/session', (req, res) => {
    clearDepartmentCookie(res, req.body?.audience || req.query?.audience, req.body?.department || req.query?.department);
    res.json({ ok: true });
  });
  return router;
}

function requireDepartmentSession(audience, department) {
  return (req, res, next) => {
    try {
      if (!req.user) return next(E.unauthorized());
      const token = req.cookies && req.cookies[COOKIE(audience, department)];
      if (!token) return next(E.unauthorized('يلزم تسجيل الدخول إلى الدائرة.'));
      const payload = jwt.verify(token, config.JWT_SECRET, { issuer: ISSUER });
      if (payload.sub !== req.user.id || payload.scope !== 'erp_department' ||
          payload.aud !== audience || payload.department !== department) {
        return next(E.forbidden('جلسة الدائرة لا تسمح بالوصول إلى هذه الوحدة.'));
      }
      const access = assertActiveAccess(req.user, audience, department);
      if (access.memberRole === 'viewer' && !['GET','HEAD'].includes(req.method)) return next(E.forbidden('صلاحية المشاهدة لا تسمح بالتعديل.'));
      if (access.tenantId !== payload.tenantId || access.memberRole !== payload.memberRole) {
        return next(E.forbidden('تغيّرت صلاحيات عضوية الدائرة. أعد تسجيل الدخول.'));
      }
      req.department = { audience, key: department, tenantId: access.tenantId, role: access.memberRole };
      return next();
    } catch (err) {
      return next(err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError'
        ? E.unauthorized('انتهت جلسة الدائرة. سجّل الدخول من جديد.') : err);
    }
  };
}

module.exports = { router: routerFactory(), requireDepartmentSession, assertActiveAccess };
