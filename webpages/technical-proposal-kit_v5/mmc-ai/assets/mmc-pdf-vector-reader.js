(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MmcPdf = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PDFJS_VERSION = '3.11.174';
  const PDFJS_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/' + PDFJS_VERSION + '/';
  const PT_TO_MM = 25.4 / 72;
  const SCALE_SET = new Set([1, 2, 5, 10, 20, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000, 1250, 1500, 2000, 2500, 5000]);

  function loadPdfJs() {
    if (typeof window === 'undefined') return Promise.reject(new Error('pdf.js must be passed in when not running in a browser'));
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (window.__mmcPdfJsPromise) return window.__mmcPdfJsPromise;
    const base = window.MMC_PDFJS_BASE || PDFJS_BASE;
    window.__mmcPdfJsPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = base + 'pdf.min.js';
      s.onload = () => {
        if (!window.pdfjsLib) return reject(new Error('pdf.js failed to initialise'));
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.js';
        resolve(window.pdfjsLib);
      };
      s.onerror = () => { window.__mmcPdfJsPromise = null; reject(new Error('Could not load pdf.js (' + base + 'pdf.min.js). Check the internet connection, or host pdf.min.js / pdf.worker.min.js locally and set window.MMC_PDFJS_BASE.')); };
      document.head.appendChild(s);
    });
    return window.__mmcPdfJsPromise;
  }

  // ── scale + text hints ──────────────────────────────────────────────
  function detectScales(strings) {
    const found = new Map();
    const bump = (d, labelled) => {
      if (!SCALE_SET.has(d) || d === 1) return;
      const f = found.get(d) || { denominator: d, count: 0, labelled: false };
      f.count++; if (labelled) f.labelled = true; found.set(d, f);
    };
    const labelled = /(?:SCALE|SC\.?|مقياس(?:\s*الرسم)?|المقياس)\s*[:=\-]?\s*1\s*[:/]\s*(\d{1,5})/gi;
    const bare = /(?<![\d.:/])1\s*[:/]\s*(\d{2,4})(?![\d.:])/g;
    for (const s of strings) {
      let m; labelled.lastIndex = 0; bare.lastIndex = 0;
      while ((m = labelled.exec(s))) bump(Number(m[1]), true);
      while ((m = bare.exec(s))) bump(Number(m[1]), false);
    }
    return Array.from(found.values()).sort((a, b) => (b.labelled - a.labelled) || (b.count - a.count));
  }
  function detectHints(strings, page) {
    const hints = [];
    const toM = (v, unit) => { const n = Number(v); if (!Number.isFinite(n)) return null; if (/mm/i.test(unit || '')) return n / 1000; if (/cm/i.test(unit || '')) return n / 100; if (!unit && n >= 100) return n / 1000; return n; };
    const h = /(?:CLEAR\s+HEIGHT|CEILING\s+HEIGHT|STOREY\s+HEIGHT|FLOOR\s+HEIGHT|WALL\s+HEIGHT|\bH\b|ارتفاع(?:\s+الطابق|\s+الجدار|\s+السقف)?)\s*[=:]?\s*(\d+(?:\.\d+)?)\s*(mm|cm|m|م)?/i;
    const t = /(?:THK\.?|THICKNESS|\bT\b|سماكة|سمك)\s*[=:]?\s*(\d+(?:\.\d+)?)\s*(mm|cm|m|م)?/i;
    for (const s of strings) {
      let m = h.exec(s); if (m) { const v = toM(m[1], m[2]); if (v && v > 0.5 && v < 30) hints.push({ kind: 'height', valueM: v, text: s.slice(0, 80), page }); }
      m = t.exec(s); if (m) { const v = toM(m[1], m[2]); if (v && v >= 0.05 && v <= 2) hints.push({ kind: 'thickness', valueM: v, text: s.slice(0, 80), page }); }
    }
    return hints;
  }

  // ── path extraction ─────────────────────────────────────────────────
  const mul = (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
  ];
  const ap = (m, x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
  const hex2 = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  function colourName(c) {
    if (!c) return 'PDF-COLOR-000000';
    let [r, g, b] = c;
    if (r <= 1 && g <= 1 && b <= 1 && !(Number.isInteger(r) && Number.isInteger(g) && Number.isInteger(b) && (r + g + b) > 3)) { r *= 255; g *= 255; b *= 255; }
    return 'PDF-COLOR-' + (hex2(r) + hex2(g) + hex2(b)).toUpperCase();
  }

  async function extractPagePaths(page, pdfjsLib, opts) {
    const OPS = pdfjsLib.OPS;
    const ol = await page.getOperatorList();
    let ocConfig = null;
    try { ocConfig = await page.pdfDocument?.getOptionalContentConfig?.(); } catch (_) { /* optional */ }
    const ocName = id => { try { const g = ocConfig && ocConfig.getGroup && ocConfig.getGroup(id); return g && g.name ? String(g.name) : null; } catch (_) { return null; } };

    let ctm = [1, 0, 0, 1, 0, 0]; const stack = [];
    let stroke = [0, 0, 0], fill = [0, 0, 0];
    const mc = []; // marked-content stack: layer name or null
    let pending = [], cur = null;
    const out = [];
    const layerNow = (useFill) => { for (let i = mc.length - 1; i >= 0; i--) if (mc[i]) return 'OC:' + mc[i]; return colourName(useFill ? fill : stroke); };
    const startSub = p => { cur = { pts: [p], closed: false }; pending.push(cur); };

    const commit = (kind, closeFirst) => {
      const useFill = kind === 'fill';
      const layer = layerNow(useFill);
      for (const sp of pending) {
        if (closeFirst) sp.closed = true;
        if (sp.pts.length >= 2) out.push({ pts: sp.pts, closed: sp.closed, layer, filled: kind !== 'stroke' });
      }
      pending = []; cur = null;
    };

    for (let i = 0; i < ol.fnArray.length; i++) {
      const fn = ol.fnArray[i], args = ol.argsArray[i];
      switch (fn) {
        case OPS.save: stack.push(ctm.slice()); break;
        case OPS.restore: if (stack.length) ctm = stack.pop(); break;
        case OPS.transform: ctm = mul(ctm, args); break;
        case OPS.setStrokeRGBColor: stroke = [args[0], args[1], args[2]]; break;
        case OPS.setFillRGBColor: fill = [args[0], args[1], args[2]]; break;
        case OPS.setStrokeGray: stroke = [args[0], args[0], args[0]]; break;
        case OPS.setFillGray: fill = [args[0], args[0], args[0]]; break;
        case OPS.beginMarkedContentProps: {
          let name = null;
          if (args && args[0] === 'OC') { const id = typeof args[1] === 'string' ? args[1] : (args[1] && args[1].id); if (id) name = ocName(id); }
          mc.push(name); break;
        }
        case OPS.beginMarkedContent: mc.push(null); break;
        case OPS.endMarkedContent: mc.pop(); break;
        case OPS.constructPath: {
          const ops = args[0], c = args[1]; let k = 0;
          for (const op of ops) {
            if (op === OPS.moveTo) { startSub(ap(ctm, c[k], c[k + 1])); k += 2; }
            else if (op === OPS.lineTo) { if (!cur) startSub(ap(ctm, c[k], c[k + 1])); else cur.pts.push(ap(ctm, c[k], c[k + 1])); k += 2; }
            else if (op === OPS.curveTo || op === OPS.curveTo2 || op === OPS.curveTo3) {
              const n = op === OPS.curveTo ? 6 : 4; const last = [c[k + n - 2], c[k + n - 1]];
              if (!cur) startSub(ap(ctm, last[0], last[1])); else {
                // flatten the bezier with 6 samples (control points only for length fidelity)
                const p0 = cur.pts[cur.pts.length - 1];
                const q = []; for (let j = 0; j < n; j += 2) q.push(ap(ctm, c[k + j], c[k + j + 1]));
                const p1 = op === OPS.curveTo ? q[0] : op === OPS.curveTo2 ? p0 : q[0];
                const p2 = op === OPS.curveTo ? q[1] : op === OPS.curveTo2 ? q[0] : q[1];
                const p3 = q[q.length - 1];
                for (let s = 1; s <= 6; s++) { const t = s / 6, u = 1 - t; cur.pts.push({ x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x, y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y }); }
                cur.curved = true;
              }
              k += n;
            }
            else if (op === OPS.closePath) { if (cur) cur.closed = true; cur = null; }
            else if (op === OPS.rectangle) {
              const x = c[k], y = c[k + 1], w = c[k + 2], h = c[k + 3]; k += 4;
              const sp = { pts: [ap(ctm, x, y), ap(ctm, x + w, y), ap(ctm, x + w, y + h), ap(ctm, x, y + h)], closed: true };
              pending.push(sp); cur = null;
            }
          }
          break;
        }
        case OPS.stroke: commit('stroke', false); break;
        case OPS.closeStroke: commit('stroke', true); break;
        case OPS.fill: case OPS.eoFill: commit('fill', false); break;
        case OPS.fillStroke: case OPS.eoFillStroke: commit('fillStroke', false); break;
        case OPS.closeFillStroke: case OPS.closeEOFillStroke: commit('fillStroke', true); break;
        case OPS.endPath: pending = []; cur = null; break;
        default: break;
      }
      if (out.length > opts.maxPaths) break;
    }
    return out;
  }

  // Assemble separate 2-point segments of one layer into closed loops (every node touched by exactly two segments).
  function closeLoops(segs, tolPt) {
    const q = v => Math.round(v / tolPt);
    const key = p => q(p.x) + ',' + q(p.y);
    const nodes = new Map(); const edges = segs.map((s, i) => ({ i, a: key(s.pts[0]), b: key(s.pts[1]), s }));
    for (const e of edges) { for (const k of [e.a, e.b]) { const n = nodes.get(k) || []; n.push(e); nodes.set(k, n); } }
    const used = new Set(), loops = [];
    for (const e0 of edges) {
      if (used.has(e0.i)) continue;
      // walk
      const comp = [], stackE = [e0], seenE = new Set([e0.i]); let ok = true;
      while (stackE.length) {
        const e = stackE.pop(); comp.push(e);
        for (const k of [e.a, e.b]) { const n = nodes.get(k); if (n.length !== 2) ok = false; for (const f of n) if (!seenE.has(f.i)) { seenE.add(f.i); stackE.push(f); } }
        if (comp.length > 5000) { ok = false; break; }
      }
      comp.forEach(e => used.add(e.i));
      if (!ok || comp.length < 3 || comp.some(e => e.a === e.b)) continue;
      // order the ring
      const byNode = new Map(); for (const e of comp) { for (const k of [e.a, e.b]) { const a = byNode.get(k) || []; a.push(e); byNode.set(k, a); } }
      const ring = []; let e = comp[0], at = e.a, guard = 0; const startKey = e.a;
      ring.push(e.s.pts[0]);
      let nextKey = e.b, prev = e;
      while (nextKey !== startKey && guard++ <= comp.length + 2) {
        const pt = prev.b === nextKey ? prev.s.pts[1] : prev.s.pts[0];
        ring.push(pt);
        const cand = byNode.get(nextKey).find(x => x !== prev); if (!cand) { ring.length = 0; break; }
        nextKey = cand.a === nextKey ? cand.b : cand.a; prev = cand;
      }
      void at;
      if (ring.length === comp.length) loops.push({ pts: ring, loopOf: comp.map(x => x.i) });
    }
    return loops;
  }

  const bbox = pts => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const p of pts) { a = Math.min(a, p.x); b = Math.min(b, p.y); c = Math.max(c, p.x); d = Math.max(d, p.y); } return { minx: a, miny: b, maxx: c, maxy: d }; };
  const lenOf = (pts, closed) => { let s = 0; for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += Math.hypot(b.x - a.x, b.y - a.y); } return s; };
  const areaOf = pts => { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a.x * b.y - b.x * a.y; } return Math.abs(s) / 2; };

  async function readPdfDrawing(data, options = {}) {
    const pdfjsLib = options.pdfjsLib || await loadPdfJs();
    const maxRows = options.maxRows || 250000, maxPaths = options.maxPaths || 400000;
    const bytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice ? data.slice(0) : data);
    const doc = await pdfjsLib.getDocument({ data: bytes, useSystemFonts: true, isEvalSupported: false, verbosity: 0 }).promise;
    const pageNumbers = (options.pages && options.pages.length) ? options.pages : Array.from({ length: doc.numPages }, (_, i) => i + 1);
    const userScale = Number(options.scaleDenominator) > 0 ? Number(options.scaleDenominator) : null;
    const result = { engine: 'mmc-pdf-vector-reader-v1', pageCount: doc.numPages, pages: [], rows: [], layers: [], hints: [], warnings: [], limitations: [] };
    let rowIndex = 0; const seen = new Set();
    const k = (x, y) => x.toFixed(3) + ',' + y.toFixed(3);
    // PDF pages are separate sheet coordinate spaces; do not combine their extents.

    for (const pn of pageNumbers) {
      if (options.onProgress) options.onProgress({ page: pn, of: pageNumbers.length });
      const page = await doc.getPage(pn);
      const vp = page.getViewport({ scale: 1, rotation: 0 });
      const tc = await page.getTextContent();
      const strings = tc.items.map(i => i.str).filter(Boolean);
      const joined = [strings.join(' ')];
      const candidates = detectScales(strings.concat(joined));
      const pageOverride = options.pageScales && Number(options.pageScales[pn]) > 0 ? Number(options.pageScales[pn]) : null;
      const denominator = pageOverride || userScale || (candidates[0] && candidates[0].denominator) || null;
      const mPerPt = denominator ? PT_TO_MM * denominator / 1000 : null;
      const textLabels = denominator ? tc.items.filter(i => i.str && String(i.str).trim()).slice(0, 12000).map(i => ({ text: String(i.str).trim().slice(0, 160), xM: r((Number(i.transform?.[4]) + Number(i.width || 0) / 2) * mPerPt), yM: r((Number(i.transform?.[5]) + Number(i.height || 0) / 2) * mPerPt), widthM: r(Number(i.width || 0) * mPerPt), heightM: r(Number(i.height || 0) * mPerPt) })) : [];
      const info = { pageNumber: pn, widthPt: r(vp.width), heightPt: r(vp.height), paperMm: [r(vp.width * PT_TO_MM), r(vp.height * PT_TO_MM)], textItems: strings.length, textLabels, metresPerPoint: mPerPt, scale: { used: denominator, source: pageOverride ? 'page_override' : (userScale ? 'global_user' : (denominator ? 'detected' : 'missing')), candidates }, pathsRead: 0, rows: 0, sheetFrameCandidates: 0 };
      result.pages.push(info);
      result.hints.push(...detectHints(strings, pn));
      if (!denominator) { info.skipped = 'scale_required'; continue; }

      const paths = await extractPagePaths(page, pdfjsLib, { maxPaths });
      info.pathsRead = paths.length;
      if (paths.length >= maxPaths) result.warnings.push('Page ' + pn + ': path limit reached (' + maxPaths + ') — drawing is very dense; results are partial.');
      const mPerPt = PT_TO_MM * denominator / 1000;

      // split: loops from stray 2-point segments, per layer
      const segsByLayer = new Map(), items = [];
      let pageMinX = Infinity, pageMinY = Infinity, pageMaxX = -Infinity, pageMaxY = -Infinity;
      for (const p of paths) {
        // drop page frame / tiny noise
        const bb = bbox(p.pts), w = bb.maxx - bb.minx, h = bb.maxy - bb.miny;
        if (p.closed && w >= vp.width * 0.9 && h >= vp.height * 0.9) { info.sheetFrameCandidates++; continue; }
        if (Math.max(w, h) < 0.3) continue;
        if (!p.closed && p.pts.length === 2 && !p.filled) { const a = segsByLayer.get(p.layer) || []; a.push(p); segsByLayer.set(p.layer, a); continue; }
        items.push(p);
      }
      for (const [layer, segs] of segsByLayer) {
        const loops = closeLoops(segs, 0.3);
        const inLoop = new Set(); loops.forEach(l => l.loopOf.forEach(i => inLoop.add(i)));
        loops.forEach(l => items.push({ pts: l.pts, closed: true, layer, filled: false, fromLines: true }));
        segs.forEach((s, i) => { if (!inLoop.has(i)) items.push(s); });
      }

      for (const p of items) {
        if (rowIndex >= maxRows) { if (!result.warnings.some(w => w.startsWith('Global row limit'))) result.warnings.push('Global row limit reached (' + maxRows + ') — remaining paths ignored; results are incomplete.'); break; }
        const rawBox = bbox(p.pts);
        const edgeX = vp.width * 0.012, edgeY = vp.height * 0.012;
        const nearLeft = rawBox.minx <= edgeX, nearRight = rawBox.maxx >= vp.width - edgeX;
        const nearTop = rawBox.miny <= edgeY, nearBottom = rawBox.maxy >= vp.height - edgeY;
        const horizontalSheetEdge = (nearTop || nearBottom) && (rawBox.maxx - rawBox.minx) >= vp.width * 0.82 && (rawBox.maxy - rawBox.miny) <= vp.height * 0.025;
        const verticalSheetEdge = (nearLeft || nearRight) && (rawBox.maxy - rawBox.miny) >= vp.height * 0.82 && (rawBox.maxx - rawBox.minx) <= vp.width * 0.025;
        const sheetFrameCandidate = horizontalSheetEdge || verticalSheetEdge ||
          (p.closed && (rawBox.maxx - rawBox.minx) >= vp.width * 0.90 && (rawBox.maxy - rawBox.miny) >= vp.height * 0.90);
        if (sheetFrameCandidate) info.sheetFrameCandidates++;
        let pts = p.pts.map(q => ({ x: q.x * mPerPt, y: q.y * mPerPt }));
        let closed = p.closed;
        if (!closed && pts.length > 2 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.3 * mPerPt) { pts.pop(); closed = true; }
        if (closed && pts.length > 2 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-9) pts.pop();
        if (pts.length < 2) continue;
        const sig = p.layer + '|' + (closed ? 'c' : 'o') + '|' + (pts.length === 2 ? [k(pts[0].x, pts[0].y), k(pts[1].x, pts[1].y)].sort().join('>') : pts.map(q => k(q.x, q.y)).sort().join(';'));
        if (seen.has(sig)) continue; seen.add(sig);
        const row = { entity: pts.length === 2 && !closed ? 'LINE' : 'LWPOLYLINE', entityIndex: rowIndex++, layer: p.layer, page: pn, source: 'pdf_vector' };
        if (sheetFrameCandidate) row.reviewFlags = ['possible_sheet_border_or_frame'];
        const per = lenOf(pts, closed);
        if (row.entity === 'LINE') { row.geometry = { type: 'LINE', start: pts[0], end: pts[1] }; }
        else { row.geometry = { type: 'LWPOLYLINE', vertices: pts, closed }; row.closed = closed; row.length_m = per; if (closed) row.area_m2 = areaOf(pts); }
        if (p.curved) row.curvesFlattened = true;
        row.quantity = per; row.unit = 'm';
        result.rows.push(row); info.rows++;
        if (!sheetFrameCandidate) {
          const bb = bbox(pts); pageMinX = Math.min(pageMinX, bb.minx); pageMinY = Math.min(pageMinY, bb.miny); pageMaxX = Math.max(pageMaxX, bb.maxx); pageMaxY = Math.max(pageMaxY, bb.maxy);
        }
      }
      info.extent = Number.isFinite(pageMinX) ? { widthM: r(pageMaxX - pageMinX), heightM: r(pageMaxY - pageMinY) } : null;
      if (info.extent) {
        const expectedWidthM = vp.width * PT_TO_MM * denominator / 1000;
        const expectedHeightM = vp.height * PT_TO_MM * denominator / 1000;
        const direct = Math.abs(info.extent.widthM / expectedWidthM - 1) <= 0.035 && Math.abs(info.extent.heightM / expectedHeightM - 1) <= 0.035;
        const swapped = Math.abs(info.extent.widthM / expectedHeightM - 1) <= 0.035 && Math.abs(info.extent.heightM / expectedWidthM - 1) <= 0.035;
        info.extentLikelySheetBounds = direct || swapped;
        info.expectedSheetExtentM = { widthM: r(expectedWidthM), heightM: r(expectedHeightM) };
      }
    }
    const by = new Map();
    for (const row of result.rows) { const l = by.get(row.layer) || { layer: row.layer, count: 0, length_m: 0, area_m2: 0 }; l.count++; l.length_m += row.quantity || 0; l.area_m2 += row.area_m2 || 0; by.set(row.layer, l); }
    result.layers = Array.from(by.values()).sort((a, b) => b.count - a.count);
    result.extent = null;
    result.pageExtents = result.pages.map(p => ({ page: p.pageNumber, extent: p.extent }));
    result.metresPerUnit = 1; // geometry is already in metres
    if (!result.rows.length && !result.pages.some(p => p.skipped)) {
      result.warnings.push('No vector geometry found. This PDF is probably scanned / raster — a vector (CAD-exported) PDF or a DXF is required.');
    }
    result.limitations = [
      'Vector PDFs only — scanned / raster drawings need OCR + computer vision (not enabled).',
      'PDF layers are used when the file carries them; otherwise geometry is grouped by colour (PDF-COLOR-RRGGBB) — map each colour to a discipline/category.',
      'Scale comes from the text on the sheet or from the engineer; wrong scale means wrong quantities — verify the reported drawing extent.',
      'Curves are flattened; hatch patterns and fills are not measured as areas; duplicated overlapping paths are removed.',
      'All rows are needs_review.'
    ];
    return result;
  }
  function r(n) { return Number(Number(n).toFixed(4)); }

  // Renders one page (unrotated user space, so geometry rows overlay exactly) and returns the mapping data.
  async function renderPagePreview(data, pageNumber, canvas, maxWidth, pdfjsLib) {
    const lib = pdfjsLib || await loadPdfJs();
    const bytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice(0));
    const doc = await lib.getDocument({ data: bytes, verbosity: 0 }).promise;
    const page = await doc.getPage(pageNumber || 1);
    const base = page.getViewport({ scale: 1, rotation: 0 });
    const scale = Math.min(3, (maxWidth || 900) / base.width);
    const vp = page.getViewport({ scale, rotation: 0 });
    canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, background: '#ffffff' }).promise;
    return { pageCount: doc.numPages, scale, widthPt: base.width, heightPt: base.height, view: page.view };
  }

  return { PDFJS_VERSION, loadPdfJs, readPdfDrawing, renderPagePreview, detectScales, detectHints, closeLoops };
});