'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pageInfo, pagePostback, hasEnabledNext } = require('../src/lib/aspnet-pager');

test('ASP.NET pager reads current and total page counts', () => {
  assert.deepEqual(pageInfo('<span>Page 2 of 50</span>'), { current: 2, total: 50 });
});
test('ASP.NET pager extracts numbered postback from HTML-encoded JavaScript', () => {
  const html = '<a href="javascript:__doPostBack(&#39;ctl00$pager&#39;,&#39;Page$2&#39;)">2</a>';
  assert.deepEqual(pagePostback(html, 2), { target: 'ctl00$pager', argument: 'Page$2' });
});
test('ASP.NET pager fails closed when requested page is absent', () => {
  assert.throws(() => pagePostback('<a href="#">Next</a>', 2), /numeric or Next postback control was not found/);
});

test('ASP.NET pager fetches every sequential page with hidden form state and postback fields', async () => {
  const { fetchAllAspNetPages } = require('../src/lib/aspnet-pager');
  const originalFetch = global.fetch;
  const calls = [];
  const first = '<span>Page 1 of 2</span><form action="/Tenders"><input type="hidden" name="__VIEWSTATE" value="state-one"><a href="javascript:__doPostBack(\'pager\',\'Page$2\')">2</a></form>';
  const second = '<span>Page 2 of 2</span><form action="/Tenders"><input type="hidden" name="__VIEWSTATE" value="state-two"></form>';
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return new Response(calls.length === 1 ? first : second, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', ...(calls.length === 1 ? { 'set-cookie': 'session=abc; Path=/' } : {}) }
    });
  };
  try {
    const result = await fetchAllAspNetPages({ url: 'https://example.test/Tenders', maxPages: 2, sourceName: 'fixture' });
    assert.equal(result.pageCount, 2);
    assert.equal(result.pages.length, 2);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].options.method, 'POST');
    const body = new URLSearchParams(calls[1].options.body);
    assert.equal(body.get('__VIEWSTATE'), 'state-one');
    assert.equal(body.get('__EVENTTARGET'), 'pager');
    assert.equal(body.get('__EVENTARGUMENT'), 'Page$2');
    assert.match(calls[1].options.headers.Cookie, /session=abc/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('ASP.NET pager advances beyond the visible numeric window using the Next postback', () => {
  const html = '<a href="javascript:__doPostBack(\'pager\',\'Page$Next\')" title="Next">Next</a>';
  assert.deepEqual(pagePostback(html, 7), { target: 'pager', argument: 'Page$Next' });
});

test('ASP.NET pager recognizes the official Next image-button control', () => {
  const html = '<input type="image" name="ctl00$pager$ctl02$ctl00" src="/images/next-page.png" alt="Next" />';
  assert.deepEqual(pagePostback(html, 7), { imageName: 'ctl00$pager$ctl02$ctl00' });
});

test('ASP.NET pager submits image-button coordinates with hidden state', async () => {
  const { fetchAllAspNetPages } = require('../src/lib/aspnet-pager');
  const originalFetch = global.fetch;
  const calls = [];
  const first = '<span>Page 1 of 2</span><form action="/Tenders"><input type="hidden" name="__VIEWSTATE" value="one"><input type="image" name="ctl00$pager$next" src="/next.png" alt="Next"></form>';
  const second = '<span>Page 2 of 2</span><form action="/Tenders"><input type="hidden" name="__VIEWSTATE" value="two"></form>';
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return new Response(calls.length === 1 ? first : second, { status: 200, headers: { 'content-type': 'text/html' } });
  };
  try {
    const result = await fetchAllAspNetPages({ url: 'https://example.test/Tenders', maxPages: 2 });
    assert.equal(result.pages.length, 2);
    const body = new URLSearchParams(calls[1].options.body);
    assert.equal(body.get('__VIEWSTATE'), 'one');
    assert.equal(body.get('ctl00$pager$next.x'), '1');
    assert.equal(body.get('ctl00$pager$next.y'), '1');
    assert.equal(body.has('__EVENTTARGET'), false);
  } finally { global.fetch = originalFetch; }
});


test('JPRC pager reads CurrentPageClass when no total label is published', () => {
  assert.deepEqual(pageInfo('<span class="CurrentPageClass">4</span>'), { current: 4, total: null });
});

test('JPRC pager stops only when the official Next image button is disabled', () => {
  const { hasEnabledNext } = require('../src/lib/aspnet-pager');
  assert.equal(hasEnabledNext('<input type="image" name="pager$next" src="/next-page.png" alt="Next">'), true);
  assert.equal(hasEnabledNext('<input type="image" name="pager$next" disabled="disabled" src="/next-page.png" alt="Next">'), false);
});

test('JPRC pager follows the Next image button after the numeric window', () => {
  const html = '<span class="CurrentPageClass">6</span><a href="javascript:__doPostBack(&#39;pager$numbers&#39;,&#39;&#39;)">...</a><input type="image" name="pager$next" src="/next-page.png" alt="Next">';
  assert.deepEqual(pagePostback(html, 7), { imageName: 'pager$next' });
});

test('unknown-total pager follows pages until its Next control is disabled', async () => {
  const { fetchAllAspNetPages } = require('../src/lib/aspnet-pager');
  const originalFetch = global.fetch;
  const calls = [];
  const pages = [
    '<span class="CurrentPageClass">1</span><form action="/Tenders"><input type="hidden" name="__VIEWSTATE" value="one"><a href="javascript:__doPostBack(&#39;pager&#39;,&#39;Page$2&#39;)">2</a><input type="image" name="pager$next" src="/next-page.png" alt="Next"></form>',
    '<span class="CurrentPageClass">2</span><form action="/Tenders"><input type="hidden" name="__VIEWSTATE" value="two"><input type="image" name="pager$next" src="/next-page.png" alt="Next"></form>',
    '<span class="CurrentPageClass">3</span><form action="/Tenders"><input type="hidden" name="__VIEWSTATE" value="three"><input type="image" name="pager$next" disabled="disabled" src="/next-page.png" alt="Next"></form>'
  ];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return new Response(pages[calls.length - 1], { status: 200, headers: { 'content-type': 'text/html' } });
  };
  try {
    const result = await fetchAllAspNetPages({ url: 'https://example.test/Tenders', maxPages: 9, sourceName: 'JPRC fixture' });
    assert.equal(result.pages.length, 3);
    assert.equal(result.pageCount, 3);
    assert.equal(calls.length, 3);
    assert.equal(new URLSearchParams(calls[1].options.body).get('__EVENTTARGET'), 'pager');
    assert.equal(new URLSearchParams(calls[2].options.body).get('pager$next.x'), '1');
  } finally {
    global.fetch = originalFetch;
  }
});


test('JPRC RTL pager chooses enabled Next alt, not disabled Previous image filename', () => {
  const html = '<span class="CurrentPageClass">1</span>' +
    '<input type="image" name="pager$previous" disabled="disabled" class="aspNetDisabled" src="/next-page.png" alt="Previous">' +
    '<input type="image" name="pager$next" class="rotateImg" src="/prev-page.png" alt="Next">';
  assert.equal(hasEnabledNext(html), true);
  assert.deepEqual(pagePostback(html, 2), { imageName: 'pager$next' });
});

test('JPRC RTL pager reports no next when only disabled Previous image exists', () => {
  const html = '<span class="CurrentPageClass">9</span>' +
    '<input type="image" name="pager$previous" disabled="disabled" class="aspNetDisabled" src="/next-page.png" alt="Previous">';
  assert.equal(hasEnabledNext(html), false);
});
