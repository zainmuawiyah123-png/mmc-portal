'use strict';
/**
 * خادم بوابة العروض الفنية — المرحلة الأولى
 * Express + SQLite (better-sqlite3) + مصادقة JWT في httpOnly cookie.
 *
 * التشغيل:  npm start        (أو: node src/index.js)
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const config = require('./config');
const { migrate } = require('./migrate');
const { errorHandler } = require('./lib/errors');

const authRoutes = require('./routes/auth');
const publicBrowseRoutes = require('./routes/public-browse');
const { router: tenderRoutes } = require('./routes/tenders');
const fileRoutes = require('./routes/files');
const accountRoutes = require('./routes/account');
const procurementRoutes = require('./routes/procurement');
const billingRoutes = require('./routes/billing');
const verificationRoutes = require('./routes/verification');
const orgRoutes = require('./routes/org');
const requestRoutes = require('./routes/requests');
const projectFinanceRoutes = require('./routes/project-finance');
const opportunitiesRoutes = require('./routes/opportunities');
const consultingRoutes = require('./routes/consulting');
const mmcAiRoutes = require('./routes/mmc-ai');
const mmcAiDocumentRoutes = require('./routes/mmc-ai-documents');
const mmcAiImageRoutes = require('./routes/mmc-ai-images');
const mmcAiTakeoffRoutes = require('./routes/mmc-ai-takeoff');
const mmcAiBoqRoutes = require('./routes/mmc-ai-boq');
const mmcAiScheduleRoutes = require('./routes/mmc-ai-schedule');
const mmcAiRiskRoutes = require('./routes/mmc-ai-risks');
const mmcAiContractEventRoutes = require('./routes/mmc-ai-contract-events');
const mmcAiBimRoutes = require('./routes/mmc-ai-bim');
const mmcAiBimModelRoutes = require('./routes/mmc-ai-bim-models');

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());

  // ترويسات أمان أساسية
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    next();
  });

  // CORS اختياري — فقط إن كانت الواجهة على أصل مختلف
  if (config.CORS_ORIGIN) {
    app.use((req, res, next) => {
      res.setHeader('Access-Control-Allow-Origin', config.CORS_ORIGIN);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
      next();
    });
  }

  const WEB_ROOT_HEALTH = config.WEB_ROOT || path.resolve(config.ROOT, '..', 'webpages', 'technical-proposal-kit_v5');

  /* ---------------- API ---------------- */
  // Strictly read-only, sanitized public listings; protected routers remain unchanged.
  app.use('/api/public', publicBrowseRoutes);

  // Authenticated Frankfurt TED relay. Accept only official TED URLs and return verified PDF bytes.
  if (process.env.RENDER_SERVICE_ID === 'srv-dc1uvr6c6qcc73bumrdg') {
    app.post('/api/internal/ted-relay', async (req, res) => {
      const configuredToken = String(process.env.TED_RELAY_TOKEN || '');
      const suppliedToken = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
      if (!configuredToken || suppliedToken.length !== configuredToken.length ||
          !require('crypto').timingSafeEqual(Buffer.from(suppliedToken), Buffer.from(configuredToken))) {
        return res.status(401).json({ error: { code: 'TED_RELAY_UNAUTHORIZED' } });
      }
      try {
        const { isAllowedPublicDocumentUrl, downloadPublicDocument } = require('./lib/public-tender-documents');
        const sourceUrl = String(req.body && req.body.url || '');
        if (!isAllowedPublicDocumentUrl('ted', sourceUrl)) {
          return res.status(400).json({ error: { code: 'TED_RELAY_URL_NOT_ALLOWED' } });
        }
        const file = await downloadPublicDocument('ted', sourceUrl);
        if (!file.buffer || !file.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
          return res.status(502).json({ error: { code: 'TED_RELAY_INVALID_PDF' } });
        }
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'attachment; filename="TED-notice.pdf"');
        res.setHeader('Content-Length', String(file.buffer.length));
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.status(200).send(file.buffer);
      } catch (error) {
        console.error('[TED-RELAY] ' + JSON.stringify({ code: error.code || 'ERROR', message: error.message }));
        return res.status(error.status || 502).json({ error: { code: error.code || 'TED_RELAY_FAILED', message: error.message } });
      }
    });
  }
  app.get('/api/health', (req, res) => {
    const db = require('./db').getDB();
    const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
    const tenders = db.prepare('SELECT COUNT(*) AS n FROM tenders').get().n;
    res.json({
      ok: true, service: 'tpkit-portal', phase: 2, env: config.NODE_ENV,
      time: new Date().toISOString(),
      storage: { driver: config.STORAGE_DRIVER, signedUrlTtl: config.SIGNED_URL_TTL },
      scheduler: require('./lib/scheduler').schedulerStatus(),
      counts: { users, tenders },
      web: { // أعلام فقط — بلا مسارات الخادم
        rootExists: fs.existsSync(WEB_ROOT_HEALTH),
        login: fs.existsSync(path.join(WEB_ROOT_HEALTH, 'portal', 'pt-9f3c7a1e5b2d', 'login.html')),
        procurement: fs.existsSync(path.join(WEB_ROOT_HEALTH, 'procurement', 'index.html')),
        bid: fs.existsSync(path.join(WEB_ROOT_HEALTH, 'bid', 'index.html')),
        admin: fs.existsSync(path.join(WEB_ROOT_HEALTH, 'admin', 'index.html')),
        consultant: fs.existsSync(path.join(WEB_ROOT_HEALTH, 'consultant', 'index.html')),
        tenderDirectory: fs.existsSync(path.join(WEB_ROOT_HEALTH, 'tender-opportunities', 'index.html'))
      }
    });
  });

  /* بيانات الدفع للعرض في الصفحات — عامة وبلا أسرار */
  app.get('/api/payment-info', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ payment: config.PAYMENT, ibanValid: config.PAYMENT_IBAN_VALID });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/tenders', tenderRoutes);
  app.use('/api', fileRoutes);
  app.use('/api', accountRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/verification', verificationRoutes);
  app.use('/api/org', orgRoutes);
  app.use('/api/requests', requestRoutes);
  app.use('/api/project-finance', projectFinanceRoutes);
  app.use('/api/opportunities', opportunitiesRoutes);
  app.use('/api/procurement', procurementRoutes);
  app.use('/api/consulting', consultingRoutes);
  app.use('/api/mmc-ai', mmcAiRoutes);
  app.use('/api/mmc-ai', mmcAiDocumentRoutes);
  app.use('/api/mmc-ai', mmcAiImageRoutes);
  app.use('/api/mmc-ai', mmcAiTakeoffRoutes);
  app.use('/api/mmc-ai', mmcAiBoqRoutes);
  app.use('/api/mmc-ai', mmcAiScheduleRoutes);
  app.use('/api/mmc-ai', mmcAiRiskRoutes);
  app.use('/api/mmc-ai', mmcAiContractEventRoutes.router);
  app.use('/api/mmc-ai', mmcAiBimRoutes);
  app.use('/api/mmc-ai', mmcAiBimModelRoutes);
  app.use('/api/committee', require('./routes/committee'));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'نقطة API غير موجودة: ' + req.method + ' ' + req.originalUrl } });
  });

  /* ---------------- الواجهة (صفحات البوابة والحزمة) ---------------- */
  // WEB_ROOT: جذر الملفات الثابتة. في المرحلة الأولى كان الخادم داخل مجلد الحزمة،
  // والآن أصبح مجلداً مستقلاً (portal-server-v5) — افتراضياً نخدم مجلد النسخة v5،
  // ويُضبط صراحةً عبر WEB_ROOT حين تُنشر الحزمة في مسار آخر.
  const WEB_ROOT = config.WEB_ROOT || path.resolve(config.ROOT, '..', 'webpages', 'technical-proposal-kit_v5');
  if (!fs.existsSync(WEB_ROOT)) {
    console.warn('  ⚠ WEB_ROOT غير موجود: ' + WEB_ROOT + ' — الواجهة لن تُخدم. اضبط WEB_ROOT.');
  }
  // المعاينة العامة لدورة الترسية والفواتير متاحة دون تسجيل دخول.
  // لا تعرض الصفحة العامة بيانات مالية خاصة؛ وتظل جميع عمليات القراءة/الكتابة الحساسة
  // محمية بصلاحيات API المستقلة، لذلك لا يمنح فتح الواجهة أي صلاحية تنفيذية.
  app.get(['/project-finance', '/project-finance/', '/project-finance/index.html'], (req, res, next) => {
    return sendFromWeb('project-finance/index.html', res, next);
  });

  // Independent consulting-firm portal entry. Keep it separate from the evaluator workspace at /consultant/.
  app.get(['/consulting', '/consulting/', '/consulting/index.html'], (req, res, next) => {
    // Public landing and directory are viewable without an account; all private firm actions
    // remain protected by the consulting API's authentication, role and tenant checks.
    return sendFromWeb('consulting/index.html', res, next);
  });

  // Legacy consultant browse URL now opens the full consulting-office portal, not the read-only market page.
  app.get('/public-browse/consultant.html', (req, res) => res.redirect(302, '/consulting/'));

  // Separate requester workspace for the consultancy marketplace; not the procurement portal.
  app.get(['/consulting/requester', '/consulting/requester/', '/consulting/requester/index.html'], (req, res, next) => {
    const A = require('./lib/auth');
    A.requireAuth(req, res, (err) => {
      if (err) return res.redirect(302, '/portal/pt-9f3c7a1e5b2d/login.html?next=/consulting/requester/');
      if (req.user.role !== 'buyer') return res.status(403).type('text').send('هذه المساحة مخصصة للجهات الطالبة للخدمات الاستشارية.');
      return sendFromWeb('consulting/requester/index.html', res, next);
    });
  });

  // Explicit entry route for the MMC tender directory.
  app.get(['/tender-opportunities', '/tender-opportunities/', '/tender-opportunities/index.html'], (req, res, next) => {
    return sendFromWeb('tender-opportunities/index.html', res, next);
  });

  // Route every MMC AI entry from the legacy portal to the current independent MMC AI workspace.
  // Keep the legacy portal and its data untouched; only the MMC AI destination changes.
  app.get(['/mmc-ai', '/mmc-ai/', '/mmc-ai/index.html'], (req, res) => {
    return res.redirect(302, 'https://mmc-ai-staging.onrender.com/mmc-ai/index.html?page=dashboard');
  });


  app.use(express.static(WEB_ROOT, {
    extensions: ['html'],
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    }
  }));

  // ملفات التنزيل (Excel/PDF) فقط من مجلد documents — بقية ملفاته داخلية ولا تُخدم أبداً
  const DOCS_ROOT = config.DOCS_ROOT || path.resolve(config.ROOT, '..', 'documents');
  app.use('/documents', (req, res, next) => {
    if (!/\.(xlsx|pdf)$/i.test(req.path)) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'غير موجود.' } });
    next();
  }, express.static(DOCS_ROOT, {
    index: false, dotfiles: 'deny',
    setHeaders: (res, filePath) => {
      if (/\.xlsx$/i.test(filePath)) {
        // بدون هذا الرأس لا تعرض المتصفحات المدمجة (مثل متصفح التطبيقات على الآيفون) شيئاً عند فتح ملف Excel
        res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(require('path').basename(filePath)));
      }
    }
  }));

  // مسارات صريحة للبوابات + /portal، مع رسالة 404 واضحة (دون كشف مسارات الخادم)
  function sendFromWeb(relPath, res, next) {
    const root = path.resolve(WEB_ROOT);
    const target = path.resolve(root, relPath);
    if (!target.startsWith(root + path.sep)) return res.status(400).type('text').send('Bad path');
    if (!fs.existsSync(target)) return res.status(404).type('text').send('File not found: /' + relPath.replace(/\\/g, '/'));
    // Explicit portal routes bypass express.static; prevent stale HTML from being retained by browsers or proxies.
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return res.sendFile(target, (err) => { if (err) next(err); });
  }
  app.get(['/procurement', '/procurement/', '/procurement/index.html'], (req, res, next) => {
    const A = require('./lib/auth');
    A.requireAuth(req, res, (err) => {
      if (err) return sendFromWeb('procurement/index.html', res, next);
      return sendFromWeb('procurement/index.html', res, next);
    });
  });
  app.get(['/bid', '/bid/', '/bid/index.html'], (req, res, next) => {
    const A = require('./lib/auth');
    A.requireAuth(req, res, (err) => {
      if (err) return sendFromWeb('bid/index.html', res, next);
      return sendFromWeb('bid/index.html', res, next);
    });
  });
  app.get(['/admin', '/admin/', '/admin/index.html'], (req, res, next) => sendFromWeb('admin/index.html', res, next));
  app.get(['/consultant', '/consultant/', '/consultant/index.html'], (req, res, next) => sendFromWeb('consultant/index.html', res, next));
  app.get(['/org', '/org/', '/org/index.html'], (req, res, next) => sendFromWeb('org/index.html', res, next));

  app.get(/^\/portal(\/.*)?$/, (req, res, next) => {
    let rel = req.path.replace(/^\/portal\/?/, '') || 'pt-9f3c7a1e5b2d/login.html';
    if (rel.endsWith('/')) rel += 'index.html';
    sendFromWeb(path.join('portal', rel), res, next);
  });

  app.use(errorHandler);
  return app;
}

