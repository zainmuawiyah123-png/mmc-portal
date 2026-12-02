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
  assert.ok(source.includes('const uk = await runUKOpportunitySyncJob()'));
  assert.ok(source.includes('const general = await runOpportunitySyncJob()'));
  assert.ok(source.includes("addJob('opportunity-sync',config.OPPORTUNITY_SYNC_CRON"));
  assert.equal((source.match(/addJob\('opportunity-sync',/g) || []).length, 1);
});

test('UK feed result classification distinguishes complete, partial and total failure', () => {
  const { classifyUKFeedResult } = scheduler;
  assert.deepEqual(classifyUKFeedResult({received:12,normalized:10,added:10,updated:0,errors:[]}), {ok:true,partial:false});
  assert.deepEqual(classifyUKFeedResult({received:8,normalized:7,added:7,updated:0,partial:true,errors:[{dateFrom:'12-2026',noticeType:2,error:'TLS failed'}]}), {
    ok:false,partial:true,error:'12-2026/2: TLS failed'
  });
  assert.deepEqual(classifyUKFeedResult({received:0,normalized:0,added:0,updated:0,partial:true,errors:[{dateFrom:'12-2026',noticeType:51,error:'HTTP 500'}]}), {
    ok:false,partial:false,error:'12-2026/51: HTTP 500'
  });
});
