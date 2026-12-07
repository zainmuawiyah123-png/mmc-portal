'use strict';

/**
 * Secure attachments for post-award forms.
 * Authorization is checked before Multer reads request bodies.
 */
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const path = require('path');
const { getDB, uid } = require('../db');
const { E, wrap } = require('../lib/errors');
const A = require('../lib/auth');
const O = require('../lib/org');
const S = require('../lib/storage');
const config = require('../config');

const router = express.Router();
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 5;
const MAX_ATTACHMENTS_PER_FORM = 20;
const ALLOWED = {
  '.pdf': { mime: 'application/pdf', test: b => b.length >= 5 && b.subarray(0, 5).toString('ascii') === '%PDF-' },
  '.png': { mime: 'image/png', test: b => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) },
  '.jpg': { mime: 'image/jpeg', test: b => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  '.jpeg': { mime: 'image/jpeg', test: b => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  '.xlsx': { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', test: b => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 },
  '.docx': { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', test: b => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 }
};

const upload = multer({
  storage: multer.memoryStorage(),
  // Multipart filename parameters are UTF-8; avoid Busboy's Latin-1 default corrupting Arabic names.
  defParamCharset: 'utf8',
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES, fields: 2, fieldSize: 1024, parts: MAX_FILES + 2 },
  fileFilter(req, file, cb) {
    const ext = path.extname(normalizeUploadFilename(file.originalname)).toLowerCase();
    if (!ALLOWED[ext]) return cb(E.validation('الأنواع المسموحة: PDF وJPG وPNG وXLSX وDOCX.'));
    cb(null, true);
  }
});

function getFormAccess(req, formId) {
  const db = getDB();
  const form = db.prepare('SELECT * FROM post_award_forms WHERE id=?').get(formId);
  if (!form) throw E.notFound('النموذج غير موجود.');
  const award = db.prepare(`SELECT a.*, t.name tender_name FROM project_awards a
    JOIN tenders t ON t.id=a.tender_id WHERE a.id=?`).get(form.award_id);
  if (!award) throw E.notFound('المشروع المحال غير موجود.');

  if (req.user.role === 'contractor' && award.contractor_user_id === req.user.id && form.contractor_user_id === req.user.id) {
    return { form, award, side: 'contractor' };
  }
  if (req.user.role === 'buyer') {
    const member = O.membership(req.user.id);
    if (member && member.org_id === award.org_id &&
        ['manager', 'projects', 'procurement', 'requester'].includes(member.role)) {
      return { form, award, side: 'reviewer', member };
    }
  }
  throw E.notFound('النموذج غير موجود.');
}

function normalizeUploadFilename(name) {
  const value = String(name || '');
  // Multer 1.x / Busboy may decode RFC 7578 filename bytes as Latin-1.
  // Recover UTF-8 only when the value has the characteristic mojibake markers.
  if (/[ÃÂØÙ]/.test(value)) {
    const decoded = Buffer.from(value, 'latin1').toString('utf8');
    if (decoded && !decoded.includes('�')) return decoded;
  }
  return value;
}

function safeName(name) {
  return S.displayName(normalizeUploadFilename(name)).slice(0, 160) || 'attachment';
}

function shape(row) {
  return {
    id: row.id, formId: row.form_id, name: row.original_name,
    mime: row.mime_type, size: row.size_bytes, checksum: row.sha256,
    uploadedAt: row.uploaded_at, uploadedBy: row.uploaded_by,
    ownerSide: row.owner_side
  };
}

function recordEvent(db, formId, userId, action, note) {
  db.prepare(`INSERT INTO post_award_form_events
    (id,form_id,actor_user_id,action,from_status,to_status,note)
    VALUES(?,?,?,?,?,?,?)`).run(uid('pafe_'), formId, userId, action, null, null, note);
}

// Authentication and form ownership/state are verified before Multer buffers files.
router.post('/forms/:id/attachments', A.requireAuth, (req, res, next) => {
  try {
    const access = getFormAccess(req, req.params.id);
    if (access.side !== 'contractor' || access.form.contractor_user_id !== req.user.id) {
      throw E.forbidden('رفع المرفقات متاح للمقاول صاحب المشروع فقط.');
    }
    if (!['draft', 'changes_requested'].includes(access.form.status)) {
      throw E.conflict('لا يمكن إضافة مرفقات بعد إرسال النموذج للمراجعة.');
    }
    const existing = getDB().prepare('SELECT COUNT(*) AS count FROM post_award_form_attachments WHERE form_id=?').get(access.form.id).count;
    if (existing >= MAX_ATTACHMENTS_PER_FORM) throw E.conflict('وصل النموذج إلى الحد الأقصى للمرفقات (20 ملفاً).');
    req.postAwardRemaining = MAX_ATTACHMENTS_PER_FORM - existing;
    req.postAwardAccess = access;
    next();
  } catch (err) { next(err); }
}, upload.array('files', MAX_FILES), wrap(async (req, res) => {
  const access = req.postAwardAccess;
  const files = req.files || [];
  if (!files.length) throw E.validation('اختر ملفاً واحداً على الأقل.');
  if (files.length > req.postAwardRemaining) throw E.conflict('عدد المرفقات سيتجاوز الحد الأقصى وهو 20 ملفاً لكل نموذج.');

  for (const file of files) {
    const ext = path.extname(normalizeUploadFilename(file.originalname)).toLowerCase();
    const rule = ALLOWED[ext];
    if (!rule || file.size < 1 || !rule.test(file.buffer)) {
      throw E.validation('محتوى أحد الملفات لا يطابق امتداده؛ لم يتم حفظ المرفقات.');
    }
  }

  const db = getDB();
  const store = S.getStorage();
  const driver = String(config.STORAGE_DRIVER || 'local').toLowerCase();
  const stored = [];

  try {
    for (const file of files) {
      const ext = path.extname(normalizeUploadFilename(file.originalname)).toLowerCase();
      const name = safeName(file.originalname);
      const id = uid('pafa_');
      const key = ['post-award', access.award.id, access.form.id, crypto.randomBytes(18).toString('hex') + ext].join('/');
      const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');
      await store.put(key, file.buffer, { mime: ALLOWED[ext].mime, originalName: name });
      stored.push({ id, key, name, mime: ALLOWED[ext].mime, size: file.size, checksum });
    }

    db.transaction(() => {
      // Re-check mutable authorization/state after the potentially slow blob upload.
      // This closes the race where a form is submitted (or its owner changes)
      // while Multer/storage is processing the request.
      const current = db.prepare(`SELECT f.status, f.contractor_user_id, a.contractor_user_id AS award_contractor
        FROM post_award_forms f JOIN project_awards a ON a.id=f.award_id WHERE f.id=?`).get(access.form.id);
      if (!current || current.contractor_user_id !== req.user.id || current.award_contractor !== req.user.id) {
        throw E.notFound('النموذج غير موجود.');
      }
      if (!['draft', 'changes_requested'].includes(current.status)) {
        throw E.conflict('تغيّرت حالة النموذج؛ لا يمكن إضافة مرفقات بعد إرساله للمراجعة.');
      }
      const currentCount = db.prepare('SELECT COUNT(*) AS count FROM post_award_form_attachments WHERE form_id=?')
        .get(access.form.id).count;
      if (currentCount + stored.length > MAX_ATTACHMENTS_PER_FORM) {
        throw E.conflict('عدد المرفقات سيتجاوز الحد الأقصى وهو 20 ملفاً لكل نموذج.');
      }

      const insert = db.prepare(`INSERT INTO post_award_form_attachments
        (id,form_id,award_id,uploaded_by,owner_side,original_name,mime_type,size_bytes,sha256,storage_key,storage_driver)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
      for (const item of stored) {
        insert.run(item.id, access.form.id, access.award.id, req.user.id, 'contractor',
          item.name, item.mime, item.size, item.checksum, item.key, driver);
      }
      recordEvent(db, access.form.id, req.user.id, 'attachments_uploaded',
        'رفع ' + stored.length + ' مرفق/مرفقات');
    })();

  } catch (err) {
    await Promise.all(stored.map(x => store.delete(x.key).catch(() => {})));
    throw err;
  }

  const rows = db.prepare(
    'SELECT * FROM post_award_form_attachments WHERE form_id=? ORDER BY uploaded_at DESC'
  ).all(access.form.id);
  res.status(201).json({ attachments: rows.map(shape), count: stored.length });
}));

router.get('/forms/:id/attachments', A.requireAuth, wrap(async (req, res) => {
  const { form } = getFormAccess(req, req.params.id);
  const rows = getDB().prepare(
    'SELECT * FROM post_award_form_attachments WHERE form_id=? ORDER BY uploaded_at DESC'
  ).all(form.id);
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ attachments: rows.map(shape), count: rows.length });
}));

router.get('/forms/:id/attachments/:attachmentId/download', A.requireAuth, wrap(async (req, res) => {
  const { form } = getFormAccess(req, req.params.id);
  const db = getDB();
  const row = db.prepare(
    'SELECT * FROM post_award_form_attachments WHERE id=? AND form_id=?'
  ).get(req.params.attachmentId, form.id);
  if (!row) throw E.notFound('المرفق غير موجود.');

  if (!(await S.getStorage().exists(row.storage_key))) throw E.notFound('الملف غير موجود في التخزين.');

  const bytes = await S.getStorage().get(row.storage_key);
  if (!Buffer.isBuffer(bytes) || bytes.length !== Number(row.size_bytes)) {
    throw E.validation('فشل التحقق من حجم الملف المخزن.');
  }
  const actual = crypto.createHash('sha256').update(bytes).digest();
  const expected = Buffer.from(String(row.sha256 || ''), 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    throw E.validation('فشل التحقق من سلامة الملف (SHA-256).');
  }

  recordEvent(db, form.id, req.user.id, 'attachment_downloaded', 'تنزيل مرفق: ' + row.original_name);
  res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
  const asciiName = String(row.original_name || 'attachment').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'attachment';
  const utf8Name = encodeURIComponent(String(row.original_name || 'attachment')).replace(/['()]/g, escape).replace(/\*/g, '%2A');
  res.setHeader('Content-Disposition', "attachment; filename=\"" + asciiName + "\"; filename*=UTF-8''" + utf8Name);
  res.setHeader('Content-Length', String(row.size_bytes));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(bytes);
}));

router.delete('/forms/:id/attachments/:attachmentId', A.requireAuth, wrap(async (req, res) => {
  const access = getFormAccess(req, req.params.id);
  if (access.side !== 'contractor' || access.form.contractor_user_id !== req.user.id) {
    throw E.forbidden('حذف المرفقات متاح للمقاول صاحب المشروع فقط.');
  }
  if (!['draft', 'changes_requested'].includes(access.form.status)) {
    throw E.conflict('لا يمكن حذف مرفقات بعد إرسال النموذج للمراجعة.');
  }
  const db = getDB();
  const row = db.prepare(
    'SELECT * FROM post_award_form_attachments WHERE id=? AND form_id=?'
  ).get(req.params.attachmentId, access.form.id);
  if (!row) throw E.notFound('المرفق غير موجود.');

  // Remove the blob first. If storage deletion fails, retain its DB record so the
  // user can retry instead of leaving an invisible orphan in the bucket.
  await S.getStorage().delete(row.storage_key);
  db.transaction(() => {
    db.prepare('DELETE FROM post_award_form_attachments WHERE id=?').run(row.id);
    recordEvent(db, access.form.id, req.user.id, 'attachment_deleted', 'حذف مرفق: ' + row.original_name);
  })();

  res.json({ ok: true });
}));

module.exports = router;
