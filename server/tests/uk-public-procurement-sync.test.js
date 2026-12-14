'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { normalizeOcdsRelease, unpackPackages, getJson } = require('../src/lib/uk-public-procurement-sync');

test('unpacks OCDS release packages and records', () => {
  assert.deepEqual(unpackPackages({packages:[{releases:[{id:'R1'}]}]}), [{id:'R1'}]);
  assert.deepEqual(unpackPackages([{releases:[{id:'R2'}]}]), [{id:'R2'}]);
  assert.deepEqual(unpackPackages({releases:[{id:'R3'}]}), [{id:'R3'}]);
});

test('normalizes a UK OCDS contract notice with stable OCID and official source', () => {
  const row = normalizeOcdsRelease({
    ocid:'ocds-abc-123', id:'1234-2026', date:'2026-11-01T10:00:00Z',
    buyer:{name:'Example Council'},
    tender:{
      id:'REF-001', title:'Road resurfacing works',
      description:'Resurfacing and drainage improvements',
      tenderPeriod:{endDate:'2099-12-31T12:00:00Z'},
      items:[{classification:{id:'45233200',description:'Surface work for roads'}}]
    }
  },'findatender');
  assert.ok(row);
  assert.equal(row.id,'ocds-abc-123');
  assert.equal(row.country,'GB');
  assert.equal(row.authority,'Example Council');
  assert.equal(row.tenderNumber,'REF-001');
  assert.equal(row.status,'open');
  assert.match(row.sourceUrl,/find-tender\.service\.gov\.uk/);
  assert.match(row.summary,/45233200/);
});

test('excludes award-only and implementation releases from tender listings', () => {
  const base={ocid:'ocds-test-1',buyer:{name:'Buyer'},tender:{id:'T-1',title:'Road works'}};
  assert.equal(normalizeOcdsRelease({...base,tag:['award']},'findatender'),null);
  assert.equal(normalizeOcdsRelease({...base,tag:['implementation']},'contractsfinder'),null);
  assert.ok(normalizeOcdsRelease({...base,tag:['tender']},'findatender'));
});

test('rejects incomplete or non-tender OCDS releases', () => {
  assert.equal(normalizeOcdsRelease({id:'x',buyer:{name:'Buyer'}},'pcs'),null);
  assert.equal(normalizeOcdsRelease({tender:{title:'No stable id'}},'pcs'),null);
});

test('normalizes Scottish notices to the short source key used by the contractor feed', () => {
  const row = normalizeOcdsRelease({
    ocid:'ocds-r6ebe6-0000517932', id:'notice-1',
    buyer:{name:'Scottish Authority'},
    tender:{title:'Bridge repair',tenderPeriod:{endDate:'2099-05-01'},items:[]}
  },'pcs');
  assert.equal(row.country,'GB');
  assert.match(row.sourceUrl,/publiccontractsscotland\.gov\.uk/);
});

test('all international and UK portal inline scripts are syntactically valid', () => {
  const root = path.resolve(__dirname, '../../webpages/technical-proposal-kit_v5/international-tenders');
  const files = [
    path.join(root, 'index.html'),
    path.join(root, 'uk/index.html'),
    path.join(root, 'uk/find-a-tender.html'),
    path.join(root, 'uk/contracts-finder.html'),
    path.join(root, 'uk/sell2wales.html'),
    path.join(root, 'uk/defra-atamis.html'),
    path.join(root, 'uk/public-contracts-scotland.html'),
    path.join(root, 'uk/etendersni.html')
  ];
  for (const file of files) {
    const html = fs.readFileSync(file, 'utf8');
    const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
    for (const [index, match] of scripts.entries()) {
      assert.doesNotThrow(() => new vm.Script(match[1], {filename:file+'#script-'+index}), file);
    }
  }
});

test('Find a Tender notice URL uses the official individual notice ID when available', () => {
  const row = normalizeOcdsRelease({
    ocid:'ocds-h6vhtk-abc123', id:'075023-2026',
    buyer:{name:'Example Council'},
    tender:{id:'REF-075023',title:'Road works'}
  },'findatender');
  assert.equal(row.sourceUrl,'https://www.find-tender.service.gov.uk/Notice/075023-2026');
});

test('Find a Tender falls back to the official portal when release ID is not a notice number', () => {
  const row = normalizeOcdsRelease({
    ocid:'ocds-h6vhtk-abc123', id:'release-id-not-notice',
    buyer:{name:'Example Council'},
    tender:{id:'REF-001',title:'Road works'}
  },'findatender');
  assert.equal(row.sourceUrl,'https://www.find-tender.service.gov.uk/');
});



test('UK public feed transport falls back from IPv4 to automatic address-family selection', async () => {
  const families=[];
  const payload={releases:[{id:'release-1'}]};
  const result=await getJson('https://api.publiccontractsscotland.gov.uk/v1/Notices',{attempts:1,fetchImpl:async(_url,options)=>{
    families.push(options.family);
    if(options.family===4) throw Object.assign(new Error('connect timed out'),{code:'ETIMEDOUT'});
    return {ok:true,status:200,headers:{},text:async()=>JSON.stringify(payload)};
  }});
  assert.deepEqual(families,[4,null]);
  assert.deepEqual(result,payload);
});

test('UK public feed transport retries a transient connection failure before changing address family', async () => {
  const families=[];
  let ipv4Attempts=0;
  const result=await getJson('https://api.sell2wales.gov.wales/v1/Notices',{attempts:2,fetchImpl:async(_url,options)=>{
    families.push(options.family);
    if(options.family===4 && ipv4Attempts++===0) throw Object.assign(new Error('temporary socket reset'),{code:'ECONNRESET'});
    return {ok:true,status:200,headers:{},text:async()=>'{"results":[]}'}; 
  }});
  assert.deepEqual(families,[4,4]);
  assert.deepEqual(result,{results:[]});
});
