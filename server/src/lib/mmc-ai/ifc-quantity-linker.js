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
  if (!element || element.type !== 'IFCWALL' && element.type !== 'IFCWALLSTANDARDCASE') return null;
  const unit = String(inspection.lengthUnit || '').toLowerCase();
  const factor = LENGTH_TO_METRES[unit];
  if (!factor) return { status: 'not-calculated-unsupported-project-length-unit', ruleId: 'MASONRY-WALL-GROSS-DIMENSIONS', reviewRequired: true };
  const length = explicitLengthProperty(element, ['length', 'overalllength', 'walllength']);
  const height = explicitLengthProperty(element, ['height', 'overallheight', 'wallheight']);
  const thickness = explicitLengthProperty(element, ['thickness', 'nominalthickness', 'overallwidth']);
  const missing = [length, height, thickness].filter(x => !x.value);
  if (missing.length) return {
    status: 'not-calculated-insufficient-explicit-dimensions',
    ruleId: 'MASONRY-WALL-GROSS-DIMENSIONS',
    missingEvidence: missing.map(x => x.reason),
    reviewRequired: true
  };
  const lengthM = length.value * factor, heightM = height.value * factor, thicknessM = thickness.value * factor;
  const grossAreaM2 = lengthM * heightM, grossVolumeM3 = grossAreaM2 * thicknessM;
  return {
    status: 'calculated-gross-only-opening-deductions-not-applied',
    method: 'ifc-explicit-wall-length-height-thickness',
    ruleId: 'MASONRY-WALL-GROSS-DIMENSIONS',
    ruleVersion: '1.0',
    formula: 'Gross wall face area = explicit IFC length × explicit IFC height; gross volume = gross area × explicit thickness',
    inputs: { lengthM, heightM, thicknessM, sourceLengthUnit: unit },
    grossAreaM2: Number(grossAreaM2.toFixed(6)),
    grossVolumeM3: Number(grossVolumeM3.toFixed(6)),
    openingDeductionsApplied: false,
    evidence: { length: length.evidence, height: height.evidence, thickness: thickness.evidence },
    reviewRequired: true,
    limitations: ['Opening deductions are not applied; this is gross geometry only.', 'Confirm the property semantics and contract measurement rules before BOQ use.']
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
    return {
      ...row,
      ifcIdentityMatch: element ? (row.guid ? 'global-id' : 'same-file-express-id') : 'unmatched',
      ifcEntityId: element?.entityId ?? null,
      ifcType: element?.type || row.type || null,
      ifcName: element?.name || row.name || null,
      ifcPropertySets: element?.propertySets || [],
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
      semanticWallTakeoffCount: rows.filter(row => row.semanticTakeoff && row.semanticTakeoff.status === 'calculated-gross-only-opening-deductions-not-applied').length,
      semanticWallReviewRequiredCount: rows.filter(row => row.semanticTakeoff && row.semanticTakeoff.reviewRequired).length,
      semanticTakeoffNotCalculatedCount: rows.filter(row => row.semanticTakeoff && row.semanticTakeoff.status !== 'calculated-gross-only-opening-deductions-not-applied').length,
      reportedAndCalculatedKeptSeparate: true
    }
  };
}

module.exports = { linkIfcQuantitiesToGeometry };
