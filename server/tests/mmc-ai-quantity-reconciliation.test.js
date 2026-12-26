'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { reconcileQuantityRecords } = require('../src/lib/mmc-ai/quantity-reconciliation');

const rec = (id, quantity, unit, documentId, reviewState='measured_ready_for_review') => ({
  id, projectId:'P-1', quantity, unit, reviewState,
  sources:[{documentId,revision:'A',sheetOrPage:'1'}]
});

test('compares PDF and DXF records only under an explicit common scope and converts units', () => {
  const records = [rec('PDF-1', 5, 'm', 'PDF-A'), rec('DXF-1', 5000, 'mm', 'DXF-A')];
  const result = reconcileQuantityRecords(records, {scopeByRecordId:{'PDF-1':'CABLE-ROUTE-01','DXF-1':'CABLE-ROUTE-01'}});
  assert.equal(result.status, 'reconciliation_complete');
  assert.equal(result.comparisons[0].status, 'within_tolerance');
  assert.equal(result.comparisons[0].maxQuantity, 5);
  assert.equal(result.comparisons[0].baseUnit, 'm');
  assert.equal(result.comparisons[0].records.length, 2);
  assert.equal(records[0].reviewState, 'measured_ready_for_review');
});

test('reports discrepancies without changing or approving source records', () => {
  const records = [rec('PDF-2', 10, 'm2', 'PDF-B'), rec('DXF-2', 12, 'm2', 'DXF-B')];
  const result = reconcileQuantityRecords(records, {scopeByRecordId:{'PDF-2':'SLAB-01','DXF-2':'SLAB-01'},relativeTolerance:0.02});
  assert.equal(result.status, 'review_required');
  assert.equal(result.comparisons[0].status, 'conflict_requires_resolution');
  assert.equal(result.comparisons[0].action, 'manual_conflict_resolution_required');
  assert.ok(records.every(x => x.reviewState === 'measured_ready_for_review'));
});

test('does not infer matching scopes or compare incompatible dimensions', () => {
  const records = [rec('A', 1, 'm', 'A'), rec('B', 1, 'kg', 'B')];
  const unmatched = reconcileQuantityRecords(records, {scopeByRecordId:{}});
  assert.equal(unmatched.comparedScopeCount, 0);
  assert.equal(unmatched.unmatchedRecordIds.length, 2);
  const incompatible = reconcileQuantityRecords(records, {scopeByRecordId:{A:'X',B:'X'}});
  assert.equal(incompatible.comparisons[0].status, 'incompatible_units');
});

test('flags overlapping document revision sources for human review', () => {
  const records = [rec('A', 2, 'm', 'SAME'), rec('B', 2, 'm', 'SAME')];
  const result = reconcileQuantityRecords(records, {scopeByRecordId:{A:'X',B:'X'}});
  assert.equal(result.comparisons[0].duplicateSourceWarning, true);
});
