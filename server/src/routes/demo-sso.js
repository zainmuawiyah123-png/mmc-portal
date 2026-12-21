'use strict';
const express = require('express');
const config = require('../config');
const A = require('../lib/auth');
const { issueDemoTicket, ALLOWED_EMAIL } = require('../lib/demo-sso');
const { E, wrap } = require('../lib/errors');

const router = express.Router();

/*
 * Dedicated presenter sign-in for isolated DEMO previews.
 * The reusable access key is stored only in the preview service environment.
 * It is separate from the one-time cross-service SSO ticket secret.
 */
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { getDB, uid } = require('../db');
const presenterLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.NODE_ENV === 'test'
});

function presenterLoginPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>MMC Demo Presenter</title></head><body style="font-family:Arial,sans-serif;max-width:420px;margin:12vh auto;padding:24px"><h1>MMC Demo Presenter</h1><p>Enter your private demo access key to open the isolated presentation workspace.</p><form id="login"><label for="key">Demo access key</label><br><input id="key" type="password" autocomplete="current-password" required minlength="32" style="box-sizing:border-box;width:100%;padding:12px;margin:12px 0"><button style="padding:12px 18px">Continue</button></form><p id="status" role="status"></p><script>
document.getElementById('login').addEventListener('submit', async (event) => {
  event.preventDefault();
  const status = document.getElementById('status');
  const key = document.getElementById('key').value;
  status.textContent = 'Checking access…';
  try {
    const response = await fetch('/api/demo-sso/presenter-login', {
      method: 'POST', credentials: 'same-origin',
      headers: {'Content-Type':'application/json'}, body: JSON.stringify({accessKey:key})
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error('Access denied. Check the key and try again.');
    location.replace('/api/demo-sso/presenter-workspace');
  } catch (error) { status.textContent = error.message || 'Unable to sign in.'; }
});
</script></body></html>`;
}


/* Authenticated landing page for the isolated presenter account. */
router.get('/presenter-workspace', A.requireAuth, (req, res, next) => {
  try {
    if (!config.DEMO_MODE) throw E.notFound('Not found');
    assertDemoIdentity(req);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>MMC Demo Presenter Workspace</title><style>
      *{box-sizing:border-box}body{margin:0;background:#f3f6fa;color:#17283b;font-family:Arial,sans-serif}
      header{background:#172d43;color:#fff;padding:28px max(22px,calc((100% - 1040px)/2))}
      header small{letter-spacing:2px;color:#a9c0d5;font-weight:700}header h1{margin:10px 0 6px;font-size:28px}
      main{max-width:1040px;margin:30px auto;padding:0 20px}.intro{color:#526579;line-height:1.6}
      .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px;margin-top:22px}
      a.card,button.card{display:block;text-align:left;text-decoration:none;color:inherit;background:#fff;border:1px solid #d9e1ea;border-radius:12px;padding:20px;min-height:150px;cursor:pointer}
      .card:hover{border-color:#b45309;box-shadow:0 6px 20px #14283b12}.card b{display:block;font-size:17px;margin:0 0 9px}.card span{color:#5c6d7e;line-height:1.5;font-size:13px}
      .tag{font-size:10px!important;letter-spacing:1px;color:#b45309!important;font-weight:800;margin-bottom:12px;display:block}
      #status{margin-top:18px;color:#a33}.foot{margin-top:26px;color:#738397;font-size:12px}
    </style></head><body><header><small>MMC · ISOLATED DEMONSTRATION</small><h1>Demo Presenter Workspace</h1><div>Welcome, MMC Demo Presenter</div></header>
    <main><p class="intro">Choose a workspace to explore. These are isolated demonstration accounts and sample data, separate from the production portal.</p>
    <section class="grid">
      <button class="card" data-post="/api/demo-sso/switch-contractor"><span class="tag">01 · CONTRACTOR</span><b>Contractor Portal</b><span>Open the contractor tender workspace and sample submissions.</span></button>
      <button class="card" data-post="/api/demo-sso/switch-procurement"><span class="tag">02 · PROCUREMENT</span><b>Procurement Portal</b><span>Explore the isolated sample organization and procurement workflow.</span></button>
      <button class="card" data-post="/api/demo-sso/switch-consultant"><span class="tag">03 · CONSULTANT</span><b>Consultant Office</b><span>Open the consultant workspace and its separate marketplace.</span></button>
      <a class="card" href="/api/demo-sso/ai-handoff"><span class="tag">04 · CONSTRUCTION INTELLIGENCE</span><b>MMC AI</b><span>Continue to the isolated MMC AI demonstration workspace.</span></a>
      <a class="card" href="/api/demo-sso/vendor-handoff"><span class="tag">05 · VENDOR REGISTRY</span><b>Vendor &amp; Service Provider Registry</b><span>Explore the vendor registry demonstration environment.</span></a>
      <a class="card" href="/tender-opportunities/"><span class="tag">06 · TENDER DIRECTORY</span><b>Public Tender Directory</b><span>Browse all public tenders, including Jordan, Iraq and Egypt sources, with the demo presenter’s full tender access.</span></a>
    </section><p id="status" role="status"></p><p class="foot">Private demo access · Do not enter real customer or production information.</p></main>
    <script>
      document.querySelectorAll('button[data-post]').forEach(button=>button.addEventListener('click',async()=>{
        const status=document.getElementById('status');status.textContent='Opening workspace…';
        try{const r=await fetch(button.dataset.post,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});const d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error?.message||'Unable to open workspace');location.assign(d.redirect);}
        catch(e){status.textContent=e.message||'Unable to open workspace.';}
      }));
    </script></body></html>`);
  } catch (err) { next(err); }
});

