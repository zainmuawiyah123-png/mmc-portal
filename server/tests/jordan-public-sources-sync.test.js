'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {syncJordanPublicSources, SOURCES} = require('../src/lib/jordan-public-sources-sync');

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
    const selectedKeys = ['jepco','jordan_bromine'];
    const result = await syncJordanPublicSources({includeKeys:selectedKeys});
    for (const key of selectedKeys) {
      const source = SOURCES.find((entry) => entry.key === key);
      assert.ok(attempted.includes(source.url), 'listing request attempted for ' + key);
      assert.equal(result.sources[key].ok, false);
    }
    assert.ok(attempted.length >= selectedKeys.length, 'listing and optional detail requests may both occur');
    assert.equal(result.ok, false);
    assert.equal(result.partial, true);
    assert.equal(result.failed, 2);
    assert.equal(result.succeeded, 0);
  } finally {
    global.fetch = originalFetch;
  }
});
