'use strict';
// WebIFC geometry output is in metres. Convert only when the IFC project's
// declared length unit has an explicit, trusted conversion to metres.
const FACTORS={m:1,cm:100,mm:1000,dm:10,dam:0.1,hm:0.01,km:0.001,um:1e6,nm:1e9};
function convertGeometryQuantities(rows,projectUnit){
 const unit=projectUnit&&typeof projectUnit==='object'?projectUnit:{lengthUnit:projectUnit};
 const label=String(unit.lengthUnit||'unknown').toLowerCase();
 const metresPerUnit=Number.isFinite(unit.lengthUnitToMetres)&&unit.lengthUnitToMetres>0
  ?unit.lengthUnitToMetres
  :Object.prototype.hasOwnProperty.call(FACTORS,label)?1/FACTORS[label]:null;
 const known=Number.isFinite(metresPerUnit)&&metresPerUnit>0;
 const factor=known?1/metresPerUnit:1,areaFactor=factor**2,volumeFactor=factor**3;
 return {rows:rows.map(q=>({...q,surfaceArea:q.surfaceArea*areaFactor,volume:q.volume===null?null:q.volume*volumeFactor,dimensions:q.dimensions.map(v=>v*factor),geometryCoordinateUnit:known?label:'m',surfaceAreaUnit:known?label+'²':'m²',volumeUnit:known?label+'³':'m³',sourceGeometryUnit:'m',sourceIfcLengthUnit:label,source:'geometry-calculated',confidence:q.closed&&known?'provisional':'low'})),units:{ifcDeclaredLengthUnit:label,geometryEngineOutputUnit:'m',reportedGeometryUnit:known?label:'m',lengthFactorFromMetres:factor,areaFactorFromSquareMetres:areaFactor,volumeFactorFromCubicMetres:volumeFactor,conversionStatus:known?'converted-from-WebIFC-metres':'project-unit-unknown; values remain in metres'},projectUnitKnown:known};
}
module.exports={convertGeometryQuantities,FACTORS};
