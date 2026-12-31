'use strict';
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const execFileAsync=promisify(execFile);
const MAX_INPUT=25*1024*1024;
const MAX_OUTPUT=2*1024*1024;
const MAX_BBOX_OUTPUT=8*1024*1024;
const MAX_BBOX_WORDS=30000;

function decodeXml(value){
 return String(value||'').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(entity,code)=>{
  const key=code.toLowerCase();
  if(key==='amp')return '&';
  if(key==='lt')return '<';
  if(key==='gt')return '>';
  if(key==='quot')return '"';
  if(key==='apos')return "'";
  const numeric=key.startsWith('#x')?parseInt(key.slice(2),16):Number(key.slice(1));
  return Number.isFinite(numeric)&&numeric>=0&&numeric<=0x10ffff?String.fromCodePoint(numeric):entity;
 });
}

function readBoxAttributes(source){
 const attrs={};
 for(const match of String(source||'').matchAll(/([A-Za-z][\w:-]*)="([^"]*)"/g)){
  const value=Number(match[2]);
  if(['xMin','yMin','xMax','yMax','width','height'].includes(match[1])&&Number.isFinite(value))attrs[match[1]]=value;
 }
 return attrs;
}

/** Parse Poppler XHTML word/line boxes; coordinates are PDF page user units. */
function parseBboxLayout(xhtml,options={}){
 const maxWords=Math.max(1,Math.min(Number(options.maxWords)||MAX_BBOX_WORDS,MAX_BBOX_WORDS));
 const pages=[];
 let totalWords=0;
 for(const pageMatch of String(xhtml||'').matchAll(/<page\b([^>]*)>([\s\S]*?)<\/page>/gi)){
  const pageAttrs=readBoxAttributes(pageMatch[1]);
  const lines=[];
  const pageWords=[];
  for(const lineMatch of pageMatch[2].matchAll(/<line\b([^>]*)>([\s\S]*?)<\/line>/gi)){
   const lineAttrs=readBoxAttributes(lineMatch[1]);
   const words=[];
   for(const wordMatch of lineMatch[2].matchAll(/<word\b([^>]*)>([\s\S]*?)<\/word>/gi)){
    if(totalWords>=maxWords)break;
    const box=readBoxAttributes(wordMatch[1]);
    const word={text:decodeXml(wordMatch[2]).replace(/\s+/g,' ').trim(),...box};
    if(word.text){words.push(word);pageWords.push(word);totalWords++;}
   }
   if(words.length)lines.push({text:words.map(word=>word.text).join(' '),...lineAttrs,words});
   if(totalWords>=maxWords)break;
  }
  pages.push({width:pageAttrs.width??null,height:pageAttrs.height??null,lines,words:pageWords});
  if(totalWords>=maxWords)break;
 }
 return {pages,pageCount:pages.length,wordCount:totalWords,truncated:totalWords>=maxWords};
}

async function extractPdfTextPoppler(input,options={}){
 const bytes=Buffer.isBuffer(input)?input:Buffer.from(input||'');
 if(bytes.length<5||bytes.subarray(0,5).toString('ascii')!=='%PDF-')throw new Error('Invalid PDF header');
 if(bytes.length>MAX_INPUT)throw new Error('PDF exceeds extraction size limit');
 if(/\/Encrypt\b/.test(bytes.toString('latin1')))throw new Error('Encrypted PDFs are not supported');
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'mmc-pdf-text-'));
 const inputPath=path.join(tmp,'source.pdf');
 try{
  await fs.writeFile(inputPath,bytes,{mode:0o600});
  let stdout='',bboxStdout='';
  try{
   ({stdout}=await execFileAsync('pdftotext',['-layout','-enc','UTF-8',inputPath,'-'],{
    encoding:'utf8',timeout:options.timeoutMs||20000,maxBuffer:MAX_OUTPUT,windowsHide:true,
    env:{...process.env,LC_ALL:'C.UTF-8'}
   }));
   ({stdout:bboxStdout}=await execFileAsync('pdftotext',['-bbox-layout','-enc','UTF-8',inputPath,'-'],{
    encoding:'utf8',timeout:options.timeoutMs||20000,maxBuffer:MAX_BBOX_OUTPUT,windowsHide:true,
    env:{...process.env,LC_ALL:'C.UTF-8'}
   }));
  }catch(err){
   if(err&&err.code==='ENOENT')throw new Error('PDF text extraction is unavailable: Poppler (pdftotext) is not installed.');
   if(err&&err.killed)throw new Error('PDF text extraction timed out.');
   throw new Error('Poppler could not read this PDF. Check that it is valid, unencrypted, and not damaged.');
  }
  const text=String(stdout||'').replace(/\r\n?/g,'\n').replace(/\u0000/g,'').slice(0,MAX_OUTPUT).trim();
  const bbox=parseBboxLayout(bboxStdout);
  const pageCount=text?text.split('\f').filter(page=>page.trim()).length:0;
  return {
   engine:'poppler-pdftotext-bbox-layout-v2',
   status:text?'partial_text_extracted':'no_text_found',
   pageCount:pageCount||bbox.pageCount||null,
   characterCount:text.length,
   text:text.slice(0,250000),
   spatialText:{coordinateSpace:'poppler_pdf_page_user_units',...bbox},
   diagnostics:{extractionMethod:'pdftotext -layout + -bbox-layout',ocrPerformed:false,spatialWordCount:bbox.wordCount},
   limitations:['Reads the PDF text layer only; OCR is not performed.','Word and line boxes are text-layer coordinates, not interpreted engineering dimensions.','Outlined glyphs and text converted to drawing paths are not recovered as editable words.','Text coordinates alone do not establish drawing scale, dimensions, or quantities.']
  };
 }finally{
  await fs.rm(tmp,{recursive:true,force:true}).catch(()=>{});
 }
}
module.exports={extractPdfTextPoppler,parseBboxLayout,decodeXml};
