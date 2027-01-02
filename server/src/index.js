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
const demoSsoRoutes = require('./routes/demo-sso');
const publicBrowseRoutes = require('./routes/public-browse');
const { router: tenderRoutes } = require('./routes/tenders');
const fileRoutes = require('./routes/files');
const accountRoutes = require('./routes/account');
const procurementRoutes = require('./routes/procurement');
const billingRoutes = require('./routes/billing');
const paypalBillingRoutes = require('./routes/paypal-billing');
const verificationRoutes = require('./routes/verification');
const orgRoutes = require('./routes/org');
const requestRoutes = require('./routes/requests');
const projectFinanceRoutes = require('./routes/project-finance');
const projectsRoutes = require('./routes/projects');
const erpRoutes = require('./routes/erp');
const erpAccountingRoutes = require('./routes/erp-accounting');
const erpInventoryAssetsRoutes = require('./routes/erp-inventory-assets');
const erpPayrollRoutes = require('./routes/erp-payroll');
const erpCurrencyRoutes = require('./routes/erp-currency');
const contractorErpRoutes = require('./routes/contractor-erp');
const contractorErpPayrollRoutes = require('./routes/contractor-erp-payroll');
const postAwardFormsRoutes = require('./routes/post-award-forms');
const postAwardAttachmentRoutes = require('./routes/post-award-attachments');
const opportunitiesRoutes = require('./routes/opportunities');
const tenderIngestRoutes = require('./routes/tender-ingest').router;
const consultingRoutes = require('./routes/consulting');
const consultingErpRoutes = require('./routes/consulting-erp');
const mmcAiRoutes = require('./routes/mmc-ai');
const mmcAiDocumentRoutes = require('./routes/mmc-ai-documents');
const mmcAiImageRoutes = require('./routes/mmc-ai-images');
const mmcAiTakeoffRoutes = require('./routes/mmc-ai-takeoff');
const mmcAiPublicPreviewRoutes = require('./routes/mmc-ai-public-preview');
const mmcAiBoqRoutes = require('./routes/mmc-ai-boq');
const mmcAiScheduleRoutes = require('./routes/mmc-ai-schedule');
const mmcAiPrimaveraRoutes = require('./routes/mmc-ai-primavera');
const mmcAiMsProjectRoutes = require('./routes/mmc-ai-ms-project');
const mmcAiSiteOperationsRoutes = require('./routes/mmc-ai-site-operations');
const mmcAiContractManagementRoutes = require('./routes/mmc-ai-contract-management');
const mmcAiCorrespondenceRoutes = require('./routes/mmc-ai-correspondence');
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

  // API-level MMC AI entitlement: every engineering API requires a live demo or paid contractor subscription.
  function requireMmcAiApiAccess(req,res,next){
    // BIM read routes have their own authenticated, project-membership and read-only gate above.
    // Do not apply the general paid/demo entitlement a second time to those routes.
    const apiParts=String(req.originalUrl||'').split('?')[0].toLowerCase().split('/').filter(Boolean);
    if(apiParts[0]==='api' && apiParts[1]==='mmc-ai' && apiParts[2]==='projects' && apiParts[4]==='bim') return next();
    // Authenticated standard accounts need the membership-filtered project list for the BIM viewer.
    if(req.method==='GET' && apiParts.join('/')==='api/mmc-ai/projects') {
      const A=require('./lib/auth');
      return A.requireAuth(req,res,(err)=>err
        ? res.status(401).json({error:{code:'AUTH_REQUIRED',message:'سجّل الدخول لمشاهدة مشاريع BIM.'}})
        : next());
    }
    const A=require('./lib/auth');
    const {checkTrial}=require('./lib/mmc-ai-demo');
    A.requireAuth(req,res,(err)=>{
      if(err) return res.status(401).json({error:{code:'AUTH_REQUIRED',message:'سجّل الدخول لاستخدام MMC AI.'}});
      try {
        if(req.user.role==='admin' || A.hasActivePaidSubscription(req.user.id,'mmc_ai')) return next();
        const access=checkTrial(req.user,req);
        if(access.allowed) return next();
        return res.status(403).json({error:{code:'MMC_AI_ENTITLEMENT_REQUIRED',reason:access.reason,message:'يلزم تفعيل حساب الديمو أو اشتراك MMC AI مدفوع وفعّال.'}});
      } catch(e){ return next(e); }
    });
  }

  // Standard excludes engineering drawing takeoff and BIM; demo and Professional retain these tools.
  function requireMmcAiProfessional(req,res,next){
    const A=require('./lib/auth');
    A.requireAuth(req,res,(err)=>{
      if(err) return res.status(401).json({error:{code:'AUTH_REQUIRED',message:'سجّل الدخول لاستخدام MMC AI.'}});
      try {
        if(req.user.role==='admin') return next();
        const {checkTrial}=require('./lib/mmc-ai-demo');
        if(checkTrial(req.user,req).allowed) return next();
        const plan=require('./db').getDB().prepare("SELECT p.key FROM subscriptions s JOIN plans p ON p.key=s.plan_key WHERE s.user_id=? AND s.status='active' AND p.audience='mmc_ai' AND (s.ends_at IS NULL OR s.ends_at>unixepoch()) ORDER BY s.started_at DESC LIMIT 1").get(req.user.id);
        if(plan && plan.key==='mmc_ai_professional') return next();
        return res.status(403).json({error:{code:'MMC_AI_PROFESSIONAL_REQUIRED',message:'هذه الأداة متاحة لحساب الديمو أو باقة Professional فقط.'}});
      } catch(e){return next(e);}
    });
  }

  // Read-only BIM metadata/IFC inspection is available to authenticated project members.
  // Original IFC/GLB bytes, write operations and exports require an active paid MMC AI subscription;
  // admin retains full access. Demo/trial access does not unlock BIM operations.
  function requireMmcAiBimAccess(req,res,next){
    const requestPath = String(req.originalUrl || '').split('?')[0].toLowerCase();
    const isModelDownload = requestPath.includes('/bim/models/') && requestPath.endsWith('/download');
    // Never stream the original GLB/IFC bytes to a standard account: inline browser delivery
    // is still retrievable from network tools. Original model delivery is paid/admin only.
    const isReadOnlyView = req.method === 'GET' && !isModelDownload;
    const A=require('./lib/auth');
    return A.requireAuth(req,res,(err)=>{
      if(err) return res.status(401).json({error:{code:'AUTH_REQUIRED',message:'سجّل الدخول لمشاهدة نماذج BIM.'}});
      if(isReadOnlyView) return next();
      try {
        if(req.user.role==='admin' || A.hasActivePaidSubscription(req.user.id,'mmc_ai')) return next();
        return res.status(403).json({error:{code:'MMC_AI_PAID_SUBSCRIPTION_REQUIRED',message:'يلزم اشتراك MMC AI مدفوع وفعّال لتشغيل BIM أو تنزيل النموذج.'}});
      } catch(e){ return next(e); }
    });
  }

  /* ---------------- API ---------------- */
  // Strictly read-only, sanitized public listings; protected routers remain unchanged.
  app.use('/api/public', publicBrowseRoutes);
  if (process.env.JONEPS_ONLY_TEST === 'true') {
    app.use('/api/diagnostics', require('./routes/joneps-connectivity-diagnostic'));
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
  app.use('/api/erp-departments', require('./lib/department-access').router);
  app.use('/api/projects', projectsRoutes);
  app.use('/api/erp', erpRoutes);
  app.use('/api/erp/accounting', erpAccountingRoutes);
  app.use('/api/erp/inventory', erpInventoryAssetsRoutes);
  app.use('/api/erp/payroll', erpPayrollRoutes);
  app.use('/api/erp/currency', erpCurrencyRoutes);
  app.use('/api/contractor-erp', contractorErpRoutes);
  app.use('/api/contractor-erp', contractorErpPayrollRoutes);
  app.use('/api/demo-sso', demoSsoRoutes);
  app.use('/api/tenders', tenderRoutes);
  app.use('/api', fileRoutes);
  app.use('/api', accountRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/billing/paypal', paypalBillingRoutes);
  app.use('/api/verification', verificationRoutes);
  app.use('/api/org', orgRoutes);
  app.use('/api/requests', requestRoutes);
  app.use('/api/project-finance', projectFinanceRoutes);
  app.use('/api/post-award', postAwardFormsRoutes);
  app.use('/api/post-award', postAwardAttachmentRoutes);
  app.use('/api/opportunities', opportunitiesRoutes);
  app.use('/api/ingest/tenders', tenderIngestRoutes);
  app.use('/tools/apify-joneps', require('./routes/apify-joneps-import-ui'));
  app.use('/api/procurement', procurementRoutes);
  app.use('/api/consulting', consultingRoutes);
  app.use('/api/consulting-erp', consultingErpRoutes);
  app.use('/api/mmc-ai-demo', require('./routes/mmc-ai-demo'));
  app.use('/api/mmc-ai/projects/:projectId/documents/:documentId/takeoff', requireMmcAiProfessional);
  app.use('/api/mmc-ai/projects/:projectId/bim', requireMmcAiBimAccess);
  // This in-memory, rate-limited PDF evidence endpoint is intentionally public;
  // mount it before the authenticated MMC AI API entitlement middleware.
  app.use('/api/mmc-ai', mmcAiPublicPreviewRoutes);
  app.use('/api/mmc-ai', requireMmcAiApiAccess);
  app.use('/api/mmc-ai', mmcAiRoutes);
  app.use('/api/mmc-ai', mmcAiDocumentRoutes);
  app.use('/api/mmc-ai', mmcAiImageRoutes);
  app.use('/api/mmc-ai', mmcAiTakeoffRoutes);
  app.use('/api/mmc-ai', mmcAiBoqRoutes);
  app.use('/api/mmc-ai', mmcAiScheduleRoutes);
  app.use('/api/mmc-ai', mmcAiPrimaveraRoutes);
  app.use('/api/mmc-ai', mmcAiMsProjectRoutes);
  app.use('/api/mmc-ai', mmcAiContractManagementRoutes);
  app.use('/api/mmc-ai', mmcAiCorrespondenceRoutes);
  app.use('/api/mmc-ai', mmcAiRiskRoutes);
  app.use('/api/mmc-ai', mmcAiContractEventRoutes.router);
  app.use('/api/mmc-ai', mmcAiBimRoutes);
  app.use('/api/mmc-ai', mmcAiBimModelRoutes);
  app.use('/api/mmc-ai', mmcAiSiteOperationsRoutes);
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

  // MMC AI: one shared entitlement for every tool — active seven-day demo OR paid contractor workspace subscription.
  function requireMmcAiAccess(req,res,next){
    const A=require('./lib/auth');
    const {checkTrial}=require('./lib/mmc-ai-demo');
    A.requireAuth(req,res,(err)=>{
      if(err) return res.redirect(302,'/portal/pt-9f3c7a1e5b2d/login.html?next='+encodeURIComponent(req.originalUrl));
      try {
        if(req.user.role==='admin' || A.hasActivePaidSubscription(req.user.id,'mmc_ai')) return next();
        const access=checkTrial(req.user,req);
        if(access.allowed) return next();
        return res.redirect(302,'/mmc-ai/?demoGate='+encodeURIComponent(access.reason||'not_started'));
      } catch(e){ return next(e); }
    });
  }
  function requireMmcAiLogin(req,res,next){
    const A=require('./lib/auth');
    return A.requireAuth(req,res,(err)=>err
      ? res.redirect(302,'/portal/pt-9f3c7a1e5b2d/login.html?next='+encodeURIComponent(req.originalUrl))
      : next());
  }

  // Route every MMC AI entry from the legacy portal to the current independent MMC AI workspace.
  // Keep the legacy portal and its data untouched; only the MMC AI destination changes.
// DXF reader is part of the MMC AI demo workspace. Only the isolated preview (MMC_AI_PREVIEW_PUBLIC) exposes this local-file test page without login; production continues to require the normal verified-account/demo entitlement.
  app.get(['/mmc-ai/demo', '/mmc-ai/demo/', '/mmc-ai/demo.html'], requireMmcAiAccess, (req, res, next) => sendFromWeb('mmc-ai/demo.html', res, next));

  app.get(['/mmc-ai/connect', '/mmc-ai/connect/', '/mmc-ai/connect.html'], (req, res, next) => sendFromWeb('mmc-ai/connect.html', res, next));

  // Direct viewer URL is authenticated but does not require a paid/demo entitlement.
  app.get('/mmc-ai/bim-viewer.html', requireMmcAiLogin, (req, res, next) => sendFromWeb('mmc-ai/bim-viewer.html', res, next));

  // Standard accounts receive a read-only model viewer. Admin and paid MMC AI subscribers
  // receive the operational studio; demo/trial status alone is not sufficient.
  app.get('/mmc-ai/bim-studio.html', requireMmcAiLogin, (req, res, next) => {
    const A=require('./lib/auth');
    try {
      if(req.user.role==='admin' || A.hasActivePaidSubscription(req.user.id,'mmc_ai')) {
        return sendFromWeb('mmc-ai/bim-studio.html', res, next);
      }
      return sendFromWeb('mmc-ai/bim-viewer.html', res, next);
    } catch(e){ return next(e); }
  });

  app.get(['/mmc-ai', '/mmc-ai/', '/mmc-ai/index.html'], (req, res, next) => {
    // Serve the current full MMC AI portal shell. The DXF reader is embedded
    // inside its Engineering Drawing Viewer and opens only after account access checks.
    return sendFromWeb('mmc-ai/index.html', res, next);
  });
  // Prevent direct static-HTML URLs from bypassing the shared MMC AI entitlement check.
  app.use('/mmc-ai', (req,res,next) => {
    if (req.path.toLowerCase().endsWith('.html') && req.path.toLowerCase() !== '/index.html' && req.path.toLowerCase() !== '/connect.html') return requireMmcAiAccess(req,res,next);
    return next();
  });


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
      // Keep the public read-only preview for visitors, but authenticated buyers
      // must hold the manager or procurement role to enter the procurement desk.
      if (err) return sendFromWeb('procurement/index.html', res, next);
      if (req.user.role === 'buyer') {
        const O = require('./lib/org');
        const member = O.ensureOrg(req.user);
        if (!member || !['manager', 'procurement'].includes(member.role)) return res.redirect(302, '/org/');
      }
      return sendFromWeb('procurement/index.html', res, next);
    });
  });
  app.get('/procurement/committee.html', (req, res, next) => {
    const A = require('./lib/auth');
    A.requireAuth(req, res, (err) => {
      if (err) return res.redirect(302, '/portal/pt-9f3c7a1e5b2d/login.html?next=%2Fprocurement%2Fcommittee.html');
      if (req.user.role === 'buyer') {
        const O = require('./lib/org');
        const member = O.ensureOrg(req.user);
        if (!member || !['manager', 'procurement'].includes(member.role)) return res.redirect(302, '/org/');
      }
      return sendFromWeb('procurement/committee.html', res, next);
    });
  });
  app.get(['/project-finance', '/project-finance/', '/project-finance/index.html'], (req, res, next) => {
    const A = require('./lib/auth');
    A.requireAuth(req, res, (err) => {
      if (err) return res.redirect(302, '/portal/pt-9f3c7a1e5b2d/login.html?next=%2Fproject-finance%2F');
      if (req.user.role === 'buyer') {
        const O = require('./lib/org');
        const member = O.ensureOrg(req.user);
        if (!member || !['manager', 'procurement', 'finance'].includes(member.role)) return res.redirect(302, '/org/');
      }
      return sendFromWeb('project-finance/index.html', res, next);
    });
  });
  app.get(['/bid', '/bid/', '/bid/index.html'], (req, res, next) => {
    const A = require('./lib/auth');
    // Contractor market browsing remains public. A signed-in Tender Directory
    // account is routed to its own product and never enters Contractor pages.
    return A.requireAuth(req, res, (authErr) => {
      if (!authErr && req.user.role === 'contractor' && req.user.access_purpose === 'tenders') {
        return res.redirect(302, '/tender-opportunities/');
      }
      return sendFromWeb('bid/index.html', res, next);
    });
  });
  app.get(['/admin', '/admin/', '/admin/index.html'], (req, res, next) => sendFromWeb('admin/index.html', res, next));
  app.get(['/consultant', '/consultant/', '/consultant/index.html'], (req, res, next) => sendFromWeb('consultant/index.html', res, next));
  app.get(['/org', '/org/', '/org/index.html'], (req, res, next) => sendFromWeb('org/index.html', res, next));

  app.get(/^\/portal(\/.*)?$/, (req, res, next) => {
    let rel = req.path.replace(/^\/portal\/?/, '') || 'pt-9f3c7a1e5b2d/login.html';
    if (rel.endsWith('/')) rel += 'index.html';

    // Public auth pages and static assets remain reachable. Private pages require
    // a session, and Tender Directory accounts are redirected to their own product.
    const isPublicEntry = /(^|\/)(login|register)\.html$/i.test(rel);
    const isAsset = /\.(?:css|js|png|jpe?g|svg|webp|ico|woff2?|ttf)$/i.test(rel);
    if (isPublicEntry || isAsset) return sendFromWeb(path.join('portal', rel), res, next);

    const A = require('./lib/auth');
    return A.requireAuth(req, res, (authErr) => {
      if (authErr) {
        const nextPath = encodeURIComponent(req.originalUrl || '/portal/pt-9f3c7a1e5b2d/index.html');
        return res.redirect(302, '/portal/pt-9f3c7a1e5b2d/login.html?next=' + nextPath);
      }
      if (req.user.role === 'contractor' && req.user.access_purpose === 'tenders') {
        return res.redirect(302, '/tender-opportunities/');
      }
      return sendFromWeb(path.join('portal', rel), res, next);
    });
  });

  app.use(express.static(WEB_ROOT, {
    extensions: ['html'],
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    }
  }));

  app.use(errorHandler);
  return app;
}

