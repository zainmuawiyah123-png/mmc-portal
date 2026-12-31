'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { suggestDiscipline, classifyLayers, summarizeDisciplineLayers } = require('../src/lib/mmc-ai/discipline-layer-registry');

test('suggests the four engineering disciplines without silently confirming a CAD layer', () => {
  for (const [layer, discipline] of [['S-REBAR', 'structural'], ['A-WALL', 'architectural'], ['E-LIGHT', 'electrical'], ['M-HVAC-DUCT', 'mechanical']]) {
    const result = suggestDiscipline(layer);
    assert.equal(result.discipline, discipline);
    assert.equal(result.requiresConfirmation, true);
  }
});

test('keeps ambiguous and unknown layers pending', () => {
  assert.equal(suggestDiscipline('GENERAL').discipline, null);
  assert.equal(suggestDiscipline('MEP-PIPE-STR').confidence, 'ambiguous');
});

test('only reviewer-confirmed mappings become quantity-ready', () => {
  const rows = classifyLayers(['S-REBAR', 'A-WALL', 'E-LIGHT', 'M-HVAC-DUCT', '0'], {
    'S-REBAR': { discipline: 'structural', system: 'reinforcement', description: 'Reinforcement bars', measureAs: 'length' }
  });
  const summary = summarizeDisciplineLayers(rows);
  assert.equal(summary.disciplines.structural.confirmedLayerCount, 1);
  assert.equal(summary.readyForQuantityCount, 1);
  assert.equal(summary.unclassifiedLayerCount, 1);
});
