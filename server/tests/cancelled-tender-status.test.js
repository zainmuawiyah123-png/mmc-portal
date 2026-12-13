'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const connectors = [
  '../src/lib/jordan-public-sources-sync.js',
  '../src/lib/apc-sync.js',
  '../src/lib/jprc-sync.js',
  '../src/lib/nepco-sync.js',
  '../src/lib/joneps-sync.js',
  '../src/lib/uk-public-procurement-sync.js',
  '../src/lib/ted-sync.js',
  '../src/lib/ungm-sync.js',
  '../src/lib/iraq-itp-sync.js',
  '../src/lib/bahrain-sync.js',
  '../src/lib/jpmc-curated-sync.js',
  '../src/lib/opportunity-sync.js',
  '../src/lib/austender-sync.js',
  '../src/lib/vendorpanel-australia-sync.js'
];

test('source refreshes never reopen a cancelled tender', () => {
  for (const relative of connectors) {
    const source = fs.readFileSync(path.join(__dirname, relative), 'utf8');
    assert.match(
      source,
      /status=CASE WHEN tender_opportunities\.status='cancelled' THEN 'cancelled' ELSE excluded\.status END/,
      relative + ' must preserve cancelled status during upsert'
    );
  }
});

test('tender opportunity schema uses only supported public status values', () => {
  const migration = fs.readFileSync(path.join(__dirname, '../src/migrate.js'), 'utf8');
  assert.match(migration, /CHECK\(status IN \('open','closed','cancelled','draft'\)\)/);
});
