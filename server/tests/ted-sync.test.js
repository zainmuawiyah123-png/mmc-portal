'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeTEDNotice,firstText,tedLanguageCode,noticeLinks}=require('../src/lib/ted-sync');
const {downloadPublicDocument}=require('../src/lib/public-tender-documents');

test('TED notice is normalized with official PDF and XML representations with a separate official notice URL',()=>{
 const row={
  'publication-number':'806685-2026',
  'publication-date':'2026-11-19',
  'notice-title':{'eng':'A02 Nordumfahrung Klagenfurt - E&M Wartung und Inspektion'},
  'buyer-name':{'eng':'Autobahnen- und Schnellstraßen-Finanzierungs-Aktiengesellschaft'},
  'buyer-country':'AUT',
  'document-official-language-lot':'DEU',
  'classification-cpv':['50000000'],
  'deadline-receipt-tender-date-lot':['2026-11-24'],
  'notice-type':'cn-standard',
  links:{pdf:'https://ted.europa.eu/en/notice/806685-2026/pdf',html:'https://ted.europa.eu/en/notice/806685-2026/html',xml:'https://api.ted.europa.eu/v3/notices/806685-2026'}
 };
 const item=normalizeTEDNotice(row,Date.parse('2026-11-20T00:00:00Z'));
 assert.equal(item.id,'806685-2026');
 assert.equal(item.authority,'Autobahnen- und Schnellstraßen-Finanzierungs-Aktiengesellschaft');
 assert.equal(item.country,'AT');
 assert.equal(item.status,'open');
 assert.equal(item.documents.length,3);
 assert.equal(item.documents[0].format,'pdf');
 assert.equal(item.documents[0].url,'https://ted.europa.eu/en/notice/806685-2026/pdf');
 assert.equal(item.details.officialLanguage,'de');
 assert.equal(item.language,'de');
 assert.equal(item.sourceUrl,'https://ted.europa.eu/de/notice/-/detail/806685-2026');
 assert.equal(item.details.officialLinks.length,3);
 assert.equal(item.documents[1].format,'xml');
 assert.equal(item.documents[1].url,'https://ted.europa.eu/de/notice/806685-2026/xml');
 assert.equal(item.documents[2].format,'html');
 assert.equal(item.documents[2].url,'https://ted.europa.eu/de/notice/806685-2026/html');
});


test('MMC TED metadata XML export is clearly labeled and excludes restricted document URLs',()=>{
 const row={title:'Bridge & road works <Lot 2>',tender_number:'806685-2026',authority:'Buyer & Co',country:'AT',published_at:'2026-11-19',language:'de'};
 const details={publicationNumber:'806685-2026',buyerName:'Buyer & Co',buyerCountry:'AT',publicationDate:'2026-11-19',officialLanguage:'de',noticeType:'cn-standard',classificationCPV:'50000000',deadlines:['2026-11-24'],procurementDocuments:[{access:'restricted',url:'https://secret.example/document'}],officialLinks:[{url:'https://ted.europa.eu/en/notice/806685-2026/pdf'}]};
 const {buildTEDDataExportXml}=require('../src/lib/ted-sync');
 const xml=buildTEDDataExportXml(row,details);
 assert.ok(xml.includes('<MMC_TED_NOTICE_DATA_EXPORT source="TED Search API v3" generated-by="MMC">'));
 assert.ok(xml.includes('<title>Bridge &amp; road works &lt;Lot 2&gt;</title>'));
 assert.ok(xml.includes('<deadline>2026-11-24</deadline>'));
 assert.ok(xml.includes('not the original TED XML notice or procurement documents'));
 assert.ok(!xml.includes('secret.example')&&!xml.includes('ted.europa.eu'));
});
test('TED notice without a stable publication number or title is ignored',()=>{
 assert.equal(normalizeTEDNotice({'notice-title':'Missing number'}),null);
 assert.equal(normalizeTEDNotice({'publication-number':'123-2026'}),null);
});

test('TED text fields support language maps and nested arrays',()=>{
 assert.equal(firstText({'eng':'English title','fra':'French title'}),'English title');
 assert.equal(firstText([null,{'eng':'Nested title'}]),'Nested title');
});

test('TED official language codes map to TED URL language prefixes',()=>{
 assert.equal(tedLanguageCode('DEU'),'de');
 assert.equal(tedLanguageCode('ENG'),'en');
 assert.equal(tedLanguageCode('FRA'),'fr');
});

test('TED notice links contain separate official PDF, XML and HTML representations',()=>{
 const links=noticeLinks({},'806685-2026','de');
 assert.equal(links.length,3);
 assert.equal(links[0].title,'Official TED notice PDF');
 assert.equal(links[0].url,'https://ted.europa.eu/de/notice/806685-2026/pdf');
 assert.equal(links[0].format,'pdf');
 assert.equal(links[1].title,'Official TED notice XML');
 assert.equal(links[1].url,'https://ted.europa.eu/de/notice/806685-2026/xml');
 assert.equal(links[1].format,'xml');
 assert.equal(links[2].title,'Official TED notice HTML');
 assert.equal(links[2].url,'https://ted.europa.eu/de/notice/806685-2026/html');
 assert.equal(links[2].format,'html');
});


