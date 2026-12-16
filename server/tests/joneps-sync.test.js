'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchJonepsPage, parseJonepsRows, isVerifiedJonepsNoticeUrl, LIST_URL } = require('../src/lib/joneps-sync');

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

test('JONEPS records without an individual detail URL do not fall back to the list page', () => {
  const html = '<table><tr><td>2026005164-00</td><td><a href="#">Road works</a></td><td>Basaliya Municipality</td><td>Works</td><td>09/12/2026</td><td>17/12/2026</td></tr></table>';
  const [notice] = parseJonepsRows(html);
  assert.equal(notice.sourceUrl, null);
  assert.equal(LIST_URL, 'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do');
});

test('JONEPS accepts exact individual notice routes only when tender number and sequence match', () => {
  const detail = '/ep/invt/GoodsDetails.do?frameworkAgreementSeq=&intrlLocalTypeCd=EP0061&tendNo=2026005164&tendSeq=00&workType=';
  const html = '<table><tr><td>2026005164-00</td><td><a href="' + detail + '">Road works</a></td><td>Basaliya Municipality</td><td>Works</td><td>09/12/2026</td><td>17/12/2026</td></tr></table>';
  const [notice] = parseJonepsRows(html);
  assert.equal(notice.sourceUrl, new URL(detail, LIST_URL).href);
});

test('JONEPS rejects same-domain notice URLs with mismatched tender number or sequence', () => {
  const wrongNumber = '/ep/invt/GoodsDetails.do?tendNo=2026009999&tendSeq=00';
  const wrongSequence = '/ep/invt/GoodsDetails.do?tendNo=2026005164&tendSeq=01';
  const wrongPath = '/ep/invt/viewTenderInvitation.do?noticeId=2026005164-00';
  for (const detail of [wrongNumber, wrongSequence, wrongPath]) {
    const html = '<table><tr><td>2026005164-00</td><td><a href="' + detail + '">Road works</a></td><td>Basaliya Municipality</td><td>Works</td><td>09/12/2026</td><td>17/12/2026</td></tr></table>';
    const [notice] = parseJonepsRows(html);
    assert.equal(notice.sourceUrl, null);
  }
});

test('JONEPS stored notice URL must match exact external tender ID and supported detail route', () => {
 const good='https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?tendNo=2026005164&tendSeq=00';
 assert.equal(isVerifiedJonepsNoticeUrl('2026005164-00',good),true);
 assert.equal(isVerifiedJonepsNoticeUrl('2026005164-00','https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do'),false);
 assert.equal(isVerifiedJonepsNoticeUrl('2026005164-00','https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?tendNo=2026009999&tendSeq=00'),false);
 assert.equal(isVerifiedJonepsNoticeUrl('2026005164-00','https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?tendNo=2026005164&tendSeq=01'),false);
});