/**
 * Reads GAM live from its official listing and detail pages after migrations,
 * without blocking the HTTP listener. The verified snapshot is a fallback only,
 * so an older closing date never replaces a live one.
 */
async function bootstrapGAM() {
  const startedAt = Date.now();
  try {
    const result = await require('./lib/gam-live-sync').syncGAMLive();
    require('./lib/scheduler').persistOpportunitySync('amman', startedAt, { ok: true, ...result });
    console.log(`[GAM] live sync: listed=${result.received}, added=${result.added}, updated=${result.updated}, closing=${result.normalized}, skipped=${result.skipped}`);
  } catch (err) {
    try { require('./lib/scheduler').persistOpportunitySync('amman', startedAt, { ok: false, error: err.message }); } catch (_) {}
    console.error('[GAM] live sync failed:', err.message);
    try {
      const fallback = require('./lib/gam-curated-sync').syncGAMCurated({ skipExistingLive: true });
      if (fallback.added > 0) {
        require('./lib/scheduler').persistOpportunitySync('amman', startedAt, { ok: true, ...fallback, fallback: true });
        console.log(`[GAM] verified snapshot fallback imported: received=${fallback.received}, added=${fallback.added}, verified=${fallback.verifiedAt}`);
      } else {
        console.log('[GAM] keeping existing live records; snapshot was not needed.');
      }
    } catch (snapErr) {
      console.error('[GAM] snapshot fallback failed; server will continue:', snapErr.message);
    }
  }
}

