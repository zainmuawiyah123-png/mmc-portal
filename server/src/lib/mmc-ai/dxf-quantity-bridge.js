'use strict';

const { quantityRecordFromMeasurement } = require('./quantity-record-adapter');

/**
 * Convert supported DXF geometry rows into auditable records.
 * Discipline, system and whether length or area is measured are explicit
 * caller decisions; CAD layer names are never guessed into BOQ categories.
 */
function dxfRowsToQuantityRecords({
  result, projectId, documentId, revision, classifications
} = {}) {
  if (!result || result.engine !== 'mmc-dxf-geometry-0.1' || !Array.isArray(result.rows)) {
    throw new TypeError('a supported MMC DXF geometry result is required');
  }
  for (const [name, value] of Object.entries({ projectId, documentId, revision })) {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError(name + ' is required');
  }
  if (!classifications || typeof classifications !== 'object' || Array.isArray(classifications)) {
    throw new TypeError('explicit DXF layer classifications are required');
  }
  return result.rows.map(row => {
    const classification = classifications[row.layer];
    if (!classification) throw new TypeError('DXF layer requires explicit classification: ' + row.layer);
    const { discipline, system, description, measureAs } = classification;
    for (const [name, value] of Object.entries({ discipline, system, description })) {
      if (typeof value !== 'string' || !value.trim()) throw new TypeError('DXF classification ' + row.layer + ' requires ' + name);
    }
    if (!['length', 'area'].includes(measureAs)) throw new TypeError('DXF classification ' + row.layer + ' must explicitly select length or area');
    const quantity = measureAs === 'area' ? row.area_m2 : row.length_m ?? row.quantity;
    const unit = measureAs === 'area' ? 'm2' : 'm';
    if (!Number.isFinite(quantity) || quantity < 0) {
      throw new TypeError('DXF entity ' + row.entityIndex + ' does not contain the selected ' + measureAs + ' quantity');
    }
    const formula = measureAs === 'area'
      ? 'CAD ' + row.entity + ' closed geometry area × (' + result.units.metresPerUnit + ' m/unit)^2'
      : 'CAD ' + row.entity + ' geometry length × ' + result.units.metresPerUnit + ' m/unit';
    const inputs = {
      entityType: row.entity,
      entityIndex: row.entityIndex,
      layer: row.layer,
      sourceBlock: row.sourceBlock || null,
      drawingUnits: result.units.insunits,
      metresPerUnit: result.units.metresPerUnit,
      measuredLengthM: row.length_m ?? row.quantity,
      measuredAreaM2: row.area_m2 ?? null,
      selectedMeasure: measureAs
    };
    return quantityRecordFromMeasurement({
      id: 'DXF-' + documentId + '-E' + (row.entityIndex + 1),
      projectId, discipline, system, description, unit, quantity,
      reviewState: 'measured_ready_for_review',
      sources: [{ documentId, revision, sheetOrPage: 'DXF entity ' + row.entityIndex + ' / layer ' + row.layer }],
      elementRefs: ['DXF:' + documentId + ':ENTITY:' + row.entityIndex],
      notes: 'Deterministic CAD geometry only; layer classification and measurement basis supplied explicitly and require engineering review.',
      measurement: {
        method: 'cad_geometry',
        ruleId: 'mmc-dxf-geometry-0.1:' + row.entity,
        ruleVersion: '0.1',
        formula,
        inputs
      }
    });
  });
}

module.exports = { dxfRowsToQuantityRecords };
