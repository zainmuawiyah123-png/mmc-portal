'use strict';
/**
 * جدولة المهام داخل الخادم (node-cron).
 * تُفعّل بـ SCHEDULER_ENABLED=true.
 */
const cron = require('node-cron');
const path = require('path');
const config = require('../config');

let _jobs = [];
let _jobNames = [];
let _lastRun = null;

function record(entry) {
  _lastRun = entry;
  const status = entry.ok ? 'OK  ' : 'FAIL';
  const line = '[' + entry.at + '] ' + status + ' ' + entry.job + '  ' + (entry.ms || 0) + 'ms  ' + entry.message + '\n';
  try {
    const fs = require('fs');
    fs.mkdirSync(config.BACKUP_DIR, { recursive: true });
    fs.appendFileSync(path.join(config.BACKUP_DIR, 'scheduler.log'), line);
  } catch (_) {}
  console.log('[scheduler] ' + line.trim());
}

async function runBackupJob() {
  const started = Date.now();
  try {
    const { execFile } = require('child_process');
    const { promisify } = require('util');
    const run = promisify(execFile);
    const root = path.resolve(__dirname, '..', '..');
    const scriptPath = path.resolve(root, 'scripts', 'backup.js');
    const { stdout } = await run(process.execPath, [scriptPath], {
      cwd: root, timeout: 10 * 60 * 1000, env: process.env
    });
    const ms = Date.now() - started;
    const m = stdout.match(/portal-\d{8}-\d{6}\.db\.gz/);
    record({ at: new Date().toISOString(), job: 'backup', ok: true, ms,
      message: m ? m[0] : 'done' });
    return { ok: true, name: m ? m[0] : null, ms };
  } catch (err) {
    const ms = Date.now() - started;
    record({ at: new Date().toISOString(), job: 'backup', ok: false, ms,
      message: (err.message || String(err)).slice(0, 300) });
    return { ok: false, error: err.message, ms };
  }
}

/** ينقل الاشتراكات المنتهية إلى expired ويعيد المستخدم للباقة المجانية */
function runSubscriptionExpiryJob() {
  const started = Date.now();
  try {
    const { getDB } = require('../db');
    const db = getDB();
    const now = Math.floor(Date.now() / 1000);
    const expired = db.prepare(`SELECT id, user_id, plan_key FROM subscriptions
      WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at <= ?`).all(now);
    const tx = db.transaction(() => {
      for (const sub of expired) {
        db.prepare("UPDATE subscriptions SET status = 'expired' WHERE id = ? AND status = 'active'").run(sub.id);
        db.prepare(`UPDATE users SET plan_key = 'free', plan_started_at = ?
          WHERE id = ? AND plan_key = ?
          AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = users.id AND s.status = 'active')`)
          .run(now, sub.user_id, sub.plan_key);
      }
    });
    tx();
    const ms = Date.now() - started;
    record({ at: new Date().toISOString(), job: 'subscription-expiry', ok: true, ms,
      message: 'expired=' + expired.length });
    return { ok: true, expired: expired.length, ms };
  } catch (err) {
    const ms = Date.now() - started;
    record({ at: new Date().toISOString(), job: 'subscription-expiry', ok: false, ms,
      message: (err.message || String(err)).slice(0, 300) });
    return { ok: false, error: err.message, ms };
  }
}


