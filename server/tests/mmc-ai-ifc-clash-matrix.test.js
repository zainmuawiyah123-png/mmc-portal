'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { detectDisciplineClashMatrix } = require('../src/lib/mmc-ai/ifc-clash-matrix');

function fixtures() {
  const models = ['architecture', 'structural', 'hvac'].map((discipline, i) => ({
    id: 'model-' + i, original_name: discipline + '.ifc', model_format: 'ifc', discipline,
    model_reference: 'Project CRS / Origin 01'
  }));
  const buffers = models.map((_, i) => Buffer.from('IFC-' + i));
  return { models, buffers };
}

test('runs all three discipline pairings with registered transforms applied before geometry comparison', async () => {
  const { models, buffers } = fixtures();
  const converted = [], applied = [], compared = [];
  const result = await detectDisciplineClashMatrix({
    models, buffers, clearanceMeters: 0.05,
    convertIfcToGlb: async buffer => {
      converted.push(buffer.toString());
      return { geometryMeshes: [{ id: buffer.toString() }], summary: { triangleCount: 12, limited: false } };
    },
    assertSharedCoordinateReference: (a, b) => ({
      targetCrs: 'EPSG:1234', mapUnitToMetres: 1,
      mapConversionA: [a.id === 'model-0' ? 100 : a.id === 'model-1' ? 200 : 300, 0, 0, 1, 0, 1],
      mapConversionB: [b.id === 'model-0' ? 100 : b.id === 'model-1' ? 200 : 300, 0, 0, 1, 0, 1]
    }),
    applyMapConversionToMeshes: (meshes, options) => {
      applied.push({ id: meshes[0].id, transform: options.transform });
      return { applied: true };
    },
    detectClashes: (a, b, options) => {
      compared.push({ a: a[0].id, b: b[0].id, options });
      return { clashes: [], summary: { clashCount: 0, limitations: [], limited: false } };
    }
  });
  assert.deepEqual(converted.sort(), ['IFC-0', 'IFC-1', 'IFC-2']);
  assert.equal(applied.length, 3);
  assert.equal(compared.length, 3);
  assert.deepEqual(result.comparisons.map(x => x.disciplines), [
    ['architecture', 'structural'], ['architecture', 'hvac'], ['structural', 'hvac']
  ]);
  assert.equal(result.summary.pairCount, 3);
  assert.equal(result.summary.fieldSurveyVerified, false);
  assert.ok(compared.every(x => x.options.clearanceDistance === 0.05));
});

test('rejects missing, duplicate or mislabeled discipline models', async () => {
  const { models, buffers } = fixtures();
  const dependencies = {
    convertIfcToGlb: async () => ({ geometryMeshes: [], summary: { triangleCount: 0, limited: false } }),
    detectClashes: () => ({ clashes: [], summary: { clashCount: 0, limitations: [], limited: false } }),
    assertSharedCoordinateReference: () => ({ targetCrs: 'EPSG:1234', mapUnitToMetres: 1, mapConversionA: [0,0,0,1,0,1], mapConversionB: [0,0,0,1,0,1] }),
    applyMapConversionToMeshes: () => ({ applied: true })
  };
  await assert.rejects(detectDisciplineClashMatrix({ models: models.slice(0, 2), buffers: buffers.slice(0, 2), ...dependencies }), /Exactly three/);
  const duplicate = models.map(x => ({ ...x }));
  duplicate[2].discipline = 'structural';
  await assert.rejects(detectDisciplineClashMatrix({ models: duplicate, buffers, ...dependencies }), /exactly one Architecture/);
});

test('accepts the UI architectural discipline alias as Architecture', async () => {
  const { models, buffers } = fixtures();
  models[0].discipline = 'architectural';
  let conversions = 0;
  const result = await detectDisciplineClashMatrix({
    models, buffers,
    convertIfcToGlb: async () => { conversions++; return { geometryMeshes: [], summary: { triangleCount: 0, limited: false } }; },
    detectClashes: () => ({ clashes: [], summary: { clashCount: 0, limitations: [], limited: false } }),
    assertSharedCoordinateReference: (a, b) => ({
      targetCrs: 'EPSG:1234', mapUnitToMetres: 1,
      mapConversionA: [0,0,0,1,0,1], mapConversionB: [0,0,0,1,0,1]
    }),
    applyMapConversionToMeshes: () => ({ applied: true })
  });
  assert.equal(conversions, 3);
  assert.equal(result.models[0].discipline, 'architecture');
  assert.equal(result.summary.pairCount, 3);
});

test('rejects invalid clearance rather than silently coercing it', async () => {
  const { models, buffers } = fixtures();
  await assert.rejects(detectDisciplineClashMatrix({
    models, buffers, clearanceMeters: -1,
    convertIfcToGlb: async () => ({}), detectClashes: () => ({}),
    assertSharedCoordinateReference: () => ({}), applyMapConversionToMeshes: () => ({})
  }), /Clearance/);
});
