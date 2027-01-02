'use strict';

const express = require('express');
const { requireAuth } = require('../lib/auth');
const { runJonepsConnectivityDiagnostic } = require('../lib/joneps-connectivity-diagnostic');

const router = express.Router();

// This endpoint is intentionally available only on the isolated JONEPS test service.
// It requires an authenticated MMC administrator session; no bearer token is exposed in a URL.
router.get('/joneps-connectivity', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.JONEPS_ONLY_TEST !== 'true') {
    return res.status(404).json({ error: 'NOT_FOUND' });
  }
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'ADMIN_REQUIRED' });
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
