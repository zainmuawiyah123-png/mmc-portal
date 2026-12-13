'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const config = require('../src/config');
const { migrate } = require('../src/migrate');
const { getDB, closeDB } = require('../src/db');
const { router, normalizeRecord, safeEqual } = require('../src/routes/tender-ingest');\nconst { validateTargetUrl } = require('../scripts/external-tender-collector');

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

test('HTTP ingestion writes to isolated SQLite, deduplicates, preserves cancellation and rejects bad tokens', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'mmc-ingest-http-'));
  const oldDbPath = config.DB_PATH;
  const oldToken = config.INGEST_TOKEN;
  let server;
  let db;
  try {
    closeDB();
    config.DB_PATH = path.join(dir,'integration.sqlite');
    config.INGEST_TOKEN = 'integration-test-token';
    db = migrate(config.DB_PATH);
    db.close();
    db = null;

    const app = express();
    app.use(express.json({limit:'1mb'}));
    app.use('/api/ingest/tenders',router);
    server = http.createServer(app);
    await new Promise((resolve,reject) => {
      server.once('error',reject);
      server.listen(0,'127.0.0.1',resolve);
    });
    const address = server.address();
    const endpoint = 'http://127.0.0.1:'+address.port+'/api/ingest/tenders/batch';
    const record = {
      sourceKey:'apc', externalId:'integration-123', title:'Integration road works',
      authority:'Arab Potash Company', country:'JO', status:'cancelled',
      sourceUrl:'https://arabpotash.com/EN/Modules/TendersDetails?PID=integration-123',
      documents:[{label:'Official tender PDF',url:'https://arabpotash.com/files/integration-123.pdf'}]
    };

    const unauthorized = await fetch(endpoint,{
      method:'POST',headers:{'content-type':'application/json','authorization':'Bearer wrong'},
      body:JSON.stringify({records:[record]})
    });
    assert.equal(unauthorized.status,401);

    const first = await fetch(endpoint,{
      method:'POST',headers:{'content-type':'application/json','authorization':'Bearer integration-test-token'},
      body:JSON.stringify({records:[record]})
    });
    assert.equal(first.status,200);
    assert.deepEqual(await first.json(),{ok:true,received:1,added:1,updated:0,documents:1});

    const refreshed = {...record,title:'Integration road works — amended',status:'open'};
    const second = await fetch(endpoint,{
      method:'POST',headers:{'content-type':'application/json','authorization':'Bearer integration-test-token'},
      body:JSON.stringify({records:[refreshed]})
    });
    assert.equal(second.status,200);
    assert.deepEqual(await second.json(),{ok:true,received:1,added:0,updated:1,documents:1});

    const stored = getDB().prepare('SELECT id,title,status FROM tender_opportunities WHERE source_key=? AND external_id=?').get('apc','integration-123');
    assert.equal(stored.title,'Integration road works — amended');
    assert.equal(stored.status,'cancelled');
    assert.equal(getDB().prepare('SELECT COUNT(*) AS count FROM tender_opportunity_public_documents WHERE opportunity_id=?').get(stored.id).count,1);
    assert.equal(getDB().prepare('SELECT COUNT(*) AS count FROM tender_opportunities').get().count,1);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    closeDB();
    if (db && db.open) db.close();
    config.DB_PATH = oldDbPath;
    config.INGEST_TOKEN = oldToken;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('collector refuses production MMC URLs and non-HTTPS targets', () => {
  assert.throws(() => validateTargetUrl('https://mmc-portal-1.onrender.com'), /production MMC portal/);
  assert.throws(() => validateTargetUrl('https://mmc-portal.onrender.com'), /production MMC portal/);
  assert.throws(() => validateTargetUrl('http://mmc-test.example'), /HTTPS/);
  assert.equal(validateTargetUrl('https://mmc-tender-sync-isolated-test.onrender.com'), 'https://mmc-tender-sync-isolated-test.onrender.com');
  assert.throws(() => validateTargetUrl(''), /valid HTTPS URL/);
});
