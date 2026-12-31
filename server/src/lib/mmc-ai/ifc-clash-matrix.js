'use strict';

// Runs all three discipline pairings from one registered IFC model set.
// This is a geometric coordination result, not field-survey certification.
const DISCIPLINES = ['architecture', 'structural', 'hvac'];

async function detectDisciplineClashMatrix({
  models, buffers, clearanceMeters = 0,
  convertIfcToGlb, detectClashes,
  assertSharedCoordinateReference, applyMapConversionToMeshes
} = {}) {
  if (!Array.isArray(models) || models.length !== 3 || !Array.isArray(buffers) || buffers.length !== 3) {
    throw new TypeError('Exactly three IFC models and buffers are required');
  }
  if (![convertIfcToGlb, detectClashes, assertSharedCoordinateReference, applyMapConversionToMeshes].every(fn => typeof fn === 'function')) {
    throw new TypeError('IFC coordination engines are required');
  }
  if (!Number.isFinite(clearanceMeters) || clearanceMeters < 0 || clearanceMeters > 10) {
    throw new RangeError('Clearance must be between zero and ten metres');
  }
  const byDiscipline = new Map();
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const rawDiscipline = String(model.discipline || '').trim().toLowerCase();
    const discipline = rawDiscipline === 'architectural' ? 'architecture' : rawDiscipline === 'mechanical' ? 'hvac' : rawDiscipline;
    if (!DISCIPLINES.includes(discipline) || byDiscipline.has(discipline)) {
      throw new Error('Select exactly one Architecture, Structural and HVAC IFC model');
    }
    if (model.model_format !== 'ifc') throw new Error('All discipline models must be IFC');
    byDiscipline.set(discipline, { model, buffer: buffers[i] });
  }
  if (DISCIPLINES.some(name => !byDiscipline.has(name))) {
    throw new Error('Select exactly one Architecture, Structural and HVAC IFC model');
  }

  const registrationByDiscipline = new Map();
  const pairs = [['architecture', 'structural'], ['architecture', 'hvac'], ['structural', 'hvac']];
  for (const [left, right] of pairs) {
    const a = byDiscipline.get(left), b = byDiscipline.get(right);
    const registration = assertSharedCoordinateReference(
      a.model, b.model, a.buffer.toString('utf8'), b.buffer.toString('utf8')
    );
    for (const [discipline, transform] of [[left, registration.mapConversionA], [right, registration.mapConversionB]]) {
      const prior = registrationByDiscipline.get(discipline);
      if (prior && JSON.stringify(prior.mapConversion) !== JSON.stringify(transform)) {
        throw new Error('Inconsistent IFC map conversion for ' + discipline + ' model');
      }
      registrationByDiscipline.set(discipline, { ...registration, mapConversion: transform });
    }
  }

  const converted = new Map();
  for (const discipline of DISCIPLINES) {
    const item = byDiscipline.get(discipline);
    const geometry = await convertIfcToGlb(item.buffer, { maxTriangles: 30000, coordinateToOrigin: false });
    const registration = registrationByDiscipline.get(discipline);
    const applied = applyMapConversionToMeshes(geometry.geometryMeshes, {
      target: registration.targetCrs,
      transform: registration.mapConversion,
      mapUnitToMetres: registration.mapUnitToMetres
    });
    converted.set(discipline, { geometry, applied, model: item.model });
  }

  const comparisons = [];
  for (const [left, right] of pairs) {
    const a = converted.get(left), b = converted.get(right);
    const mapUnitToMetres = registrationByDiscipline.get(left).mapUnitToMetres;
    if (mapUnitToMetres !== registrationByDiscipline.get(right).mapUnitToMetres) {
      throw new Error('Discipline models use inconsistent projected map units');
    }
    const result = detectClashes(a.geometry.geometryMeshes, b.geometry.geometryMeshes, {
      maxTriangleTests: 250000,
      maxElementPairs: 2000,
      clearanceDistance: clearanceMeters / mapUnitToMetres
    });
    const modelGeometryLimited = Boolean(a.geometry.summary.limited || b.geometry.summary.limited);
    result.summary.clearance = {
      requestedMeters: clearanceMeters,
      appliedInProjectedMapUnits: clearanceMeters / mapUnitToMetres,
      mapUnitToMetres
    };
    result.summary.modelGeometry = {
      [left]: { triangles: a.geometry.summary.triangleCount, limited: a.geometry.summary.limited },
      [right]: { triangles: b.geometry.summary.triangleCount, limited: b.geometry.summary.limited }
    };
    result.summary.modelGeometryLimited = modelGeometryLimited;
    result.summary.limited = Boolean(result.summary.limited || modelGeometryLimited);
    result.summary.coordinateRegistration = {
      targetCrs: registrationByDiscipline.get(left).targetCrs,
      validation: 'matching-target-ifc-projected-crs',
      transformsApplied: true,
      geometricallyVerified: false,
      appliedToMeshes: { [left]: a.applied, [right]: b.applied },
      notice: 'IFC MapConversion was applied to both models; field survey accuracy has not been independently verified.'
    };
    if (modelGeometryLimited) result.summary.limitations.push('One or both models were truncated by the triangle cap; this pair result is partial.');
    comparisons.push({
      disciplines: [left, right],
      models: [
        { id: a.model.id, name: a.model.original_name, discipline: left },
        { id: b.model.id, name: b.model.original_name, discipline: right }
      ],
      ...result
    });
  }

  return {
    models: DISCIPLINES.map(name => {
      const model = byDiscipline.get(name).model;
      return { id: model.id, name: model.original_name, discipline: name };
    }),
    comparisons,
    summary: {
      disciplineCount: 3,
      pairCount: comparisons.length,
      totalClashes: comparisons.reduce((sum, pair) => sum + Number(pair.summary.clashCount || 0), 0),
      limited: comparisons.some(pair => pair.summary.limited),
      fieldSurveyVerified: false
    }
  };
}

module.exports = { detectDisciplineClashMatrix, DISCIPLINES };