/** يبدأ الخادم بعد التهيئة */
function start() {
  fs.mkdirSync(config.UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(config.BACKUP_DIR, { recursive: true });
  migrate(config.DB_PATH);              // idempotent

  // GAM is included in the single startup opportunity cycle below. Do not
  // bootstrap it separately here: with scheduled sync disabled that would
  // crawl and persist the same official notices twice on every deploy.

  // Keep curated JPMC bootstrap on normal environments only. The Apify-only test service must remain isolated.
  if (process.env.JONEPS_ONLY_TEST !== 'true' && !process.env.MMC_AI_PREVIEW_PUBLIC) {
    const jpmcSyncStartedAt = Date.now();
    try {
      const result = require('./lib/jpmc-curated-sync').syncJPMCCurated();
      require('./lib/scheduler').persistOpportunitySync('jpmc', jpmcSyncStartedAt, { ok: true, ...result });
      console.log(`[JPMC] verified snapshot imported: received=${result.received}, added=${result.added}, updated=${result.updated}, verified=${result.verifiedAt}`);
    } catch (err) {
      try { require('./lib/scheduler').persistOpportunitySync('jpmc', jpmcSyncStartedAt, { ok: false, error: err.message }); } catch (_) {}
      console.error('[JPMC] snapshot import failed; server will continue:', err.message);
    }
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

    require('./lib/scheduler').startScheduler();
    // When the opportunity scheduler is enabled, it owns the single serialized
    // initial cycle (general/Jordan first, then UK). Avoid launching a duplicate
    // startup sync against the same SQLite database. Keep the legacy one-shot
    // fallback only when scheduled opportunity sync is explicitly disabled.
    // Isolated MMC AI preview must never run tender ingestion, even as a one-shot startup fallback.
    // Its temporary database is for MMC AI acceptance only; production sync remains on its own service.
    if (process.env.JONEPS_ONLY_TEST === 'true') {
      console.log('[joneps-only-test] all automatic tender startup sync skipped; isolated Apify ingest only');
    } else if (process.env.MMC_AI_PREVIEW_PUBLIC) {
      console.log('[mmc-ai-preview] tender startup sync skipped; isolated preview database only');
    } else if (!config.OPPORTUNITY_SYNC_ENABLED) {
      setTimeout(async () => {
        const scheduler = require('./lib/scheduler');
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
    }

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
