'use strict';

/**
 * Joins IFC tessellated geometry rows to the IFC STEP inventory and declared
 * IfcElementQuantity rows using GlobalId, with same-file ExpressID fallback
 * only when geometry has no GlobalId. Reported QTO and calculated mesh
 * measurements remain separate and never overwrite one another.
 */
const LENGTH_TO_METRES = { m: 1, cm: 0.01, mm: 0.001, dm: 0.1, dam: 10, hm: 100, km: 1000, um: 1e-6, nm: 1e-9 };

function explicitLengthProperty(element, aliases) {
  const matches = [];
  for (const set of element.propertySets || []) {
    for (const property of set.properties || []) {
      const name = String(property.name || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
      if (!aliases.includes(name)) continue;
      const value = property.value;
      if (!value || typeof value !== 'object' || !/LENGTHMEASURE$/i.test(String(value.type || ''))) continue;
      // A property-level unit override must be resolved explicitly; never
      // silently interpret it using the project's default length unit.
      if (property.unitRef !== null && property.unitRef !== undefined) {
        matches.push({ name: property.name, invalidUnitOverride: true, unitRef: property.unitRef, propertySet: set.name || null });
        continue;
      }
      const numeric = Number(value.value);
      if (Number.isFinite(numeric) && numeric > 0) matches.push({ name: property.name, value: numeric, propertySet: set.name || null });
    }
  }
  if (!matches.length) return { value: null, reason: 'missing-explicit-length-property' };
  if (matches.some(x => x.invalidUnitOverride)) return { value: null, reason: 'unresolved-property-unit-override', matches };
  const distinct = [...new Set(matches.map(x => x.value))];
  if (distinct.length !== 1) return { value: null, reason: 'conflicting-explicit-length-properties', matches };
  return { value: distinct[0], evidence: matches };
}

function deriveConservativeSemanticTakeoff(element, inspection) {
  if (!element || !['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCSLAB', 'IFCBEAM', 'IFCCOLUMN', 'IFCDOOR', 'IFCWINDOW', 'IFCDUCTSEGMENT', 'IFCPIPESEGMENT'].includes(element.type)) return null;
  const isDoorOrWindow = element.type === 'IFCDOOR' || element.type === 'IFCWINDOW';
  const isSlab = element.type === 'IFCSLAB';
  const isBeam = element.type === 'IFCBEAM';
  const isColumn = element.type === 'IFCCOLUMN';
  const isFrameMember = isBeam || isColumn;
  const isDuct = element.type === 'IFCDUCTSEGMENT';
  const isPipe = element.type === 'IFCPIPESEGMENT';
  const isServiceRun = isDuct || isPipe;
  const unit = String(inspection.lengthUnit || '').toLowerCase();
  const factor = Number.isFinite(inspection.lengthUnitToMetres) && inspection.lengthUnitToMetres > 0 ? inspection.lengthUnitToMetres : LENGTH_TO_METRES[unit];
  if (isDoorOrWindow) {
    const width = explicitLengthProperty(element, ['width', 'overallwidth', 'doorwidth', 'windowwidth']);
    const height = explicitLengthProperty(element, ['height', 'overallheight', 'doorheight', 'windowheight']);
    if (!factor) return { status: 'not-calculated-unsupported-project-length-unit', ruleId: 'OPENING-DOOR-WINDOW-AREA', reviewRequired: true };
    if (!width.value || !height.value) return {
      status: 'not-calculated-insufficient-explicit-dimensions',
      ruleId: 'OPENING-DOOR-WINDOW-AREA',
      missingEvidence: [width, height].filter(x => !x.value).map(x => x.reason),
      reviewRequired: true
    };
    const grossAreaM2 = width.value * factor * height.value * factor;
    return {
      status: 'calculated-door-window-geometric-area-only',
      method: 'ifc-explicit-door-window-width-height',
      ruleId: 'OPENING-DOOR-WINDOW-AREA',
      ruleVersion: '1.0',
      formula: 'Geometric opening area = explicit IFC width × explicit IFC height',
      inputs: { widthM: width.value * factor, heightM: height.value * factor, sourceLengthUnit: unit },
      grossAreaM2: Number(grossAreaM2.toFixed(6)),
      deductionsApplied: false,
      reviewRequired: true,
      evidence: { width: width.evidence, height: height.evidence },
      limitations: ['This is door/window element geometry only; it is not automatically deducted from host wall quantities.', 'Confirm whether frame, leaf, rough opening and contractual measurement conventions require separate quantities.']
    };
  }
  if (isServiceRun) {
    const length = explicitLengthProperty(element, ['length', 'overalllength', 'segmentlength']);
    const firstSection = isPipe
      ? explicitLengthProperty(element, ['outerdiameter'])
      : explicitLengthProperty(element, ['width', 'overallwidth', 'outsidewidth']);
    const secondSection = isDuct
      ? explicitLengthProperty(element, ['height', 'overallheight', 'outsideheight'])
      : null;
    const missing = [length, firstSection, ...(isDuct ? [secondSection] : [])].filter(x => !x.value);
    const ruleId = isDuct ? 'MEP-RECTANGULAR-DUCT-EXTERNAL-SURFACE' : 'MEP-PIPE-EXTERNAL-SURFACE';
    if (!factor) return { status: 'not-calculated-unsupported-project-length-unit', ruleId, reviewRequired: true };
    if (missing.length) return {
      status: 'not-calculated-insufficient-explicit-dimensions',
      ruleId,
      missingEvidence: missing.map(x => x.reason),
      reviewRequired: true
    };
    const lengthM = length.value * factor;
    const widthOrDiameterM = firstSection.value * factor;
    const heightM = secondSection ? secondSection.value * factor : null;
    const externalSurfaceAreaM2 = isDuct
      ? 2 * (widthOrDiameterM + heightM) * lengthM
      : Math.PI * widthOrDiameterM * lengthM;
    const envelopeVolumeM3 = isDuct
      ? widthOrDiameterM * heightM * lengthM
      : Math.PI * Math.pow(widthOrDiameterM, 2) / 4 * lengthM;
    return {
      status: isDuct ? 'calculated-rectangular-duct-external-surface-only' : 'calculated-pipe-external-surface-only',
      method: isDuct ? 'ifc-explicit-duct-length-width-height' : 'ifc-explicit-pipe-length-outer-diameter',
      ruleId,
      ruleVersion: '1.0',
      formula: isDuct
        ? 'External duct surface = 2 × (width + height) × length; envelope volume = width × height × length'
        : 'External pipe lateral surface = π × outer diameter × length; envelope volume = π × outer diameter² ÷ 4 × length',
      inputs: { lengthM, widthOrOuterDiameterM: widthOrDiameterM, ...(heightM === null ? {} : { heightM }), sourceLengthUnit: unit },
      externalSurfaceAreaM2: Number(externalSurfaceAreaM2.toFixed(6)),
      envelopeVolumeM3: Number(envelopeVolumeM3.toFixed(6)),
      fittingsIncluded: false,
      insulationIncluded: false,
      reviewRequired: true,
      evidence: { length: length.evidence, section: firstSection.evidence, ...(secondSection ? { height: secondSection.evidence } : {}) },
      limitations: ['Straight constant-section segments only; fittings, bends, transitions, supports, insulation and branches are excluded.', 'Envelope volume is not pipe material volume; confirm whether the supplied diameter is external and validate specification before BOQ use.']
    };
  }
  const ruleId = isSlab ? 'CONCRETE-SLAB-GROSS-DIMENSIONS' : isBeam ? 'STRUCTURAL-BEAM-GROSS-PRISM' : isColumn ? 'STRUCTURAL-COLUMN-GROSS-PRISM' : 'MASONRY-WALL-GROSS-DIMENSIONS';
  if (!factor) return { status: 'not-calculated-unsupported-project-length-unit', ruleId, reviewRequired: true };
  const first = explicitLengthProperty(element, ['length', 'overalllength', isSlab ? 'slablength' : 'walllength']);
  const second = isSlab || isFrameMember
    ? explicitLengthProperty(element, ['width', 'overallwidth', isSlab ? 'slabwidth' : 'crosssectionwidth'])
    : explicitLengthProperty(element, ['height', 'overallheight', 'wallheight']);
  const thickness = isFrameMember
    ? explicitLengthProperty(element, ['height', 'overallheight', 'depth', 'crosssectionheight'])
    : explicitLengthProperty(element, ['thickness', 'nominalthickness']);
  const missing = [first, second, thickness].filter(x => !x.value);
  if (missing.length) return {
    status: 'not-calculated-insufficient-explicit-dimensions',
    ruleId,
    missingEvidence: missing.map(x => x.reason),
    reviewRequired: true
  };
  const firstM = first.value * factor, secondM = second.value * factor, thicknessM = thickness.value * factor;
  const grossAreaM2 = isFrameMember ? secondM * thicknessM : firstM * secondM;
  const grossVolumeM3 = isFrameMember ? firstM * grossAreaM2 : grossAreaM2 * thicknessM;
  const labels = isSlab
    ? { first: 'length', second: 'width', area: 'Gross slab plan area' }
    : isFrameMember
      ? { first: 'length', second: 'crossSectionWidth', area: 'Gross member cross-section area' }
      : { first: 'length', second: 'height', area: 'Gross wall face area' };
  const status = isSlab
    ? 'calculated-gross-slab-only-openings-and-voids-not-deducted'
    : isFrameMember
      ? 'calculated-gross-prismatic-member-volume-only'
      : 'calculated-gross-only-opening-deductions-not-applied';
  return {
    status,
    method: isSlab ? 'ifc-explicit-slab-length-width-thickness' : isFrameMember ? 'ifc-explicit-member-length-width-depth' : 'ifc-explicit-wall-length-height-thickness',
    ruleId,
    ruleVersion: '1.0',
    formula: isFrameMember
      ? 'Gross prismatic volume = explicit IFC length × cross-section width × cross-section depth'
      : labels.area + ' = explicit IFC ' + labels.first + ' × explicit IFC ' + labels.second + '; gross volume = gross area × explicit thickness',
    inputs: { [labels.first + 'M']: firstM, [labels.second + 'M']: secondM, thicknessM, sourceLengthUnit: unit },
    grossAreaM2: Number(grossAreaM2.toFixed(6)),
    grossVolumeM3: Number(grossVolumeM3.toFixed(6)),
    deductionsApplied: false,
    evidence: { [labels.first]: first.evidence, [labels.second]: second.evidence, thickness: thickness.evidence },
    reviewRequired: true,
    limitations: isFrameMember
      ? ['Assumes a constant rectangular prismatic section; tapers, haunches, camber, reinforcement and connection volumes are not modelled.', 'Confirm IFC property semantics and structural measurement rules before BOQ use.']
      : isSlab
        ? ['Openings, shafts, recesses, edge thickenings and slope corrections are not deducted or added.', 'Confirm structural measurement rules and property semantics before BOQ use.']
        : ['Opening deductions are not applied; this is gross geometry only.', 'Confirm the property semantics and contract measurement rules before BOQ use.']
  };
}

function linkIfcQuantitiesToGeometry({ geometryRows, inspection } = {}) {
  if (!Array.isArray(geometryRows)) throw new TypeError('geometryRows must be an array');
  if (!inspection || !Array.isArray(inspection.elements) || !Array.isArray(inspection.reportedQuantities)) {
    throw new TypeError('complete IFC inspection is required');
  }
  const elementsByGuid = new Map();
  const elementsById = new Map();
  for (const element of inspection.elements) {
    if (!element) continue;
    if (Number.isInteger(element.entityId)) {
      if (elementsById.has(element.entityId)) throw new Error('Duplicate IFC entity id in element inventory: ' + element.entityId);
      elementsById.set(element.entityId, element);
    }
    if (!element.guid) continue;
    if (elementsByGuid.has(element.guid)) throw new Error('Duplicate IFC GlobalId in element inventory: ' + element.guid);
    elementsByGuid.set(element.guid, element);
  }
  const quantitiesByGuid = new Map();
  for (const quantity of inspection.reportedQuantities) {
    if (!quantity || !quantity.elementGuid) continue;
    const rows = quantitiesByGuid.get(quantity.elementGuid) || [];
    rows.push(quantity);
    quantitiesByGuid.set(quantity.elementGuid, rows);
  }
  let linkedElementCount = 0, reportedQuantityLinkCount = 0, globalIdMatchCount = 0, expressIdFallbackCount = 0;
  const rows = geometryRows.map(row => {
    if (!row || typeof row !== 'object') throw new TypeError('geometry quantity row must be an object');
    // Prefer the globally unique IFC identity when supplied. If tessellation
    // omitted GlobalId, the STEP ExpressID is a safe same-file fallback.
    const element = row.guid
      ? elementsByGuid.get(row.guid)
      : Number.isInteger(row.expressID) ? (elementsById.get(row.expressID) || null) : null;
    const resolvedGuid = element?.guid || row.guid || null;
    const reported = resolvedGuid ? (quantitiesByGuid.get(resolvedGuid) || []) : [];
    if (element) {
      linkedElementCount++;
      if (row.guid) globalIdMatchCount++;
      else expressIdFallbackCount++;
    }
    reportedQuantityLinkCount += reported.length;
    const semanticTakeoff = deriveConservativeSemanticTakeoff(element, inspection);
    const ifcVoidOpenings = Array.isArray(element?.voidOpenings) ? element.voidOpenings : [];
    if (semanticTakeoff && ifcVoidOpenings.length) {
      semanticTakeoff.openingCount = ifcVoidOpenings.length;
      semanticTakeoff.openingDeductionStatus = 'reported-by-IFCRELVOIDSELEMENT-not-deducted';
      semanticTakeoff.deductionsApplied = false;
      semanticTakeoff.limitations = [...(semanticTakeoff.limitations || []), 'IFCRELVOIDSELEMENT openings are linked as evidence but are not deducted: opening geometry and the applicable contract measurement convention must be validated first.'];
    }
    return {
      ...row,
      ifcIdentityMatch: element ? (row.guid ? 'global-id' : 'same-file-express-id') : 'unmatched',
      ifcEntityId: element?.entityId ?? null,
      ifcType: element?.type || row.type || null,
      ifcName: element?.name || row.name || null,
      ifcPropertySets: element?.propertySets || [],
      ifcVoidOpenings,
      ifcReportedQuantities: reported,
      semanticTakeoff,
      semanticTakeoffStatus: semanticTakeoff?.status || 'generic_geometry_only_requires_discipline_rule'
    };
  });
  return {
    rows,
    summary: {
      geometryRowCount: rows.length,
      inventoryElementCount: inspection.elements.length,
      linkedElementCount,
      globalIdMatchCount,
      expressIdFallbackCount,
      unlinkedGeometryCount: rows.length - linkedElementCount,
      reportedQuantityLinkCount,
      reportedQuantityCount: inspection.reportedQuantities.length,
      semanticDisciplineTakeoffCount: rows.filter(row => row.semanticTakeoff && row.semanticTakeoff.status.startsWith('calculated-')).length,
      semanticDisciplineReviewRequiredCount: rows.filter(row => row.semanticTakeoff && row.semanticTakeoff.reviewRequired).length,
      semanticTakeoffNotCalculatedCount: rows.filter(row => row.semanticTakeoff && !row.semanticTakeoff.status.startsWith('calculated-')).length,
      reportedAndCalculatedKeptSeparate: true
    }
  };
}

module.exports = { linkIfcQuantitiesToGeometry };