router.get('/presenter-enabled', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ enabled: !!(config.DEMO_MODE && config.DEMO_PRESENTER_ACCESS_KEY) });
});

router.get('/presenter-login', wrap(async (req, res) => {
  // Public one-click demo entry is permitted only on the dedicated isolated
  // preview host. The real production portal must never mint demo identities.
  const isolatedDemoEnabled = config.DEMO_MODE && !!config.DEMO_PRESENTER_ACCESS_KEY;
  const isolatedPreviewHost = String(req.hostname || '').toLowerCase() === 'mmc-demo-fix-preview.onrender.com';
  if (!isolatedDemoEnabled || !isolatedPreviewHost) return res.sendStatus(404);

  const db = getDB();
  const userId = 'demo_presenter_' + crypto.createHash('sha256').update(ALLOWED_EMAIL).digest('hex').slice(0, 24);
  const identity = db.transaction(() => {
    const byEmail = db.prepare('SELECT id,role FROM users WHERE lower(email)=lower(?)').get(ALLOWED_EMAIL);
    const byId = db.prepare('SELECT id,email,role FROM users WHERE id=?').get(userId);
    if ((byEmail && byEmail.id !== userId) || (byId && (byId.email.toLowerCase() !== ALLOWED_EMAIL || byId.role === 'admin'))) {
      throw E.conflict('The presenter identity conflicts with an existing non-demo account.');
    }
    if (!byId) {
      db.prepare(`INSERT INTO users(id,email,password_hash,name,company,role,country,plan_key,account_status)
        VALUES(?,?,?,?,?,'contractor','JO','free','active')`)
        .run(userId, ALLOWED_EMAIL, '!demo-sso-only:' + crypto.randomBytes(48).toString('hex'), 'MMC Demo Presenter', 'MMC DEMO');
    } else {
      db.prepare("UPDATE users SET account_status='active',name='MMC Demo Presenter',company='MMC DEMO',plan_key='free' WHERE id=?").run(userId);
    }
    const hasFreeSubscription = db.prepare("SELECT 1 FROM subscriptions WHERE user_id=? AND plan_key='free' AND status='active'").get(userId);
    if (!hasFreeSubscription) db.prepare("INSERT INTO subscriptions(id,user_id,plan_key,status,source) VALUES(?,?,'free','active','system')").run(uid('sub_'), userId);
    db.prepare('UPDATE users SET last_login_at=unixepoch() WHERE id=?').run(userId);
    return db.prepare('SELECT * FROM users WHERE id=?').get(userId);
  })();

  A.setSessionCookie(res, A.signToken(identity));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  return res.redirect(302, '/api/demo-sso/presenter-workspace');
}));

