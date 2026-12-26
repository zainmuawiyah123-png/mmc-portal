'use strict';

const { createQuantityRecord } = require('./quantity-record');

/**
 * Connect a deterministic measurement result to the canonical auditable
 * quantity model. The caller must explicitly choose the quantity field,
 * unit, discipline, system and source drawing references.
 */
function quantityRecordFromMeasurement({
  id, projectId, discipline, system, description, unit, quantity,
  measurement, sources, reviewState = 'measured_ready_for_review',
  assumption, missingInformation, notApplicableReason,
  zone, level, grid, elementRefs, duplicateGroup, notes
} = {}) {
  if (!measurement || typeof measurement !== 'object') throw new TypeError('measurement result is required');
  if (typeof measurement.method !== 'string' || !measurement.method.trim()) throw new TypeError('measurement.method is required');
  if (typeof measurement.ruleId !== 'string' || !measurement.ruleId.trim()) throw new TypeError('measurement.ruleId is required');
  if (typeof measurement.ruleVersion !== 'string' || !measurement.ruleVersion.trim()) throw new TypeError('measurement.ruleVersion is required');
  if (typeof measurement.formula !== 'string' || !measurement.formula.trim()) throw new TypeError('measurement.formula is required');
  const rawInputs = measurement.inputs;
  const inputs = Array.isArray(rawInputs)
    ? rawInputs.map((input, index) => ({ name: 'input_' + (index + 1), value: input }))
    : rawInputs && typeof rawInputs === 'object'
      ? Object.entries(rawInputs).map(([name, value]) => ({ name, value }))
      : [];
  if (!inputs.length) throw new TypeError('measurement must retain its explicit calculation inputs');
  return createQuantityRecord({
    id, projectId, discipline, system, description, unit, quantity, reviewState,
    sources,
    assumption, missingInformation, notApplicableReason,
    location: { zone: zone || null, level: level || null, grid: grid || null },
    elementRefs: Array.isArray(elementRefs) ? [...elementRefs] : [],
    duplicateGroup: duplicateGroup || null,
    notes: notes || null,
    derivation: {
      method: ({
        explicit_schedule_item_count: 'schedule_takeoff',
        classified_symbol_or_schedule_aggregation: 'schedule_takeoff',
        measured_route_segments_with_explicit_allowance: 'route_trace',
        cable_schedule_route_length: 'route_trace',
        cable_tray_route_length_and_plan_cover: 'route_trace',
        pipe_centerline_length_and_cylindrical_surface: 'route_trace',
        bim_element_takeoff: 'bim_element_takeoff',
        cad_geometry: 'cad_geometry',
        average_end_area: 'rule_based_calculation',
        prismoidal: 'rule_based_calculation',
        rectangular_prism_with_explicit_void_deductions: 'rule_based_calculation',
        bar_bending_schedule_theoretical_unit_weight: 'schedule_takeoff',
        classified_wall_area_with_opening_deductions: 'rule_based_calculation',
        straight_rectangular_duct_external_surface: 'rule_based_calculation',
        classified_finish_surface_area: 'rule_based_calculation',
        pdf_structural_schedule_takeoff: 'schedule_takeoff'
      })[measurement.method] || (() => { throw new TypeError('unsupported measurement.method: ' + measurement.method); })(),
      ruleId: measurement.ruleId,
      ruleVersion: measurement.ruleVersion,
      formula: measurement.formula,
      inputs: inputs.map(input => ({ ...input })),
      measurementMethod: measurement.method
    }
  });
}

module.exports = { quantityRecordFromMeasurement };
