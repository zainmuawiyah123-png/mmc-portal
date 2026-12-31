'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { takeoffDxf } = require('../src/lib/mmc-ai/dxf-takeoff');
const { dxfRowsToQuantityRecords } = require('../src/lib/mmc-ai/dxf-quantity-bridge');
const { compileBoq } = require('../src/lib/mmc-ai/boq-compiler');

function drawing(entities, units = 6) {
  return ['0','SECTION','2','HEADER','9','$INSUNITS','70',String(units),'0','ENDSEC',
    '0','SECTION','2','ENTITIES',entities,'0','ENDSEC','0','EOF'].join('\n');
}

test('bridges DXF layer geometry into sourced quantity records and BOQ draft', () => {
  const result = takeoffDxf(drawing([
    '0','LINE','8','CABLE_ROUTE','10','0','20','0','11','3','21','4',
    '0','LWPOLYLINE','8','SLAB','70','1','10','0','20','0','10','4','20','0','10','4','20','3','10','0','20','3'
  ].join('\n')));
  const records = dxfRowsToQuantityRecords({
    result, projectId:'P-DXF', documentId:'CAD-01', revision:'B',
    classifications: {
      CABLE_ROUTE: { discipline:'electrical', system:'cable_route', description:'Cable route length', measureAs:'length' },
      SLAB: { discipline:'structural', system:'slab', description:'Slab plan area', measureAs:'area' }
    }
  });
  assert.equal(records.length, 2);
  assert.equal(records[0].quantity, 5);
  assert.equal(records[0].unit, 'm');
  assert.equal(records[1].quantity, 12);
  assert.equal(records[1].unit, 'm2');
  assert.ok(records.every(record => record.reviewState === 'measured_ready_for_review'));
  assert.ok(records.every(record => record.sources[0].revision === 'B'));
  assert.ok(records.every(record => record.derivation.method === 'cad_geometry'));
  const boq = compileBoq(records);
  assert.equal(boq.status, 'boq_draft');
  assert.equal(boq.includedRecordCount, 2);
  assert.ok(boq.items.every(item => item.approvalState === 'draft_requires_review'));
});

test('requires explicit layer classification and explicit measurement basis', () => {
  const result = takeoffDxf(drawing(['0','LINE','8','UNKNOWN','10','0','20','0','11','1','21','0'].join('\n')));
  assert.throws(() => dxfRowsToQuantityRecords({
    result, projectId:'P', documentId:'D', revision:'A', classifications:{}
  }), /explicit classification/);
  assert.throws(() => dxfRowsToQuantityRecords({
    result, projectId:'P', documentId:'D', revision:'A',
    classifications:{ UNKNOWN:{discipline:'civil',system:'road',description:'Route'} }
  }), /select length or area/);
});

test('does not invent area for open geometry or classify unsupported entities', () => {
  const result = takeoffDxf(drawing(['0','LINE','8','OPEN','10','0','20','0','11','2','21','0'].join('\n')));
  assert.throws(() => dxfRowsToQuantityRecords({
    result, projectId:'P', documentId:'D', revision:'A',
    classifications:{ OPEN:{discipline:'civil',system:'road',description:'Area',measureAs:'area'} }
  }), /does not contain the selected area/);
});


test('native DXF layer display edits retain stable source identity and can be reconstructed', () => {
  const { summarizeTakeoffLayers } = require('../src/lib/mmc-ai/drawing-layer-summary');
  const items = [
    { layer_name: 'A-WALL', entity_type: 'LINE', quantity: 2, unit: 'm', detail: { length_m: 2 } },
    { layer_name: 'A-WALL', entity_type: 'LINE', quantity: 3, unit: 'm', detail: { length_m: 3 } }
  ];
  const original = summarizeTakeoffLayers(items);
  assert.equal(original[0].id, 'native:a-wall');
  assert.equal(original[0].sourceName, 'A-WALL');
  const definitions = {
    'a-wall': {
      name: 'Walls - Ground Floor',
      visible: false,
      color: '#123456',
      classification: { discipline: 'architectural', system: 'partitions' }
    }
  };
  const edited = summarizeTakeoffLayers(items, definitions);
  assert.equal(edited[0].id, 'native:a-wall');
  assert.equal(edited[0].sourceName, 'A-WALL');
  assert.equal(edited[0].name, 'Walls - Ground Floor');
  assert.equal(edited[0].visible, false);
  assert.equal(edited[0].color, '#123456');
  assert.equal(edited[0].classification.system, 'partitions');
  assert.equal(edited[0].entityCount, 2);
  assert.equal(edited[0].lengths_m, 5);
});
