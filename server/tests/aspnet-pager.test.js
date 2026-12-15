'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pageInfo, pagePostback } = require('../src/lib/aspnet-pager');

test('ASP.NET pager reads current and total page counts', () => {
  assert.deepEqual(pageInfo('<span>Page 2 of 50</span>'), { current: 2, total: 50 });
});
test('ASP.NET pager extracts numbered postback from HTML-encoded JavaScript', () => {
  const html = '<a href="javascript:__doPostBack(&#39;ctl00$pager&#39;,&#39;Page$2&#39;)">2</a>';
  assert.deepEqual(pagePostback(html, 2), { target: 'ctl00$pager', argument: 'Page$2' });
});
test('ASP.NET pager fails closed when requested page is absent', () => {
  assert.throws(() => pagePostback('<a href="#">Next</a>', 2), /postback link was not found/);
});
