'use strict';
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {extractSimpleSvgPathCandidates}=require('./pdf-vector-measurement');
const execFileAsync=promisify(execFile);
const MAX_PDF_BYTES=25*1024*1024,MAX_SVG_BYTES=35*1024*1024,MAX_PAGES=30;
function pair(code,value){return String(code)+'\n'+String(value)+'\n';}
function makeDxf(pages){
 let out='';
 const add=(c,v)=>{out+=pair(c,v)};
 add(0,'SECTION');add(2,'HEADER');add(9,'$ACADVER');add(1,'AC1009');add(9,'$INSUNITS');add(70,0);add(0,'ENDSEC');
 add(0,'SECTION');add(2,'TABLES');add(0,'TABLE');add(2,'LAYER');add(70,pages.length);
 for(const p of pages){add(0,'LAYER');add(2,p.layer);add(70,0);add(62,7);add(6,'CONTINUOUS');}
 add(0,'ENDTAB');add(0,'ENDSEC');add(0,'SECTION');add(2,'ENTITIES');
 let entityCount=0,unsupportedCount=0;
 for(const p of pages)for(const item of p.candidates){
  if(!item.supported){unsupportedCount++;continue;}
  add(0,'LWPOLYLINE');add(8,p.layer);add(90,item.points.length);add(70,item.closed?1:0);
  for(const point of item.points){add(10,point.x);add(20,point.y);}
  entityCount++;
 }
 add(0,'ENDSEC');add(0,'EOF');
 if(!entityCount)throw new Error('لم ينتج PDF أي مسارات مستقيمة قابلة للتحويل الآمن إلى DXF.');
 return {buffer:Buffer.from(out,'utf8'),entityCount,unsupportedCount};
}
async function convertPdfToDxf(input,options={}){
 const bytes=Buffer.isBuffer(input)?input:Buffer.from(input||'');
 if(bytes.length<5||bytes.subarray(0,5).toString('ascii')!=='%PDF-')throw new Error('Invalid PDF header.');
 if(bytes.length>MAX_PDF_BYTES)throw new Error('PDF exceeds conversion size limit.');
 if(/\/Encrypt\b/.test(bytes.toString('latin1')))throw new Error('Encrypted PDFs are not supported.');
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'mmc-pdf-dxf-'));
 try{
  const inputPath=path.join(tmp,'source.pdf'),prefix=path.join(tmp,'page');
  await fs.writeFile(inputPath,bytes,{mode:0o600});
  try{
   await execFileAsync('pdfinfo',[inputPath],{encoding:'utf8',timeout:options.timeoutMs||20000,maxBuffer:256*1024});
   await execFileAsync('pdftocairo',['-svg',inputPath,prefix],{encoding:'utf8',timeout:options.timeoutMs||30000,maxBuffer:1024*1024});
  }catch(e){if(e.code==='ENOENT')throw new Error('Poppler (pdfinfo/pdftocairo) is not installed.');if(e.killed)throw new Error('PDF conversion timed out.');throw new Error('Poppler could not convert this PDF.');}
  const names=(await fs.readdir(tmp)).filter(n=>/^page(?:-\d+)?(?:\.svg)?$/i.test(n)).sort((a,b)=>Number((a.match(/-(\d+)(?:\.svg)?$/i)||[0,1])[1])-Number((b.match(/-(\d+)(?:\.svg)?$/i)||[0,1])[1]));
  if(!names.length)throw new Error('No PDF pages were converted.');
  if(names.length>MAX_PAGES)throw new Error('PDF exceeds the conversion page limit (30).');
  const pages=[];
  for(let i=0;i<names.length;i++){
   const file=path.join(tmp,names[i]),stat=await fs.stat(file);
   if(stat.size>MAX_SVG_BYTES)throw new Error('An SVG page exceeds the conversion size limit.');
   const svg=await fs.readFile(file,'utf8');
   if(/\btransform\s*=|<use\b|<text\b/i.test(svg))throw new Error('تم إيقاف التحويل الآمن: تحتوي الصفحة على تحويلات أو رموز/نصوص SVG تحتاج معالجة غير مدعومة. لم يتم إنشاء DXF جزئي أو مضلل.');
   const extracted=extractSimpleSvgPathCandidates(svg);
   if(extracted.status==='withheld_due_to_svg_transforms')throw new Error('SVG transforms are not supported for safe DXF conversion.');
   pages.push({layer:'PDF_PAGE_'+String(i+1).padStart(3,'0')+'_UNCLASSIFIED',candidates:extracted.candidates});
  }
  const result=makeDxf(pages);
  return {...result,pageCount:pages.length,layers:pages.map(p=>({name:p.layer,entityCount:p.candidates.filter(x=>x.supported).length})),units:'unitless',limitations:['PDF source layers are not inferred; one unclassified layer is created per page.','Drawing scale is not calibrated; DXF units remain unitless.','Only straight SVG path segments are exported. Curves, text, symbols, clipping and transformed paths are not converted.','Scanned PDFs are not supported by this vector conversion.']};
 }finally{await fs.rm(tmp,{recursive:true,force:true}).catch(()=>{});}
}
module.exports={convertPdfToDxf};