/** يبدأ الخادم بعد التهيئة */
function start() {
  fs.mkdirSync(config.UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(config.BACKUP_DIR, { recursive: true });
  migrate(config.DB_PATH);              // idempotent

  // The verified GAM snapshot is curated in source control; import it after
  // migrations so new deployments populate the tender directory automatically.
  const gamSyncStartedAt = Date.now();
  try {
    const result = require('./lib/gam-curated-sync').syncGAMCurated();
    require('./lib/scheduler').persistOpportunitySync('amman', gamSyncStartedAt, { ok: true, ...result });
    console.log(`[GAM] snapshot imported: received=${result.received}, added=${result.added}, updated=${result.updated}, verified=${result.verifiedAt}`);
  } catch (err) {
    try { require('./lib/scheduler').persistOpportunitySync('amman', gamSyncStartedAt, { ok: false, error: err.message }); } catch (_) {}
    console.error('[GAM] snapshot import failed; server will continue:', err.message);
  }

  const jpmcSyncStartedAt = Date.now();
  try {
    const result = require('./lib/jpmc-curated-sync').syncJPMCCurated();
    require('./lib/scheduler').persistOpportunitySync('jpmc', jpmcSyncStartedAt, { ok: true, ...result });
    console.log(`[JPMC] verified snapshot imported: received=${result.received}, added=${result.added}, updated=${result.updated}, verified=${result.verifiedAt}`);
  } catch (err) {
    try { require('./lib/scheduler').persistOpportunitySync('jpmc', jpmcSyncStartedAt, { ok: false, error: err.message }); } catch (_) {}
    console.error('[JPMC] snapshot import failed; server will continue:', err.message);
  }

  const app = createApp();
  const server = app.listen(config.PORT, config.HOST, async () => {
    console.log('');
    console.log('  ╔══════════════════════════════════════════════════════════╗');
    console.log('  ║  بوابة العروض الفنية — الخادم يعمل  (المرحلة الثانية)    ║');
    console.log('  ╚══════════════════════════════════════════════════════════╝');
    console.log('  العنوان      : http://localhost:' + config.PORT);
    console.log('  البيئة       : ' + config.NODE_ENV);
    console.log('  قاعدة البيانات: ' + config.DB_PATH);
    console.log('  مشغّل التخزين : ' + config.STORAGE_DRIVER +
      (config.STORAGE_DRIVER === 's3' ? '  → ' + (config.S3_ENDPOINT || 'AWS S3') + ' / ' + config.S3_BUCKET : '  → ' + config.UPLOAD_DIR));
    console.log('  النسخ الاحتياطي: ' + config.BACKUP_DIR);

    // فحص التخزين عند الإقلاع — نُحذّر ولا نُسقط الخادم
    try {
      const store = require('./lib/storage').getStorage();
      const h = await store.health();
      console.log('  صحة التخزين  : ' + (h.ok ? '✓ متصل' : '✗ غير متاح — ' + JSON.stringify(h.detail)));
      if (!h.ok) console.log('  ⚠ الرفع/التحميل سيفشل حتى تُصلح إعدادات التخزين. راجع /api/health/storage');
    } catch (e) {
      console.log('  صحة التخزين  : ✗ خطأ في التهيئة — ' + e.message);
    }

    // One-shot Egypt EONEPS import on the isolated Frankfurt preview only.
    // The production service is never eligible for this run.
    if (process.env.RENDER_SERVICE_ID === 'srv-dc1uvr6c6qcc73bumrdg') {
      setTimeout(async () => {
        const started = Date.now();
        try {
          const result = await require('./lib/egypt-eoneps-sync').syncEgyptEoneps({ maxNotices: 100 });
          console.log('[EGYPT-EONEPS-PREVIEW-IMPORT] ' + JSON.stringify({ ...result, elapsedMs: Date.now() - started }));
        } catch (error) {
          console.error('[EGYPT-EONEPS-PREVIEW-IMPORT] ' + JSON.stringify({ ok: false, error: String(error.message || error).slice(0, 500), elapsedMs: Date.now() - started }));
        }
      }, 8000).unref();
    }

    // One-shot MOMP source reachability test on Frankfurt preview only; no DB writes.
    if (process.env.RENDER_SERVICE_ID === 'srv-dc1uvr6c6qcc73bumrdg') {
      setTimeout(() => require('./lib/momp-connectivity-check').runMompConnectivityCheck()
        .catch(error => console.error('[MOMP-CONNECTIVITY] diagnostic failed:', error.message)), 3000).unref();
    }

    // One-shot end-to-end downloader test on Frankfurt preview only.
    if (process.env.RENDER_SERVICE_ID === 'srv-dc1uvr6c6qcc73bumrdg') {
      setTimeout(async () => {
        try {
          const { downloadPublicDocument } = require('./lib/public-tender-documents');
          const xmlResponse = await fetch('https://ted.europa.eu/en/notice/800271-2026/xml', {
            headers: { Accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5', 'User-Agent': 'Mozilla/5.0 (compatible; MMC-TenderWise/1.0)' },
            signal: AbortSignal.timeout(25000)
          });
          const xmlBytes = Buffer.from(await xmlResponse.arrayBuffer());
          console.log('[TED-XML-TEST] ' + JSON.stringify({
            status: xmlResponse.status, mime: xmlResponse.headers.get('content-type'),
            bytes: xmlBytes.length, xmlSignature: /^\\s*<\\?xml|^\\s*</.test(xmlBytes.subarray(0,256).toString('utf8')),
            preview: xmlBytes.subarray(0,100).toString('utf8').replace(/[\\r\\n\\t]+/g,' ').slice(0,100)
          }));
          const result = await downloadPublicDocument('ted', 'https://ted.europa.eu/en/notice/800271-2026/pdfs');
          console.log('[TED-DOWNLOADER-TEST] ' + JSON.stringify({
            ok: true, bytes: result.buffer.length, mime: result.mime,
            extension: result.extension,
            pdfSignature: result.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-')),
            finalUrl: result.finalUrl
          }));
          // Exercise the authenticated relay HTTP route from inside the Frankfurt
          // service. This verifies the same POST contract production will call.
          const relayToken = String(process.env.TED_RELAY_TOKEN || '');
          if (!relayToken) throw new Error('TED_RELAY_TOKEN is not configured');
          const relayResponse = await fetch('http://127.0.0.1:' + config.PORT + '/api/internal/ted-relay', {
            method: 'POST',
            headers: {
              'Authorization': 'Bearer ' + relayToken,
              'Content-Type': 'application/json',
              'Accept': 'application/pdf'
            },
            body: JSON.stringify({ url: 'https://ted.europa.eu/en/notice/800271-2026/pdfs' }),
            signal: AbortSignal.timeout(35000)
          });
          const relayBytes = Buffer.from(await relayResponse.arrayBuffer());
          const relayIsPdf = relayResponse.headers.get('content-type') === 'application/pdf' &&
            relayBytes.subarray(0, 1024).includes(Buffer.from('%PDF-'));
          console.log('[TED-RELAY-SELF-TEST] ' + JSON.stringify({
            ok: relayResponse.status === 200 && relayIsPdf,
            status: relayResponse.status,
            mime: relayResponse.headers.get('content-type'),
            bytes: relayBytes.length,
            pdfSignature: relayIsPdf
          }));
          if (!relayResponse.ok || !relayIsPdf) {
            throw new Error('Authenticated TED relay self-test did not return a verified PDF');
          }
        } catch (error) {
          console.error('[TED-DOWNLOADER-TEST] ' + JSON.stringify({ok:false,code:error.code,message:error.message}));
        }
      }, 2500).unref();
    }

    require('./lib/scheduler').startScheduler();
    // Rebuild preview tender directory from all configured public feeds on every
    // service start. This is independent of the legacy TED-only startup flag.
    setTimeout(async () => {
      const scheduler = require('./lib/scheduler');
      // Run Jordan + Australia + global feeds first. UK endpoints can be slow
      // and must not hold back every other country after a preview restart.
      try {
        const general = await scheduler.runOpportunitySyncJob();
        console.log('[international-startup] general feeds complete: '+JSON.stringify(general));
      } catch (err) {
        console.error('[international-startup] general feeds failed:', err.message);
      }
      try {
        const uk = await scheduler.runUKOpportunitySyncJob();
        console.log('[international-startup] UK feeds complete: '+JSON.stringify(uk));
      } catch (err) {
        console.error('[international-startup] UK feeds failed:', err.message);
      }
    }, 5000).unref();

    console.log('  البوابة      : http://localhost:' + config.PORT + '/portal/pt-9f3c7a1e5b2d/login.html');
    console.log('  الملفات      : ' + (config.WEB_ROOT || path.resolve(config.ROOT, '..', 'webpages', 'technical-proposal-kit_v5')));
    if (config.IS_DEFAULT_SECRET) {
      console.log('  ⚠ JWT_SECRET افتراضي — عيّنه قبل أي استخدام حقيقي.');
    }
    console.log('');
  });

  const shutdown = (sig) => {
    console.log('\\n[' + sig + '] إيقاف الخادم...');
    server.close(() => {
      try { require('./db').closeDB(); } catch (_) {}
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  return server;
}

if (require.main === module) start();

module.exports = { createApp, start };
