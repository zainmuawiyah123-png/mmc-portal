'use strict';
/**
 * Public, isolated PDF evidence preview. Files are processed in memory and never persisted.
 * This endpoint reports vector/text evidence only; it does not create quantities.
 */
const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { extractPdfVectorEvidence } = require('../lib/mmc-ai/pdf-vector-evidence');
const { extractPdfTextPoppler } = require('../lib/mmc-ai/pdf-poppler-text');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1, fields: 0 }
});
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'PREVIEW_RATE_LIMIT', message: 'تم بلوغ حد تجارب PDF المؤقت. حاول لاحقاً.' } }
});

router.post('/public-preview/pdf-evidence', limiter, upload.single('file'), async (req, res, next) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ error: { code: 'PDF_REQUIRED', message: 'اختر ملف PDF أولاً.' } });
    const bytes = file.buffer;
    if (bytes.length < 5 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return res.status(415).json({ error: { code: 'INVALID_PDF', message: 'الملف المختار ليس PDF صالحاً.' } });
    }
    // A dense CAD sheet can exceed Poppler's vector conversion window. Preserve text evidence
    // and return a partial result instead of failing the complete public preview.
    const [vectorAttempt, textAttempt] = await Promise.allSettled([
      extractPdfVectorEvidence(bytes, { timeoutMs: 90000 }),
      extractPdfTextPoppler(bytes)
    ]);
    const vectors = vectorAttempt.status === 'fulfilled' ? vectorAttempt.value : null;
    const textResult = textAttempt.status === 'fulfilled' ? textAttempt.value : { text: '', engine: 'poppler', status: 'unavailable' };
    const vectorWarning = vectorAttempt.status === 'rejected'
      ? String(vectorAttempt.reason && vectorAttempt.reason.message || 'Vector extraction unavailable')
      : null;
    const lines = String(textResult.text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const dimensionCandidates = lines.filter(s => /\b\d+(?:\.\d+)?\s*(?:mm|cm|m)?\b|\b(?:Y|T)\s*\d+\s*[-–—]\s*\d+\s*C\/C\b/i.test(s)).slice(0, 80);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      filename: String(file.originalname || 'drawing.pdf').slice(0, 180),
      bytes: bytes.length,
      status: vectors ? 'evidence_only' : 'partial_text_only',
      pages: vectors ? vectors.pageCount : null,
      vectorEvidence: vectors ? vectors.totals : { drawingPathCount: 0, reusableGlyphOrSymbolPathDefinitions: 0, useReferenceCount: 0, textElementCount: 0 },
      pageEvidence: vectors ? vectors.pages : [],
      textEvidence: {
        engine: textResult.engine,
        status: textResult.status,
        lineCount: lines.length,
        dimensionAndCalloutCandidates: dimensionCandidates,
        textPreview: lines.join('\n').slice(0, 6000)
      },
      measurementEligible: false,
      calibration: { status: 'not_performed', scale: null, unit: null },
      quantities: [],
      limitations: [
        'استخراج المسارات والنصوص دليل أولي فقط وليس تعرفاً على العناصر الهندسية.',
        'لم تتم مطابقة الأبعاد مع خطوط الامتداد أو العناصر أو مناطق اللوحات.',
        'لم تتم معايرة المقياس أو حساب كميات الخرسانة أو التسليح أو التشطيبات.',
        'كل أرقام النصوص مرشحات OCR/نص وليست أبعاداً معتمدة.'
      ]
    });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
