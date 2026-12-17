'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchJonepsPage, fetchJonepsPageWithHostFallback, parseJonepsRows, isVerifiedJonepsNoticeUrl, getVerifiedJonepsNoticeUrl, extractPageUrls, LIST_URL } = require('../src/lib/joneps-sync');

test('JONEPS retries the official apex hostname when the www hostname times out', async () => {
  const attempted = [];
  const html = '<html><body>official JONEPS list</body></html>';
  const result = await fetchJonepsPageWithHostFallback(LIST_URL, {
    fetchPage: async url => {
      attempted.push(url);
      if (attempted.length === 1) throw Object.assign(new Error('connect timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' });
      assert.equal(url, 'https://joneps.gov.jo/ep/invt/selectListTendInvitAL.do');
      return html;
    }
  });
  assert.equal(result, html);
  assert.equal(attempted.length, 2);
});

test('JONEPS pagination accepts official apex-host page links', () => {
  const html = '<a href="https://joneps.gov.jo/ep/invt/selectListTendInvitAL.do?page=2">2</a>';
  assert.deepEqual(extractPageUrls(html, 10), [
    LIST_URL,
    'https://joneps.gov.jo/ep/invt/selectListTendInvitAL.do?page=2'
  ]);
});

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


test('JONEPS production transport falls back from IPv4 to automatic DNS', async () => {
  const calls = [];
  const html = '<html><body>official JONEPS list</body></html>';
  const result = await fetchJonepsPage(LIST_URL, {
    sleep: async () => {},
    fetchIPv4: async (_url, options) => {
      calls.push(options.family);
      if (calls.length === 1) throw Object.assign(new Error('IPv4 connect timeout'), { code: 'ETIMEDOUT' });
      return { ok: true, status: 200, text: async () => html };
    }
  });
  assert.equal(result, html);
  assert.deepEqual(calls, [4, null]);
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
  const html = '<table><tr><td>2026999999-00</td><td><a href="#">Road works</a></td><td>Basaliya Municipality</td><td>Works</td><td>09/12/2026</td><td>17/12/2026</td></tr></table>';
  const [notice] = parseJonepsRows(html);
  assert.equal(notice.sourceUrl, null);
  assert.equal(LIST_URL, 'https://www.joneps.gov.jo/ep/invt/selectListTendInvitAL.do');
});

test('JONEPS records preserve a real external individual notice URL', () => {
  const detail = '/ep/invt/GoodsDetails.do?frameworkAgreementSeq=&intrlLocalTypeCd=EP0061&invtYn=Y&searchConditions=undefined&tendCategCd=EP1312&tendMthodCd=EP0021&tendNo=2026999998&tendSeq=00&workType=';
  const html = '<table><tr><td>2026999998-00</td><td><a href="' + detail + '">Road works</a></td><td>Basaliya Municipality</td><td>Works</td><td>09/12/2026</td><td>17/12/2026</td></tr></table>';
  const [notice] = parseJonepsRows(html);
  assert.equal(notice.sourceUrl, new URL(detail, LIST_URL).href);
});


test('JONEPS detail URLs must match the exact notice number and sequence', () => {
  const matching = 'https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?tendNo=2026005164&tendSeq=00';
  const mismatched = 'https://www.joneps.gov.jo/ep/invt/GoodsDetails.do?tendNo=2026005164&tendSeq=01';
  assert.equal(isVerifiedJonepsNoticeUrl('2026005164-00', matching), true);
  assert.equal(isVerifiedJonepsNoticeUrl('2026005164-00', mismatched), false);
  assert.equal(isVerifiedJonepsNoticeUrl('2026005164-00', 'https://evil.example/ep/invt/GoodsDetails.do?tendNo=2026005164&tendSeq=00'), false);
});

test('JONEPS parser rejects a detail link whose notice ID differs from its row', () => {
  const html = '<table><tr><td>2026999997-00</td><td><a href="/ep/invt/viewTenderInvitation.do?noticeId=2026999997-01">Road works</a></td><td>Basaliya Municipality</td><td>Works</td><td>09/12/2026</td><td>17/12/2026</td></tr></table>';
  const [notice] = parseJonepsRows(html);
  assert.equal(notice.sourceUrl, null);
});

test('JONEPS accepts the current public individual detail endpoint and matches the exact tender ID', () => {
  const detail = 'https://www.joneps.gov.jo/ep/supp/selectDetailTendInvitCommon.do?menuId=EP03000000&noneMn=Y&peTypeCd=UM0301&screenType=DETAIL_ALL_USERSS&tendCategCd=EP1311&tendNo=2026001860&tendSeq=02&tendTypeCd1=EP0011';
  assert.equal(isVerifiedJonepsNoticeUrl('2026001860-02', detail), true);
  assert.equal(isVerifiedJonepsNoticeUrl('2026001860-01', detail), false);
  assert.equal(isVerifiedJonepsNoticeUrl('2026001860-02', detail.replace('www.joneps.gov.jo','evil.example')), false);
});

test('JONEPS parser preserves the current individual detail link from the tender row', () => {
  const detail = '/ep/supp/selectDetailTendInvitCommon.do?menuId=EP03000000&noneMn=Y&peTypeCd=UM0301&screenType=DETAIL_ALL_USERSS&tendCategCd=EP1311&tendNo=2026001860&tendSeq=02&tendTypeCd1=EP0011';
  const html = '<table><tr><td>2026001860-02</td><td><a href="' + detail + '">Tender title</a></td><td>Authority</td><td>Works</td><td>09/12/2026</td><td>30/12/2026</td></tr></table>';
  const [notice] = parseJonepsRows(html);
  assert.equal(notice.sourceUrl, new URL(detail, LIST_URL).href);
});