router.post('/presenter-login', presenterLoginLimiter, wrap(async (req, res) => {
  if (!config.DEMO_MODE || !config.DEMO_PRESENTER_ACCESS_KEY) throw E.notFound('Not found');
  const expected = Buffer.from(config.DEMO_PRESENTER_ACCESS_KEY, 'utf8');
  const supplied = Buffer.from(String(req.body?.accessKey || ''), 'utf8');
  if (expected.length < 32 || supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    throw E.unauthorized('Invalid demo presenter access key.');
  }

  const db = getDB();
  const userId = 'demo_presenter_' + crypto.createHash('sha256').update(ALLOWED_EMAIL).digest('hex').slice(0, 24);
  const identity = db.transaction(() => {
    const byEmail = db.prepare('SELECT id,role FROM users WHERE lower(email)=lower(?)').get(ALLOWED_EMAIL);
    const byId = db.prepare('SELECT id,email,role FROM users WHERE id=?').get(userId);
    if ((byEmail && byEmail.id !== userId) || (byId && (byId.email.toLowerCase() !== ALLOWED_EMAIL || byId.role === 'admin'))) {
      throw E.conflict('The presenter identity conflicts with an existing non-demo account.');
    }
    if (!byId) {
      db.prepare(`INSERT INTO users(id,email,password_hash,name,company,role,country,plan_key,account_status)
        VALUES(?,?,?,?,?,'contractor','JO','free','active')`)
        .run(userId, ALLOWED_EMAIL, '!demo-sso-only:' + crypto.randomBytes(48).toString('hex'), 'MMC Demo Presenter', 'MMC DEMO');
    } else {
      db.prepare("UPDATE users SET account_status='active',name='MMC Demo Presenter',company='MMC DEMO',plan_key='free' WHERE id=?").run(userId);
    }
    const hasFreeSubscription = db.prepare("SELECT 1 FROM subscriptions WHERE user_id=? AND plan_key='free' AND status='active'").get(userId);
    if (!hasFreeSubscription) {
      db.prepare("INSERT INTO subscriptions(id,user_id,plan_key,status,source) VALUES(?,?,'free','active','system')")
        .run(uid('sub_'), userId);
    }
    db.prepare('UPDATE users SET last_login_at=unixepoch() WHERE id=?').run(userId);
    return db.prepare('SELECT * FROM users WHERE id=?').get(userId);
  })();

  A.setSessionCookie(res, A.signToken(identity));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, demo: true, user: { email: ALLOWED_EMAIL, name: identity.name }, redirect: '/' });
}));


/*
 * DEMO-only procurement workspace. This synthetic buyer and organization
 * are provisioned only in the isolated preview database; no LIVE verification
 * policy or production identity is changed.
 */
