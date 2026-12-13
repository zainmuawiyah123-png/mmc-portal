'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSource } = require('../src/lib/jordan-public-sources-sync');

test('ASEZA parser captures official tender links, notice numbers and amendment/status text', () => {
  const source = { key: 'aseza', url: 'https://www.aseza.jo/Ar/Modules/Tenders', authority: 'سلطة منطقة العقبة الاقتصادية الخاصة' };
  const html = `
    <article>
      <h3>إعلان دعوة عطاء رقم (39/هـ/2026)</h3>
      <p>تنفيذ أعمال صيانة في العقبة. آخر موعد لتقديم العروض 2026/12/22</p>
      <a href="/EBV4.0/Root_Storage/AR/EB_Tenders/2026/39/دعوة_عطاء.pdf">تحميل وثائق العطاء</a>
      <a href="/Ar/Modules/TenderDetails?id=39">التفاصيل</a>
    </article>`;
  const rows = parseSource(html, source, '2026-12-13');
  assert.equal(rows.length, 1);
  assert.match(rows[0].title, /39/);
  assert.equal(rows[0].tenderNumber, '39/هـ/2026');
  assert.equal(rows[0].closingAt, '2026-12-22');
  assert.equal(rows[0].country, 'JO');
  assert.equal(rows[0].authority, source.authority);
  assert.equal(rows[0].sourceUrl, 'https://www.aseza.jo/Ar/Modules/TenderDetails?id=39');
  assert.equal(rows[0].documentLinks.length, 1);
  assert.match(decodeURIComponent(new URL(rows[0].documentLinks[0].url).pathname), /دعوة_عطاء\.pdf$/);
});

test('ASEZA parser retains result and amendment notices as source-linked records', () => {
  const source = { key: 'aseza_archive', url: 'https://aseza.jo/AR/Modules/ArchivedTenders', authority: 'سلطة منطقة العقبة الاقتصادية الخاصة' };
  const html = `
    <li><a href="/Ar/Modules/TenderDetails?id=21">نتائج التقييم الفني للعطاء رقم 21/هـ/2026 – إعلان معدل 2026/12/03</a></li>`;
  const rows = parseSource(html, source, '2026-12-13');
  assert.equal(rows.length, 1);
  assert.match(rows[0].title, /نتائج التقييم الفني/);
  assert.match(rows[0].sourceUrl, /^https:\/\/aseza\.jo\//);
});

test('ASEZA cancelled notices remain cancelled even with a future deadline', () => {
  const source = { key: 'aseza', url: 'https://www.aseza.jo/Ar/Modules/Tenders', authority: 'سلطة منطقة العقبة الاقتصادية الخاصة' };
  const html = `<article><h3>إلغاء العطاء رقم 45/هـ/2026</h3><p>تم إلغاء العطاء. آخر موعد سابق 2026/12/30</p><a href='/Ar/Modules/TenderDetails?id=45'>التفاصيل</a></article>`;
  const rows = parseSource(html, source, '2026-12-13');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'cancelled');
});


test('ASEZA archive amendments are not automatically marked closed without completion evidence', () => {
  const source = { key: 'aseza_archive', url: 'https://aseza.jo/AR/Modules/ArchivedTenders', authority: 'سلطة منطقة العقبة الاقتصادية الخاصة' };
  const html = `
    <li><a href="/Ar/Modules/TenderDetails?id=52">ملحق رقم 2 للعطاء 52/هـ/2026 – تمديد الموعد النهائي 2026/12/28</a></li>`;
  const rows = parseSource(html, source, '2026-12-13');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'open');
  assert.equal(rows[0].closingAt, '2026-12-28');
});
