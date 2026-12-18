'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-scheduler-'));
process.env.NODE_ENV = 'test';
process.env.BACKUP_DIR = path.join(TMP, 'backups');
process.env.SCHEDULER_ENABLED = 'false';
process.env.OPPORTUNITY_SYNC_ENABLED = 'true';
process.env.OPPORTUNITY_SYNC_CRON = '15 */6 * * *';
const scheduler = require('../src/lib/scheduler');

test('opportunity source sync can run without enabling backup or subscription schedules', () => {
  const started = scheduler.startScheduler();
  assert.equal(started.enabled, true);
  assert.deepEqual(started.jobs, ['opportunity-sync']);
  const active = scheduler.schedulerStatus();
  assert.equal(active.enabled, false);
  assert.equal(active.opportunitySyncEnabled, true);
  assert.equal(active.active, true);
  assert.deepEqual(active.jobs, ['opportunity-sync']);
  assert.equal(scheduler.schedulerStatus().opportunitySyncEnabled, true);
  scheduler.stopScheduler();
  assert.equal(scheduler.schedulerStatus().active, false);
});

test('UK and general tender feeds run in one serialized cycle', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/lib/scheduler.js'), 'utf8');
  assert.ok(source.includes('let opportunityCycleRunning = false'));
  assert.ok(source.includes('finishedAt=result.running?started:Math.floor(Date.now()/1000)'), 'running sync rows must use a non-null finished_at placeholder until completion');
  const migration = fs.readFileSync(path.join(__dirname, '../src/migrate.js'), 'utf8');
  assert.ok(migration.includes("CHECK(status IN ('running','success','failed','skipped'))"), 'sync history schema must permit running status');
  assert.ok(migration.includes('ALTER TABLE opportunity_sync_runs RENAME TO opportunity_sync_runs_legacy'), 'existing databases must be rebuilt to widen the status constraint');
  assert.ok(source.includes('const general = await runOpportunitySyncJob()'));
  assert.ok(source.includes('const uk = await runUKOpportunitySyncJob()'));
  assert.ok(source.indexOf("runSource('amman'") < source.indexOf("runSource('modee'"), 'slow MoDEE must not delay the remaining Jordan feeds');
  assert.ok(source.indexOf('const general = await runOpportunitySyncJob()') < source.indexOf('const uk = await runUKOpportunitySyncJob()'));
  assert.ok(source.includes("addJob('opportunity-sync',config.OPPORTUNITY_SYNC_CRON"));
  assert.ok(source.includes("runSource('modee',()=>require('./jordan-public-sources-sync').syncJordanPublicSources({includeKeys:['modee'],fetchDetails:true}))"));
  assert.ok(source.includes('onSourceResult:(sourceKey,sourceResult,sourceStarted)=>persistOpportunitySync(sourceKey,sourceStarted,sourceResult)'));
  assert.ok(source.includes('// Per-authority Jordan health is persisted incrementally by onSourceResult'));
  assert.ok(!source.includes("for (const [sourceKey, sourceResult] of Object.entries(results[name].sources))"));

  const jordanKeys=['gtd','aseza','adc','mpwh','just','moh','mol','jrms','mola','ideco','ssc','moehrd','moa','freetender_jo','jordan_bromine','unicef_jo','unhcr_jo'];
  assert.ok(source.includes("for (const sourceKey of ['"+jordanKeys.join("','")+"'])"), 'all live Jordan public authorities must remain scheduled independently');
  assert.ok(source.includes('await runSource(sourceKey,()=>syncJordanSource(sourceKey))'), 'each Jordan authority must receive an independent scheduler deadline');
  assert.ok(!source.includes("runSource('jordan-public'"), 'Jordan authorities must not share one aggregate timeout');
  for (const archivedKey of ['gtd_results','gtd_referrals','gpd']) {
    assert.ok(!jordanKeys.includes(archivedKey), 'archived-only source must not be scheduled as a live opportunity');
  }
  assert.ok(source.includes("for (const universityKey of ['aabu','mutah','bau','yu','hu'])"), 'all five universities must run through the dedicated parser');
  assert.ok(source.includes("runSource(universityKey,()=>require('./jordan-universities-sync').syncOne(universityKey))"));
  assert.ok(source.indexOf("runSource('modee'") > source.indexOf("runSource(universityKey"), 'MoDEE must run after the five Jordan universities');
  assert.ok(source.indexOf("runSource('joneps'") > source.indexOf("runSource(universityKey"), 'JONEPS must not block Jordan public feeds or universities');
  assert.ok(source.includes("syncJONEPS({maxPages:5})"), 'scheduled JONEPS pagination must be bounded');
  const syncSource = fs.readFileSync(path.join(__dirname, '../src/lib/jordan-public-sources-sync.js'), 'utf8');
  const transportSource = fs.readFileSync(path.join(__dirname, '../src/lib/ipv4-fetch.js'), 'utf8');
  assert.ok(syncSource.includes('async function fetchHtmlModee(url)'));
  assert.ok(syncSource.includes('for(const family of [4,null])'));
  assert.ok(syncSource.includes("source.key==='modee'?fetchHtmlModee:fetchHtml"));
  assert.ok(transportSource.includes('options.family === null ? undefined : (options.family || 4)'));
  assert.equal((source.match(/addJob\('opportunity-sync',/g) || []).length, 1);
});


test('startup does not launch a duplicate tender sync when the scheduler owns the initial cycle', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
  assert.ok(source.includes('if (!config.OPPORTUNITY_SYNC_ENABLED)'));
  assert.ok(source.includes('const general = await scheduler.runOpportunitySyncJob()'));
});


test('Jordan authority sync health is persisted immediately after each source finishes', () => {
  const schedulerSource = fs.readFileSync(path.join(__dirname, '../src/lib/scheduler.js'), 'utf8');
  const connectorSource = fs.readFileSync(path.join(__dirname, '../src/lib/jordan-public-sources-sync.js'), 'utf8');
  assert.ok(connectorSource.includes("if(typeof options.onSourceResult==='function')"));
  assert.ok(connectorSource.includes('options.onSourceResult(source.key,sourceResult,sourceStarted)'));
  assert.ok(schedulerSource.includes('onSourceResult:(sourceKey,sourceResult,sourceStarted)=>persistOpportunitySync(sourceKey,sourceStarted,sourceResult)'));
  assert.ok(schedulerSource.includes('// Per-authority Jordan health is persisted incrementally by onSourceResult'));
  assert.ok(!schedulerSource.includes('for (const [sourceKey, sourceResult] of Object.entries(results[name].sources))'));
});