function presenterDemoIds() {
  const h = crypto.createHash('sha256').update(ALLOWED_EMAIL).digest('hex');
  return {
    presenter: 'demo_presenter_' + h.slice(0, 24),
    buyer: 'demo_procurement_' + h.slice(0, 20),
    consultant: 'demo_consultant_' + h.slice(0, 20),
    consultantFirm: 'demo_consulting_firm_' + h.slice(0, 16),
    org: 'demo_org_procurement_' + h.slice(0, 16),
    verification: 'demo_verification_procurement_' + h.slice(0, 12)
  };
}
function ticketIdentity(req) {
  const ids = presenterDemoIds();
  if (req.user && [ids.buyer, ids.consultant].includes(req.user.id)) return A.loadUser(ids.presenter);
  return req.user;
}
function assertDemoIdentity(req) {
  const ids = presenterDemoIds();
  const email = String(req.user && req.user.email || '').toLowerCase();
  if (email !== ALLOWED_EMAIL && ![ids.buyer, ids.consultant].includes(req.user.id)) {
    throw E.forbidden('This account is not authorized for the MMC demo workspace.');
  }
  if (req.user.role === 'admin') throw E.forbidden('Admin accounts cannot use the demo workspace switch.');
}
function ensureDemoProcurementIdentity() {
  const db = getDB();
  const ids = presenterDemoIds();
  const now = Math.floor(Date.now() / 1000);
  return db.transaction(() => {
    const buyer = db.prepare('SELECT id,email,role FROM users WHERE id=?').get(ids.buyer);
    const emailOwner = db.prepare('SELECT id FROM users WHERE lower(email)=lower(?)').get('procurement-presenter@mmc-demo.invalid');
    if ((buyer && (buyer.email !== 'procurement-presenter@mmc-demo.invalid' || buyer.role !== 'buyer')) ||
        (emailOwner && emailOwner.id !== ids.buyer)) {
      throw E.conflict('The isolated demo procurement identity conflicts with an existing account.');
    }
    if (!buyer) {
      db.prepare("INSERT INTO users(id,email,password_hash,name,company,role,country,plan_key,account_status) VALUES(?,?,?,?,?,'buyer','JO','free','active')")
        .run(ids.buyer, 'procurement-presenter@mmc-demo.invalid',
          '!demo-sso-only:' + crypto.randomBytes(48).toString('hex'),
          'MMC Demo Procurement Manager', 'MMC DEMO — Sample Procurement Organization');
    }
    const org = db.prepare('SELECT id,created_by FROM organizations WHERE id=?').get(ids.org);
    if (org && org.created_by !== ids.buyer) throw E.conflict('The demo organization is not owned by its isolated buyer identity.');
    if (!org) {
      db.prepare('INSERT INTO organizations(id,name,created_by,require_approval) VALUES(?,?,?,0)')
        .run(ids.org, 'MMC DEMO — Sample Procurement Organization', ids.buyer);
    }
    const member = db.prepare('SELECT org_id FROM org_members WHERE user_id=?').get(ids.buyer);
    if (member && member.org_id !== ids.org) throw E.conflict('The demo buyer already belongs to another organization.');
    if (!member) db.prepare("INSERT INTO org_members(org_id,user_id,role) VALUES(?,?,'manager')").run(ids.org, ids.buyer);

    /* Synthetic demo-only fixture. It is not a real-world legal verification. */
    const verification = db.prepare('SELECT id,user_id,org_id FROM org_verifications WHERE id=? OR user_id=? OR org_id=?')
      .get(ids.verification, ids.buyer, ids.org);
    if (verification && (verification.id !== ids.verification || verification.user_id !== ids.buyer || verification.org_id !== ids.org)) {
      throw E.conflict('The demo verification fixture conflicts with another organization record.');
    }
    if (!verification) {
      db.prepare("INSERT INTO org_verifications(id,user_id,org_id,org_name,org_type,country,reg_number,official_phone,official_email,status,review_note,verified_at,expires_at,reviewed_at,submitted_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,'verified',?,?,?,?,?,?)")
        .run(ids.verification, ids.buyer, ids.org, 'MMC DEMO — Sample Procurement Organization',
          'company', 'JO', 'DEMO-NOT-A-LEGAL-REGISTRATION', '+962600000000',
          'procurement-presenter@mmc-demo.invalid',
          'DEMO ONLY — synthetic fixture for isolated presentation; not a legal verification.',
          now, now + 365 * 86400, now, now, now);
    }
    return db.prepare('SELECT * FROM users WHERE id=?').get(ids.buyer);
  }).immediate();
}

router.get('/presenter-status', A.requireAuth, wrap(async (req, res) => {
  if (!config.DEMO_MODE) throw E.notFound('Not found');
  assertDemoIdentity(req);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ demo: true, role: req.user.role, name: req.user.name, email: req.user.email });
}));

router.post('/switch-procurement', A.requireAuth, wrap(async (req, res) => {
  if (!config.DEMO_MODE) throw E.notFound('Not found');
  assertDemoIdentity(req);
  const identity = ensureDemoProcurementIdentity();
  A.setSessionCookie(res, A.signToken(identity));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, redirect: '/procurement/' });
}));


