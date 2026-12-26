'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { structuralPdfRowsToQuantityRecords } = require('../src/lib/mmc-ai/structural-pdf-quantity-bridge');

test('converts parsed structural PDF rows to reviewable quantity records with traceable sources', () => {
  const records = structuralPdfRowsToQuantityRecords({
    projectId: 'P-1', documentId: 'DOC-STRUCT-01', revision: 'A',
    result: {
      engine: 'mmc-pdf-structural-schedule-v0.1', status: 'needs_review',
      rows: [
        { entityIndex: 1, entity: 'CONCRETE', layer: 'F1 isolated footings', quantity: 2.4, unit: 'm3',
          detail: { sourcePage: 1, sourceExcerpt: 'F1 2 NO. | 2 x 2 x 0.6 M', formula: '2 × 2 × 2 × 0.6 m' } },
        { entityIndex: 2, entity: 'REINFORCEMENT', layer: 'D12 steel', quantity: 123.4, unit: 'kg',
          detail: { formula: '100 m × (12² / 162 kg/m)', marks: [
            { mark: 'B-D12-01', sourcePage: 2, sourceExcerpt: 'B-D12-01 D12 10 10.00 M 100.00 M' },
            { mark: 'B-D12-02', sourcePage: 3, sourceExcerpt: 'B-D12-02 D12 10 10.00 M 100.00 M' }
          ] } }
      ]
    }
  });
  assert.equal(records.length, 2);
  assert.equal(records[0].reviewState, 'measured_ready_for_review');
  assert.equal(records[0].quantity, 2.4);
  assert.equal(records[0].sources[0].sheetOrPage, 'PDF page 1');
  assert.equal(records[1].sources.length, 2);
  assert.deepEqual(records[1].sources.map(source => source.sheetOrPage), ['PDF page 2', 'PDF page 3']);
  assert.equal(records[1].derivation.method, 'schedule_takeoff');
  assert.equal(records[1].derivation.measurementMethod, 'pdf_structural_schedule_takeoff');
});

test('requires explicit document identity, revision and source evidence', () => {
  assert.throws(() => structuralPdfRowsToQuantityRecords({ projectId: 'P-1', revision: 'A', documentId: '', result: { status: 'needs_review', engine: 'x', rows: [] } }), /documentId is required/);
  assert.throws(() => structuralPdfRowsToQuantityRecords({ projectId: 'P-1', documentId: 'D-1', revision: 'A', result: { status: 'failed', engine: 'x', rows: [] } }), /needs_review/);
  assert.throws(() => structuralPdfRowsToQuantityRecords({
    projectId: 'P-1', documentId: 'D-1', revision: 'A',
    result: { status: 'needs_review', engine: 'x', rows: [{ quantity: 1, unit: 'm3', detail: { formula: '1 x 1 x 1' } }] }
  }), /valid source page/);
});
