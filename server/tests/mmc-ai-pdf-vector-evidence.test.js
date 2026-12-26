'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { inspectSvg } = require('../src/lib/mmc-ai/pdf-vector-evidence');

test('separates drawing paths from reusable glyph definitions and reports page coordinates', () => {
  const svg = `<svg width="100pt" height="50pt" viewBox="0 0 100 50">
    <defs><path d="M0 0 L1 1"/></defs>
    <g><path d="M 2 3 L 20 3 L 20 10 Z" stroke="black"/><use href="#glyph"/></g>
  </svg>`;
  const page = inspectSvg(svg, 1);
  assert.equal(page.page, 1);
  assert.deepEqual(page.viewBox, [0, 0, 100, 50]);
  assert.equal(page.drawingPathCount, 1);
  assert.equal(page.reusableGlyphOrSymbolPathDefinitions, 1);
  assert.equal(page.useReferenceCount, 1);
  assert.equal(page.textElementCount, 0);
  assert.equal(page.pathCommandCounts.M, 1);
  assert.equal(page.pathCommandCounts.L, 2);
  assert.equal(page.pathCommandCounts.Z, 1);
});

test('does not claim editable text or measurement eligibility for outlined PDF text', () => {
  const svg = `<svg width="20pt" height="20pt" viewBox="0 0 20 20">
    <defs><path id="glyph" d="M0 0L2 2"/></defs><use href="#glyph"/>
    <path d="M1 1L10 10"/>
  </svg>`;
  const page = inspectSvg(svg, 1);
  assert.equal(page.drawingPathCount, 1);
  assert.equal(page.textElementCount, 0);
  assert.equal(page.useReferenceCount, 1);
});

test('counts compact SVG command boundaries and lowercase relative commands', () => {
  const svg = `<svg width="20pt" height="20pt" viewBox="0 0 20 20">
    <path d="M0 0L10 0l0 5h2v3c1 1 2 2 3 3s2 2 3 3q1 1 2 2t1 1a2 2 0 0 1 1 1z"/>
  </svg>`;
  const page = inspectSvg(svg, 1);
  assert.equal(page.pathCommandCounts.M, 1);
  assert.equal(page.pathCommandCounts.L, 2); // absolute L plus relative l
  assert.equal(page.pathCommandCounts.H, 1);
  assert.equal(page.pathCommandCounts.V, 1);
  assert.equal(page.pathCommandCounts.C, 1);
  assert.equal(page.pathCommandCounts.S, 1);
  assert.equal(page.pathCommandCounts.Q, 1);
  assert.equal(page.pathCommandCounts.T, 1);
  assert.equal(page.pathCommandCounts.A, 1);
  assert.equal(page.pathCommandCounts.Z, 1);
});
