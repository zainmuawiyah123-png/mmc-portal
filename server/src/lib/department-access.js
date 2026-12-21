'use strict';

const express = require('express');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { getDB } = require('../db');
const A = require('./auth');
const { E, wrap } = require('./errors');

const COOKIE = 'mmc_department_session';
const ISSUER = 'mmc-department-access';
const DEPARTMENTS = {
  buyer: new Set(['requesting', 'procurement', 'finance', 'hr']),
  contractor: new Set(['tendering', 'accounting_inventory', 'hr', 'projects'])
};

function resolveMembership(user, audience, department) {
  const db = getDB();
  if (!user || !DEPARTMENTS[audience] || !DEPARTMENTS[audience].has(department)) return null;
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
  const tenant = db.prepare('SELECT company_id FROM contractor_company_members WHERE user_id=?').get(user.id);
  if (!tenant) return null;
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
  const now = Math.floor(Date.now() / 1000);
  if (!found || !found.entitlement || found.entitlement.status !== 'active' ||
      (found.entitlement.expires_at && found.entitlement.expires_at <= now) ||
      !found.member || found.member.status !== 'active') {
    throw E.forbidden('لا توجد عضوية نشطة واشتراك مفعّل لهذه الدائرة.');
  }
  return { tenantId: found.tenantId, memberRole: found.member.member_role };
}

function setDepartmentCookie(res, token) {
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: config.CORS_ORIGIN ? 'none' : 'lax',
    secure: config.COOKIE_SECURE || !!config.CORS_ORIGIN,
    maxAge: 4 * 60 * 60 * 1000,
    path: '/'
  });
}
function clearDepartmentCookie(res) {
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: config.CORS_ORIGIN ? 'none' : 'lax',
    secure: config.COOKIE_SECURE || !!config.CORS_ORIGIN, path: '/' });
}

function routerFactory() {
  const router = express.Router();
  router.post('/session', A.requireAuth, wrap(async (req, res) => {
    const audience = String(req.body?.audience || '');
    const department = String(req.body?.department || '');
    const access = assertActiveAccess(req.user, audience, department);
    const token = jwt.sign({
      sub: req.user.id, aud: audience, department,
      tenantId: access.tenantId, memberRole: access.memberRole, scope: 'erp_department'
    }, config.JWT_SECRET, { expiresIn: '4h', issuer: ISSUER });
    setDepartmentCookie(res, token);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, audience, department, role: access.memberRole, expiresIn: 14400 });
  }));
  router.get('/session', A.requireAuth, wrap(async (req, res) => {
    const token = req.cookies && req.cookies[COOKIE];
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
  router.delete('/session', (_req, res) => {
    clearDepartmentCookie(res);
    res.json({ ok: true });
  });
  return router;
}

function requireDepartmentSession(audience, department) {
  return (req, res, next) => {
    try {
      if (!req.user) return next(E.unauthorized());
      const token = req.cookies && req.cookies[COOKIE];
      if (!token) return next(E.unauthorized('يلزم تسجيل الدخول إلى الدائرة.'));
      const payload = jwt.verify(token, config.JWT_SECRET, { issuer: ISSUER });
      if (payload.sub !== req.user.id || payload.scope !== 'erp_department' ||
          payload.aud !== audience || payload.department !== department) {
        return next(E.forbidden('جلسة الدائرة لا تسمح بالوصول إلى هذه الوحدة.'));
      }
      const access = assertActiveAccess(req.user, audience, department);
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
