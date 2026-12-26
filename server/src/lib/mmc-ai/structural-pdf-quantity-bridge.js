'use strict';

const { quantityRecordFromMeasurement } = require('./quantity-record-adapter');

/**
 * Convert the explicitly supported structural PDF schedule parser output
 * into auditable quantity records. Document identity/revision are supplied
 * by the caller; this bridge never invents them.
 */
function structuralPdfRowsToQuantityRecords({
  result, projectId, documentId, revision, discipline = 'structural'
} = {}) {
  if (!result || result.status !== 'needs_review' || !Array.isArray(result.rows)) {
    throw new TypeError('a needs_review structural PDF takeoff result is required');
  }
  for (const [name, value] of Object.entries({ projectId, documentId, revision })) {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError(name + ' is required');
  }
  if (!result.engine || typeof result.engine !== 'string') throw new TypeError('source engine identity is required');
  return result.rows.map((row, index) => {
    if (!row || !Number.isFinite(row.quantity) || typeof row.unit !== 'string' || !row.detail) {
      throw new TypeError('structural PDF row ' + index + ' is incomplete');
    }
    const marks = Array.isArray(row.detail.marks) ? row.detail.marks : [];
    const pages = [...new Set([
      ...(Number.isInteger(row.detail.sourcePage) ? [row.detail.sourcePage] : []),
      ...marks.map(mark => mark.sourcePage).filter(page => Number.isInteger(page) && page > 0)
    ])];
    if (!pages.length || pages.some(page => page < 1)) throw new TypeError('structural PDF row ' + index + ' has no valid source page');
    const sourceExcerpt = row.detail.sourceExcerpt || marks.map(mark =>
      (mark.mark ? mark.mark + ': ' : '') + (mark.sourceExcerpt || '')
    ).filter(Boolean).join(' | ');
    if (!sourceExcerpt) throw new TypeError('structural PDF row ' + index + ' has no source excerpt');
    const formula = row.detail.formula;
    if (typeof formula !== 'string' || !formula.trim()) throw new TypeError('structural PDF row ' + index + ' has no derivation formula');
    const system = String(row.layer || row.entity || 'structural').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
    return quantityRecordFromMeasurement({
      id: 'PDF-' + documentId + '-R' + (row.entityIndex || index + 1),
      projectId, discipline, system,
      description: String(row.layer || row.entity || 'Structural schedule quantity'),
      unit: row.unit, quantity: row.quantity,
      reviewState: 'measured_ready_for_review',
      sources: pages.map(page => ({ documentId, revision, sheetOrPage: 'PDF page ' + page, excerpt: sourceExcerpt })),
      notes: 'Parsed by ' + result.engine + '; parser status is needs_review. Engineering approval is still required.',
      measurement: {
        method: 'pdf_structural_schedule_takeoff',
        ruleId: result.engine + ':' + String(row.entity || 'schedule_row').toLowerCase(),
        ruleVersion: '0.1',
        formula,
        inputs: {
          parsedQuantity: row.quantity,
          unit: row.unit,
          sourcePages: pages,
          sourceExcerpt,
          detail: row.detail
        }
      }
    });
  });
}

module.exports = { structuralPdfRowsToQuantityRecords };
