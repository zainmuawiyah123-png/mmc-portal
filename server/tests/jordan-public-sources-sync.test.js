'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {syncJordanPublicSources} = require('../src/lib/jordan-public-sources-sync');

test('Jordan public source group reports partial failures instead of false success', async () => {
  const originalFetch = global.fetch;
  const attempted = [];
  global.fetch = async (url) => {
    attempted.push(String(url));
    throw Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('Connect Timeout Error'), {code:'UND_ERR_CONNECT_TIMEOUT'})
    });
  };
  try {
    const result = await syncJordanPublicSources({includeKeys:['jepco','jordan_bromine']});
    assert.equal(attempted.length, 2);
    assert.equal(result.ok, false);
    assert.equal(result.partial, true);
    assert.equal(result.failed, 2);
    assert.equal(result.succeeded, 0);
    assert.equal(result.sources.jepco.ok, false);
    assert.equal(result.sources.jordan_bromine.ok, false);
  } finally {
    global.fetch = originalFetch;
  }
});
