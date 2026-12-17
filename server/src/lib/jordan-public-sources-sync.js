'use strict';
/**
 * Read-only connectors for official Jordanian tender notice pages.
 * Only public notice metadata is imported; no logins, bid submissions or paywalls are bypassed.
 */
const {getDB,uid}=require('../db');
const {fetchHtmlIPv4}=require('./ipv4-fetch');
// Prefer IPv4 for public-source connections on the isolated collector while diagnosing IPv6 routing.
const {isAllowedPublicDocumentUrl}=require('./public-tender-documents');
const SOURCES=[
 // GAM is synchronized only by the dedicated live connector under source_key='amman' in scheduler.js.
 // Do not register a second date-less 'gam' importer here; it would duplicate authority sync and health records.
 {key:'apc',name:'شركة البوتاس العربية - العطاءات والمشتريات',url:'https://arabpotash.com/EN/Modules/Tenders',country:'JO',authority:'شركة البوتاس العربية'},
 // GTD is intentionally disabled: the uploaded Manus diagnosis confirms network timeouts/F5 ASM challenge; do not create cards until live public access is verified.
 {key:'gtd',name:'دائرة العطاءات الحكومية - قيد الطرح (معلّق حتى التحقق الحي)',url:'https://gtd.gov.jo/AR/modules/tendersunderoffering',country:'JO',authority:'دائرة العطاءات الحكومية',disabled:true},
 {key:'gtd_results',name:'دائرة العطاءات الحكومية - نتائج الفتح',url:'https://gtd.gov.jo/AR/Modules/TendersOpeningResults',country:'JO',authority:'دائرة العطاءات الحكومية',archivedOnly:true},
 {key:'gtd_referrals',name:'دائرة العطاءات الحكومية - الإحالات المبدئية',url:'https://gtd.gov.jo/AR/Modules/TendersReferrals',country:'JO',authority:'دائرة العطاءات الحكومية',archivedOnly:true},
 {key:'gpd',name:'دائرة المشتريات الحكومية - أرشيف العطاءات فقط (الحالي على JONEPS)',url:'https://www.gpd.gov.jo/Default/EN/',country:'JO',authority:'دائرة المشتريات الحكومية',discoverTenderAdLinks:true,archivedOnly:true},
 {key:'aseza',name:'سلطة منطقة العقبة الاقتصادية الخاصة',url:'https://www.aseza.jo/EN/Modules/Tenders',country:'JO',authority:'سلطة منطقة العقبة الاقتصادية الخاصة'},
 {key:'adc',name:'شركة تطوير العقبة',url:'https://www.adc.jo/procurement-tenders?lang=en',country:'JO',authority:'شركة تطوير العقبة'},
 {key:'mpwh',name:'وزارة الأشغال العامة والإسكان - العطاءات المحلية',url:'https://mpwh.gov.jo/AR/Modules/Tenders',country:'JO',authority:'وزارة الأشغال العامة والإسكان'},
 {key:'mutah',name:'جامعة مؤتة - العطاءات المركزية',url:'https://mutah.edu.jo/Lists/Tenders/Tenders.aspx',country:'JO',authority:'جامعة مؤتة',disabled:true},
 {key:'just',name:'جامعة العلوم والتكنولوجيا الأردنية - العطاءات',url:'https://www.just.edu.jo/Units_and_offices/Units/IndependentUnits/CentralTendersDepartment/Pages/Tenders.aspx',country:'JO',authority:'جامعة العلوم والتكنولوجيا الأردنية'},


 {key:'moh',name:'وزارة الصحة - العطاءات المطروحة حالياً',url:'https://www.moh.gov.jo/en/modules/tenders',country:'JO',authority:'وزارة الصحة',allowEmpty:true},
 {key:'mol',name:'وزارة العمل - العطاءات المطروحة حالياً',url:'https://www.mol.gov.jo/En/Modules/Tenders',country:'JO',authority:'وزارة العمل',allowEmpty:true},
 {key:'jrms',name:'الخدمات الطبية الملكية - العطاءات المطروحة',url:'https://jrms.jaf.mil.jo/Tendersar.aspx',country:'JO',authority:'الخدمات الطبية الملكية'},
 {key:'yu',name:'جامعة اليرموك - نظام المناقصات',url:'https://tendering.yu.edu.jo/tendering/',country:'JO',authority:'جامعة اليرموك'},
 {key:'hu',name:'الجامعة الهاشمية - إعلانات العطاءات',url:'https://hu.edu.jo/unitcenter/tender_anno.aspx?t=0',country:'JO',authority:'الجامعة الهاشمية'},
 {key:'bau',name:'جامعة البلقاء التطبيقية - العطاءات المطروحة حالياً',url:'https://www.bau.edu.jo/bauar/Units/Tenders/Tender_Main.aspx',country:'JO',authority:'جامعة البلقاء التطبيقية'},
 {key:'mola',name:'وزارة الإدارة المحلية - العطاءات المطروحة',url:'https://mola.gov.jo/AR/Modules/Tenders',country:'JO',authority:'وزارة الإدارة المحلية'},
 {key:'modee',name:'وزارة الاقتصاد الرقمي والريادة - العطاءات المتقدمة',url:'https://modee.gov.jo/AR/Modules/AdvancedTenders',country:'JO',authority:'وزارة الاقتصاد الرقمي والريادة'},
 {key:'ideco',name:'شركة كهرباء محافظة إربد - العطاءات المتاحة',url:'https://www.ideco.com.jo/ideconewsite/Tenders/',country:'JO',authority:'شركة كهرباء محافظة إربد'},
 {key:'ssc',name:'المؤسسة العامة للضمان الاجتماعي - العطاءات المطروحة',url:'https://www.ssc.gov.jo/إعلانات-وعطاءات/عطاءات/',country:'JO',authority:'المؤسسة العامة للضمان الاجتماعي'},
 {key:'moehrd',name:'وزارة التربية والتعليم وتنمية الموارد البشرية - العطاءات الدولية',url:'https://moehrd.gov.jo/ar/international-tenders-edit?page=1',country:'JO',authority:'وزارة التربية والتعليم وتنمية الموارد البشرية',pagination:{queryParam:'page',maxPages:10}},
 {key:'moa',name:'وزارة الزراعة - العطاءات المطروحة',url:'https://www.moa.gov.jo/ar/modules/tenders',country:'JO',authority:'وزارة الزراعة'},

 {key:'freetender_jo',name:'FreeTender - الأردن (مصدر تجميعي مرخّص)',url:'https://freetender.net/feed.json?country=JO',country:'JO',authority:'مصادر رسمية متعددة - الأردن',format:'json'},
 {key:'dgmarket_jo',name:'DGMarket - مناقصات الأردن (مصدر تجميعي)',url:'https://www.dgmarket.in/NoticeList?country=jo',country:'JO',authority:'جهات الشراء الأردنية — عبر DGMarket'},
 {key:'dgmarket_sa',name:'DGMarket - مناقصات المملكة العربية السعودية',url:'https://www.dgmarket.in/NoticeList?country=sa',country:'SA',countryName:'Saudi Arabia',authority:'جهات الشراء السعودية — عبر DGMarket'},
 {key:'dgmarket_ae',name:'DGMarket - مناقصات الإمارات العربية المتحدة',url:'https://www.dgmarket.in/NoticeList?country=ae',country:'AE',countryName:'United Arab Emirates',authority:'جهات الشراء الإماراتية — عبر DGMarket'},
 {key:'dgmarket_kw',name:'DGMarket - مناقصات الكويت',url:'https://www.dgmarket.in/NoticeList?country=kw',country:'KW',countryName:'Kuwait',authority:'جهات الشراء الكويتية — عبر DGMarket'},
 {key:'dgmarket_bh',name:'DGMarket - مناقصات البحرين',url:'https://www.dgmarket.in/NoticeList?country=bh',country:'BH',countryName:'Bahrain',authority:'جهات الشراء البحرينية — عبر DGMarket'},
 {key:'dgmarket_qa',name:'DGMarket - مناقصات قطر',url:'https://www.dgmarket.in/NoticeList?country=qa',country:'QA',countryName:'Qatar',authority:'جهات الشراء القطرية — عبر DGMarket'},
 {key:'dgmarket_om',name:'DGMarket - مناقصات سلطنة عُمان',url:'https://www.dgmarket.in/NoticeList?country=om',country:'OM',countryName:'Oman',authority:'جهات الشراء العُمانية — عبر DGMarket'},
 {key:'jpmc',name:'شركة مناجم الفوسفات الأردنية',url:'https://www.jpmc.com.jo/ar/tender',country:'JO',authority:'شركة مناجم الفوسفات الأردنية'},
 {key:'nepco',name:'شركة الكهرباء الوطنية',url:'https://www.nepco.com.jo/Tenders.aspx',country:'JO',authority:'شركة الكهرباء الوطنية'},
 {key:'jprc',name:'مصفاة البترول الأردنية',url:'https://www.jopetrol.com.jo/ar/modules/tenders',country:'JO',authority:'مصفاة البترول الأردنية'},
 {key:'jordan_bromine',name:'شركة البرومين الأردنية',url:'https://www.jordanbromine.com/tenders/',country:'JO',authority:'شركة البرومين الأردنية'},
 {key:'unicef_jo',name:'UNICEF Jordan',url:'https://www.unicef.org/jordan/supply-and-procurement',country:'JO',authority:'UNICEF Jordan'},
 {key:'unhcr_jo',name:'UNHCR Jordan',url:'https://www.unhcr.org/jo/get-involved/become-supplier',country:'JO',authority:'UNHCR Jordan'}
];
const decode=s=>String(s||'').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/\s+/g,' ').trim();
function ammanToday(now=new Date()){
 return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Amman',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
const dateISO=s=>{
 const v=String(s||'').replace(/\s*([\/-])\s*/g,'$1').trim();
 const valid=(year,month,day)=>{
  const y=Number(year),m=Number(month),d=Number(day);
  if(!Number.isInteger(y)||y<2000||y>2100||m<1||m>12||d<1||d>31)return null;
  const date=new Date(Date.UTC(y,m-1,d));
  if(date.getUTCFullYear()!==y||date.getUTCMonth()!==m-1||date.getUTCDate()!==d)return null;
  return String(y).padStart(4,'0')+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');
 };
 let m=v.match(/(20\d{2})[\/-](\d{1,2})[\/-](\d{1,2})/);
 if(m)return valid(m[1],m[2],m[3]);
 m=v.match(/(\d{1,2})[\/-](\d{1,2})[\/-](20\d{2})/);
 if(m)return valid(m[3],m[2],m[1]);
 m=v.match(/(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[,]?\s+(20\d{2})/i);
 if(m){const n=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[2].slice(0,3).toLowerCase())+1;return valid(m[3],n,m[1]);}
 m=v.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(20\d{2})/i);
 if(m){const n=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[1].slice(0,3).toLowerCase())+1;return valid(m[3],n,m[2]);}
 return null;
};
function resolveNoticeRefresh(existing,incoming,preserveMissingDeadline=true){
 const old=existing||null;
 if(!old)return {status:incoming.status,closingAt:incoming.closingAt||null,retireDocuments:!!incoming.closingAt&&incoming.status!=='open'};
 const closingAt=incoming.closingAt||old.closing_at||null;
 if(old.status==='cancelled')return {status:'cancelled',closingAt,retireDocuments:!!incoming.closingAt};
 if(!incoming.closingAt){
  if(preserveMissingDeadline)return {status:old.status,closingAt,retireDocuments:false};
  return {status:incoming.status,closingAt:null,retireDocuments:incoming.status!=='open'};
 }
 return {status:incoming.status,closingAt,retireDocuments:incoming.status!=='open'};
};
function allowedUrl(raw,base){
 try{const u=new URL(raw,base),b=new URL(base);return u.protocol==='https:'&&(u.hostname===b.hostname||u.hostname.endsWith('.'+b.hostname))?u.toString():null;}catch(_){return null;}
}
function candidateBlocks(html){
 const out=[];
 for(const m of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi))out.push(m[0]);
 for(const m of String(html||'').matchAll(/<(?:article|li)\b[\s\S]*?<\/(?:article|li)>/gi))out.push(m[0]);
 return out;
}
function parseMutahDate(value){
 const m=String(value||'').match(/^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/);
 if(!m)return null;
 const month=Number(m[1]),day=Number(m[2]),year=Number(m[3]);
 const iso=dateISO(year+'-'+month+'-'+day);
 return iso;
}
function parseMutah(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const match of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const row=match[0];
  const cells=[...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x=>decode(x[1]));
  if(cells.length<6||/TenderNo|TenderName|رقم العطاء/i.test(cells[0]))continue;
  const number=cells[0].trim(),publishedAt=parseMutahDate(cells[2]),closingAt=parseMutahDate(cells[3]),title=cells[4].trim();
  if(!number||!title||!closingAt)continue;
  const id=source.key+':'+number.replace(/\s+/g,'');
  if(seen.has(id))continue;seen.add(id);
  const links=[...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).filter(a=>a.url);
  const detail=links.find(a=>/Disp_Form\.aspx\?ID=/i.test(a.url));
  const documents=links.filter(a=>/[.]pdf(?:$|[?#])/i.test(a.url)).map(a=>({label:a.label||'وثيقة العطاء',url:a.url,availability:'public-source-link'}));
  items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,
   summary:'تاريخ الطرح: '+(publishedAt||'غير مذكور')+' | آخر موعد: '+closingAt+' | ثمن النسخة: '+(cells[5]||'غير مذكور'),
   publishedAt,closingAt,sourceUrl:detail?.url||source.url,applicationUrl:null,documents,status:closingAt<today?'closed':'open',language:'ar'});
 }
 return items;
}
function parseJprc(html,source,today=ammanToday()){
 const raw=String(html||''),items=[],seen=new Set();
 for(const a of raw.matchAll(/<a\b[^>]*href=["']([^"']*\/(?:Ar|ar)\/TendersDetails\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  const link=allowedUrl(a[1],source.url);if(!link)continue;
  const plain=decode(a[2]);if(!/رقم العطاء\s*:/i.test(plain)||!/موضوع العطاء\s*:/i.test(plain))continue;
  const number=(plain.match(/رقم العطاء\s*:\s*([^\s]+(?:\s*\/\s*\d{4})?)/i)||[])[1]||null;
  const subject=(plain.match(/موضوع العطاء\s*:\s*([\s\S]*?)\s*تاريخ طرح العطاء\s*:/i)||[])[1]||null;
  const publishedRaw=(plain.match(/تاريخ طرح العطاء\s*:\s*(\d{4}[\/-]\d{1,2}[\/-]\d{1,2})/i)||[])[1]||null;
  const closingRaw=(plain.match(/تاريخ الاغلاق\s*:\s*(\d{4}[\/-]\d{1,2}[\/-]\d{1,2})/i)||[])[1]||null;
  const fee=(plain.match(/سعر النسخة\s*:\s*([\s\S]*?)\s*التصنيف\s*:/i)||[])[1]||null;
  const classification=(plain.match(/التصنيف\s*:\s*([\s\S]*)$/i)||[])[1]||null;
  if(!subject||!number)continue;
  const id=source.key+':'+number.replace(/\s+/g,'');
  if(seen.has(id))continue;seen.add(id);
  const publishedAt=dateISO(publishedRaw),closingAt=dateISO(closingRaw);
  items.push({id,title:subject.trim().slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number.trim(),summary:plain.slice(0,2500)+(fee?' | سعر النسخة: '+fee.trim():'')+(classification?' | التصنيف: '+classification.trim():''),publishedAt,closingAt,sourceUrl:link,applicationUrl:null,status:closingAt&&closingAt<today?'closed':'open',language:'ar'});
 }
 return items;
}
function parseGAM(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const m of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const row=m[0];
  const cells=[...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x=>decode(x[1]));
  if(cells.length<2||!/\d/.test(cells[0])||/رقم المناقصة|tender/i.test(cells[0]))continue;
  const number=cells[0].trim(),title=cells[1].trim();
  if(!title||seen.has(number))continue;
  const links=[...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).filter(a=>a.url);
  const documents=links.filter(a=>/[.](?:pdf|docx?|xlsx?|zip)(?:$|[?#])/i.test(a.url)||/(?:وثائق|مرفق|تحميل|كراسة|مواصفات|download|attachment|document)/i.test(a.label+' '+a.url))
   .map(a=>({label:a.label||'وثيقة العطاء',url:a.url,availability:'public-source-link'}));
  const detail=links.find(a=>!documents.some(d=>d.url===a.url)&&/(?:تفاصيل|عرض|details|view)/i.test(a.label));
  seen.add(number);
  items.push({id:source.key+':'+number.replace(/\s+/g,''),title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:'كفالة الدخول: '+(cells[2]||'غير مذكورة')+' | ثمن نسخة الدخول: '+(cells[3]||'غير مذكور'),publishedAt:null,closingAt:null,sourceUrl:detail?.url||source.url,applicationUrl:null,documents,status:'open',language:'ar'});
 }
 return items;
}
function parseGTD(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const m of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const row=m[0];
  const cells=[...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x=>decode(x[1]));
  if(cells.length<4||!/\d/.test(cells[0])||/رقم العطاء|tender/i.test(cells[0]))continue;
  const number=(cells[0].match(/[0-9]+\s*\/\s*20[0-9]{2}/)||[])[0]||cells[0].trim();
  const title=cells[1].trim();
  const publishedAt=dateISO(cells[2]);
  const closingAt=dateISO(cells[3]);
  if(!title||!number||!closingAt)continue;
  const id=source.key+':'+number.replace(/\s+/g,'');
  if(seen.has(id))continue;
  seen.add(id);
  const links=[...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  const detailLink=links.map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).find(a=>a.url&&/تفاصيل|details/i.test(a.label));
  const announcement=links.map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).find(a=>a.url&&/\.pdf(?:$|[?#])/i.test(a.url));
  const sourceUrl=detailLink?.url||announcement?.url||source.url;
  items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:'تاريخ الطرح: '+(publishedAt||'غير مذكور')+' | آخر موعد للإيداع: '+closingAt, publishedAt,closingAt,sourceUrl,applicationUrl:null,status:closingAt<today?'closed':'open',language:'ar'});
 }
 return items;
}
function parseFreeTender(raw,source,today=ammanToday()){
 let payload;
 try{payload=typeof raw==='string'?JSON.parse(raw):raw;}catch(_){throw new Error('FreeTender returned invalid JSON');}
 const feedItems=Array.isArray(payload?.items)?payload.items:[];
 const items=[],seen=new Set();
 for(const entry of feedItems){
  const tender=entry&&entry._tender||{};
  if(String(tender.country||entry.country||'').toUpperCase()!=='JO')continue;
  const closingAt=dateISO(tender.closing_date);
  if(!closingAt)continue;
  const title=decode(entry.title||entry.content_text||'');
  const link=allowedUrl(entry.url||entry.id,'https://freetender.net/');
  if(!title||!link)continue;
  const id=String(entry.id||link);
  if(seen.has(id))continue;seen.add(id);
  const publishedAt=dateISO(entry.date_published||'');
  const buyer=decode(tender.buyer||'مصدر الجهة غير محدد');
  const sector=decode(tender.sector||'');
  const summary='بيانات مجمعة من FreeTender؛ الجهة: '+buyer+(sector?' | القطاع: '+sector:'')+' | آخر موعد: '+closingAt+' | يجب مراجعة الإعلان الأصلي قبل التقديم.';
  items.push({id:'freetender_jo:'+id,title:title.slice(0,300),authority:buyer,country:'JO',sector:sector||null,tenderNumber:null,summary:summary.slice(0,2500),publishedAt,closingAt,sourceUrl:'https://freetender.net/',applicationUrl:link,status:closingAt<today?'closed':'open',language:/[\\u0600-\\u06FF]/.test(title)?'ar':'en'});
 }
 return items;
}
function parseIDECO(html,source,today=ammanToday()){
 const raw=String(html||''),heads=[...raw.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi)],items=[],seen=new Set();
 for(let i=0;i<heads.length;i++){
  const title=decode(heads[i][1]);if(!/(?:tender|RFI|request for information|call\s*-?\s*off contract)/i.test(title))continue;
  const start=heads[i].index||0,end=i+1<heads.length?(heads[i+1].index||raw.length):Math.min(raw.length,start+5000);
  const block=raw.slice(start,end),plain=decode(block);
  const closingMatch=plain.match(/(?:closing\s*date\s*(?:till|:)?\s*)((?:\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[,]?\s+20\d{2})|(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+20\d{2})|(?:20\d{2}[/-]\d{1,2}[/-]\d{1,2})|(?:\d{1,2}[/-]\d{1,2}[/-]20\d{2}))/i);
  const closingAt=closingMatch?dateISO(closingMatch[1]):null;if(!closingAt)continue;
  const no=(title.match(/(?:no\.?\s*)(\d{1,4})\s*[-/]\s*(20\d{2})/i)||title.match(/(\d{1,4})\s*[-/]\s*(20\d{2})/));
  const tenderNumber=no?no[1]+'/'+no[2]:null;
  const key=tenderNumber||title.toLowerCase();if(seen.has(key))continue;seen.add(key);
  const doc=[...block.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).find(a=>a.url&&/تحميل نسخة عطاء|download tender/i.test(a.label));
  items.push({id:source.key+':'+key.replace(/\s+/g,''),title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber,summary:'آخر موعد للتقديم: '+closingAt+(doc?' | وثائق العطاء متاحة من صفحة الجهة الرسمية.':''),publishedAt:null,closingAt,sourceUrl:source.url,applicationUrl:doc?.url||null,documents:doc?[{label:doc.label||'وثائق العطاء',url:doc.url}]:[],status:closingAt<today?'closed':'open',language:'en'});
 }
 return items;
}

function parseMODEE(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const m of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const row=m[0];
  const cells=[...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x=>decode(x[1]));
  // MoDEE's live listing columns are: tender number, title, status,
  // last date to buy documents, bid submission deadline, opening date,
  // details link, subscription marker.
  if(cells.length<7||!/^\s*\d/.test(cells[0])||/رقم العطاء|tender/i.test(cells[0]))continue;
  const number=cells[0].trim(),title=cells[1].trim(),sourceStatus=cells[2].trim();
  // Column 4 is the submission deadline. Do not substitute purchase/opening dates.
  const closingAt=dateISO(cells[4]);
  const cancelled=/ملغي|ملغاة|cancelled|canceled/i.test(sourceStatus);
  const explicitlyOpen=/مفتوح|مطروح|ساري|open|active/i.test(sourceStatus);
  // Some live MoDEE notices are explicitly marked open but have no submission
  // deadline in the listing. Keep them visible without inventing a date.
  if(!title||(!closingAt&&!cancelled&&!explicitlyOpen)||seen.has(number))continue;
  const detail=[...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])}))
   .find(a=>a.url&&/تفاصيل|details/i.test(a.label));
  if(!detail)continue;
  seen.add(number);
  // The listing does not expose a publication date; column 3 is the document-purchase deadline.
  const publishedAt=null;
  items.push({id:source.key+':'+number.replace(/\s+/g,''),title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:'إعلان رسمي من وزارة الاقتصاد الرقمي والريادة | آخر موعد لإيداع العروض: '+(closingAt||'غير معلن في صفحة القائمة'),publishedAt,closingAt,sourceUrl:detail.url,applicationUrl:null,status:cancelled?'cancelled':(closingAt&&closingAt<today?'closed':'open'),language:'ar'});
 }
 return items;
}

