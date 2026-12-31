'use strict';

/**
 * MMC AI discipline layer registry.
 * CAD layer names are preserved exactly. Name-based matches are suggestions only;
 * a reviewer must confirm a mapping before it can produce quantity records.
 */
const DISCIPLINES = Object.freeze({
  structural: { label: 'Structural', labelAr: 'إنشائي', color: '#2563eb' },
  architectural: { label: 'Architectural', labelAr: 'معماري', color: '#d97706' },
  electrical: { label: 'Electrical', labelAr: 'كهرباء', color: '#eab308' },
  mechanical: { label: 'Mechanical', labelAr: 'ميكانيك', color: '#0d9488' }
});

const TOKENS = Object.freeze({
  structural: ['STR', 'STRUCT', 'STRUCTURAL', 'CONC', 'CONCRETE', 'REBAR', 'REINFORC', 'FOUND', 'FOOTING', 'COLUMN', 'BEAM', 'SLAB', 'SHEAR', 'RC'],
  architectural: ['ARCH', 'A-WALL', 'WALL', 'PARTITION', 'DOOR', 'WINDOW', 'FLOOR', 'CEILING', 'FINISH', 'ROOM', 'ELEV'],
  electrical: ['ELEC', 'ELECT', 'LIGHT', 'LAMP', 'POWER', 'SOCKET', 'OUTLET', 'CABLE', 'TRAY', 'CONDUIT', 'PANEL', 'SWITCH', 'ELV'],
  mechanical: ['MECH', 'HVAC', 'DUCT', 'PIPE', 'PLUMB', 'DRAIN', 'SANIT', 'FIRE', 'SPRINK', 'CHW', 'CHILL', 'VENT', 'FCU', 'AHU']
});

function suggestDiscipline(layerName) {
  if (typeof layerName !== 'string' || !layerName.trim()) {
    return { discipline: null, confidence: 'none', matchedTokens: [], requiresConfirmation: true };
  }
  const normalized = layerName.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const matches = Object.entries(TOKENS).map(([discipline, tokens]) => ({
    discipline,
    matchedTokens: tokens.filter(token => new RegExp('(^|_)' + token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(_|$)').test(normalized))
  })).filter(item => item.matchedTokens.length);
  if (matches.length !== 1) {
    return { discipline: null, confidence: matches.length ? 'ambiguous' : 'none', candidates: matches.map(x => x.discipline), matchedTokens: matches.flatMap(x => x.matchedTokens), requiresConfirmation: true };
  }
  return { discipline: matches[0].discipline, confidence: 'suggested', matchedTokens: matches[0].matchedTokens, requiresConfirmation: true };
}

function classifyLayers(layerNames, confirmedMappings = {}) {
  if (!Array.isArray(layerNames)) throw new TypeError('layerNames must be an array');
  return [...new Set(layerNames.map(name => String(name || '0')))].sort().map(layerName => {
    const confirmed = confirmedMappings[layerName];
    if (confirmed) {
      if (!Object.prototype.hasOwnProperty.call(DISCIPLINES, confirmed.discipline)) throw new TypeError('unsupported discipline for layer ' + layerName);
      if (typeof confirmed.system !== 'string' || !confirmed.system.trim()) throw new TypeError('system is required for confirmed layer ' + layerName);
      if (typeof confirmed.description !== 'string' || !confirmed.description.trim()) throw new TypeError('description is required for confirmed layer ' + layerName);
      if (!['length', 'area', 'count'].includes(confirmed.measureAs)) throw new TypeError('measureAs must be length, area or count for layer ' + layerName);
      return { layerName, ...confirmed, source: 'reviewer_confirmed', requiresConfirmation: false };
    }
    return { layerName, ...suggestDiscipline(layerName), source: 'name_suggestion', measureAs: null, system: null, description: null };
  });
}

function summarizeDisciplineLayers(classifications) {
  if (!Array.isArray(classifications)) throw new TypeError('classifications must be an array');
  const result = Object.fromEntries(Object.keys(DISCIPLINES).map(key => [key, { ...DISCIPLINES[key], layerCount: 0, confirmedLayerCount: 0, pendingLayerCount: 0 }]));
  let unclassifiedLayerCount = 0;
  for (const item of classifications) {
    if (!item || !item.layerName) throw new TypeError('each classification requires layerName');
    if (!result[item.discipline]) { unclassifiedLayerCount++; continue; }
    result[item.discipline].layerCount++;
    if (item.requiresConfirmation === false && item.source === 'reviewer_confirmed') result[item.discipline].confirmedLayerCount++;
    else result[item.discipline].pendingLayerCount++;
  }
  return { disciplines: result, unclassifiedLayerCount, readyForQuantityCount: classifications.filter(x => x && x.source === 'reviewer_confirmed' && x.requiresConfirmation === false && x.measureAs).length };
}

module.exports = { DISCIPLINES, suggestDiscipline, classifyLayers, summarizeDisciplineLayers };
