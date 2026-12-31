'use strict';
// web-ifc applies the IFC linear scaling factor to streamed geometry and reports
// coordinates in metres. Convert those SI metre measurements into the IFC
// project's declared SI length unit; never guess unsupported/non-SI units.
const FACTORS={m:1,cm:100,mm:1000,dm:10,dam:0.1,hm:0.01,km:0.001,um:1e6,nm:1e9};
function convertGeometryQuantities(rows,projectUnit){
 const known=Object.prototype.hasOwnProperty.call(FACTORS,projectUnit),factor=known?FACTORS[projectUnit]:1,areaFactor=factor**2,volumeFactor=factor**3;
 return {rows:rows.map(q=>({...q,surfaceArea:q.surfaceArea*areaFactor,volume:q.volume===null?null:q.volume*volumeFactor,dimensions:q.dimensions.map(v=>v*factor),geometryCoordinateUnit:known?projectUnit:'m',surfaceAreaUnit:known?projectUnit+'²':'m²',volumeUnit:known?projectUnit+'³':'m³',sourceGeometryUnit:'m',sourceIfcLengthUnit:projectUnit,source:'geometry-calculated',confidence:q.closed&&known?'provisional':'low'})),units:{ifcDeclaredLengthUnit:projectUnit,geometryEngineOutputUnit:'m',reportedGeometryUnit:known?projectUnit:'m',lengthFactorFromMetres:factor,areaFactorFromSquareMetres:areaFactor,volumeFactorFromCubicMetres:volumeFactor,conversionStatus:known?'converted-from-WebIFC-metres':'project-unit-unknown; values remain in metres'},projectUnitKnown:known};
}
module.exports={convertGeometryQuantities,FACTORS};
