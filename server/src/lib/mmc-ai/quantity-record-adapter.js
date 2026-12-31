'use strict';

const { createQuantityRecord } = require('./quantity-record');

const SUPPORTED_MEASUREMENT_METHODS = new Set([
  'average_end_area', 'prismoidal',
  'rectangular_prism_with_explicit_void_deductions',
  'bar_bending_schedule_theoretical_unit_weight',
  'rectangular_slab_uniform_spacing_geometric_estimate',
  'isolated_rectangular_footing_explicit_geometry',
  'rectangular_column_explicit_schedule_estimate',
  'rectangular_beam_explicit_schedule_estimate',
  'rectangular_concrete_wall_with_explicit_opening_deductions',
  'straight_flight_stair_waist_plus_triangular_step_prisms',
  'rectangular_retaining_wall_stem_and_base',
  'classified_wall_area_with_opening_deductions',
  'straight_rectangular_duct_external_surface',
  'measured_route_segments_with_explicit_allowance',
  'classified_finish_surface_area',
  'explicit_schedule_item_count',
  'classified_symbol_or_schedule_aggregation',
  'pipe_centerline_length_and_cylindrical_surface',
  'cable_schedule_route_length',
  'cable_tray_route_length_and_plan_cover',
  'pdf_structural_schedule_takeoff',
  'explicit schedule dimensions; net geometric volume',
  'scheduled cut lengths; theoretical mass only; no laps, chairs, couplers, or waste.',
  'bim_element_takeoff', 'cad_geometry'
]);

/**
 * Connect deterministic measurement output to the canonical auditable
 * quantity model. Explicit source drawing references remain mandatory.
 */
function quantityRecordFromMeasurement({
  id, projectId, discipline, system, description, unit, quantity,
  measurement, sources, reviewState,
  assumption, missingInformation, notApplicableReason,
  zone, level, grid, elementRefs, duplicateGroup, notes
} = {}) {
  if (!measurement || typeof measurement !== 'object') throw new TypeError('measurement result is required');
  for (const field of ['method', 'ruleId', 'ruleVersion', 'formula']) {
    if (typeof measurement[field] !== 'string' || !measurement[field].trim()) {
      throw new TypeError('measurement.' + field + ' is required');
    }
  }

  if (!SUPPORTED_MEASUREMENT_METHODS.has(measurement.method)) {
    throw new TypeError('unsupported measurement.method: ' + measurement.method);
  }

  // Kernels commonly return a structured input object; retain every named
  // input instead of rejecting it or flattening away nested evidence.
  let inputs;
  if (Array.isArray(measurement.inputs)) inputs = measurement.inputs.map(input => ({ ...input }));
  else if (measurement.inputs && typeof measurement.inputs === 'object') {
    inputs = Object.entries(measurement.inputs).map(([name, value]) => ({ name, value }));
  } else inputs = [];
  if (!inputs.length) throw new TypeError('measurement must retain its explicit calculation inputs');

  if (measurement.measurementEligible === false && reviewState === 'approved') {
    throw new TypeError('measurement is not eligible for approval; engineering review and source verification are required');
  }
  const effectiveReviewState = reviewState || (
    measurement.measurementEligible === false
      ? 'measured_incomplete_evidence'
      : 'measured_ready_for_review'
  );

  return createQuantityRecord({
    id, projectId, discipline, system, description, unit, quantity,
    reviewState: effectiveReviewState,
    sources,
    assumption, missingInformation, notApplicableReason,
    location: { zone: zone || null, level: level || null, grid: grid || null },
    elementRefs: Array.isArray(elementRefs) ? [...elementRefs] : [],
    duplicateGroup: duplicateGroup || null,
    notes: notes || null,
    derivation: {
      method: measurement.method === 'explicit_schedule_item_count'
        ? 'schedule_takeoff'
        : measurement.method === 'measured_route_segments_with_explicit_allowance'
          ? 'route_trace'
          : measurement.method === 'bim_element_takeoff'
            ? 'bim_element_takeoff'
            : measurement.method === 'cad_geometry'
              ? 'cad_geometry'
              : measurement.method === 'pdf_structural_schedule_takeoff'
                ? 'schedule_takeoff'
                : 'rule_based_calculation',
      ruleId: measurement.ruleId,
      ruleVersion: measurement.ruleVersion,
      formula: measurement.formula,
      inputs,
      measurementMethod: measurement.method
    }
  });
}

module.exports = { quantityRecordFromMeasurement };
