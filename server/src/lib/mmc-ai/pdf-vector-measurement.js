'use strict';

const COMMANDS = new Set(['M','L','H','V','Z']);
function parseSimplePathData(data) {
  const tokens=String(data||'').match(/[a-zA-Z]|[-+]?(?:\\d*\\.)?\\d+(?:[eE][-+]?\\d+)?/g)||[];
  let i=0,cmd=null,x=0,y=0,start=null,points=[],closed=false;
  const number=()=>{if(i>=tokens.length||/[a-zA-Z]/.test(tokens[i]))throw new Error('incomplete SVG path');const n=Number(tokens[i++]);if(!Number.isFinite(n))throw new Error('invalid SVG coordinate');return n;};
  while(i<tokens.length){
    if(/[a-zA-Z]/.test(tokens[i])){cmd=tokens[i++];if(!COMMANDS.has(cmd.toUpperCase()))return {supported:false,reason:'curved_or_unsupported_path_command'};}
    if(!cmd)throw new Error('SVG path command missing');
    const rel=cmd===cmd.toLowerCase(),upper=cmd.toUpperCase();
    if(upper==='Z'){closed=true;if(start){x=start.x;y=start.y;}cmd=null;continue;}
    if(upper==='M'||upper==='L'){
      const nx=number(),ny=number();x=rel?x+nx:nx;y=rel?y+ny:ny;
      if(upper==='M'){start={x,y};points.push({x,y});cmd=rel?'l':'L';}
      else points.push({x,y});
    }else if(upper==='H'){const nx=number();x=rel?x+nx:nx;points.push({x,y});}
    else if(upper==='V'){const ny=number();y=rel?y+ny:ny;points.push({x,y});}
  }
  if(points.length<2)return {supported:false,reason:'insufficient_path_points'};
  if(closed&&points.length<3)return {supported:false,reason:'closed_path_needs_three_points'};
  let length=0;
  for(let j=1;j<points.length;j++)length+=Math.hypot(points[j].x-points[j-1].x,points[j].y-points[j-1].y);
  if(closed)length+=Math.hypot(points[0].x-points.at(-1).x,points[0].y-points.at(-1).y);
  let area=null;
  if(closed){let twice=0;for(let j=0;j<points.length;j++){const a=points[j],b=points[(j+1)%points.length];twice+=a.x*b.y-b.x*a.y;}area=Math.abs(twice)/2;}
  return {supported:true,points,closed,lengthDrawingUnits:length,areaDrawingUnits2:area};
}
function calibrateSvgScale({anchorA,anchorB,knownDistanceMm}={}) {
  for(const [name,p] of [['anchorA',anchorA],['anchorB',anchorB]])if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y))throw new TypeError(name+' requires finite x and y coordinates');
  if(!Number.isFinite(knownDistanceMm)||knownDistanceMm<=0)throw new TypeError('knownDistanceMm must be greater than zero');
  const drawingDistance=Math.hypot(anchorB.x-anchorA.x,anchorB.y-anchorA.y);
  if(drawingDistance<=1e-9)throw new RangeError('calibration anchors must be distinct');
  return {status:'user_confirmed_single_dimension',drawingDistance,knownDistanceMm,millimetresPerDrawingUnit:knownDistanceMm/drawingDistance,source:'explicit_user_dimension_and_two_anchor_points'};
}
function applyScaleToGeometry(geometry,calibration) {
  if(!geometry||geometry.supported!==true)throw new TypeError('supported straight-segment geometry is required');
  if(!calibration||calibration.status!=='user_confirmed_single_dimension'||!Number.isFinite(calibration.millimetresPerDrawingUnit)||calibration.millimetresPerDrawingUnit<=0)throw new TypeError('explicit user-confirmed scale is required');
  const factor=calibration.millimetresPerDrawingUnit;
  return {lengthM:geometry.lengthDrawingUnits*factor/1000,areaM2:geometry.areaDrawingUnits2===null?null:geometry.areaDrawingUnits2*factor*factor/1e6,measurementBasis:'straight_svg_segments_only',calibration};
}
function extractSimpleSvgPathCandidates(svg) {
  if(/\\btransform\\s*=/.test(svg))return {status:'withheld_due_to_svg_transforms',candidates:[],reason:'SVG transforms are present; geometry cannot be safely interpreted without transform resolution.'};
  const candidates=[];
  for(const match of String(svg).matchAll(/<path\\b([^>]*)\\bd=["']([^"']*)["'][^>]*>/gi)){
    const attrs=match[1],d=match[2];
    if(/\\b(transform|clip-path|mask)\\s*=/.test(attrs))continue;
    const parsed=parseSimplePathData(d);
    candidates.push({id:'svg-path-'+(candidates.length+1),...parsed,source:'pdf_svg_path_data',classification:'unclassified',measurementEligible:false});
  }
  return {status:'unclassified_geometry_candidates',candidates,reason:'Paths are not engineering elements until manually classified; text glyph paths and detail symbols may be present.'};
}
module.exports={parseSimplePathData,calibrateSvgScale,applyScaleToGeometry,extractSimpleSvgPathCandidates};