function persistOpportunitySync(source, startedAt, result) {
  try {
    // Store completed attempts only. Older SQLite databases may still have a
    // CHECK constraint that rejects "running", and source-start callbacks do
    // not consistently provide a timestamp. A missing/in-progress row must
    // never hide the last completed result from the public health endpoint.
    if (result && result.running) return;
    const { getDB, uid } = require('../db');
    const db = getDB();
    const startedMs = Number.isFinite(Number(startedAt)) && Number(startedAt) > 0
      ? Number(startedAt) : Date.now();
    const finishedAt = Math.floor(Date.now() / 1000);
    const started = Math.floor(startedMs / 1000);
    const status = result && result.skipped ? 'skipped' : (result && result.ok ? 'success' : 'failed');
    const received = Number(result && result.received) || 0;
    const added = Number(result && result.added) || 0;
    const updated = Number(result && result.updated) || 0;
    const duration = Math.max(0, Date.now() - startedMs);
    const error = result && result.error ? String(result.error).slice(0, 500) : null;
    db.prepare(`INSERT INTO opportunity_sync_runs
      (id,source_key,started_at,finished_at,status,received,added,updated,duration_ms,error)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      uid('sync_'), source, started, finishedAt, status,
      received, added, updated, duration, error
    );
    db.prepare(`DELETE FROM opportunity_sync_runs WHERE source_key=? AND id NOT IN
      (SELECT id FROM opportunity_sync_runs WHERE source_key=?
       ORDER BY finished_at DESC, started_at DESC LIMIT 1000)`).run(source, source);
  } catch (err) {
    console.error('[scheduler] تعذر حفظ سجل مزامنة ' + source + ':', err.message);
  }
}

async function runOpportunitySyncJob() {
  const started=Date.now(), results={};
  // Publish non-runnable source states immediately; they must not look like never-configured cards.
  persistOpportunitySync('gtd',Date.now(),{ok:false,skipped:true,error:'Disabled pending live source verification'});
  if(!config.UNGM_ACCESS_TOKEN) persistOpportunitySync('ungm',Date.now(),{ok:false,skipped:true,error:'UNGM_ACCESS_TOKEN is not configured'});
  const runSource=async(name,fn,timeoutMs=45000)=>{
    const sourceStarted=Date.now();
    console.log('[scheduler] بدء المصدر '+name);
    persistOpportunitySync(name,sourceStarted,{ok:true,running:true});
    let timeout;
    let exceededDeadline=false;
    // Never abandon a connector promise after a timeout: several legacy
    // adapters cannot cancel their in-flight HTTP request, and may still write
    // to SQLite. Mark it late, but wait for it to settle before starting the
    // next source so writes from different authorities cannot overlap.
    const sourcePromise=Promise.resolve().then(fn);
    sourcePromise.catch(()=>{});
    try {
      const deadline=new Promise(resolve=>{
        timeout=setTimeout(()=>resolve({deadline:true}),timeoutMs);
      });
      const first=await Promise.race([
        sourcePromise.then(value=>({value}),error=>({error})),
        deadline
      ]);
      let settled=first;
      if(first.deadline){
        exceededDeadline=true;
        console.warn('[scheduler] تجاوز المصدر '+name+' المهلة '+timeoutMs+'ms؛ لن يبدأ المصدر التالي قبل انتهاء الطلب الحالي.');
        settled=await sourcePromise.then(value=>({value}),error=>({error}));
      }
      if(settled.error) throw settled.error;
      results[name]=exceededDeadline
        ? {...(settled.value||{}),ok:false,error:'اكتمل المصدر بعد المهلة المحددة ('+timeoutMs+'ms)؛ انتظر النظام انتهاءه لمنع تداخل الكتابة.'}
        : {ok:true,...(settled.value||{})};
    }
    catch(err) { console.error('[scheduler] stack '+name,err&&err.stack||err); results[name]={ok:false,error:(err.message||String(err)).slice(0,300)}; }
    finally { if(timeout)clearTimeout(timeout); }
    // Per-authority Jordan health is persisted incrementally by onSourceResult,
    // while this aggregate row remains useful for cycle-level diagnostics.
    persistOpportunitySync(name,sourceStarted,results[name]);
    console.log('[scheduler] انتهاء المصدر '+name+' '+(results[name].ok?'OK':'ERROR')+' '+JSON.stringify(results[name])+' '+(Date.now()-sourceStarted)+'ms');
  };
  // Critical MMC feeds run first and independently: a slow authority must never
  // prevent JONEPS or TED from receiving a fresh attempt and persisted result.
  await runSource('ted',()=>require('./ted-sync').syncTED({days:45,pages:5,rows:100}));
  const syncJordanSource=(key)=>require('./jordan-public-sources-sync').syncJordanPublicSources({
    includeKeys:[key],fetchDetails:true,
    onSourceStart:(sourceKey,sourceStarted)=>persistOpportunitySync(sourceKey,sourceStarted,{ok:true,running:true}),
    onSourceResult:(sourceKey,sourceResult,sourceStarted)=>persistOpportunitySync(sourceKey,sourceStarted,sourceResult)
  });
  await runSource('dgmarket_jo',()=>syncJordanSource('dgmarket_jo'));
  await runSource('jpmc',()=>syncJordanSource('jpmc'));
  // DGMarket Gulf feeds are isolated by country key and require matching notice metadata.
  await runSource('dgmarket_sa',()=>syncJordanSource('dgmarket_sa'));
  await runSource('dgmarket_ae',()=>syncJordanSource('dgmarket_ae'));
  await runSource('dgmarket_kw',()=>syncJordanSource('dgmarket_kw'));
  await runSource('dgmarket_bh',()=>syncJordanSource('dgmarket_bh'));
  await runSource('dgmarket_qa',()=>syncJordanSource('dgmarket_qa'));
  await runSource('dgmarket_om',()=>syncJordanSource('dgmarket_om'));
  // Continue with the remaining Jordan and international feeds after the DGMarket country feeds.
  await runSource('amman',()=>require('./jordan-public-sources-sync').syncGAM());
  await runSource('austender',()=>require('./austender-sync').syncAusTender());
  // VendorPanel is a separate Australian public marketplace feed; keep it alongside AusTender.
  await runSource('vendorpanel-australia',()=>require('./vendorpanel-australia-sync').syncVendorPanelAustralia());
  await runSource('apc',()=>require('./apc-sync').syncAPC());
  await runSource('jprc',()=>require('./jprc-sync').syncJPRC());
  await runSource('nepco',()=>require('./nepco-sync').syncNEPCO());
  // Run each Jordan public authority as its own scheduler job. The old aggregate
  // wrapper gave 17 sequential sources one 45-second outer deadline; slow sites
  // then marked the whole batch failed even when later authorities imported rows.
  // syncJordanSource persists each authority's own start/result and the scheduler
  // now gives every source an independent deadline and result row.
  for (const sourceKey of ['gtd','aseza','adc','mpwh','just','moh','mol','jrms','mola','ideco','ssc','moehrd','moa','freetender_jo','jordan_bromine','unicef_jo','unhcr_jo']) {
    await runSource(sourceKey,()=>syncJordanSource(sourceKey));
  }
  // Dedicated university parsers; keep a separate health row for each institution.
  for (const universityKey of ['aabu','mutah','bau','yu','hu']) {
    await runSource(universityKey,()=>require('./jordan-universities-sync').syncOne(universityKey));
  }
  // JONEPS has an upstream connection timeout on this collector. Run it only
  // after all Jordan authority and university feeds have had their opportunity.
  await runSource('joneps',()=>require('./joneps-sync').syncJONEPS({maxPages:5}),25000);
  // MoDEE can time out on Render's outbound route; keep it after the other Jordan feeds and universities.
  // MoDEE has a 60-second network deadline; keep it after the other Jordan sources and universities.
  await runSource('modee',()=>require('./jordan-public-sources-sync').syncJordanPublicSources({includeKeys:['modee'],fetchDetails:true}));
  // Optional ministry feeds are scheduled only after an operator explicitly enables a verified source.
  const extraSourceConnector=require('./extra-sources-sync');
  if(extraSourceConnector.loadSources().length) await runSource('extra-sources',()=>extraSourceConnector.syncExtraSources());
  if(config.IRAQ_ITP_SYNC_ENABLED) await runSource('iraq-itp',()=>require('./iraq-itp-sync').syncIraqITP());
  else { results['iraq-itp']={ok:false,skipped:true,error:'IRAQ_ITP_SYNC_ENABLED is not configured'}; persistOpportunitySync('iraq-itp',Date.now(),results['iraq-itp']); }
  // Egypt EONEPS is suspended: no recent, useful public opportunities have been verified.
  results['egypt-eoneps']={ok:false,skipped:true,error:'Suspended pending verified recent public listings'};
  persistOpportunitySync('egypt-eoneps',Date.now(),results['egypt-eoneps']);
  if(String(process.env.BAHRAIN_TENDER_BOARD_SYNC_ENABLED||'').toLowerCase()==='true') await runSource('bahrain-tender-board',()=>require('./bahrain-sync').syncBahrain());
  else { results['bahrain-tender-board']={ok:false,skipped:true,error:'BAHRAIN_TENDER_BOARD_SYNC_ENABLED is not configured'}; persistOpportunitySync('bahrain-tender-board',Date.now(),results['bahrain-tender-board']); }
  await runSource('worldbank',()=>require('./opportunity-sync').syncWorldBank({rows:100,offset:0,pages:5}));

  if(config.UNGM_ACCESS_TOKEN) await runSource('ungm',()=>require('./ungm-sync').syncUNGM({accessToken:config.UNGM_ACCESS_TOKEN,rows:100,pages:5}));
  else { results.ungm={ok:false,skipped:true,error:'UNGM_ACCESS_TOKEN is not configured'}; persistOpportunitySync('ungm',Date.now(),results.ungm); }
  const ms=Date.now()-started;
  const failed=Object.entries(results).filter(([,v])=>!v.ok&&!v.skipped).map(([k])=>k);
  const describeFailure=(value)=>{
    const nested=value&&value.sources&&typeof value.sources==='object'
      ? Object.entries(value.sources).filter(([,sourceResult])=>!sourceResult.ok)
          .map(([sourceKey,sourceResult])=>sourceKey+': '+(sourceResult.error||sourceResult.message||'failed'))
      : [];
    if(nested.length)return nested.join('; ');
    if(Array.isArray(value&&value.failed)&&value.failed.length)return value.failed.join(', ');
    return value&&(value.error||value.message)||'تعذر تحديد سبب الفشل؛ راجع سجل المصدر التفصيلي';
  };
  const summary=Object.entries(results).map(([k,v])=>k+': '+(v.ok?('+'+v.added+' / ~'+v.updated):v.skipped?'skipped':('ERROR '+describeFailure(v)))).join(' | ');
  record({at:new Date().toISOString(),job:'opportunity-sync',ok:failed.length===0,ms,message:summary});
  return {ok:failed.length===0,partial:failed.length>0,failed,results,ms};
}

async function runUKOpportunitySyncJob() {
  const started=Date.now(), results={};
  const runSource=async(name,fn)=>{
    const sourceStarted=Date.now();
    console.log('[scheduler] بدء مصدر بريطانيا '+name);
    try { results[name]={ok:true,...await fn()}; }
    catch(err) { results[name]={ok:false,error:(err.message||String(err)).slice(0,300)}; }
    persistOpportunitySync(name,sourceStarted,results[name]);
    console.log('[scheduler] نتيجة بريطانيا '+name+' '+(results[name].ok?'OK':'ERROR')+' '+JSON.stringify(results[name])+' '+(Date.now()-sourceStarted)+'ms');
  };
  await runSource('findatender',()=>require('./uk-public-procurement-sync').syncFindATender({days:45,maxPages:20}));
  await runSource('contractsfinder',()=>require('./uk-public-procurement-sync').syncContractsFinder({days:30,maxPages:5}));
  await runSource('pcs',()=>require('./uk-public-procurement-sync').syncPublicContractsScotland({months:2}));
  await runSource('sell2wales',()=>require('./uk-public-procurement-sync').syncSell2Wales({months:2}));
  const failed=Object.entries(results).filter(([,v])=>!v.ok).map(([k])=>k);
  const summary=Object.entries(results).map(([k,v])=>k+': '+(v.ok?('+'+v.added+' / ~'+v.updated):('ERROR '+v.error))).join(' | ');
  record({at:new Date().toISOString(),job:'uk-opportunity-sync',ok:failed.length===0,ms:Date.now()-started,message:summary});
  return {ok:failed.length===0,partial:failed.length>0,failed,results,ms:Date.now()-started};
}

// Run both tender-source groups as one serialized cycle. This prevents the UK and
// general feeds from competing for the same SQLite database at the same cron tick.
let opportunityCycleRunning = false;
async function runOpportunitySyncCycle() {
  if (opportunityCycleRunning) {
    console.log('[scheduler] تخطي دورة المزامنة: توجد دورة أخرى قيد التنفيذ.');
    return { ok: false, skipped: true, reason: 'already-running' };
  }
  opportunityCycleRunning = true;
  try {
    // Run general/Jordan sources first; MoDEE is prioritized within that job.
    // Slow UK retries must not delay the Jordan ministry document feed.
    const general = await runOpportunitySyncJob();
    const uk = await runUKOpportunitySyncJob();
    const failed = [...(general.failed || []), ...(uk.failed || []).map((x) => 'uk:' + x)];
    return { ok: failed.length === 0, partial: failed.length > 0, failed, general, uk };
  } finally {
    opportunityCycleRunning = false;
  }
}

function startScheduler() {
  if (!config.SCHEDULER_ENABLED && !config.OPPORTUNITY_SYNC_ENABLED) {
    console.log('[scheduler] معطّل (SCHEDULER_ENABLED=false)');
    return { enabled: false, opportunitySyncEnabled: false, jobs: [] };
  }
  if ((config.SCHEDULER_ENABLED && (!cron.validate(config.BACKUP_CRON) || !cron.validate(config.SUBSCRIPTION_EXPIRY_CRON))) ||
      (config.OPPORTUNITY_SYNC_ENABLED && !cron.validate(config.OPPORTUNITY_SYNC_CRON))) {
    console.error('[scheduler] تعبير cron غير صالح — لم تُجدول المهام');
    return { enabled: false, jobs: [], error: 'invalid cron' };
  }
  const jobs=[];
  const addJob=(name,expression,callback)=>{
    _jobs.push(cron.schedule(expression,callback,{timezone:config.BACKUP_TZ,name}));
    _jobNames.push(name);jobs.push(name);
  };
  if (config.SCHEDULER_ENABLED) {
    addJob('db-backup',config.BACKUP_CRON,()=>{
      console.log('[scheduler] بدء النسخة الاحتياطية المجدولة...');
      runBackupJob().catch((e)=>console.error('[scheduler] خطأ النسخ:',e.message));
    });
    addJob('subscription-expiry',config.SUBSCRIPTION_EXPIRY_CRON,()=>{
      console.log('[scheduler] فحص الاشتراكات المنتهية...');
      runSubscriptionExpiryJob();
    });
    if (require('./jofotara').enabled()) {
      addJob('jofotara-retry','*/15 * * * *',()=>{require('./jofotara').processPending().catch((e)=>console.error('[scheduler] الفوترة الوطنية:',e.message));});
      const miss=require('./jofotara').missingConfig();
      console.log('[scheduler] ✓ إرسال الفوترة الوطنية مفعّل'+(miss.length?' — إعدادات ناقصة: '+miss.join('، '):''));
    }
    if (require('./mailer').enabled()) {
      addJob('mail-outbox','*/10 * * * *',()=>{require('./mailer').flush().catch((e)=>console.error('[scheduler] البريد:',e.message));});
      console.log('[scheduler] ✓ إعادة إرسال البريد المعلّق كل 10 دقائق');
    }
  }
  if (config.OPPORTUNITY_SYNC_ENABLED) {
    addJob('opportunity-sync',config.OPPORTUNITY_SYNC_CRON,()=>{
      console.log('[scheduler] بدء دورة مزامنة العطاءات (مصادر الأردن أولاً ثم بريطانيا)...');
      runOpportunitySyncCycle().catch(e=>console.error('[scheduler] دورة مزامنة العطاءات:',e.message));
    });
    // تشغيل أولي واحد ومتسلسل بعد الإقلاع؛ يمنع تداخل مجموعتي المصادر.
    setTimeout(()=>{
      console.log('[scheduler] بدء دورة المزامنة الأولية بعد الإقلاع.');
      runOpportunitySyncCycle().catch(e=>console.error('[scheduler] دورة المزامنة الأولية:',e.message));
    },25000);
    console.log('[scheduler] ✓ دورة مزامنة العطاءات مجدولة: "'+config.OPPORTUNITY_SYNC_CRON+'" ('+config.BACKUP_TZ+')');
  }
  if (config.SCHEDULER_ENABLED) {
    console.log('[scheduler] ✓ النسخة الاحتياطية مجدولة: "' + config.BACKUP_CRON + '" (' + config.BACKUP_TZ + ')');
    console.log('[scheduler] ✓ انتهاء الاشتراكات مجدول: "' + config.SUBSCRIPTION_EXPIRY_CRON + '" (' + config.BACKUP_TZ + ')');
  }
  _jobNames = jobs;
  return { enabled: true, jobs, cron: config.BACKUP_CRON,
    subscriptionExpiryCron: config.SUBSCRIPTION_EXPIRY_CRON,
    opportunitySyncEnabled: config.OPPORTUNITY_SYNC_ENABLED,
    opportunitySyncCron: config.OPPORTUNITY_SYNC_CRON, tz: config.BACKUP_TZ };
}

function stopScheduler() {
  _jobs.forEach((j) => { try { j.stop(); } catch (_) {} });
  _jobs = [];
  _jobNames = [];
  console.log('[scheduler] أُوقفت كل المهام.');
}

function schedulerStatus() {
  return { enabled: config.SCHEDULER_ENABLED, cron: config.BACKUP_CRON,
    subscriptionExpiryCron: config.SUBSCRIPTION_EXPIRY_CRON, timezone: config.BACKUP_TZ,
    opportunitySyncEnabled: config.OPPORTUNITY_SYNC_ENABLED, jobs: _jobNames.slice(),
    active: _jobs.length > 0, running: _jobs.length, lastRun: _lastRun };
}

module.exports = { startScheduler, stopScheduler, schedulerStatus, runBackupJob, runSubscriptionExpiryJob, runOpportunitySyncJob, runUKOpportunitySyncJob, runOpportunitySyncCycle, persistOpportunitySync };