test('JONEPS parser finds the individual notice link outside the title cell', () => {
  const detail = '/ep/supp/selectDetailTendInvitCommon.do?menuId=EP03000000&noneMn=Y&peTypeCd=UM0301&screenType=DETAIL_ALL_USERSS&tendCategCd=EP1311&tendNo=2026001861&tendSeq=01&tendTypeCd1=EP0011';
  const html = '<table><tr><td>2026001861-01</td><td>Road works</td><td>Authority</td><td><a href="' + detail + '">تفاصيل</a></td><td>09/12/2026</td><td>30/12/2026</td></tr></table>';
  const [notice] = parseJonepsRows(html);
  assert.equal(notice.sourceUrl, new URL(detail, LIST_URL).href);
});


test('JONEPS accepts the official de-invt individual detail endpoint with an exact tender and sequence match', () => {
  const detail = 'https://www.joneps.gov.jo/ep/de-invt/selectDetailTendInvit.do?tendNo=2026002350&tendSeq=00&workType=&tendMthodCd=EP0024&tendTypeCd1=EP0012&peTypeCd=UM0305&tendCategCd=EP1311&screenType=&invtYn=Y&searchConditions=_csrf%3Dfixture&isPQEOI=null&currentPageNo=1&frameworkAgreementSeq=';
  assert.equal(isVerifiedJonepsNoticeUrl('2026002350-00', detail), true);
  assert.equal(isVerifiedJonepsNoticeUrl('2026002350-01', detail), false);
  assert.equal(isVerifiedJonepsNoticeUrl('2026002350-00', detail.replace('www.joneps.gov.jo', 'evil.example')), false);
});

test('JONEPS parser extracts the official de-invt detail link from the tender row', () => {
  const detail = '/ep/de-invt/selectDetailTendInvit.do?tendNo=2026002350&tendSeq=00&workType=&tendMthodCd=EP0024&tendTypeCd1=EP0012&peTypeCd=UM0305&tendCategCd=EP1311&screenType=&invtYn=Y&searchConditions=_csrf%3Dfixture&isPQEOI=null&currentPageNo=1&frameworkAgreementSeq=';
  const html = '<table><tr><td>2026002350-00</td><td><a href="' + detail + '">Tender title</a></td><td>Authority</td><td>Works</td><td>09/12/2026</td><td>30/12/2026</td></tr></table>';
  const [notice] = parseJonepsRows(html);
  assert.equal(notice.sourceUrl, new URL(detail, LIST_URL).href);
});

test('JONEPS parser decodes HTML-escaped ampersands in official detail URLs', () => {
  const detail = '/ep/de-invt/selectDetailTendInvit.do?tendNo=2026002351&amp;tendSeq=00&amp;workType=&amp;tendMthodCd=EP0024';
  const html = '<table><tr><td>2026002351-00</td><td><a href="' + detail + '">Tender title</a></td><td>Authority</td><td>Works</td><td>09/12/2026</td><td>30/12/2026</td></tr></table>';
  const [notice] = parseJonepsRows(html);
  assert.equal(notice.sourceUrl, 'https://www.joneps.gov.jo/ep/de-invt/selectDetailTendInvit.do?tendNo=2026002351&tendSeq=00&workType=&tendMthodCd=EP0024');
});


test('JONEPS verifies the exact 2026004962-01 GoodsDetails notice used in production', () => {
  const url = getVerifiedJonepsNoticeUrl('2026004962-01');
  assert.ok(url);
  assert.equal(new URL(url).pathname, '/ep/invt/GoodsDetails.do');
  assert.equal(isVerifiedJonepsNoticeUrl('2026004962-01', url), true);
  assert.equal(isVerifiedJonepsNoticeUrl('2026004962-00', url), false);
});

test('JONEPS verifies the exact 2026005164-00 WorkDetails notice used in production', () => {
  const url = getVerifiedJonepsNoticeUrl('2026005164-00');
  assert.ok(url);
  assert.equal(new URL(url).pathname, '/ep/invt/WorkDetails.do');
  assert.equal(isVerifiedJonepsNoticeUrl('2026005164-00', url), true);
  assert.equal(isVerifiedJonepsNoticeUrl('2026005164-01', url), false);
});


test('JONEPS parser extracts detail URL embedded in onclick actions', () => {
  const detail = '/ep/supp/selectDetailTendInvitCommon.do?menuId=EP03000000&tendNo=2026999001&tendSeq=02&screenType=DETAIL_ALL_USERSS';
  const html = `<table><tr><td>2026999001-02</td><td>Road works</td><td>Authority</td><td>Works</td><td>09/12/2026</td><td>30/12/2026</td><td><a href="#" onclick="window.location.href='${detail}'">تفاصيل</a></td></tr></table>`;
  const [notice] = parseJonepsRows(html);
  assert.equal(notice.sourceUrl, new URL(detail, LIST_URL).href);
});

test('JONEPS parser extracts detail URL from a short continuation row', () => {
  const detail = '/ep/supp/selectDetailTendInvitCommon.do?menuId=EP03000000&tendNo=2026999002&tendSeq=01&screenType=DETAIL_ALL_USERSS';
  const html = '<table><tr><td>2026999002-01</td><td>Road works</td><td>Authority</td><td>Works</td><td>09/12/2026</td><td>30/12/2026</td></tr><tr><td colspan="6"><a href="' + detail + '">تفاصيل الإعلان</a></td></tr></table>';
  const [notice] = parseJonepsRows(html);
  assert.equal(notice.sourceUrl, new URL(detail, LIST_URL).href);
});
