'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchJonepsPage } = require('../src/lib/joneps-sync');

test('JONEPS retries IPv4 failure using dual-stack before succeeding', async () => {
  const families = [];
  let calls = 0;
  const html = '<html><body>official JONEPS list</body></html>';
  const result = await fetchJonepsPage('https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do', {
    sleep: async () => {},
    fetchHtml: async (_url, options) => {
      families.push(options.family);
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('connect timeout'), { code: 'ETIMEDOUT' });
      return { ok: true, status: 200, text: async () => html };
    }
  });
  assert.equal(result, html);
  assert.deepEqual(families, [4, null]);
});

test('JONEPS does not retry permanent HTTP 403 responses', async () => {
  let calls = 0;
  await assert.rejects(
    fetchJonepsPage('https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do', {
      sleep: async () => {},
      fetchHtml: async () => {
        calls += 1;
        return { ok: false, status: 403, text: async () => '' };
      }
    }),
    /JONEPS returned HTTP 403/
  );
  assert.equal(calls, 1);
});
