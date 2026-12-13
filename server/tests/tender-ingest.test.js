'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeRecord, safeEqual } = require('../src/routes/tender-ingest');

test('external tender ingestion validates required identifiers and source keys', () => {
  assert.throws(() => normalizeRecord({sourceKey:'unknown',externalId:'1',title:'A',sourceUrl:'https://example.com'}), /Unsupported sourceKey/);
  assert.throws(() => normalizeRecord({sourceKey:'apc',externalId:'1',title:'A',sourceUrl:'http://arabpotash.com/tender'}), /HTTPS/);
  assert.throws(() => normalizeRecord({sourceKey:'apc',externalId:'1',title:'A',sourceUrl:'https://arabpotash.com/tender',documents:[{url:'https://evil.example/file.pdf'}]}), /host is not allowed/);
});

test('external tender ingestion accepts a valid APC record and safe document host', () => {
  const row = normalizeRecord({
    sourceKey:'apc', externalId:'123', title:'Road works tender',
    authority:'Arab Potash Company', country:'JO', status:'open',
    sourceUrl:'https://arabpotash.com/EN/Modules/TendersDetails?PID=123',
    documents:[{label:'Tender PDF',url:'https://arabpotash.com/files/tender.pdf'}]
  });
  assert.equal(row.sourceKey,'apc');
  assert.equal(row.externalId,'123');
  assert.equal(row.documents.length,1);
});

test('ingestion bearer token comparison rejects empty and mismatched tokens', () => {
  assert.equal(safeEqual('secret','secret'),true);
  assert.equal(safeEqual('secret','wrong'),false);
  assert.equal(safeEqual('',''),false);
});
