'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseAabu,parseMutah,parseBau,parseYu,parseHu}=require('../src/lib/jordan-universities-sync');

test('parses Al al-Bayt notices and extracts stable IDs',()=>{
 const rows=parseAabu('<article class="Announcementssmall"><a href="/x.aspx?ItemId=42">طرح عطاء توريد</a><span>17/12/2026</span></article>');
 assert.equal(rows.length,1);assert.equal(rows[0].id,'aabu-42');assert.equal(rows[0].publishedAt,'2026-12-17');
});
test('parses Mutah tender links and reference numbers',()=>{
 const rows=parseMutah('<a class="gdlr-core-course-item-link" href="/Lists/Tenders/Disp_Form.aspx?ID=459"><span class="gdlr-core-course-item-title">عطاء صيانة (75/ت/2026)</span></a>');
 assert.equal(rows.length,1);assert.equal(rows[0].id,'mutah-459');assert.equal(rows[0].tenderNumber,'75/ت/2026');
});
test('parses only tender-related BAU announcements',()=>{
 const rows=parseBau('<div class="box-news"><span>02-11-2026</span><a href="/NewsDetail.aspx?news_id=18264"><h6>إعلان عطاء صيانة</h6></a></div></div>');
 assert.equal(rows.length,1);assert.equal(rows[0].id,'bau-18264');
 assert.equal(parseBau('<div class="box-news"><a href="/NewsDetail.aspx?news_id=1">خبر عام</a></div></div>').length,0);
});
test('parses Yarmouk GridView tender closing dates',()=>{
 const rows=parseYu('<table id="GridView1"><tr><td>2026 / 12</td><td>عطاء توريد أجهزة</td><td>10</td><td>17/12/2026</td><td>12:00</td><td>21/12/2026</td></tr></table>');
 assert.equal(rows.length,1);assert.equal(rows[0].id,'yu-2026/12');assert.equal(rows[0].closingAt,'2026-12-21');
});
test('parses Hashemite tender numbers and dates',()=>{
 const rows=parseHu('<table id="ctl00_ContentPlaceHolder1_GridView1"><tr><td>2026</td><td>18</td><td>عطاء توريد أجهزة</td><td>17 / 12 / 2026</td><td>18/12/2026</td><td>25/12/2026</td></tr></table>');
 assert.equal(rows.length,1);assert.equal(rows[0].id,'hu-2026/18');assert.equal(rows[0].closingAt,'2026-12-25');
});