test('TED notice links prefer API-provided PDF URL in official language',()=>{
 const links=noticeLinks({links:{html:'https://ted.europa.eu/en/notice/806685-2026/html',pdf:'https://ted.europa.eu/de/notice/806685-2026/pdf',signed:'https://ted.europa.eu/de/notice/806685-2026/pdfs'}},'806685-2026','de');
 assert.equal(links.length,3);
 assert.equal(links[0].url,'https://ted.europa.eu/de/notice/806685-2026/pdf');
 assert.equal(links[1].url,'https://ted.europa.eu/de/notice/806685-2026/xml');
 assert.equal(links[2].url,'https://ted.europa.eu/en/notice/806685-2026/html');
});

test('TED downloader accepts a real PDF even when the upstream MIME is generic',async()=>{
 const originalFetch=global.fetch;
 const bytes=Buffer.from('%PDF-1.7\\n1 0 obj\\n<<>>\\nendobj\\n');
 global.fetch=async(url,options)=>{
  assert.equal(url,'https://ted.europa.eu/en/notice/806685-2026/pdf');
  assert.equal(options.redirect,'manual');
  return new Response(bytes,{status:200,headers:{'content-type':'application/octet-stream','content-length':String(bytes.length)}});
 };
 try{
  const result=await downloadPublicDocument('ted','https://ted.europa.eu/en/notice/806685-2026/pdf');
  assert.deepEqual(result.buffer,bytes);
  assert.equal(result.mime,'application/pdf');
  assert.equal(result.extension,'.pdf');
  assert.equal(result.finalUrl,'https://ted.europa.eu/en/notice/806685-2026/pdf');
 }finally{global.fetch=originalFetch;}
});

test('TED downloader rejects an HTML or login page returned from a PDF URL',async()=>{
 const originalFetch=global.fetch;
 global.fetch=async()=>new Response('<html><title>Sign in</title></html>',{status:200,headers:{'content-type':'text/html'}});
 try{
  await assert.rejects(
   downloadPublicDocument('ted','https://ted.europa.eu/en/notice/806685-2026/pdf'),
   error=>error.code==='UNSUPPORTED_MEDIA_TYPE'
  );
 }finally{global.fetch=originalFetch;}
});

test('APC downloader accepts an extensionless official PDF returned as generic binary',async()=>{
 const originalFetch=global.fetch;
 const bytes=Buffer.from('%PDF-1.7\\n1 0 obj\\n<<>>\\nendobj\\n');
 global.fetch=async(url,options)=>{
  assert.equal(url,'https://arabpotash.com/EN/Modules/Tenders/Download?id=123');
  assert.equal(options.redirect,'manual');
  return new Response(bytes,{status:200,headers:{'content-type':'application/octet-stream','content-length':String(bytes.length)}});
 };
 try{
  const result=await downloadPublicDocument('apc','https://arabpotash.com/EN/Modules/Tenders/Download?id=123');
  assert.deepEqual(result.buffer,bytes);
  assert.equal(result.mime,'application/pdf');
  assert.equal(result.extension,'.pdf');
 }finally{global.fetch=originalFetch;}
});

test('generic binary HTML/login response is rejected instead of cached as a document',async()=>{
 const originalFetch=global.fetch;
 global.fetch=async()=>new Response('<html><title>Sign in</title></html>',{status:200,headers:{'content-type':'application/octet-stream'}});
 try{
  await assert.rejects(
   downloadPublicDocument('apc','https://arabpotash.com/EN/Modules/Tenders/Download?id=123'),
   error=>error.code==='UNSUPPORTED_MEDIA_TYPE'
  );
 }finally{global.fetch=originalFetch;}
});


test('TED downloader streams a valid XML representation through MMC',async()=>{
 const originalFetch=global.fetch;
 const bytes=Buffer.from('<?xml version="1.0" encoding="UTF-8"?><TED_EXPORT><NOTICE>806685-2026</NOTICE></TED_EXPORT>');
 global.fetch=async(url,options)=>{
  assert.equal(url,'https://ted.europa.eu/de/notice/806685-2026/xml');
  assert.equal(options.redirect,'manual');
  assert.match(options.headers.Accept,/application\/xml/);
  return new Response(bytes,{status:200,headers:{'content-type':'application/xml','content-length':String(bytes.length)}});
 };
 try{
  const result=await downloadPublicDocument('ted','https://ted.europa.eu/de/notice/806685-2026/xml');
  assert.deepEqual(result.buffer,bytes);
  assert.equal(result.mime,'application/xml');
  assert.equal(result.extension,'.xml');
  assert.equal(result.finalUrl,'https://ted.europa.eu/de/notice/806685-2026/xml');
 }finally{global.fetch=originalFetch;}
});

test('TED XML endpoint rejects HTML even if the server labels it as XML',async()=>{
 const originalFetch=global.fetch;
 global.fetch=async()=>new Response('<html><body>browser verification</body></html>',{status:200,headers:{'content-type':'application/xml'}});
 try{
  await assert.rejects(
   downloadPublicDocument('ted','https://ted.europa.eu/de/notice/806685-2026/xml'),
   error=>error.code==='UNSUPPORTED_MEDIA_TYPE'
  );
 }finally{global.fetch=originalFetch;}
});
