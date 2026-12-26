'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_SVG_BYTES = 35 * 1024 * 1024;
const MAX_PAGES = 100;

function countMatches(text, regex) {
  return [...text.matchAll(regex)].length;
}

function inspectSvg(svg, pageNumber) {
  if (!/<svg\\b/i.test(svg)) throw new Error('Poppler returned an invalid SVG page.');
  const viewBox = svg.match(/\\bviewBox=["']\\s*([\\d.+-]+)[ ,]+([\\d.+-]+)[ ,]+([\\d.+-]+)[ ,]+([\\d.+-]+)\\s*["']/i);
  const width = svg.match(/\\bwidth=["']([\\d.]+)(pt|mm|cm|in)?["']/i);
  const height = svg.match(/\\bheight=["']([\\d.]+)(pt|mm|cm|in)?["']/i);
  const defsStart = svg.search(/<defs\\b/i);
  const defsEndAt = defsStart >= 0 ? svg.search(/<\\/defs\\s*>/i) : -1;
  const defsEnd = defsEndAt >= 0 ? defsEndAt + svg.slice(defsEndAt).match(/^<\\/defs\\s*>/i)[0].length : defsStart;
  const definitionText = defsStart >= 0 && defsEnd > defsStart ? svg.slice(defsStart, defsEnd) : '';
  const drawingText = defsStart >= 0 && defsEnd > defsStart
    ? svg.slice(0, defsStart) + svg.slice(defsEnd)
    : svg;
  const pathCount = countMatches(drawingText, /<path\\b/gi);
  const definitionPathCount = countMatches(definitionText, /<path\\b/gi);
  const commandCounts = {};
  const pathData = [...drawingText.matchAll(/<path\\b[^>]*?\\bd=["']([^"']*)["'][^>]*>/gi)].map(match => match[1]);
  // SVG permits compact command boundaries (for example M0 0L10 0)
  // and lowercase relative commands. Count command letters, not whitespace tokens.
  const commandLetters = 'MmLlHhVvCcSsQqTtAaZz';
  for (const command of ['M', 'L', 'H', 'V', 'C', 'S', 'Q', 'T', 'A', 'Z']) {
    const pattern = new RegExp('[' + command + command.toLowerCase() + ']', 'g');
    commandCounts[command] = pathData.reduce((sum, data) => sum + countMatches(data, pattern), 0);
  }
  return {
    page: pageNumber,
    coordinateSpace: 'poppler_svg_page_user_units',
    viewBox: viewBox ? viewBox.slice(1).map(Number) : null,
    pageSize: width && height ? { width: Number(width[1]), height: Number(height[1]), unit: width[2] || height[2] || 'unspecified' } : null,
    drawingPathCount: pathCount,
    reusableGlyphOrSymbolPathDefinitions: definitionPathCount,
    useReferenceCount: countMatches(svg, /<use\\b/gi),
    textElementCount: countMatches(svg, /<text\\b/gi),
    lineElementCount: countMatches(svg, /<line\\b/gi),
    polylineElementCount: countMatches(svg, /<polyline\\b/gi),
    polygonElementCount: countMatches(svg, /<polygon\\b/gi),
    rectangleElementCount: countMatches(svg, /<rect\\b/gi),
    pathCommandCounts: commandCounts
  };
}

/**
 * Extracts a traceable vector-evidence inventory from PDF pages using
 * Poppler's SVG exporter. This is evidence extraction only: it does not
 * identify engineering elements, calibrate scale, or calculate quantities.
 */
async function extractPdfVectorEvidence(input, options = {}) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input || '');
  if (bytes.length < 5 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('Invalid PDF header');
  }
  if (bytes.length > MAX_PDF_BYTES) throw new Error('PDF exceeds vector extraction size limit');
  if (/\\/Encrypt\\b/.test(bytes.toString('latin1'))) throw new Error('Encrypted PDFs are not supported');

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mmc-pdf-vector-'));
  const inputPath = path.join(tmp, 'source.pdf');
  const outputPrefix = path.join(tmp, 'page');
  try {
    await fs.writeFile(inputPath, bytes, { mode: 0o600 });
    try {
      await execFileAsync('pdfinfo', [inputPath], {
        encoding: 'utf8', timeout: options.timeoutMs || 20000, maxBuffer: 256 * 1024,
        windowsHide: true, env: { ...process.env, LC_ALL: 'C.UTF-8' }
      });
      await execFileAsync('pdftocairo', ['-svg', inputPath, outputPrefix], {
        encoding: 'utf8', timeout: options.timeoutMs || 30000, maxBuffer: 1024 * 1024,
        windowsHide: true, env: { ...process.env, LC_ALL: 'C.UTF-8' }
      });
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        throw new Error('PDF vector extraction is unavailable: Poppler (pdfinfo and pdftocairo) is not installed.');
      }
      if (error && error.killed) throw new Error('PDF vector extraction timed out.');
      throw new Error('Poppler could not convert this PDF into vector evidence.');
    }

    const names = (await fs.readdir(tmp))
      .filter(name => /^page(?:-\\d+)?$/.test(name))
      .sort((a, b) => {
        const pageA = Number((a.match(/-(\\d+)$/) || [0, 1])[1]);
        const pageB = Number((b.match(/-(\\d+)$/) || [0, 1])[1]);
        return pageA - pageB;
      });
    if (!names.length) throw new Error('Poppler produced no SVG pages.');
    if (names.length > MAX_PAGES) throw new Error('PDF exceeds vector extraction page limit.');

    const pages = [];
    for (let index = 0; index < names.length; index++) {
      const filePath = path.join(tmp, names[index]);
      const stat = await fs.stat(filePath);
      if (stat.size > MAX_SVG_BYTES) throw new Error('An SVG page exceeds the vector evidence size limit.');
      const svg = await fs.readFile(filePath, 'utf8');
      pages.push(inspectSvg(svg, index + 1));
    }
    const totalDrawingPaths = pages.reduce((sum, page) => sum + page.drawingPathCount, 0);
    return {
      engine: 'poppler-pdftocairo-svg-evidence-v1',
      status: totalDrawingPaths > 0 ? 'vector_evidence_extracted' : 'no_vector_paths_found',
      pageCount: pages.length,
      totals: {
        drawingPathCount: totalDrawingPaths,
        reusableGlyphOrSymbolPathDefinitions: pages.reduce((sum, page) => sum + page.reusableGlyphOrSymbolPathDefinitions, 0),
        useReferenceCount: pages.reduce((sum, page) => sum + page.useReferenceCount, 0),
        textElementCount: pages.reduce((sum, page) => sum + page.textElementCount, 0)
      },
      pages,
      measurementEligible: false,
      calibration: { status: 'not_performed', scale: null, unit: null },
      limitations: [
        'Vector paths are evidence only; their engineering meaning is not inferred.',
        'Text rendered as glyph outlines may be counted as paths and is not recovered as editable text.',
        'No plan/section segmentation, dimension-to-element association, scale calibration, reinforcement interpretation, or quantity calculation is performed.'
      ]
    };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { extractPdfVectorEvidence, inspectSvg };