function ensureDemoConsultantIdentity() {
  const db = getDB();
  const ids = presenterDemoIds();
  const email = 'consultant-presenter@mmc-demo.invalid';
  return db.transaction(() => {
    const byId = db.prepare('SELECT id,email,role FROM users WHERE id=?').get(ids.consultant);
    const byEmail = db.prepare('SELECT id FROM users WHERE lower(email)=lower(?)').get(email);
    if ((byId && (byId.email !== email || byId.role !== 'consultant')) ||
        (byEmail && byEmail.id !== ids.consultant)) {
      throw E.conflict('The isolated demo consultant identity conflicts with an existing account.');
    }
    if (!byId) {
      db.prepare("INSERT INTO users(id,email,password_hash,name,company,role,country,plan_key,account_status) VALUES(?,?,?,?,?,'consultant','JO','free','active')")
        .run(ids.consultant, email, '!demo-sso-only:' + crypto.randomBytes(48).toString('hex'),
          'MMC Demo Consultant', 'MMC DEMO — Sample Consulting Office');
    }
    const firm = db.prepare('SELECT id FROM consulting_firms WHERE id=?').get(ids.consultantFirm);
    if (!firm) {
      const registration = 'MMC-DEMO-CONSULTANT-001';
      const identityKey = 'JO:' + registration;
      const existing = db.prepare('SELECT id FROM consulting_firms WHERE identity_key=?').get(identityKey);
      if (existing && existing.id !== ids.consultantFirm) throw E.conflict('The isolated demo consulting firm conflicts with an existing legal identity.');
      db.prepare(`INSERT INTO consulting_firms(id,legal_name,country,registration_number,identity_key,contact_email,contact_phone,specializations_json,experience_summary,website,verification_status,verification_note,verified_by,verified_at)
        VALUES(?,'MMC Demo Consulting Office','JO',?,?,?,'+962790000001','["civil","structural","quantity_surveying"]','Isolated fictional firm used only for the MMC ERP demonstration.','https://mmc-demo.invalid','verified','Synthetic demo fixture; not a legal verification.',?,unixepoch())`)
        .run(ids.consultantFirm, registration, identityKey, email, ids.consultant);
      db.prepare("INSERT INTO consulting_firm_members(id,firm_id,user_id,member_role,status) VALUES(?,?,?,'owner','active')")
        .run(uid('cfm_demo_'), ids.consultantFirm, ids.consultant);
      db.prepare("INSERT INTO consulting_firm_verification_events(id,firm_id,actor_user_id,action,note) VALUES(?,?,?,'verified','Synthetic demo fixture; not a legal verification.')")
        .run(uid('cfe_demo_'), ids.consultantFirm, ids.consultant);
    }
    // Seed one clearly fictional awarded engagement so design, contracts and finance
    // screens have a real relational record to operate on in the isolated demo DB.
    const requester = ensureDemoProcurementIdentity();
    const requesterEntityId = 'demo_requester_entity_' + ids.org.slice(-12);
    const requestId = 'demo_consulting_request_' + ids.org.slice(-12);
    const proposalId = 'demo_consulting_proposal_' + ids.org.slice(-12);
    const contractId = 'demo_consulting_contract_' + ids.org.slice(-12);
    const requesterRegistration = 'MMC-DEMO-BUYER-001';
    const requesterIdentity = 'JO:' + requesterRegistration;
    db.prepare(`INSERT OR IGNORE INTO consulting_requester_entities(id,legal_name,country,registration_number,identity_key,contact_email,contact_phone,verification_status,verification_note,verified_by,verified_at)
      VALUES(?,'MMC Demo Infrastructure Authority','JO',?,?,?,'+962790000002','verified','Synthetic demo fixture; not a legal verification.',?,unixepoch())`)
      .run(requesterEntityId,requesterRegistration,requesterIdentity,'procurement-presenter@mmc-demo.invalid',requester.id);
    db.prepare("INSERT OR IGNORE INTO consulting_requester_members(id,entity_id,user_id,member_role,status) VALUES(?,?,?,'owner','active')")
      .run(uid('crm_demo_'),requesterEntityId,requester.id);
    db.prepare(`INSERT OR IGNORE INTO consulting_service_requests(id,reference,requester_entity_id,created_by,title,discipline,country,location,description,scope_json,currency,budget_min,budget_max,status)
      VALUES(?,? ,?,?,'Design review for MMC demo administration building','civil','JO','Amman','Fictional demonstration request for coordinated structural drawings, design review and technical reporting.','["Structural drawings","Design calculations","Technical review report"]','JOD',8000,12000,'awarded')`)
      .run(requestId,'DEMO-CS-0001',requesterEntityId,requester.id);
    db.prepare(`INSERT OR IGNORE INTO consulting_proposals(id,request_id,firm_id,submitted_by,technical_summary,methodology,team_summary,financial_amount,currency,duration_days,status)
      VALUES(?,?,?,?,'Coordinated design review and engineering deliverables for the demonstration project.','Discipline review, interdisciplinary coordination and staged technical submission.','Civil lead, structural engineer and technical reviewer.',9500,'JOD',30,'selected')`)
      .run(proposalId,requestId,ids.consultantFirm,ids.consultant);
    db.prepare(`INSERT OR IGNORE INTO consulting_contracts(id,request_id,proposal_id,requester_entity_id,firm_id,contract_reference,agreed_amount,currency,start_date,end_date,status,created_by)
      VALUES(?,?,?,?,?,'DEMO-CON-0001',9500,'JOD','2026-12-01','2027-01-15','active',?)`)
      .run(contractId,requestId,proposalId,requesterEntityId,ids.consultantFirm,requester.id);
    db.prepare("INSERT OR IGNORE INTO consulting_contract_updates(id,contract_id,actor_user_id,update_type,progress_percent,note) VALUES(?,?,?,'progress',35,'Fictional demo progress: initial design coordination completed.')")
      .run('demo_contract_update_' + ids.org.slice(-12),contractId,ids.consultant);
    db.prepare(`INSERT OR IGNORE INTO consultant_design_deliverables(id,firm_id,contract_id,title,deliverable_type,description,revision,due_date,status,created_by)
      VALUES(?,?,?,'Structural design package','drawing','Fictional sample deliverable: coordinated structural drawings for review.','A','2027-01-05','in_progress',?)`)
      .run('demo_design_deliverable_' + ids.org.slice(-12),ids.consultantFirm,contractId,ids.consultant);
    db.prepare(`INSERT OR IGNORE INTO consultant_design_deliverables(id,firm_id,contract_id,title,deliverable_type,description,revision,due_date,status,created_by)
      VALUES(?,?,?,'Engineering design calculations','calculation','Fictional sample deliverable: calculation package awaiting technical review.','A','2027-01-08','submitted',?)`)
      .run('demo_design_calculation_' + ids.org.slice(-12),ids.consultantFirm,contractId,ids.consultant);
    const orderId = 'demo_consultant_order_' + ids.org.slice(-12);
    const invoiceId = 'demo_consultant_invoice_' + ids.org.slice(-12);
    const paymentId = 'demo_consultant_payment_' + ids.org.slice(-12);
    db.prepare("INSERT OR IGNORE INTO consultant_finance_orders(id,firm_id,contract_id,order_number,description,currency,amount,status,created_by,approved_by,approved_at) VALUES(?,?,?,'DEMO-SO-001','Initial design coordination service order','JOD',6500,'approved',?,?,unixepoch())")
      .run(orderId,ids.consultantFirm,contractId,ids.consultant,ids.consultant);
    db.prepare("INSERT OR IGNORE INTO consultant_finance_invoices(id,firm_id,contract_id,order_id,invoice_number,invoice_date,due_date,currency,amount,status,notes,review_note,created_by,reviewed_by,reviewed_at) VALUES(?,?,?,?,'DEMO-INV-001','2026-12-10','2027-01-10','JOD',3200,'partially_paid','Fictional sample progress invoice.','Synthetic demo invoice approval.',?,?,unixepoch())")
      .run(invoiceId,ids.consultantFirm,contractId,orderId,ids.consultant,ids.consultant);
    db.prepare("INSERT OR IGNORE INTO consultant_finance_payments(id,firm_id,invoice_id,payment_reference,payment_date,currency,amount,method,notes,created_by) VALUES(?,?,?,'DEMO-PAY-001','2026-12-18','JOD',1200,'other','Fictional sample payment record; not a real transaction.',?)")
      .run(paymentId,ids.consultantFirm,invoiceId,ids.consultant);
    db.prepare("INSERT OR IGNORE INTO consultant_hr_records(id,firm_id,user_id,employee_code,job_title,specialty,start_date,created_by) VALUES(?,?,?,'MMC-DEMO-001','Managing Consultant','Civil Engineering','2026-01-01',?)")
      .run('demo_hr_employee_' + ids.org.slice(-12),ids.consultantFirm,ids.consultant,ids.consultant);
    db.prepare("INSERT OR IGNORE INTO consultant_hr_leave_requests(id,firm_id,user_id,leave_type,start_date,end_date,reason,status,review_note,reviewed_by,reviewed_at) VALUES(?,?,?,'annual','2027-02-01','2027-02-03','Fictional sample annual leave request','pending',NULL,NULL,NULL)")
      .run('demo_hr_leave_' + ids.org.slice(-12),ids.consultantFirm,ids.consultant);
    const departments = ['projects','design','contracts','hr','finance','tenders'];
    for (const department of departments) {
      db.prepare("INSERT OR IGNORE INTO consultant_department_entitlements(firm_id,department_key,status) VALUES(?,?,'active')")
        .run(ids.consultantFirm, department);
      db.prepare(`INSERT OR IGNORE INTO consultant_department_members(id,firm_id,department_key,user_id,member_role,status,invited_by)
        VALUES(?,?,?,?,'department_admin','active',?)`)
        .run(uid('cdm_demo_'), ids.consultantFirm, department, ids.consultant, ids.consultant);
    }
    return db.prepare('SELECT * FROM users WHERE id=?').get(ids.consultant);
  })();
}

