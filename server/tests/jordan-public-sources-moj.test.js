'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseMOJ}=require('../src/lib/jordan-public-sources-sync');
const source={key:'moj',url:'https://www.moj.gov.jo/AR/List/الاعلانات',authority:'وزارة العدل'};
test('MOJ parser extracts official tender announcement, ID and publication date',()=>{
 const html='<div><h5>دعوة مناقصة للعطاء رقم (00-2026002632)</h5><p>2026/08/06</p><a href="/AR/ListDetails/%D8%A7%D9%84%D8%A7%D8%B9%D9%84%D8%A7%D9%86%D8%A7%D8%AA/2299/266">اقرأ المزيد</a></div>';
 const rows=parseMOJ(html,source,'2026-12-17');
 assert.equal(rows.length,1);
 assert.equal(rows[0].id,'moj:266');
 assert.equal(rows[0].title,'دعوة مناقصة للعطاء رقم (00-2026002632)');
 assert.equal(rows[0].publishedAt,'2026-08-06');
 assert.equal(rows[0].closingAt,null);
 assert.equal(rows[0].sourceUrl,'https://www.moj.gov.jo/AR/ListDetails/%D8%A7%D9%84%D8%A7%D8%B9%D9%84%D8%A7%D9%86%D8%A7%D8%AA/2299/266');
});
test('MOJ parser excludes jobs, interviews and auctions',()=>{
 const html='<div><h5>اعلان موعد اختبار تقييم الكفايات</h5><a href="/AR/ListDetails/x/1/2">اقرأ المزيد</a></div><div><h5>اعلان بيع بالمزاد العلني</h5><a href="/AR/ListDetails/x/1/3">اقرأ المزيد</a></div>';
 assert.deepEqual(parseMOJ(html,source),[]);
});
test('MOJ parser rejects links outside the official Ministry host',()=>{
 const html='<div><h5>دعوة مناقصة لتوريد مواد</h5><a href="https://example.com/AR/ListDetails/x/1/4">اقرأ المزيد</a></div>';
 assert.deepEqual(parseMOJ(html,source),[]);
});
