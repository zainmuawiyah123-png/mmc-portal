'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const { runJonepsConnectivityDiagnostic } = require('../lib/joneps-connectivity-diagnostic');

const router = express.Router();

// This endpoint is mounted only when JONEPS_ONLY_TEST=true on the isolated test service.
// It performs fixed, read-only outbound checks; no credentials, database access or sync.
const diagnosticLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 1,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: 'DIAGNOSTIC_RATE_LIMITED',
    message: 'تم تنفيذ فحص مؤخراً. انتظر خمس دقائق ثم أعد المحاولة.'
  }
});

router.get('/joneps-connectivity', diagnosticLimiter, async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (process.env.JONEPS_ONLY_TEST !== 'true') {
    return res.status(404).json({ error: 'NOT_FOUND' });
  }
  try {
    const result = await runJonepsConnectivityDiagnostic();
    return res.status(200).json(result);
  } catch (error) {
    return res.status(500).json({
      error: 'DIAGNOSTIC_FAILED',
      detail: String(error && error.message || 'UNKNOWN_ERROR').slice(0, 160),
    });
  }
});

module.exports = router;