router.post('/switch-consultant', A.requireAuth, wrap(async (req, res) => {
  if (!config.DEMO_MODE) throw E.notFound('Not found');
  assertDemoIdentity(req);
  const identity = ensureDemoConsultantIdentity();
  A.setSessionCookie(res, A.signToken(identity));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, redirect: '/consulting/' });
}));

router.post('/switch-contractor', A.requireAuth, wrap(async (req, res) => {
  if (!config.DEMO_MODE) throw E.notFound('Not found');
  assertDemoIdentity(req);
  const ids = presenterDemoIds();
  const identity = A.loadUser(ids.presenter);
  if (!identity || String(identity.email).toLowerCase() !== ALLOWED_EMAIL || identity.role !== 'contractor') {
    throw E.conflict('The MMC demo presenter contractor identity is not available.');
  }
  A.setSessionCookie(res, A.signToken(identity));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, redirect: '/contractor-erp/workspace.html' });
}));

// This issuer is enabled only on explicitly isolated preview environments.
router.post('/ai-ticket', A.requireAuth, wrap(async (req, res) => {
  if (!config.DEMO_MODE || !config.DEMO_SSO_SECRET) throw E.notFound('Not found');
  assertDemoIdentity(req);
  const presenter = ticketIdentity(req);
  if (!presenter || String(presenter.email || '').toLowerCase() !== ALLOWED_EMAIL || presenter.role === 'admin') {
    throw E.forbidden('This account is not authorized for the demo presenter.');
  }
  const ticket = issueDemoTicket({
    user: presenter, audience: 'mmc-ai-staging', secret: config.DEMO_SSO_SECRET
  });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ticket, expiresIn: 90, destination: 'https://mmc-ai-staging.onrender.com/api/demo-sso/handoff' });
}));

