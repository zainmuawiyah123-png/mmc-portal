'use strict';

const express = require('express');
const { runJonepsConnectivityDiagnostic, authorized } = require('../lib/joneps-connectivity-diagnostic');

const router = express.Router();

// This endpoint is intentionally available only on the isolated JONEPS test service.
router.get('/joneps-connectivity', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.JONEPS_ONLY_TEST !== 'true') {
    return res.status(404).json({ error: 'NOT_FOUND' });
  }
  if (!authorized(req)) {
    return res.status(401).json({ error: 'UNAUTHORIZED' });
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
