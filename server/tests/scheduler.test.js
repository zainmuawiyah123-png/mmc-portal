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
const config = require('../src/config');
const scheduler = require('../src/lib/scheduler');

test('Egypt World Bank sync is opt-in and excluded from global cycles by default', () => {
  const configSource = fs.readFileSync(path.join(__dirname, '../src/config.js'), 'utf8');
  const schedulerSource = fs.readFileSync(path.join(__dirname, '../src/lib/scheduler.js'), 'utf8');
  assert.ok(configSource.includes("EGYPT_WORLDBANK_SYNC_ENABLED: v('EGYPT_WORLDBANK_SYNC_ENABLED', 'false') === 'true'"));
  assert.ok(schedulerSource.includes("if(config.EGYPT_WORLDBANK_SYNC_ENABLED) await runSource('egypt-worldbank'"));
  assert.ok(schedulerSource.includes("EGYPT_WORLDBANK_SYNC_ENABLED is not configured"));
  assert.ok(schedulerSource.indexOf("if(config.EGYPT_WORLDBANK_SYNC_ENABLED)") > schedulerSource.indexOf("runSource('egypt-eoneps'"));
});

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
  assert.ok(source.includes('const general = await runOpportunitySyncJob()'));
  assert.ok(source.includes('const uk = await runUKOpportunitySyncJob()'));
  assert.ok(source.indexOf("runSource('modee'") < source.indexOf("runSource('amman'"));
  assert.ok(source.indexOf('const general = await runOpportunitySyncJob()') < source.indexOf('const uk = await runUKOpportunitySyncJob()'));
  assert.ok(source.includes("addJob('opportunity-sync',config.OPPORTUNITY_SYNC_CRON"));
  assert.ok(source.includes("runSource('modee',()=>require('./jordan-public-sources-sync').syncJordanPublicSources({includeKeys:['modee'],fetchDetails:true}))"));
  assert.ok(source.includes('onSourceResult:(sourceKey,sourceResult,sourceStarted)=>persistOpportunitySync(sourceKey,sourceStarted,sourceResult)'));
  assert.ok(source.includes('// Per-authority Jordan health is persisted incrementally by onSourceResult'));
  assert.ok(!source.includes("for (const [sourceKey, sourceResult] of Object.entries(results[name].sources))"));

  const jordanBatch = source.match(/runSource\('jordan-public',\(\)=>require\('\.\/jordan-public-sources-sync'\)\.syncJordanPublicSources\(\{\s*includeKeys:\[([^\]]+)\]/);
  assert.ok(jordanBatch, 'the scheduled Jordan public-source batch must be configured');
  for (const key of ['gtd','aseza','adc','mpwh','mutah','just','moh','mol','jrms','yu','hu','bau','mola','ideco','ssc','moehrd','moa','freetender_jo','jordan_bromine','unicef_jo','unhcr_jo']) {
    assert.ok(jordanBatch[1].includes("'"+key+"'"), 'missing scheduled Jordan source: '+key);
  }
  for (const archivedKey of ['gtd_results','gtd_referrals','gpd']) {
    assert.ok(!jordanBatch[1].includes("'"+archivedKey+"'"), 'archived-only source must not be scheduled as a live opportunity');
  }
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

test('backup-only schedule runs without subscription expiry or tender sync jobs', () => {
  config.SCHEDULER_ENABLED = false;
  config.BACKUP_SCHEDULER_ENABLED = true;
  config.OPPORTUNITY_SYNC_ENABLED = false;
  const started = scheduler.startScheduler();
  assert.equal(started.enabled, true);
  assert.equal(started.backupOnly, true);
  assert.deepEqual(started.jobs, ['db-backup']);
  assert.equal(scheduler.schedulerStatus().opportunitySyncEnabled, false);
  scheduler.stopScheduler();
  config.BACKUP_SCHEDULER_ENABLED = false;
  config.OPPORTUNITY_SYNC_ENABLED = true;
});

test('backup-only startup log does not claim subscription expiry is scheduled', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/lib/scheduler.js'), 'utf8');
  const backupLog = source.indexOf("console.log('[scheduler] ✓ النسخة الاحتياطية مجدولة:");
  const subscriptionLog = source.indexOf("console.log('[scheduler] ✓ انتهاء الاشتراكات مجدول:");
  assert.ok(backupLog >= 0);
  assert.ok(subscriptionLog > backupLog);
  const subscriptionGuard = source.slice(source.lastIndexOf('if (config.SCHEDULER_ENABLED)', subscriptionLog), subscriptionLog);
  assert.ok(subscriptionGuard.includes('if (config.SCHEDULER_ENABLED)'));
});

test('backup S3 destination is isolated from the portal file-storage driver', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/config.js'), 'utf8');
  const backupSource = fs.readFileSync(path.join(__dirname, '../scripts/backup.js'), 'utf8');
  assert.ok(source.includes("BACKUP_S3_ENABLED: v('BACKUP_S3_ENABLED', 'false') === 'true'"));
  assert.ok(source.includes("BACKUP_S3_BUCKET: v('BACKUP_S3_BUCKET', '')"));
  assert.ok(backupSource.includes('config.BACKUP_S3_ENABLED'));
  assert.ok(backupSource.includes('config.BACKUP_S3_BUCKET'));
  assert.ok(!backupSource.includes("require('../src/lib/storage/s3')"));
});