router.get('/ai-handoff', A.requireAuth, wrap(async (req, res) => {
  if (!config.DEMO_MODE || !config.DEMO_SSO_SECRET) throw E.notFound('Not found');
  assertDemoIdentity(req);
  const presenter = ticketIdentity(req);
  if (!presenter || String(presenter.email || '').toLowerCase() !== ALLOWED_EMAIL || presenter.role === 'admin') {
    throw E.forbidden('This account is not authorized for the demo presenter.');
  }
  const ticket = issueDemoTicket({
    user: presenter, audience: 'mmc-ai-staging', secret: config.DEMO_SSO_SECRET
  });
  const target = 'https://mmc-ai-staging.onrender.com/api/demo-sso/handoff#ticket=' + encodeURIComponent(ticket);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
  res.type('html').send('<!doctype html><meta charset="utf-8"><title>Opening MMC AI…</title><p>Opening your secure MMC AI demo session…</p><script>location.replace(' + JSON.stringify(target) + ');</script>');
}));

router.get('/vendor-handoff', A.requireAuth, wrap(async (req, res) => {
  if (!config.DEMO_MODE || !config.DEMO_SSO_SECRET) throw E.notFound('Not found');
  assertDemoIdentity(req);
  const presenter = ticketIdentity(req);
  if (!presenter || String(presenter.email || '').toLowerCase() !== ALLOWED_EMAIL || presenter.role === 'admin') {
    throw E.forbidden('This account is not authorized for the demo presenter.');
  }
  const ticket = issueDemoTicket({ user: presenter, audience: 'mmc-vendor-registry-preview', secret: config.DEMO_SSO_SECRET });
  const target = 'https://mmc-vendor-registry-preview.onrender.com/api/demo-sso/handoff#ticket=' + encodeURIComponent(ticket);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
  res.type('html').send('<!doctype html><meta charset="utf-8"><title>Opening MMC Vendor Registry…</title><p>Opening your secure vendor registry demo…</p><script>location.replace(' + JSON.stringify(target) + ');</script>');
}));

module.exports = router;
