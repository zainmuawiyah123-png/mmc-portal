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

test('partial country-feed failures are not recorded as group success', () => {
  const normalized = scheduler.normalizeOpportunitySourceResult({
    sources: { jepco: { ok: true, added: 2 }, sepco: { ok: false, error: 'HTTP 503' } },
    failed: 1
  });
  assert.equal(normalized.ok, false);
  assert.deepEqual(normalized.failedSources, ['sepco']);
  assert.match(normalized.error, /sepco/);
});

test('curated snapshots are skipped rather than reported as live source success', () => {
  const normalized = scheduler.normalizeOpportunitySourceResult({
    ok: true, added: 0, updated: 1, snapshotOnly: true, verifiedAt: '2026-11-07'
  });
  assert.equal(normalized.ok, false);
  assert.equal(normalized.skipped, true);
  assert.match(normalized.error, /not a live source refresh/);
});

test('fully successful live source remains successful', () => {
  const normalized = scheduler.normalizeOpportunitySourceResult({
    ok: true, added: 3, updated: 4, received: 7
  });
  assert.equal(normalized.ok, true);
});
