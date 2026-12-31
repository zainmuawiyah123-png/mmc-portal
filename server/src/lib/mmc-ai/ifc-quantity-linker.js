'use strict';

/**
 * Joins IFC tessellated geometry rows to the IFC STEP inventory and declared
 * IfcElementQuantity rows using GlobalId, with same-file ExpressID fallback
 * only when geometry has no GlobalId. Reported QTO and calculated mesh
 * measurements remain separate and never overwrite one another.
 */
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
    return {
      ...row,
      ifcIdentityMatch: element ? (row.guid ? 'global-id' : 'same-file-express-id') : 'unmatched',
      ifcEntityId: element?.entityId ?? null,
      ifcType: element?.type || row.type || null,
      ifcName: element?.name || row.name || null,
      ifcPropertySets: element?.propertySets || [],
      ifcReportedQuantities: reported,
      semanticTakeoffStatus: 'generic_geometry_only_requires_discipline_rule'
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
      reportedAndCalculatedKeptSeparate: true
    }
  };
}

module.exports = { linkIfcQuantitiesToGeometry };