function parseSSC(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const m of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const row=m[0],cells=[...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x=>decode(x[1]));
  if(cells.length<5||!/\d/.test(cells[0])||/رقم العطاء|tender/i.test(cells[0]))continue;
  const number=cells[0].trim(),title=cells[1].trim(),publishedAt=dateISO(cells[2]),closingAt=dateISO(cells[cells.length-1]);
  if(!title||!closingAt||seen.has(number))continue;seen.add(number);
  const links=[...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).filter(a=>a.url);
  const officialDoc=links.find(a=>/\.pdf(?:$|[?#])/i.test(a.url));
  items.push({id:source.key+':'+number.replace(/\s+/g,''),title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:'تاريخ الطرح: '+(publishedAt||'غير محدد')+' | آخر موعد لشراء النسخة: '+(dateISO(cells[cells.length-2])||'غير محدد')+' | آخر موعد لتقديم العروض: '+closingAt,publishedAt,closingAt,sourceUrl:officialDoc?.url||source.url,applicationUrl:null,documents:officialDoc?[{label:officialDoc.label||'وثيقة الإعلان',url:officialDoc.url}]:[],status:closingAt<today?'closed':'open',language:'ar'});
 }
 return items;
}
function parseMOEHRD(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const row of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const cells=[...row[0].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x=>decode(x[1]));
  if(cells.length<5||!cells[0]||/رقم العطاء|tender/i.test(cells[0]))continue;
  const number=cells[0].trim(),title=cells[1].trim();
  const publishedAt=dateISO(cells[3]),closingAt=dateISO(cells[4]);
  if(!title||!closingAt||seen.has(number))continue;
  const links=[...row[0].matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).filter(a=>a.url);
  const documents=links.filter(a=>/اضغط هنا|مرفق|تحميل|download|attachment/i.test(a.label)||/[.](?:pdf|docx?|xlsx?|zip)(?:$|[?#])/i.test(a.url))
   .map(a=>({label:a.label||'وثيقة العطاء',url:a.url}));
  const participation=String(row[0]).match(/https?:\/\/joneps\.gov\.jo[^"'\s<]+/i);
  const detail=links.find(a=>!documents.some(d=>d.url===a.url)&&!/joneps\.gov\.jo/i.test(a.url));
  seen.add(number);
  items.push({id:source.key+':'+number.replace(/\s+/g,''),title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:'ثمن نسخة العطاء: '+(cells[2]||'غير مذكور')+' | تاريخ الإعلان: '+(publishedAt||'غير محدد')+' | آخر موعد للتقديم: '+closingAt,publishedAt,closingAt,sourceUrl:detail?.url||source.url,applicationUrl:participation?participation[0]:null,documents,status:closingAt<today?'closed':'open',language:'ar'});
 }
 return items;
}
function parseMOA(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const a of String(html||'').matchAll(/<a\b[^>]*href=["']([^"']*\/(?:Ar|ar)\/TendersDetails\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  const link=allowedUrl(a[1],source.url);if(!link)continue;
  const plain=decode(a[2]);
  if(!/(?:عطاء|مناقصة|إعلان صادر عن وزارة الزراعة)/i.test(plain))continue;
  const dates=[...plain.matchAll(/(\d{1,2}[\/-]\d{1,2}[\/-]20\d{2})/g)].map(x=>dateISO(x[1])).filter(Boolean);
  const closingAt=dates.length?dates[dates.length-1]:null;
  const title=plain.replace(/\d{1,2}[\/-]\d{1,2}[\/-]20\d{2}/g,' ').replace(/اقرأ المزيد/gi,' ').replace(/\s+/g,' ').trim();
  if(title.length<8||!closingAt)continue;
  const id=link.split('/').filter(Boolean).pop();
  if(seen.has(id))continue;seen.add(id);
  items.push({id:source.key+':'+id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:null,summary:'إعلان وزارة الزراعة | تاريخ الإعلان: '+(dates[0]||'غير محدد')+' | آخر موعد: '+closingAt,publishedAt:dates[0]||null,closingAt,sourceUrl:link,applicationUrl:null,status:/إلغاء|الغاء|ملغي/i.test(title)?'cancelled':(closingAt<today?'closed':'open'),language:'ar'});
 }
 return items;
}
function parseYarmouk(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const row of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const cells=[...row[0].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x=>decode(x[1]));
  if(cells.length<6||/رقم المناقصة|رقم العطاء|tender/i.test(cells[0]))continue;
  const number=cells[0].trim(),title=cells[1].trim(),closingAt=dateISO(cells[4]);
  if(!title)continue;
  const id=source.key+':'+(number||BufferlessHash(title));
  if(seen.has(id))continue;seen.add(id);
  const links=[...row[0].matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).filter(a=>a.url);
  const detail=links.find(a=>/تفاصيل|details/i.test(a.label));
  const documents=links.filter(a=>/[.](?:pdf|docx?|xlsx?|zip)(?:$|[?#])/i.test(a.url))
   .map(a=>({label:a.label||'وثيقة المناقصة',url:a.url,availability:'public-source-link'}));
  const publishedAt=dateISO(cells[3]);
  items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number||null,
   summary:'ثمن النسخة: '+(cells[2]||'غير مذكور')+' | آخر موعد لشراء الوثائق: '+(cells[3]||'غير محدد')+' | آخر موعد لتقديم العروض: '+(closingAt||'غير منشور في الجدول')+' | موعد فتح العروض: '+(cells[5]||'غير محدد'),
   publishedAt,closingAt,sourceUrl:detail?.url||source.url,applicationUrl:null,documents,status:!closingAt?'undated':(closingAt<today?'closed':'open'),language:'ar'});
 }
 return items;
}
function parseHashemite(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const row of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const cells=[...row[0].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x=>decode(x[1]));
  if(cells.length<8||/سنة العطاء|رقم العطاء|tender year/i.test(cells[0]))continue;
  const year=cells[0].trim(),number=cells[1].trim(),title=cells[2].trim();
  const closingAt=dateISO(cells[5]);
  if(!title||!closingAt)continue;
  const id=source.key+':'+(number||BufferlessHash(title));
  if(seen.has(id))continue;seen.add(id);
  const links=[...row[0].matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).filter(a=>a.url);
  const documents=links.filter(a=>/[.](?:pdf|docx?|xlsx?|zip)(?:$|[?#])/i.test(a.url)||/download|تحميل/i.test(a.label))
   .map(a=>({label:a.label||'وثيقة العطاء',url:a.url,availability:'public-source-link'}));
  const publishedAt=dateISO(cells[3]);
  items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:(year?year+'/':'')+number,
   summary:'ثمن النسخة: '+(cells[6]||'غير مذكور')+' | كفالة الدخول: '+(cells[7]||'غير مذكورة')+' | آخر موعد للاستفسار: '+(cells[8]||'غير محدد'),
   publishedAt,closingAt,sourceUrl:source.url,applicationUrl:null,documents,status:closingAt<today?'closed':'open',language:'ar'});
 }
 return items;
}
function parseJRMS(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const match of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const row=match[0],cells=[...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x=>decode(x[1]));
  if(cells.length<3||/الرقم|رقم العطاء|tender/i.test(cells[0]))continue;
  const number=cells[0].trim(),title=cells[1].trim(),closingAt=dateISO(cells[2]);
  if(!number||!title||!closingAt||seen.has(number))continue;
  const detail=[...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])}))
   .find(a=>a.url&&/تفاصيل|details/i.test(a.label));
  seen.add(number);
  items.push({id:source.key+':'+number.replace(/\s+/g,''),title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,
   summary:'آخر موعد للإغلاق حسب صفحة الخدمات الطبية الملكية: '+closingAt,publishedAt:null,closingAt,sourceUrl:detail?.url||source.url,applicationUrl:null,status:closingAt<today?'closed':'open',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
 }
 return items;
}
function parseBAU(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 const tables=[...String(html||'').matchAll(/<table\b[\s\S]*?<\/table>/gi)];
 for(const table of tables){
  const rows=[...table[0].matchAll(/<tr\b[\s\S]*?<\/tr>/gi)];
  for(const rowMatch of rows){
   const row=rowMatch[0];
   const cells=[...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x=>decode(x[1]));
   if(cells.length<6||/رقم العطاء|موضوعه|رقم\s*العطاء/i.test(cells[0]))continue;
   const number=cells[0].trim(),title=cells[1].trim(),closingAt=dateISO(cells[3]),openingAt=dateISO(cells[4]);
   if(!number||!title||!closingAt)continue;
   const id=source.key+':'+number.replace(/\s+/g,'');
   if(seen.has(id))continue;seen.add(id);
   const documents=[...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])}))
    .filter(a=>a.url)
    .map(a=>({label:a.label||'وثيقة العطاء',url:a.url,availability:'public-source-link'}));
   const fee=cells[2]||'غير مذكور',guarantee=cells[5]||'غير مذكورة';
   items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,
    summary:'ثمن النسخة: '+fee+' | آخر موعد: '+closingAt+' | تاريخ الفتح: '+(openingAt||'غير محدد')+' | الكفالة: '+guarantee,
    publishedAt:null,closingAt,sourceUrl:source.url,applicationUrl:null,documents,status:closingAt<today?'closed':'open',language:'ar'});
  }
 }
 return items;
}
function parseDGMarket(html,source,today=ammanToday()){
 const raw=String(html||''),items=[],seen=new Set();
 const matches=[...raw.matchAll(/<a\b[^>]*href=["']([^"']*\/Notice\/\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)];
 for(const a of matches){
  let detail;try{detail=new URL(a[1],source.url);}catch(_){continue;}
  if(detail.protocol!=='https:'||!/(?:^|\.)dgmarket\.(?:com|in)$/i.test(detail.hostname))continue;
  const idMatch=detail.pathname.match(/\/Notice\/(\d+)/i);if(!idMatch)continue;
  const noticeId=idMatch[1],title=decode(a[2]).replace(/\s+/g,' ').trim();
  if(seen.has(noticeId)||title.length<8||/^(?:view details|details|read more)$/i.test(title))continue;
  const pos=a.index||0;
  // DGMarket places notice metadata after the title link. Nested layout divs may
  // close before that metadata, so use the region up to the next notice title.
  const nextNotice=matches.find(candidate=>(candidate.index||0)>pos);
  const endPos=nextNotice?(nextNotice.index||0):Math.min(raw.length,pos+5000);
  const scoped=raw.slice(pos,Math.min(endPos,pos+5000));
  const context=decode(scoped).replace(/\s+/g,' ');
  const countryMatch=context.match(/countries?\s*[:：]?\s*\[?([^\]\n|]+)/i);
  // Require the exact configured country in each notice; the query parameter alone is not proof.
  const expectedCountry=String(source.countryName||'Jordan');
  const escapedCountry=expectedCountry.replace(/[.*+?^${}()|[\]\\]/g,'\\  const countryMatch=context.match(/countries?\s*[:：]?\s*\[?([^\]\n|]+)/i);
  // Require explicit Jordan metadata on each notice; the country query alone is not proof.
  if(!countryMatch||!/\bJordan\b|\bJO\b/i.test(countryMatch[1]))continue;').replace(/\\s+/g,'\\s+');
  if(!countryMatch||!new RegExp('^\\s*'+escapedCountry+'\\s*
  const deadline=context.match(/(?:deadline|closing\s*date|آخر\s*موعد(?:\s*للتقديم)?|تاريخ\s*الإغلاق)\s*[:：]?\s*(20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[,]?\s+20\d{2})/i);
  const closingAt=deadline?dateISO(deadline[1]):null;if(!closingAt)continue;
  const typeMatch=context.match(/(?:type|notice\s*type|نوع\s*الإعلان)\s*[:：]?\s*(.{2,100}?)(?=\s+(?:original\s*language|countries|deadline|buyer|create\/change\s*date|estimated\s*value)\s*[:：]?|$)/i);
  const noticeType=typeMatch?typeMatch[1].trim():'';
  if(!noticeType||!/^(?:invitation\s+for\s+bids?|IFB|دعوة\s+لتقديم\s+العطاءات|دعوة\s+مناقصة)$/i.test(noticeType))continue;
  const buyerMatch=context.match(/buyer\s*[:：]?\s*(.{2,180}?)(?=\s+(?:create\/change\s*date|countries|deadline|type|original\s*language|estimated\s*value)\s*[:：]?|$)/i);
  const buyer=buyerMatch?buyerMatch[1].trim().replace(/\s+/g,' ').slice(0,180):'جهة الشراء غير محددة — يلزم التحقق';
  const numberMatch=context.match(/(?:notice\/contract\s*number|tender\s*(?:no\.?|number)|رقم\s*العطاء)\s*[:：]?\s*([A-Z0-9][A-Z0-9\/-]{2,})/i);
  seen.add(noticeId);
  items.push({id:source.key+':'+noticeId,title:title.slice(0,300),authority:buyer,country:source.country||'JO',sector:null,
   tenderNumber:numberMatch?numberMatch[1]:null,
   summary:'إعلان مناقصة في '+(source.country||'JO')+' كما نشره DGMarket. الجهة المشترية: '+buyer+' | النوع: '+noticeType+' | آخر موعد المنشور: '+closingAt+' | مصدر تجميعي؛ يلزم مراجعة الجهة الأصلية ووثائقها قبل التقديم.',
   publishedAt:null,closingAt,sourceUrl:detail.toString(),applicationUrl:null,status:closingAt<today?'closed':'open',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
 }
 return items;
}

function parseJPMCDate(value){
 const m=String(value||'').match(/^(\d{1,2})-(\d{1,2})-(20\d{2})$/);
 if(!m)return null;
 const day=Number(m[1]),month=Number(m[2]),year=Number(m[3]);
 return dateISO(year+'-'+month+'-'+day);
}
function parseJPMC(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 const blocks=[...String(html||'').matchAll(/<div\b[^>]*class=["'][^"']*\bads-card\b[^"']*["'][^>]*>[\s\S]*?<\/div>\s*<\/div>/gi)].map(m=>m[0]);
 for(const block of blocks){
  const plain=decode(block);
  const titleMatch=block.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
  const title=titleMatch?decode(titleMatch[1]).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim():'';
  if(!title||!/(?:عطاء|مناقصة|tender|bid)/i.test(title))continue;
  const dates=[...plain.matchAll(/(?:تاريخ\s*بدء\s*العطاء|تاريخ\s*انتهاء\s*العطاء)\s*:\s*(\d{1,2}-\d{1,2}-20\d{2})/gi)].map(m=>parseJPMCDate(m[1])).filter(Boolean);
  const closingAt=dates.length?dates[dates.length-1]:null;
  const href=[...block.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi)].map(m=>allowedUrl(m[1],source.url)).find(u=>u&&/\/ar\/tender\//i.test(u));
  if(!closingAt||!href)continue;
  const number=(title.match(/\b(T\d{4}\/\d+\s*[A-Z]{1,3})\b/i)||[])[1]||null;
  const id=source.key+':'+(number||BufferlessHash(href));
  if(seen.has(id))continue;seen.add(id);
  items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:'تاريخ الانتهاء: '+closingAt,publishedAt:dates.length>1?dates[0]:null,closingAt,sourceUrl:href,applicationUrl:null,status:closingAt<today?'closed':'open',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
 }
 return items;
}
function parseSource(html,source,today=ammanToday()){
 if(source.key==='mutah')return parseMutah(html,source,today);
 if(source.key==='jpmc')return parseJPMC(html,source,today);
 if(String(source.key||'').startsWith('dgmarket_'))return parseDGMarket(html,source,today);
 if(source.key==='bau')return parseBAU(html,source,today);
 if(source.key==='jrms')return parseJRMS(html,source,today);
 if(source.key==='yu')return parseYarmouk(html,source,today);
 if(source.key==='hu')return parseHashemite(html,source,today);
 if(source.key==='ideco'){const parsed=parseIDECO(html,source,today);return parsed.length?parsed:parseGenericSource(html,source,today);}
 if(source.key==='modee')return parseMODEE(html,source,today);
 if(source.key==='ssc')return parseSSC(html,source,today);
 if(source.key==='moehrd')return parseMOEHRD(html,source,today);
 if(source.key==='moa')return parseMOA(html,source,today);
 if(source.key==='freetender_jo')return parseFreeTender(html,source,today);
 if(source.key==='gtd')return parseGTD(html,source,today);
 if(source.archivedOnly){
  const archived=parseGenericSource(html,source,today);
  return archived.map(item=>({...item,status:'closed',summary:'[سجل تاريخي/مؤرشف — ليس إعلاناً حالياً] '+item.summary}));
 }
 return parseGenericSource(html,source,today);
}
function parseGenericSource(html,source,today=ammanToday()){
 if(source.key==='gam')return parseGAM(html,source,today);
 if(source.key==='jprc')return parseJprc(html,source,today);
 const blocks=candidateBlocks(html),items=[],seen=new Set();
 const consume=(block,baseUrl)=>{
  const plain=decode(block);if(plain.length<18||plain.length>12000)return;
  const links=[...String(block).matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  if(!links.length)return;
  const relevant=source.key==='unicef_jo'?/(request for proposal|invitation to bid|tender|procurement|expression of interest|lrps|rfp)/i.test(plain):/(tender|مناقصة|عطاء|مزايدة|مناقصات|عطاءات|bid|rfp|ifb|rfq)/i.test(plain);
  if(!relevant)return;
  const number=(plain.match(/(?:tender\s*(?:no\.?|#)?|عطاء\s*(?:رقم)?|مناقصة\s*(?:رقم)?|LRPS\s*)[:#№\s-]*([A-Z0-9][A-Z0-9\/-]{2,})/i)||[])[1]||null;
  const dateMatches=[...plain.matchAll(/(?:20\d{2}[\/-]\d{1,2}[\/-]\d{1,2}|\d{1,2}[\/-]\d{1,2}[\/-]20\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[,]?\s+20\d{2})/gi)].map(m=>dateISO(m[0])).filter(Boolean);
  const closing=dateMatches.length?dateMatches[dateMatches.length-1]:null;
  const titleLink=links.map(x=>decode(x[2])).find(x=>x.length>8&&!/read more|المزيد|التفاصيل|download|اقرأ المزيد/i.test(x));
  const title=titleLink||plain.slice(0,220);
  if(!title||title.length<8)return;
  const link=links.map(x=>allowedUrl(x[1],baseUrl)).find(Boolean)||baseUrl;
  const external=number||link;
  if(seen.has(external))return;seen.add(external);
  const published=dateMatches.length>1?dateMatches[0]:null;
  items.push({id:source.key+':'+(number||BufferlessHash(link)),title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:plain.slice(0,2500),publishedAt:published,closingAt:closing,sourceUrl:link,applicationUrl:null,status:closing&&closing<today?'closed':'open',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
 };
 for(const block of blocks)consume(block,source.url);
 if(!items.length){
  const anchors=[...String(html||'').matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  for(const a of anchors){
   const link=allowedUrl(a[1],source.url);if(!link||/[.](?:pdf|docx?|xlsx?|zip|rar|jpg|png)(?:$|[?#])/i.test(link))continue;
   const label=decode(a[2]);if(/^(?:download|تحميل|مرفق|attachment)$/i.test(label))continue;
   const at=a.index||0,context=decode(String(html||'').slice(Math.max(0,at-1800),Math.min(String(html||'').length,at+900)));
   if(!/tender|عطاء|مناقصة|bid|procurement|LRPS|RFP/i.test(label+' '+context))continue;
   const number=(context.match(/(?:tender\s*(?:no\.?|#)?|عطاء\s*(?:رقم)?|مناقصة\s*(?:رقم)?|LRPS\s*)[:#№\s-]*([A-Z0-9][A-Z0-9\/-]{2,})/i)||[])[1]||null;
   const title=label.length>8&&!/read more|اقرأ المزيد|التفاصيل|details/i.test(label)?label:
    ((context.match(/(?:اعلان|إعلان|طرح|عطاء|مناقصة|Tender)[^.!؟]{8,240}/i)||[])[0]||context.slice(-260));
   const id=source.key+':'+(number||BufferlessHash(link));if(seen.has(id))continue;seen.add(id);
   const dates=[...context.matchAll(/(?:20\d{2}[\/-]\d{1,2}[\/-]\d{1,2}|\d{1,2}[\/-]\d{1,2}[\/-]20\d{2})/g)].map(m=>dateISO(m[0])).filter(Boolean);
   const closing=dates.length?dates[dates.length-1]:null;
   items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:context.slice(-2500),publishedAt:dates.length>1?dates[0]:null,closingAt:closing,sourceUrl:link,applicationUrl:null,status:closing&&closing<today?'closed':'open',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
  }
 }
 return items;
}
function BufferlessHash(s){let h=2166136261;for(const c of String(s)){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return (h>>>0).toString(36);}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function fetchHtml(url,options={}){
 // Official Jordanian hosts differ in IPv4/IPv6 reachability; try the fixed IPv4
 // route first and then let the resolver pick a family, with a bounded total wait.
 const attempts=Number(options.attempts)||2;
 const families=Object.hasOwn(options,'family')?[options.family]:[4,null];
 const failures=[];
 for(const family of families){
  for(let attempt=0;attempt<attempts;attempt++){
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(Object.assign(new Error('Jordan source connection deadline exceeded after 30000ms'),{code:'ETIMEDOUT'})),35000);
   try{
    const r=await fetchHtmlIPv4(url,{headers:{Accept:'text/html,application/xhtml+xml','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},signal:controller.signal,timeoutMs:30000,insecureHTTPParser:new URL(url).hostname.endsWith('ssc.gov.jo'),family});
    if(!r.ok)throw new Error('HTTP '+r.status);
    if(family===null)console.log('[jordan-net] اتصال ناجح عبر اختيار DNS تلقائي host='+new URL(url).hostname);
    return await r.text();
   }catch(error){
    const host=new URL(url).hostname;
    const cause=error.cause||{};
    const code=error.code||error.errno||cause.code||cause.errno||'unknown';
    failures.push((family===null?'auto':'IPv4')+': code='+code+' message='+String(error.message||'unknown').slice(0,140));
    if(attempt+1<attempts)await wait(Number(options.retryDelayMs)||350);
   }finally{clearTimeout(timer);}
  }
 }
 const host=new URL(url).hostname;
 throw new Error('تعذر الاتصال بالمصدر الرسمي host='+host+' بعد محاولات IPv4 واختيار DNS تلقائي؛ قد يكون الموقع محجوباً عن الخادم أو الشبكة غير مستقرة ('+failures.join(' | ')+')');
}
async function fetchHtmlModee(url){
 const failures=[];
 // Try the established IPv4 route first, then let Node select the available address family.
 for(const family of [4,null]){
  try{
   const html=await fetchHtml(url,{family,attempts:1});
   console.log('[modee-net] اتصال ناجح عبر '+(family===null?'اختيار DNS تلقائي':'IPv4')+' host='+new URL(url).hostname);
   return html;
  }catch(error){
   failures.push((family===null?'auto':'IPv4')+': '+String(error.message||error).slice(0,220));
   console.warn('[modee-net] فشل الاتصال عبر '+(family===null?'اختيار DNS تلقائي':'IPv4')+' host='+new URL(url).hostname+' '+String(error.message||error).slice(0,220));
   if(family!==null)await wait(1200);
  }
 }
 throw new Error('MoDEE network failure after IPv4 and automatic address-family attempts; '+failures.join(' | '));
}
function extractNoticeDetails(html,source,item){
 const raw=String(html||''),plain=decode(raw).slice(0,20000);
 const pick=(patterns)=>{
  for(const re of patterns){const m=plain.match(re);if(m&&m[1])return m[1].trim().slice(0,2500);}
  return null;
 };
 const bond=pick([/(?:bid\s*bond|tender\s*bond|guarantee|كفالة\s*دخول\s*العطاء|كفالة\s*العطاء)\s*[:：-]?\s*([^|]{2,180})/i]);
 const fee=pick([/(?:document\s*fee|tender\s*fee|copy\s*price|رسوم\s*(?:وثائق|العطاء)|ثمن\s*(?:النسخة|الوثائق))\s*[:：-]?\s*([^|]{2,180})/i]);
 const qualification=pick([/(?:vendor\s*qualifications?|eligibility|pre[\s-]?qualification|شروط\s*التأهيل|المؤهلات\s*المطلوبة)\s*[:：-]?\s*([^|]{2,1200})/i]);
 const scope=pick([/(?:scope\s*of\s*work|description\s*of\s*works|نطاق\s*الأعمال|موضوع\s*العطاء)\s*[:：-]?\s*([^|]{2,1800})/i]);
 const method=pick([/(?:submission\s*method|how\s*to\s*submit|طريقة\s*التقديم)\s*[:：-]?\s*([^|]{2,600})/i]);
 const docs=[],seen=new Set();
 for(const a of raw.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  const label=decode(a[2]).slice(0,180),href=a[1];
  if(!label&&!/[.](?:pdf|docx?|xlsx?|zip|rar)(?:$|[?#])/i.test(href))continue;
  let u;try{u=new URL(href,item.sourceUrl);}catch(_){continue;}
  if(!isAllowedPublicDocumentUrl(source.key,u.toString())||seen.has(u.toString()))continue;
  const looksDoc=/[.](?:pdf|docx?|xlsx?|zip|rar)(?:$|[?#])/i.test(u.pathname)||/(?:document|attachment|download|وثائق|مرفق|تحميل|كراسة|مواصفات|boq|bill of quantities)/i.test(label+' '+href);
  if(!looksDoc)continue;
  seen.add(u.toString());docs.push({label:label||'وثيقة العطاء',url:u.toString(),availability:'public-source-link'});
  if(docs.length>=30)break;
 }
 const title=pick([/(?:tender\s*(?:title|name)|عنوان\s*العطاء|موضوع\s*العطاء)\s*[:：-]?\s*([^|]{8,300})/i])||item.title;
 return {
  title,tenderNumber:item.tenderNumber||null,authority:source.authority,
  publishedAt:item.publishedAt||null,closingAt:item.closingAt||null,
  bondAmount:bond,bondType:bond?(/bank|بنك|مصرف/i.test(bond)?'كفالة بنكية':null):null,
  documentFee:fee,eligibility:qualification,scope,submissionMethod:method,
  description:plain,fullText:plain,detailSourceUrl:item.sourceUrl,
  extractionStatus:'public-page-extracted',documents:docs
 };
}
function normalizeOpportunityStatus(item,source,today=ammanToday()){
 if(source&&source.archivedOnly)return 'closed';
 if(item&&item.status==='cancelled')return 'cancelled';
 // SQLite stores only open/closed/cancelled/draft; the public API derives 'undated' from a missing closing_at.
 if(!item||!item.closingAt)return 'closed';
 return item.closingAt>=today?'open':'closed';
}
async function syncOne(source,options={}){
 const requestHtml=options.fetchHtml||(source.key==='modee'?fetchHtmlModee:fetchHtml);
 let html=await requestHtml(source.url);
 if(source.pagination&&source.pagination.queryParam&&Number(source.pagination.maxPages)>1){
  const base=new URL(source.url);
  const first=Number(base.searchParams.get(source.pagination.queryParam)||1);
  for(let page=first+1;page<=Number(source.pagination.maxPages);page++){
   const next=new URL(source.url);next.searchParams.set(source.pagination.queryParam,String(page));
   const pageHtml=await requestHtml(next.toString());
   const pageItems=parseSource(pageHtml,source);
   if(!pageItems.length)break;
   html+='\\n'+pageHtml;
  }
 }
 if(source.discoverTenderAdLinks){
  const links=[...String(html).matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .filter(m=>/tenders?\s*ads|إعلانات\s*العطاءات|إعلانات\s*المناقصات/i.test(decode(m[2])))
   .map(m=>allowedUrl(m[1],source.url)).filter(Boolean);
  const unique=[...new Set(links)];
  if(!unique.length)throw new Error('Official GPD page loaded, but tender-ad page links were not discoverable; no records imported.');
  const pages=await Promise.all(unique.map(async url=>({url,html:await requestHtml(url)})));
  html=pages.map(p=>p.html).join('\n');
 }
 const today=ammanToday();
 const parsedItems=parseSource(html,source,today);
 // A notice is not eligible for the live directory unless its closing date was explicitly parsed.
 // Keep dated historical records closed; never promote an undated notice to open.
 const undated=parsedItems.filter(item=>!item.closingAt&&item.status!=='cancelled').length;
 const items=parsedItems.map(item=>({...item,status:normalizeOpportunityStatus(item,source,today)}));
 if(!items.length&&source.allowEmpty)return {added:0,updated:0,detailsReceived:0,documentsAdded:0,received:0,normalized:0,source:source.key,sourceUrl:source.url,empty:true};
 if(!items.length)throw new Error('Official page loaded, but no tender notices were found; no records imported. undated='+undated);
 const detailById=new Map();
 const eligibleDetailItems=options.fetchDetails===false?[]:items.filter(item=>item.status==='open'&&!['ssc','freetender_jo'].includes(source.key)&&item.sourceUrl&&item.sourceUrl!==source.url);
 const detailItems=Number.isInteger(options.detailLimit)&&options.detailLimit>=0?eligibleDetailItems.slice(0,options.detailLimit):eligibleDetailItems;
 for(let i=0;i<detailItems.length;i+=4){
  const batch=await Promise.all(detailItems.slice(i,i+4).map(async item=>{
   if(!item.sourceUrl||item.sourceUrl===source.url)return {id:item.id,details:null};
   try{
    const detailHtml=await requestHtml(item.sourceUrl);
    return {id:item.id,details:extractNoticeDetails(detailHtml,source,item)};
   }catch(error){
   let host='unknown';
   try{host=new URL(item.sourceUrl).hostname;}catch(_){}
   const code=String(error&&(error.code||(error.cause&&error.cause.code))||'UPSTREAM_ERROR').slice(0,80);
   console.warn('[jordan-public-detail] source='+source.key+' host='+host+' code='+code+' message='+String(error&&error.message||error).slice(0,180));
   return {id:item.id,details:null,error:code};
  }
  }));
  batch.forEach(x=>{if(x.details)detailById.set(x.id,x.details);});
 }
 const db=getDB(),upsert=db.prepare(`INSERT INTO tender_opportunities
 (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language,details_json)
 VALUES (@rowId,@sourceKey,@externalId,@title,@authority,@country,@sector,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,@applicationUrl,@status,@language,@detailsJson)
 ON CONFLICT(source_key,external_id) DO UPDATE SET title=excluded.title,authority=excluded.authority,country=excluded.country,sector=excluded.sector,tender_number=excluded.tender_number,summary=excluded.summary,published_at=COALESCE(excluded.published_at,tender_opportunities.published_at),closing_at=CASE WHEN excluded.source_key='modee' THEN excluded.closing_at ELSE COALESCE(excluded.closing_at,tender_opportunities.closing_at) END,source_url=excluded.source_url,status=CASE WHEN tender_opportunities.status='cancelled' THEN 'cancelled' ELSE excluded.status END,language=excluded.language,details_json=CASE WHEN excluded.source_key='freetender_jo' THEN NULL ELSE COALESCE(excluded.details_json,tender_opportunities.details_json) END,updated_at=unixepoch()`);
 const tx=db.transaction(rows=>{
  let added=0,updated=0,detailsReceived=0,documentsAdded=0;
  // FreeTender is an aggregator feed, not an official tender-detail page.
  // Never associate links scraped from its homepage with individual notices.
  if(source.key==='freetender_jo'){
   db.prepare(`DELETE FROM tender_opportunity_public_documents WHERE opportunity_id IN
     (SELECT id FROM tender_opportunities WHERE source_key=?)`).run(source.key);
  }
  for(const n of rows){
   const old=db.prepare('SELECT id,status,closing_at FROM tender_opportunities WHERE source_key=? AND external_id=?').get(source.key,n.id);
   const opportunityId=old?old.id:uid('opp_'),detail=detailById.get(n.id)||null;
   const refresh=resolveNoticeRefresh(old,n,source.key!=='modee');
   upsert.run({rowId:opportunityId,sourceKey:source.key,externalId:n.id,title:detail?.title||n.title,authority:n.authority,country:n.country,sector:n.sector,tenderNumber:n.tenderNumber,summary:n.summary,publishedAt:n.publishedAt,closingAt:refresh.closingAt,sourceUrl:n.sourceUrl,applicationUrl:n.applicationUrl,status:refresh.status,language:n.language,detailsJson:detail?JSON.stringify(detail):null});
   if(detail) detailsReceived++;
   // Missing deadline data is an incomplete refresh, not proof the notice closed.
   // Preserve the prior state and public document links until a deadline is verified.
   if(refresh.retireDocuments){
    db.prepare("DELETE FROM tender_opportunity_public_documents WHERE opportunity_id=? AND availability='public-source-link'").run(opportunityId);
   }
   const documentCandidates=refresh.status==='open'?[...(Array.isArray(n.documents)?n.documents:[]),...((detail&&Array.isArray(detail.documents))?detail.documents:[])]:[];
   if(documentCandidates.length){
    const ins=db.prepare(`INSERT INTO tender_opportunity_public_documents (id,opportunity_id,label,document_url,availability)
      VALUES (?,?,?,?,?) ON CONFLICT(opportunity_id,document_url) DO UPDATE SET label=excluded.label,availability=excluded.availability`);
    for(const doc of documentCandidates){
     if(!doc||!isAllowedPublicDocumentUrl(source.key,doc.url))continue;
     ins.run(uid('oppdoc_'),opportunityId,String(doc.label||'وثيقة العطاء').slice(0,240),doc.url,'public-source-link');
     documentsAdded++;
    }
   }
   if(old)updated++;else added++;
  }
  return {added,updated,detailsReceived,documentsAdded};
 });
 return {...tx(items),received:items.length,normalized:items.length,source:source.key,sourceUrl:source.url};
}
async function syncGAM(){
 // GAM needs the official ASP.NET detail postback to expose closing dates and documents,
 // so the live connector runs instead of the date-less list parser.
 return require('./gam-live-sync').syncGAMLive();
}
async function syncJordanPublicSources(options={}){
 const results={};
 const requested=Array.isArray(options.includeKeys)&&options.includeKeys.length?options.includeKeys:null;
 // Sources explicitly deferred by operations are excluded from every scheduled/manual run.
 const selected=SOURCES.filter(source=>!source.disabled&&(!requested||requested.includes(source.key)));
 for(let i=0;i<selected.length;i+=4){
  const batch=await Promise.all(selected.slice(i,i+4).map(async source=>{
   const sourceStarted=Date.now();
   let sourceResult;
   console.log('[jordan-public] بدء '+source.key+' '+source.url);
   try{
    const result=await syncOne(source,{fetchDetails:options.fetchDetails,fetchHtml:options.fetchHtml});
    sourceResult={ok:true,...result};
    console.log('[jordan-public] انتهاء '+source.key+' OK '+JSON.stringify(result));
   }catch(e){
    sourceResult={ok:false,error:(e.message||String(e)).slice(0,240)};
    console.log('[jordan-public] انتهاء '+source.key+' ERROR '+(e.message||String(e)));
   }
   // Persist each authority as soon as its own attempt finishes. A process restart
   // must not hide successful sources merely because another source in this batch hangs.
   if(typeof options.onSourceResult==='function'){
    try{options.onSourceResult(source.key,sourceResult,sourceStarted);}
    catch(error){console.error('[jordan-public] تعذر حفظ حالة المصدر '+source.key+': '+(error.message||String(error)));}
   }
   return [source.key,sourceResult];
  }));
  for(const [key,result] of batch)results[key]=result;
 }
 const values=Object.values(results);
 const failed=values.filter(r=>!r.ok).length;
 const succeeded=values.length-failed;
 return {ok:failed===0,partial:failed>0,source:'jordan-public',sources:results,received:values.reduce((n,r)=>n+(Number(r.received)||0),0),added:values.reduce((n,r)=>n+(Number(r.added)||0),0),updated:values.reduce((n,r)=>n+(Number(r.updated)||0),0),succeeded,failed};
}
module.exports={SOURCES,ammanToday,dateISO,resolveNoticeRefresh,normalizeOpportunityStatus,parseMutah, parseJPMC, parseDGMarket,extractNoticeDetails,parseGAM,parseGTD,parseIDECO,parseMODEE,parseSSC,parseMOEHRD,parseMOA,parseBAU,parseJRMS,parseYarmouk,parseHashemite,parseFreeTender,parseSource,syncOne,syncGAM,syncJordanPublicSources};
,'i').test(countryMatch[1].trim()))continue;
  const deadline=context.match(/(?:deadline|closing\s*date|آخر\s*موعد(?:\s*للتقديم)?|تاريخ\s*الإغلاق)\s*[:：]?\s*(20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[,]?\s+20\d{2})/i);
  const closingAt=deadline?dateISO(deadline[1]):null;if(!closingAt)continue;
  const typeMatch=context.match(/(?:type|notice\s*type|نوع\s*الإعلان)\s*[:：]?\s*(.{2,100}?)(?=\s+(?:original\s*language|countries|deadline|buyer|create\/change\s*date|estimated\s*value)\s*[:：]?|$)/i);
  const noticeType=typeMatch?typeMatch[1].trim():'';
  if(!noticeType||!/^(?:invitation\s+for\s+bids?|IFB|دعوة\s+لتقديم\s+العطاءات|دعوة\s+مناقصة)$/i.test(noticeType))continue;
  const buyerMatch=context.match(/buyer\s*[:：]?\s*(.{2,180}?)(?=\s+(?:create\/change\s*date|countries|deadline|type|original\s*language|estimated\s*value)\s*[:：]?|$)/i);
  const buyer=buyerMatch?buyerMatch[1].trim().replace(/\s+/g,' ').slice(0,180):'جهة الشراء غير محددة — يلزم التحقق';
  const numberMatch=context.match(/(?:notice\/contract\s*number|tender\s*(?:no\.?|number)|رقم\s*العطاء)\s*[:：]?\s*([A-Z0-9][A-Z0-9\/-]{2,})/i);
  seen.add(noticeId);
  items.push({id:source.key+':'+noticeId,title:title.slice(0,300),authority:buyer,country:source.country||'JO',sector:null,
   tenderNumber:numberMatch?numberMatch[1]:null,
   summary:'إعلان مناقصة في '+(source.country||'JO')+' كما نشره DGMarket. الجهة المشترية: '+buyer+' | النوع: '+noticeType+' | آخر موعد المنشور: '+closingAt+' | مصدر تجميعي؛ يلزم مراجعة الجهة الأصلية ووثائقها قبل التقديم.',
   publishedAt:null,closingAt,sourceUrl:detail.toString(),applicationUrl:null,status:closingAt<today?'closed':'open',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
 }
 return items;
}

function parseJPMCDate(value){
 const m=String(value||'').match(/^(\d{1,2})-(\d{1,2})-(20\d{2})$/);
 if(!m)return null;
 const day=Number(m[1]),month=Number(m[2]),year=Number(m[3]);
 return dateISO(year+'-'+month+'-'+day);
}
function parseJPMC(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 const blocks=[...String(html||'').matchAll(/<div\b[^>]*class=["'][^"']*\bads-card\b[^"']*["'][^>]*>[\s\S]*?<\/div>\s*<\/div>/gi)].map(m=>m[0]);
 for(const block of blocks){
  const plain=decode(block);
  const titleMatch=block.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
  const title=titleMatch?decode(titleMatch[1]).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim():'';
  if(!title||!/(?:عطاء|مناقصة|tender|bid)/i.test(title))continue;
  const dates=[...plain.matchAll(/(?:تاريخ\s*بدء\s*العطاء|تاريخ\s*انتهاء\s*العطاء)\s*:\s*(\d{1,2}-\d{1,2}-20\d{2})/gi)].map(m=>parseJPMCDate(m[1])).filter(Boolean);
  const closingAt=dates.length?dates[dates.length-1]:null;
  const href=[...block.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi)].map(m=>allowedUrl(m[1],source.url)).find(u=>u&&/\/ar\/tender\//i.test(u));
  if(!closingAt||!href)continue;
  const number=(title.match(/\b(T\d{4}\/\d+\s*[A-Z]{1,3})\b/i)||[])[1]||null;
  const id=source.key+':'+(number||BufferlessHash(href));
  if(seen.has(id))continue;seen.add(id);
  items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:'تاريخ الانتهاء: '+closingAt,publishedAt:dates.length>1?dates[0]:null,closingAt,sourceUrl:href,applicationUrl:null,status:closingAt<today?'closed':'open',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
 }
 return items;
}
function parseSource(html,source,today=ammanToday()){
 if(source.key==='mutah')return parseMutah(html,source,today);
 if(source.key==='jpmc')return parseJPMC(html,source,today);
 if(source.key==='dgmarket_jo')return parseDGMarket(html,source,today);
 if(source.key==='bau')return parseBAU(html,source,today);
 if(source.key==='jrms')return parseJRMS(html,source,today);
 if(source.key==='yu')return parseYarmouk(html,source,today);
 if(source.key==='hu')return parseHashemite(html,source,today);
 if(source.key==='ideco'){const parsed=parseIDECO(html,source,today);return parsed.length?parsed:parseGenericSource(html,source,today);}
 if(source.key==='modee')return parseMODEE(html,source,today);
 if(source.key==='ssc')return parseSSC(html,source,today);
 if(source.key==='moehrd')return parseMOEHRD(html,source,today);
 if(source.key==='moa')return parseMOA(html,source,today);
 if(source.key==='freetender_jo')return parseFreeTender(html,source,today);
 if(source.key==='gtd')return parseGTD(html,source,today);
 if(source.archivedOnly){
  const archived=parseGenericSource(html,source,today);
  return archived.map(item=>({...item,status:'closed',summary:'[سجل تاريخي/مؤرشف — ليس إعلاناً حالياً] '+item.summary}));
 }
 return parseGenericSource(html,source,today);
}
function parseGenericSource(html,source,today=ammanToday()){
 if(source.key==='gam')return parseGAM(html,source,today);
 if(source.key==='jprc')return parseJprc(html,source,today);
 const blocks=candidateBlocks(html),items=[],seen=new Set();
 const consume=(block,baseUrl)=>{
  const plain=decode(block);if(plain.length<18||plain.length>12000)return;
  const links=[...String(block).matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  if(!links.length)return;
  const relevant=source.key==='unicef_jo'?/(request for proposal|invitation to bid|tender|procurement|expression of interest|lrps|rfp)/i.test(plain):/(tender|مناقصة|عطاء|مزايدة|مناقصات|عطاءات|bid|rfp|ifb|rfq)/i.test(plain);
  if(!relevant)return;
  const number=(plain.match(/(?:tender\s*(?:no\.?|#)?|عطاء\s*(?:رقم)?|مناقصة\s*(?:رقم)?|LRPS\s*)[:#№\s-]*([A-Z0-9][A-Z0-9\/-]{2,})/i)||[])[1]||null;
  const dateMatches=[...plain.matchAll(/(?:20\d{2}[\/-]\d{1,2}[\/-]\d{1,2}|\d{1,2}[\/-]\d{1,2}[\/-]20\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[,]?\s+20\d{2})/gi)].map(m=>dateISO(m[0])).filter(Boolean);
  const closing=dateMatches.length?dateMatches[dateMatches.length-1]:null;
  const titleLink=links.map(x=>decode(x[2])).find(x=>x.length>8&&!/read more|المزيد|التفاصيل|download|اقرأ المزيد/i.test(x));
  const title=titleLink||plain.slice(0,220);
  if(!title||title.length<8)return;
  const link=links.map(x=>allowedUrl(x[1],baseUrl)).find(Boolean)||baseUrl;
  const external=number||link;
  if(seen.has(external))return;seen.add(external);
  const published=dateMatches.length>1?dateMatches[0]:null;
  items.push({id:source.key+':'+(number||BufferlessHash(link)),title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:plain.slice(0,2500),publishedAt:published,closingAt:closing,sourceUrl:link,applicationUrl:null,status:closing&&closing<today?'closed':'open',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
 };
 for(const block of blocks)consume(block,source.url);
 if(!items.length){
  const anchors=[...String(html||'').matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  for(const a of anchors){
   const link=allowedUrl(a[1],source.url);if(!link||/[.](?:pdf|docx?|xlsx?|zip|rar|jpg|png)(?:$|[?#])/i.test(link))continue;
   const label=decode(a[2]);if(/^(?:download|تحميل|مرفق|attachment)$/i.test(label))continue;
   const at=a.index||0,context=decode(String(html||'').slice(Math.max(0,at-1800),Math.min(String(html||'').length,at+900)));
   if(!/tender|عطاء|مناقصة|bid|procurement|LRPS|RFP/i.test(label+' '+context))continue;
   const number=(context.match(/(?:tender\s*(?:no\.?|#)?|عطاء\s*(?:رقم)?|مناقصة\s*(?:رقم)?|LRPS\s*)[:#№\s-]*([A-Z0-9][A-Z0-9\/-]{2,})/i)||[])[1]||null;
   const title=label.length>8&&!/read more|اقرأ المزيد|التفاصيل|details/i.test(label)?label:
    ((context.match(/(?:اعلان|إعلان|طرح|عطاء|مناقصة|Tender)[^.!؟]{8,240}/i)||[])[0]||context.slice(-260));
   const id=source.key+':'+(number||BufferlessHash(link));if(seen.has(id))continue;seen.add(id);
   const dates=[...context.matchAll(/(?:20\d{2}[\/-]\d{1,2}[\/-]\d{1,2}|\d{1,2}[\/-]\d{1,2}[\/-]20\d{2})/g)].map(m=>dateISO(m[0])).filter(Boolean);
   const closing=dates.length?dates[dates.length-1]:null;
   items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:context.slice(-2500),publishedAt:dates.length>1?dates[0]:null,closingAt:closing,sourceUrl:link,applicationUrl:null,status:closing&&closing<today?'closed':'open',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
  }
 }
 return items;
}
function BufferlessHash(s){let h=2166136261;for(const c of String(s)){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return (h>>>0).toString(36);}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function fetchHtml(url,options={}){
 // Official Jordanian hosts differ in IPv4/IPv6 reachability; try the fixed IPv4
 // route first and then let the resolver pick a family, with a bounded total wait.
 const attempts=Number(options.attempts)||2;
 const families=Object.hasOwn(options,'family')?[options.family]:[4,null];
 const failures=[];
 for(const family of families){
  for(let attempt=0;attempt<attempts;attempt++){
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(Object.assign(new Error('Jordan source connection deadline exceeded after 30000ms'),{code:'ETIMEDOUT'})),35000);
   try{
    const r=await fetchHtmlIPv4(url,{headers:{Accept:'text/html,application/xhtml+xml','User-Agent':'Mozilla/5.0 (compatible; MMC-Tender-Directory/1.0)'},signal:controller.signal,timeoutMs:30000,insecureHTTPParser:new URL(url).hostname.endsWith('ssc.gov.jo'),family});
    if(!r.ok)throw new Error('HTTP '+r.status);
    if(family===null)console.log('[jordan-net] اتصال ناجح عبر اختيار DNS تلقائي host='+new URL(url).hostname);
    return await r.text();
   }catch(error){
    const host=new URL(url).hostname;
    const cause=error.cause||{};
    const code=error.code||error.errno||cause.code||cause.errno||'unknown';
    failures.push((family===null?'auto':'IPv4')+': code='+code+' message='+String(error.message||'unknown').slice(0,140));
    if(attempt+1<attempts)await wait(Number(options.retryDelayMs)||350);
   }finally{clearTimeout(timer);}
  }
 }
 const host=new URL(url).hostname;
 throw new Error('تعذر الاتصال بالمصدر الرسمي host='+host+' بعد محاولات IPv4 واختيار DNS تلقائي؛ قد يكون الموقع محجوباً عن الخادم أو الشبكة غير مستقرة ('+failures.join(' | ')+')');
}
async function fetchHtmlModee(url){
 const failures=[];
 // Try the established IPv4 route first, then let Node select the available address family.
 for(const family of [4,null]){
  try{
   const html=await fetchHtml(url,{family,attempts:1});
   console.log('[modee-net] اتصال ناجح عبر '+(family===null?'اختيار DNS تلقائي':'IPv4')+' host='+new URL(url).hostname);
   return html;
  }catch(error){
   failures.push((family===null?'auto':'IPv4')+': '+String(error.message||error).slice(0,220));
   console.warn('[modee-net] فشل الاتصال عبر '+(family===null?'اختيار DNS تلقائي':'IPv4')+' host='+new URL(url).hostname+' '+String(error.message||error).slice(0,220));
   if(family!==null)await wait(1200);
  }
 }
 throw new Error('MoDEE network failure after IPv4 and automatic address-family attempts; '+failures.join(' | '));
}
function extractNoticeDetails(html,source,item){
 const raw=String(html||''),plain=decode(raw).slice(0,20000);
 const pick=(patterns)=>{
  for(const re of patterns){const m=plain.match(re);if(m&&m[1])return m[1].trim().slice(0,2500);}
  return null;
 };
 const bond=pick([/(?:bid\s*bond|tender\s*bond|guarantee|كفالة\s*دخول\s*العطاء|كفالة\s*العطاء)\s*[:：-]?\s*([^|]{2,180})/i]);
 const fee=pick([/(?:document\s*fee|tender\s*fee|copy\s*price|رسوم\s*(?:وثائق|العطاء)|ثمن\s*(?:النسخة|الوثائق))\s*[:：-]?\s*([^|]{2,180})/i]);
 const qualification=pick([/(?:vendor\s*qualifications?|eligibility|pre[\s-]?qualification|شروط\s*التأهيل|المؤهلات\s*المطلوبة)\s*[:：-]?\s*([^|]{2,1200})/i]);
 const scope=pick([/(?:scope\s*of\s*work|description\s*of\s*works|نطاق\s*الأعمال|موضوع\s*العطاء)\s*[:：-]?\s*([^|]{2,1800})/i]);
 const method=pick([/(?:submission\s*method|how\s*to\s*submit|طريقة\s*التقديم)\s*[:：-]?\s*([^|]{2,600})/i]);
 const docs=[],seen=new Set();
 for(const a of raw.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  const label=decode(a[2]).slice(0,180),href=a[1];
  if(!label&&!/[.](?:pdf|docx?|xlsx?|zip|rar)(?:$|[?#])/i.test(href))continue;
  let u;try{u=new URL(href,item.sourceUrl);}catch(_){continue;}
  if(!isAllowedPublicDocumentUrl(source.key,u.toString())||seen.has(u.toString()))continue;
  const looksDoc=/[.](?:pdf|docx?|xlsx?|zip|rar)(?:$|[?#])/i.test(u.pathname)||/(?:document|attachment|download|وثائق|مرفق|تحميل|كراسة|مواصفات|boq|bill of quantities)/i.test(label+' '+href);
  if(!looksDoc)continue;
  seen.add(u.toString());docs.push({label:label||'وثيقة العطاء',url:u.toString(),availability:'public-source-link'});
  if(docs.length>=30)break;
 }
 const title=pick([/(?:tender\s*(?:title|name)|عنوان\s*العطاء|موضوع\s*العطاء)\s*[:：-]?\s*([^|]{8,300})/i])||item.title;
 return {
  title,tenderNumber:item.tenderNumber||null,authority:source.authority,
  publishedAt:item.publishedAt||null,closingAt:item.closingAt||null,
  bondAmount:bond,bondType:bond?(/bank|بنك|مصرف/i.test(bond)?'كفالة بنكية':null):null,
  documentFee:fee,eligibility:qualification,scope,submissionMethod:method,
  description:plain,fullText:plain,detailSourceUrl:item.sourceUrl,
  extractionStatus:'public-page-extracted',documents:docs
 };
}
function normalizeOpportunityStatus(item,source,today=ammanToday()){
 if(source&&source.archivedOnly)return 'closed';
 if(item&&item.status==='cancelled')return 'cancelled';
 // SQLite stores only open/closed/cancelled/draft; the public API derives 'undated' from a missing closing_at.
 if(!item||!item.closingAt)return 'closed';
 return item.closingAt>=today?'open':'closed';
}
async function syncOne(source,options={}){
 const requestHtml=options.fetchHtml||(source.key==='modee'?fetchHtmlModee:fetchHtml);
 let html=await requestHtml(source.url);
 if(source.pagination&&source.pagination.queryParam&&Number(source.pagination.maxPages)>1){
  const base=new URL(source.url);
  const first=Number(base.searchParams.get(source.pagination.queryParam)||1);
  for(let page=first+1;page<=Number(source.pagination.maxPages);page++){
   const next=new URL(source.url);next.searchParams.set(source.pagination.queryParam,String(page));
   const pageHtml=await requestHtml(next.toString());
   const pageItems=parseSource(pageHtml,source);
   if(!pageItems.length)break;
   html+='\\n'+pageHtml;
  }
 }
 if(source.discoverTenderAdLinks){
  const links=[...String(html).matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .filter(m=>/tenders?\s*ads|إعلانات\s*العطاءات|إعلانات\s*المناقصات/i.test(decode(m[2])))
   .map(m=>allowedUrl(m[1],source.url)).filter(Boolean);
  const unique=[...new Set(links)];
  if(!unique.length)throw new Error('Official GPD page loaded, but tender-ad page links were not discoverable; no records imported.');
  const pages=await Promise.all(unique.map(async url=>({url,html:await requestHtml(url)})));
  html=pages.map(p=>p.html).join('\n');
 }
 const today=ammanToday();
 const parsedItems=parseSource(html,source,today);
 // A notice is not eligible for the live directory unless its closing date was explicitly parsed.
 // Keep dated historical records closed; never promote an undated notice to open.
 const undated=parsedItems.filter(item=>!item.closingAt&&item.status!=='cancelled').length;
 const items=parsedItems.map(item=>({...item,status:normalizeOpportunityStatus(item,source,today)}));
 if(!items.length&&source.allowEmpty)return {added:0,updated:0,detailsReceived:0,documentsAdded:0,received:0,normalized:0,source:source.key,sourceUrl:source.url,empty:true};
 if(!items.length)throw new Error('Official page loaded, but no tender notices were found; no records imported. undated='+undated);
 const detailById=new Map();
 const eligibleDetailItems=options.fetchDetails===false?[]:items.filter(item=>item.status==='open'&&!['ssc','freetender_jo'].includes(source.key)&&item.sourceUrl&&item.sourceUrl!==source.url);
 const detailItems=Number.isInteger(options.detailLimit)&&options.detailLimit>=0?eligibleDetailItems.slice(0,options.detailLimit):eligibleDetailItems;
 for(let i=0;i<detailItems.length;i+=4){
  const batch=await Promise.all(detailItems.slice(i,i+4).map(async item=>{
   if(!item.sourceUrl||item.sourceUrl===source.url)return {id:item.id,details:null};
   try{
    const detailHtml=await requestHtml(item.sourceUrl);
    return {id:item.id,details:extractNoticeDetails(detailHtml,source,item)};
   }catch(error){
   let host='unknown';
   try{host=new URL(item.sourceUrl).hostname;}catch(_){}
   const code=String(error&&(error.code||(error.cause&&error.cause.code))||'UPSTREAM_ERROR').slice(0,80);
   console.warn('[jordan-public-detail] source='+source.key+' host='+host+' code='+code+' message='+String(error&&error.message||error).slice(0,180));
   return {id:item.id,details:null,error:code};
  }
  }));
  batch.forEach(x=>{if(x.details)detailById.set(x.id,x.details);});
 }
 const db=getDB(),upsert=db.prepare(`INSERT INTO tender_opportunities
 (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language,details_json)
 VALUES (@rowId,@sourceKey,@externalId,@title,@authority,@country,@sector,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,@applicationUrl,@status,@language,@detailsJson)
 ON CONFLICT(source_key,external_id) DO UPDATE SET title=excluded.title,authority=excluded.authority,country=excluded.country,sector=excluded.sector,tender_number=excluded.tender_number,summary=excluded.summary,published_at=COALESCE(excluded.published_at,tender_opportunities.published_at),closing_at=CASE WHEN excluded.source_key='modee' THEN excluded.closing_at ELSE COALESCE(excluded.closing_at,tender_opportunities.closing_at) END,source_url=excluded.source_url,status=CASE WHEN tender_opportunities.status='cancelled' THEN 'cancelled' ELSE excluded.status END,language=excluded.language,details_json=CASE WHEN excluded.source_key='freetender_jo' THEN NULL ELSE COALESCE(excluded.details_json,tender_opportunities.details_json) END,updated_at=unixepoch()`);
 const tx=db.transaction(rows=>{
  let added=0,updated=0,detailsReceived=0,documentsAdded=0;
  // FreeTender is an aggregator feed, not an official tender-detail page.
  // Never associate links scraped from its homepage with individual notices.
  if(source.key==='freetender_jo'){
   db.prepare(`DELETE FROM tender_opportunity_public_documents WHERE opportunity_id IN
     (SELECT id FROM tender_opportunities WHERE source_key=?)`).run(source.key);
  }
  for(const n of rows){
   const old=db.prepare('SELECT id,status,closing_at FROM tender_opportunities WHERE source_key=? AND external_id=?').get(source.key,n.id);
   const opportunityId=old?old.id:uid('opp_'),detail=detailById.get(n.id)||null;
   const refresh=resolveNoticeRefresh(old,n,source.key!=='modee');
   upsert.run({rowId:opportunityId,sourceKey:source.key,externalId:n.id,title:detail?.title||n.title,authority:n.authority,country:n.country,sector:n.sector,tenderNumber:n.tenderNumber,summary:n.summary,publishedAt:n.publishedAt,closingAt:refresh.closingAt,sourceUrl:n.sourceUrl,applicationUrl:n.applicationUrl,status:refresh.status,language:n.language,detailsJson:detail?JSON.stringify(detail):null});
   if(detail) detailsReceived++;
   // Missing deadline data is an incomplete refresh, not proof the notice closed.
   // Preserve the prior state and public document links until a deadline is verified.
   if(refresh.retireDocuments){
    db.prepare("DELETE FROM tender_opportunity_public_documents WHERE opportunity_id=? AND availability='public-source-link'").run(opportunityId);
   }
   const documentCandidates=refresh.status==='open'?[...(Array.isArray(n.documents)?n.documents:[]),...((detail&&Array.isArray(detail.documents))?detail.documents:[])]:[];
   if(documentCandidates.length){
    const ins=db.prepare(`INSERT INTO tender_opportunity_public_documents (id,opportunity_id,label,document_url,availability)
      VALUES (?,?,?,?,?) ON CONFLICT(opportunity_id,document_url) DO UPDATE SET label=excluded.label,availability=excluded.availability`);
    for(const doc of documentCandidates){
     if(!doc||!isAllowedPublicDocumentUrl(source.key,doc.url))continue;
     ins.run(uid('oppdoc_'),opportunityId,String(doc.label||'وثيقة العطاء').slice(0,240),doc.url,'public-source-link');
     documentsAdded++;
    }
   }
   if(old)updated++;else added++;
  }
  return {added,updated,detailsReceived,documentsAdded};
 });
 return {...tx(items),received:items.length,normalized:items.length,source:source.key,sourceUrl:source.url};
}
async function syncGAM(){
 // GAM needs the official ASP.NET detail postback to expose closing dates and documents,
 // so the live connector runs instead of the date-less list parser.
 return require('./gam-live-sync').syncGAMLive();
}
async function syncJordanPublicSources(options={}){
 const results={};
 const requested=Array.isArray(options.includeKeys)&&options.includeKeys.length?options.includeKeys:null;
 // Sources explicitly deferred by operations are excluded from every scheduled/manual run.
 const selected=SOURCES.filter(source=>!source.disabled&&(!requested||requested.includes(source.key)));
 for(let i=0;i<selected.length;i+=4){
  const batch=await Promise.all(selected.slice(i,i+4).map(async source=>{
   const sourceStarted=Date.now();
   let sourceResult;
   console.log('[jordan-public] بدء '+source.key+' '+source.url);
   try{
    const result=await syncOne(source,{fetchDetails:options.fetchDetails,fetchHtml:options.fetchHtml});
    sourceResult={ok:true,...result};
    console.log('[jordan-public] انتهاء '+source.key+' OK '+JSON.stringify(result));
   }catch(e){
    sourceResult={ok:false,error:(e.message||String(e)).slice(0,240)};
    console.log('[jordan-public] انتهاء '+source.key+' ERROR '+(e.message||String(e)));
   }
   // Persist each authority as soon as its own attempt finishes. A process restart
   // must not hide successful sources merely because another source in this batch hangs.
   if(typeof options.onSourceResult==='function'){
    try{options.onSourceResult(source.key,sourceResult,sourceStarted);}
    catch(error){console.error('[jordan-public] تعذر حفظ حالة المصدر '+source.key+': '+(error.message||String(error)));}
   }
   return [source.key,sourceResult];
  }));
  for(const [key,result] of batch)results[key]=result;
 }
 const values=Object.values(results);
 const failed=values.filter(r=>!r.ok).length;
 const succeeded=values.length-failed;
 return {ok:failed===0,partial:failed>0,source:'jordan-public',sources:results,received:values.reduce((n,r)=>n+(Number(r.received)||0),0),added:values.reduce((n,r)=>n+(Number(r.added)||0),0),updated:values.reduce((n,r)=>n+(Number(r.updated)||0),0),succeeded,failed};
}
module.exports={SOURCES,ammanToday,dateISO,resolveNoticeRefresh,normalizeOpportunityStatus,parseMutah, parseJPMC, parseDGMarket,extractNoticeDetails,parseGAM,parseGTD,parseIDECO,parseMODEE,parseSSC,parseMOEHRD,parseMOA,parseBAU,parseJRMS,parseYarmouk,parseHashemite,parseFreeTender,parseSource,syncOne,syncGAM,syncJordanPublicSources};
