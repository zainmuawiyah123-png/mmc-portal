'use strict';

/**
 * Compare quantities from independent documents only when a reviewer supplies
 * an explicit common scope key. Never match by description or geometry guess.
 * This module reports discrepancies; it does not alter or approve records.
 */
const UNIT_TO_BASE = Object.freeze({
  mm: { dimension: 'length', factor: 0.001 },
  cm: { dimension: 'length', factor: 0.01 },
  m: { dimension: 'length', factor: 1 },
  m2: { dimension: 'area', factor: 1 },
  m3: { dimension: 'volume', factor: 1 },
  kg: { dimension: 'mass', factor: 1 },
  t: { dimension: 'mass', factor: 1000 }
});

function reconcileQuantityRecords(records, {
  scopeByRecordId, absoluteTolerance = 0, relativeTolerance = 0.02
} = {}) {
  if (!Array.isArray(records)) throw new TypeError('records must be an array');
  if (!scopeByRecordId || typeof scopeByRecordId !== 'object' || Array.isArray(scopeByRecordId)) {
    throw new TypeError('explicit scopeByRecordId mapping is required');
  }
  if (!Number.isFinite(absoluteTolerance) || absoluteTolerance < 0) throw new TypeError('absoluteTolerance must be non-negative');
  if (!Number.isFinite(relativeTolerance) || relativeTolerance < 0 || relativeTolerance > 1) throw new TypeError('relativeTolerance must be between 0 and 1');

  const groups = new Map();
  for (const record of records) {
    if (!record || typeof record.id !== 'string' || !record.id.trim()) throw new TypeError('each record requires an id');
    if (!Number.isFinite(record.quantity) || record.quantity < 0) throw new TypeError('record ' + record.id + ' requires a non-negative numeric quantity');
    if (!UNIT_TO_BASE[record.unit]) throw new TypeError('unit ' + record.unit + ' is not supported for reconciliation');
    if (!Array.isArray(record.sources) || !record.sources.length) throw new TypeError('record ' + record.id + ' requires source references');
    const scopeId = scopeByRecordId[record.id];
    if (typeof scopeId !== 'string' || !scopeId.trim()) continue;
    const key = record.projectId + '|' + scopeId.trim();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }

  const comparisons = [];
  for (const [key, members] of groups) {
    if (members.length < 2) continue;
    const dimensions = new Set(members.map(record => UNIT_TO_BASE[record.unit].dimension));
    if (dimensions.size !== 1) {
      comparisons.push({ scopeKey: key, status: 'incompatible_units', recordIds: members.map(x => x.id), action: 'manual_unit_and_scope_review_required' });
      continue;
    }
    const normalized = members.map(record => ({
      recordId: record.id,
      quantity: record.quantity * UNIT_TO_BASE[record.unit].factor,
      unit: record.unit,
      baseUnit: ({ length: 'm', area: 'm2', volume: 'm3', mass: 'kg' })[UNIT_TO_BASE[record.unit].dimension],
      reviewState: record.reviewState || 'unknown',
      sources: record.sources
    }));
    const values = normalized.map(x => x.quantity);
    const min = Math.min(...values), max = Math.max(...values);
    const difference = max - min;
    const denominator = Math.max(Math.abs(min), Math.abs(max), Number.EPSILON);
    const relativeDifference = difference / denominator;
    const withinTolerance = difference <= absoluteTolerance || relativeDifference <= relativeTolerance;
    const sourceDocuments = normalized.flatMap(x => x.sources.map(s => s.documentId + '@' + (s.revision || '')));
    const duplicateSourceWarning = new Set(sourceDocuments).size !== sourceDocuments.length;
    comparisons.push({
      scopeKey: key,
      status: withinTolerance ? 'within_tolerance' : 'conflict_requires_resolution',
      baseUnit: normalized[0].baseUnit,
      minQuantity: min,
      maxQuantity: max,
      absoluteDifference: difference,
      relativeDifference,
      absoluteTolerance,
      relativeTolerance,
      duplicateSourceWarning,
      records: normalized,
      action: withinTolerance ? 'engineering_review_still_required' : 'manual_conflict_resolution_required'
    });
  }
  return {
    status: comparisons.some(x => x.status === 'conflict_requires_resolution' || x.status === 'incompatible_units')
      ? 'review_required' : 'reconciliation_complete',
    comparedScopeCount: comparisons.length,
    unmatchedRecordIds: records.filter(x => !scopeByRecordId[x.id]).map(x => x.id),
    comparisons,
    limitations: [
      'Records are compared only when the caller supplies an explicit common scope mapping.',
      'Descriptions and layer names are never used to infer equivalence.',
      'A within-tolerance result is not engineering approval; document revisions, scope and measurement basis still require review.',
      'No source record is changed, deleted, merged or approved.'
    ]
  };
}

module.exports = { reconcileQuantityRecords };
