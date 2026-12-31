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


test('parses Poppler bbox-layout words with page coordinates and XML entities', () => {
  const { parseBboxLayout } = require('../src/lib/mmc-ai/pdf-poppler-text');
  const xml = `<doc><page width="1684" height="2384"><flow><block><line xMin="10" yMin="20" xMax="90" yMax="35"><word xMin="10" yMin="20" xMax="40" yMax="35">SECTION</word><word xMin="45" yMin="20" xMax="90" yMax="35">A&amp;A</word></line></block></flow></page></doc>`;
  const result = parseBboxLayout(xml);
  assert.equal(result.pageCount, 1);
  assert.equal(result.wordCount, 2);
  assert.equal(result.pages[0].width, 1684);
  assert.equal(result.pages[0].height, 2384);
  assert.equal(result.pages[0].lines[0].text, 'SECTION A&A');
  assert.deepEqual(result.pages[0].words[0], {
    text: 'SECTION', xMin: 10, yMin: 20, xMax: 40, yMax: 35
  });
  assert.equal(result.truncated, false);
});

test('bounds Poppler bbox-layout word collection', () => {
  const { parseBboxLayout } = require('../src/lib/mmc-ai/pdf-poppler-text');
  const xml = `<doc><page width="100" height="100"><line><word xMin="0" yMin="0" xMax="5" yMax="5">one</word><word xMin="6" yMin="0" xMax="10" yMax="5">two</word></line></page></doc>`;
  const result = parseBboxLayout(xml, { maxWords: 1 });
  assert.equal(result.wordCount, 1);
  assert.equal(result.truncated, true);
  assert.equal(result.pages[0].lines[0].text, 'one');
});
