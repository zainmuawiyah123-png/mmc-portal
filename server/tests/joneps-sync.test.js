'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchJonepsPage } = require('../src/lib/joneps-sync');

test('JONEPS retries the native fetch transport after a transient network failure', async () => {
  let calls = 0;
  const html = '<html><body>official JONEPS list</body></html>';
  const result = await fetchJonepsPage('https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do', {
    sleep: async () => {},
    fetchImpl: async (_url, options) => {
      calls += 1;
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'follow');
      if (calls === 1) throw Object.assign(new Error('connect timeout'), { code: 'ETIMEDOUT' });
      return { ok: true, status: 200, text: async () => html };
    }
  });
  assert.equal(result, html);
  assert.equal(calls, 2);
});

test('JONEPS does not retry permanent HTTP 403 responses', async () => {
  let calls = 0;
  await assert.rejects(
    fetchJonepsPage('https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do', {
      sleep: async () => {},
      fetchImpl: async () => {
        calls += 1;
        return { ok: false, status: 403, text: async () => '' };
      }
    }),
    /JONEPS returned HTTP 403/
  );
  assert.equal(calls, 1);
});
