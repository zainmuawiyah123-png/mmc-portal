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
  assert.ok(source.includes('const general = await runOpportunitySyncJob()'));
  assert.ok(source.includes('const uk = await runUKOpportunitySyncJob()'));
  assert.ok(source.indexOf("runSource('modee'") < source.indexOf("runSource('gam'"));
  assert.ok(source.indexOf('const general = await runOpportunitySyncJob()') < source.indexOf('const uk = await runUKOpportunitySyncJob()'));
  assert.ok(source.includes("addJob('opportunity-sync',config.OPPORTUNITY_SYNC_CRON"));
  assert.ok(source.includes("runSource('modee',()=>require('./jordan-public-sources-sync').syncJordanPublicSources({includeKeys:['modee'],fetchDetails:true}))"));
  assert.ok(source.includes("runSource('bahrain-tender-board',()=>require('./bahrain-sync').syncBahrain())"));
  const sourceRoute = fs.readFileSync(path.join(__dirname, '../src/routes/opportunities.js'), 'utf8');
  for (const key of ['gtd','aseza','adc','mpwh','mola','jrms','ideco','ssc','moehrd','moa','freetender_jo']) assert.ok(sourceRoute.includes("'"+key+"'"), 'connected source missing from contractor market: '+key);
  assert.ok(source.includes("includeKeys:['gtd','aseza','adc','mpwh','mola','jrms','ideco','ssc','moehrd','moa','freetender_jo','jepco','sepco','jppmc','jordan_bromine','memr','mwi','emrc']"));
  const opportunitiesSource = fs.readFileSync(path.join(__dirname, '../src/routes/opportunities.js'), 'utf8');
  assert.ok(opportunitiesSource.includes("'bahrain-tender-board'"));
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
