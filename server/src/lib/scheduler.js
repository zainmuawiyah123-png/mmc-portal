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
    const { getDB, uid } = require('../db');
    const db=getDB(), finishedAt=Math.floor(Date.now()/1000);
    db.prepare(`INSERT INTO opportunity_sync_runs
      (id,source_key,started_at,finished_at,status,received,added,updated,duration_ms,error)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      uid('sync_'), source, Math.floor(startedAt/1000), finishedAt,
      result.skipped?'skipped':result.ok?'success':'failed',
      Number(result.received)||0, Number(result.added)||0, Number(result.updated)||0,
      Math.max(0,Date.now()-startedAt), result.error?String(result.error).slice(0,500):null
    );
    db.prepare(`DELETE FROM opportunity_sync_runs WHERE source_key=? AND id NOT IN (SELECT id FROM opportunity_sync_runs WHERE source_key=? ORDER BY finished_at DESC LIMIT 1000)`).run(source,source);
  } catch(err) {
    console.error('[scheduler] تعذر حفظ سجل مزامنة '+source+':',err.message);
  }
}

async function runOpportunitySyncJob() {
  const started=Date.now(), results={};
  const runSource=async(name,fn)=>{
    const sourceStarted=Date.now();
    console.log('[scheduler] بدء المصدر '+name);
    try {
      const result=await fn();
      results[name]={...result,ok:result.partial!==true};
      if(result.partial) results[name].error=(result.errors||[]).map(x=>x.dateFrom+'/'+x.noticeType+': '+x.error).join(' | ').slice(0,300);
    }
    catch(err) { results[name]={ok:false,error:(err.message||String(err)).slice(0,300)}; }
    persistOpportunitySync(name,sourceStarted,results[name]);
    console.log('[scheduler] انتهاء المصدر '+name+' '+(results[name].ok?'OK':'ERROR')+' '+JSON.stringify(results[name])+' '+(Date.now()-sourceStarted)+'ms');
  };
  await runSource('gam',()=>require('./jordan-public-sources-sync').syncGAM());
  await runSource('austender',()=>require('./austender-sync').syncAusTender());
  // VendorPanel is a separate Australian public marketplace feed; keep it alongside AusTender.
  await runSource('vendorpanel-australia',()=>require('./vendorpanel-australia-sync').syncVendorPanelAustralia());
  await runSource('joneps',()=>require('./joneps-sync').syncJONEPS());
  await runSource('apc',()=>require('./apc-sync').syncAPC());
  await runSource('jprc',()=>require('./jprc-sync').syncJPRC());
  await runSource('nepco',()=>require('./nepco-sync').syncNEPCO());
  await runSource('jpmc',()=>require('./jpmc-curated-sync').syncJPMCCurated());
  await runSource('worldbank',()=>require('./opportunity-sync').syncWorldBank({rows:100,offset:0,pages:5}));
  await runSource('ted',()=>require('./ted-sync').syncTED({days:45,pages:5,rows:100}));
  if(config.UNGM_ACCESS_TOKEN) await runSource('ungm',()=>require('./ungm-sync').syncUNGM({accessToken:config.UNGM_ACCESS_TOKEN,rows:100,pages:5}));
  else { results.ungm={ok:false,skipped:true,error:'UNGM_ACCESS_TOKEN is not configured'}; persistOpportunitySync('ungm',Date.now(),results.ungm); }
  const ms=Date.now()-started;
  const failed=Object.entries(results).filter(([,v])=>!v.ok&&!v.skipped).map(([k])=>k);
  const summary=Object.entries(results).map(([k,v])=>k+': '+(v.ok?('+'+v.added+' / ~'+v.updated):v.skipped?'skipped':('ERROR '+v.error))).join(' | ');
  record({at:new Date().toISOString(),job:'opportunity-sync',ok:failed.length===0,ms,message:summary});
  return {ok:failed.length===0,partial:failed.length>0,failed,results,ms};
}

function classifyUKFeedResult(result={}) {
  const errors=Array.isArray(result.errors)?result.errors:[];
  const hasErrors=result.partial===true || errors.length>0;
  const emptyUnexpected=result.empty===true;
  const hasData=Number(result.received)>0 || Number(result.normalized)>0 ||
    Number(result.added)>0 || Number(result.updated)>0 || Number(result.queriesSucceeded)>0;
  const error=errors.map(x=>[x.dateFrom,x.noticeType].filter(Boolean).join('/')+': '+(x.error||'query failed'))
    .join(' | ').slice(0,300) || (hasErrors?'One or more UK feed queries failed':result.error);
  const finalError=error || (emptyUnexpected?'Feed returned zero notices for the requested window':null);
  return {ok:!hasErrors&&!emptyUnexpected,partial:(hasErrors||emptyUnexpected)&&hasData,...(finalError?{error:finalError}: {})};
}

async function runUKOpportunitySyncJob() {
  const started=Date.now(), results={};
  const runSource=async(name,fn)=>{
    const sourceStarted=Date.now();
    console.log('[scheduler] بدء مصدر بريطانيا '+name);
    try {
      const output=await fn();
      results[name]={...output,...classifyUKFeedResult(output)};
    }
    catch(err) { results[name]={ok:false,partial:false,error:(err.message||String(err)).slice(0,300)}; }
    persistOpportunitySync(name,sourceStarted,results[name]);
    const label=results[name].partial?'PARTIAL':results[name].ok?'OK':'ERROR';
    console.log('[scheduler] نتيجة بريطانيا '+name+' '+label+' '+JSON.stringify(results[name])+' '+(Date.now()-sourceStarted)+'ms');
  };
  await runSource('findatender',()=>require('./uk-public-procurement-sync').syncFindATender({days:45,maxPages:20}));
  await runSource('contractsfinder',()=>require('./uk-public-procurement-sync').syncContractsFinder({days:30,maxPages:5}));
  // PCS is intentionally deferred until its upstream TLS certificate chain is fixed.
  results.pcs={ok:false,skipped:true,error:'Deferred by decision: upstream PCS TLS certificate validation failure'};
  persistOpportunitySync('pcs',Date.now(),results.pcs);
  console.log('[scheduler] تأجيل PCS حتى إصلاح شهادة TLS لدى المصدر الرسمي');
  await runSource('sell2wales',()=>require('./uk-public-procurement-sync').syncSell2Wales({months:2}));
  const failed=Object.entries(results).filter(([,v])=>!v.ok).map(([k])=>k);
  const partial=Object.values(results).some(v=>v.partial);
  const summary=Object.entries(results).map(([k,v])=>k+': '+(v.partial?('PARTIAL +'+(v.added||0)+' / ~'+(v.updated||0)+' ('+(v.errors||[]).length+' queries failed)'):v.ok?('+'+(v.added||0)+' / ~'+(v.updated||0)):('ERROR '+v.error))).join(' | ');
  record({at:new Date().toISOString(),job:'uk-opportunity-sync',ok:failed.length===0,ms:Date.now()-started,message:summary});
  return {ok:failed.length===0,partial:partial,failed,results,ms:Date.now()-started};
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
    const uk = await runUKOpportunitySyncJob();
    const general = await runOpportunitySyncJob();
    const failed = [...(uk.failed || []).map((x) => 'uk:' + x), ...(general.failed || [])];
    return { ok: failed.length === 0, partial: failed.length > 0, failed, uk, general };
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
      console.log('[scheduler] بدء دورة مزامنة العطاءات (بريطانيا ثم بقية المصادر)...');
      runOpportunitySyncCycle().catch(e=>console.error('[scheduler] دورة مزامنة العطاءات:',e.message));
    });
    // تشغيل أولي واحد ومتسلسل بعد الإقلاع؛ يمنع تداخل مجموعتي المصادر.
    setTimeout(()=>runOpportunitySyncCycle().catch(e=>console.error('[scheduler] دورة المزامنة الأولية:',e.message)),25000).unref();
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

module.exports = { startScheduler, stopScheduler, schedulerStatus, runBackupJob, runSubscriptionExpiryJob, runOpportunitySyncJob, runUKOpportunitySyncJob, runOpportunitySyncCycle, persistOpportunitySync, classifyUKFeedResult };
