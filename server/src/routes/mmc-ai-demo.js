'use strict';
const express = require('express');
const A = require('../lib/auth');
const { ensureTrial, trialSummary } = require('../lib/mmc-ai-demo');
const router = express.Router();

router.get('/status', A.requireAuth, (req, res, next) => {
  try {
    const result = ensureTrial(req.user, req);
    if (!result.allowed) return res.status(result.reason === 'email_unverified' ? 403 : 410).json({
      active: false, reason: result.reason,
      message: result.reason === 'email_unverified'
        ? 'أكد بريدك الإلكتروني أولاً لتفعيل حساب الديمو.'
        : 'انتهت التجربة أو سبق استخدام التجربة لهذا الحساب أو البريد الإلكتروني.'
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ active: true, trial: trialSummary(result.trial) });
  } catch (err) { next(err); }
});

module.exports = router;
