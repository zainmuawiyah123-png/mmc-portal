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
 {key:'gtd',name:'دائرة العطاءات الحكومية - قيد الطرح',url:'https://gtd.gov.jo/AR/Modules/TendersUnderOffering',country:'JO',authority:'دائرة العطاءات الحكومية'},
 {key:'gtd_results',name:'دائرة العطاءات الحكومية - نتائج الفتح',url:'https://gtd.gov.jo/AR/Modules/TendersOpeningResults',country:'JO',authority:'دائرة العطاءات الحكومية',archivedOnly:true},
 {key:'gtd_referrals',name:'دائرة العطاءات الحكومية - الإحالات المبدئية',url:'https://gtd.gov.jo/AR/Modules/TendersReferrals',country:'JO',authority:'دائرة العطاءات الحكومية',archivedOnly:true},
 {key:'gpd',name:'دائرة المشتريات الحكومية - أرشيف العطاءات فقط (الحالي على JONEPS)',url:'https://www.gpd.gov.jo/Default/EN/',country:'JO',authority:'دائرة المشتريات الحكومية',discoverTenderAdLinks:true,archivedOnly:true},
 {key:'aseza',name:'سلطة منطقة العقبة الاقتصادية الخاصة',url:'https://www.aseza.jo/EN/Modules/Tenders',country:'JO',authority:'سلطة منطقة العقبة الاقتصادية الخاصة'},
 {key:'adc',name:'شركة تطوير العقبة',url:'https://www.adc.jo/procurement-tenders?lang=en',country:'JO',authority:'شركة تطوير العقبة'},
 {key:'mpwh',name:'وزارة الأشغال العامة والإسكان - العطاءات المحلية',url:'https://www.mpwh.gov.jo/Ar/Modules/Tenders',country:'JO',authority:'وزارة الأشغال العامة والإسكان',pagination:{discoverLinks:true,maxPages:30}},
 {key:'mutah',name:'جامعة مؤتة - العطاءات المركزية',url:'https://mutah.edu.jo/Lists/Tenders/Tenders.aspx',country:'JO',authority:'جامعة مؤتة',pagination:{discoverLinks:true,maxPages:30}},
 {key:'just',name:'جامعة العلوم والتكنولوجيا الأردنية - العطاءات',url:'https://www.just.edu.jo/Units_and_offices/Units/IndependentUnits/CentralTendersDepartment/Pages/Tenders.aspx',country:'JO',authority:'جامعة العلوم والتكنولوجيا الأردنية',pagination:{discoverLinks:true,maxPages:30}},


 {key:'moh',name:'وزارة الصحة - العطاءات المطروحة حالياً',url:'https://www.moh.gov.jo/ar/modules/tenders',country:'JO',authority:'وزارة الصحة',pagination:{discoverLinks:true,maxPages:30}},
 {key:'moj',name:'وزارة العدل - دعوات المناقصات والعطاءات',url:'https://www.moj.gov.jo/AR/List/الاعلانات',country:'JO',authority:'وزارة العدل',pagination:{discoverLinks:true,maxPages:40}},
 {key:'mol',name:'وزارة العمل - العطاءات المطروحة حالياً',url:'https://www.mol.gov.jo/AR/Modules/Tenders',country:'JO',authority:'وزارة العمل',pagination:{discoverLinks:true,maxPages:30}},
 {key:'jrms',name:'الخدمات الطبية الملكية - العطاءات المطروحة',url:'https://jrms.jaf.mil.jo/Tendersar.aspx',country:'JO',authority:'الخدمات الطبية الملكية',pagination:{discoverLinks:true,maxPages:30}},
 {key:'yu',name:'جامعة اليرموك - نظام المناقصات',url:'https://tendering.yu.edu.jo/tendering/',country:'JO',authority:'جامعة اليرموك',pagination:{discoverLinks:true,maxPages:30}},
 {key:'hu',name:'الجامعة الهاشمية - إعلانات العطاءات',url:'https://hu.edu.jo/unitcenter/tender_anno.aspx?t=0',country:'JO',authority:'الجامعة الهاشمية',pagination:{discoverLinks:true,maxPages:30}},
 {key:'bau',name:'جامعة البلقاء التطبيقية - العطاءات المطروحة حالياً',url:'https://www.bau.edu.jo/bauar/Units/Tenders/Tender_Main.aspx',country:'JO',authority:'جامعة البلقاء التطبيقية'},
 {key:'mola',name:'وزارة الإدارة المحلية - العطاءات المطروحة',url:'https://mola.gov.jo/AR/Modules/Tenders',country:'JO',authority:'وزارة الإدارة المحلية'},
 {key:'modee',name:'وزارة الاقتصاد الرقمي والريادة - العطاءات المتقدمة',url:'https://modee.gov.jo/AR/Modules/AdvancedTenders',country:'JO',authority:'وزارة الاقتصاد الرقمي والريادة'},
 {key:'ideco',name:'شركة كهرباء محافظة إربد - العطاءات المتاحة',url:'https://www.ideco.com.jo/ideconewsite/Tenders/',country:'JO',authority:'شركة كهرباء محافظة إربد'},
 {key:'ssc',name:'المؤسسة العامة للضمان الاجتماعي - العطاءات المطروحة',url:'https://www.ssc.gov.jo/إعلانات-وعطاءات/عطاءات/',country:'JO',authority:'المؤسسة العامة للضمان الاجتماعي'},
 {key:'moehrd',name:'وزارة التربية والتعليم وتنمية الموارد البشرية - العطاءات الدولية',url:'https://moehrd.gov.jo/ar/international-tenders-edit?page=1',country:'JO',authority:'وزارة التربية والتعليم وتنمية الموارد البشرية',pagination:{queryParam:'page',maxPages:10}},
 {key:'moa',name:'وزارة الزراعة - العطاءات المطروحة',url:'https://www.moa.gov.jo/ar/modules/tenders',country:'JO',authority:'وزارة الزراعة',pagination:{discoverLinks:true,maxPages:20}},

 {key:'freetender_jo',name:'FreeTender - الأردن (مصدر تجميعي مرخّص)',url:'https://freetender.net/feed.json?country=JO',country:'JO',authority:'مصادر رسمية متعددة - الأردن',format:'json'},
 {key:'dgmarket_jo',name:'DGMarket - مناقصات الأردن (مصدر تجميعي)',url:'https://ar.dgmarket.com/tenders/list.do?locationISO=jo&sub=tenders-in-Jordan',country:'JO',authority:'جهات الشراء الأردنية — عبر DGMarket',pagination:{discoverLinks:true,maxPages:15}},
 {key:'dgmarket_sa',name:'DGMarket - مناقصات السعودية',url:'https://ar.dgmarket.com/tenders/list.do?locationISO=sa&sub=tenders-in-Saudi-Arabia',country:'SA',authority:'جهات الشراء السعودية — عبر DGMarket',pagination:{discoverLinks:true,maxPages:20}},
 {key:'dgmarket_qa',name:'DGMarket - مناقصات قطر',url:'https://ar.dgmarket.com/tenders/list.do?locationISO=qa&sub=tenders-in-Qatar',country:'QA',authority:'جهات الشراء القطرية — عبر DGMarket',pagination:{discoverLinks:true,maxPages:20}},
 {key:'dgmarket_kw',name:'DGMarket - مناقصات الكويت',url:'https://ar.dgmarket.com/tenders/list.do?locationISO=kw&sub=tenders-in-Kuwait',country:'KW',authority:'جهات الشراء الكويتية — عبر DGMarket',pagination:{discoverLinks:true,maxPages:20}},
 {key:'dgmarket_om',name:'DGMarket - مناقصات عُمان',url:'https://ar.dgmarket.com/tenders/list.do?locationISO=om&sub=tenders-in-Oman',country:'OM',authority:'جهات الشراء العُمانية — عبر DGMarket',pagination:{discoverLinks:true,maxPages:20}},
 {key:'dgmarket_bh',name:'DGMarket - مناقصات البحرين',url:'https://ar.dgmarket.com/tenders/list.do?locationISO=bh&sub=tenders-in-Bahrain',country:'BH',authority:'جهات الشراء البحرينية — عبر DGMarket',pagination:{discoverLinks:true,maxPages:20}},
 {key:'ehs',name:'شركة الحوسبة الصحية - إعلانات العطاءات',url:'https://ehs.com.jo/media/tenders-announcements',country:'JO',authority:'شركة الحوسبة الصحية'},
 {key:'jpmc',name:'شركة مناجم الفوسفات الأردنية',url:'https://www.jpmc.com.jo/ar/tender',country:'JO',authority:'شركة مناجم الفوسفات الأردنية'},
 {key:'ywc',name:'شركة مياه اليرموك - العطاءات المطروحة',url:'https://www.yw.com.jo/Tenders.aspx',country:'JO',authority:'شركة مياه اليرموك',pagination:{discoverLinks:true,maxPages:30}},
 {key:'ncc',name:'شركة إسمنت الشمالية - العطاءات',url:'https://www.njcco.net/tender',country:'JO',authority:'شركة إسمنت الشمالية'},
 {key:'nepco',name:'شركة الكهرباء الوطنية',url:'https://www.nepco.com.jo/Tenders.aspx',country:'JO',authority:'شركة الكهرباء الوطنية'},
 {key:'jprc',name:'مصفاة البترول الأردنية',url:'https://jopetrol.jo/ar/modules/tenders',country:'JO',authority:'مصفاة البترول الأردنية'},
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
 m=v.match(/(\d{1,2})[-\s](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[-\s,]+(20\d{2})/i);
 if(m){const n=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[2].slice(0,3).toLowerCase())+1;return valid(m[3],n,m[1]);}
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
  if(!title||!number)continue;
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
  const title=decode(entry.title||entry.content_text||'');
  const link=allowedUrl(entry.url||entry.id,'https://freetender.net/');
  if(!title||!link)continue;
  const id=String(entry.id||link);
  if(seen.has(id))continue;seen.add(id);
  const publishedAt=dateISO(entry.date_published||'');
  const buyer=decode(tender.buyer||'مصدر الجهة غير محدد');
  const sector=decode(tender.sector||'');
  const summary='بيانات مجمعة من FreeTender؛ الجهة: '+buyer+(sector?' | القطاع: '+sector:'')+(closingAt?' | آخر موعد: '+(closingAt||'غير منشور في المصدر'):' | تاريخ الإغلاق غير منشور في التغذية')+' | يجب مراجعة الإعلان الأصلي قبل التقديم.';
  items.push({id:'freetender_jo:'+id,title:title.slice(0,300),authority:buyer,country:'JO',sector:sector||null,tenderNumber:null,summary:summary.slice(0,2500),publishedAt,closingAt,sourceUrl:'https://freetender.net/',applicationUrl:link,status:!closingAt||closingAt<today?'closed':'open',language:/[\\u0600-\\u06FF]/.test(title)?'ar':'en'});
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
  const closingAt=closingMatch?dateISO(closingMatch[1]):null;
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
  if(!title||seen.has(number))continue;seen.add(number);
  const links=[...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).filter(a=>a.url);
  const officialDoc=links.find(a=>/\.pdf(?:$|[?#])/i.test(a.url));
  items.push({id:source.key+':'+number.replace(/\s+/g,''),title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:'تاريخ الطرح: '+(publishedAt||'غير محدد')+' | آخر موعد لشراء النسخة: '+(dateISO(cells[cells.length-2])||'غير محدد')+' | آخر موعد لتقديم العروض: '+(closingAt||'غير منشور في المصدر'),publishedAt,closingAt,sourceUrl:officialDoc?.url||source.url,applicationUrl:null,documents:officialDoc?[{label:officialDoc.label||'وثيقة الإعلان',url:officialDoc.url}]:[],status:closingAt<today?'closed':'open',language:'ar'});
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
  if(!title||seen.has(number))continue;
  const links=[...row[0].matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).filter(a=>a.url);
  const documents=links.filter(a=>/اضغط هنا|مرفق|تحميل|download|attachment/i.test(a.label)||/[.](?:pdf|docx?|xlsx?|zip)(?:$|[?#])/i.test(a.url))
   .map(a=>({label:a.label||'وثيقة العطاء',url:a.url}));
  const participation=String(row[0]).match(/https?:\/\/joneps\.gov\.jo[^"'\s<]+/i);
  const detail=links.find(a=>!documents.some(d=>d.url===a.url)&&!/joneps\.gov\.jo/i.test(a.url));
  seen.add(number);
  items.push({id:source.key+':'+number.replace(/\s+/g,''),title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,summary:'ثمن نسخة العطاء: '+(cells[2]||'غير مذكور')+' | تاريخ الإعلان: '+(publishedAt||'غير محدد')+' | آخر موعد للتقديم: '+(closingAt||'غير منشور في المصدر'),publishedAt,closingAt,sourceUrl:detail?.url||source.url,applicationUrl:participation?participation[0]:null,documents,status:closingAt<today?'closed':'open',language:'ar'});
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
  if(title.length<8)continue;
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
  if(!title)continue;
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
function parseJUST(html,source,today=ammanToday()){
 const raw=String(html||''),items=[],seen=new Set();
 // JUST renders current notices as links under "New Tenders" and separates
 // historical awards under "Awarding Tenders". Restrict extraction to the
 // current-notice section so awarded contracts are never re-imported as open tenders.
 const heading=/<(?:h[1-6]|strong|b)\b[^>]*>\s*New\s+Tenders\s*<\/(?:h[1-6]|strong|b)>/i.exec(raw);
 if(!heading)return [];
 const start=heading.index+heading[0].length;
 const rest=raw.slice(start);
 const next=/<(?:h[1-6]|strong|b)\b[^>]*>\s*Awarding\s+Tenders\s*<\/(?:h[1-6]|strong|b)>/i.exec(rest);
 const section=next?rest.slice(0,next.index):rest.slice(0,50000);
 for(const match of section.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  const title=decode(match[2]).replace(/\s+/g,' ').trim();
  const link=allowedUrl(match[1],source.url);
  if(!link||title.length<12||/^(?:more|read more|details|تحميل|مرفق)$/i.test(title))continue;
  const id=source.key+':'+BufferlessHash(link);
  if(seen.has(id))continue;
  seen.add(id);
  items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:null,
   summary:'إعلان عطاء منشور ضمن قسم العطاءات الجديدة على الموقع الرسمي لجامعة العلوم والتكنولوجيا الأردنية. تاريخ الإغلاق غير ظاهر في قائمة العطاءات؛ يرجى فتح الإعلان الأصلي للتحقق.',
   publishedAt:null,closingAt:null,sourceUrl:link,applicationUrl:null,status:'undated',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
 }
 return items;
}
function parseJRMS(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const match of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const row=match[0],cells=[...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(x=>decode(x[1]));
  if(cells.length<3||/الرقم|رقم العطاء|tender/i.test(cells[0]))continue;
  const number=cells[0].trim(),title=cells[1].trim(),closingAt=dateISO(cells[2]);
  if(!number||!title||seen.has(number))continue;
  const detail=[...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])}))
   .find(a=>a.url&&/تفاصيل|details/i.test(a.label));
  seen.add(number);
  items.push({id:source.key+':'+number.replace(/\s+/g,''),title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,
   summary:'آخر موعد للإغلاق حسب صفحة الخدمات الطبية الملكية: '+closingAt,publishedAt:null,closingAt,sourceUrl:detail?.url||source.url,applicationUrl:null,status:!closingAt?'undated':(closingAt<today?'closed':'open'),language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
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
   if(!number||!title)continue;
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

function parseMPWH(html,source,today=ammanToday()){
 const raw=String(html||''),items=[],seen=new Set();
 for(const a of raw.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  const label=decode(a[2]);
  if(!/(?:اقرأ\s*المزيد|التفاصيل|details|read\s*more)/i.test(label))continue;
  const link=allowedUrl(a[1],source.url);if(!link)continue;
  const at=a.index||0,context=raw.slice(Math.max(0,at-2200),Math.min(raw.length,at+a[0].length+300));
  const plain=decode(context).replace(/\s+/g,' ').trim();
  const numberMatches=[...plain.matchAll(/(?:العطاء\s*(?:المحلي\s*)?رقم|رقم\s*العطاء)\s*[:：]?\s*[([]\s*([^)）\]]{3,45})[)\]）]/gi)];
  const numberMatch=numberMatches[numberMatches.length-1];
  if(!numberMatch||!/(?:عطاء|مناقصة|tender)/i.test(plain))continue;
  const number=numberMatch[1].trim();
  const id=source.key+':'+number.replace(/\s+/g,'');
  if(seen.has(id))continue;
  const dates=[...plain.matchAll(/(\d{1,2}[\/-]\d{1,2}[\/-]20\d{2})/g)].map(m=>dateISO(m[1])).filter(Boolean);
  const closingAt=dates.length?dates[dates.length-1]:null;
  const detailTitles=[...plain.matchAll(/العطاء\s*(?:المحلي\s*)?رقم\s*[:：]?\s*[([]\s*[^)）\]]+[)\]）]\s*(?:الخاص\s*)?([\s\S]{8,360}?)(?:اقرأ\s*المزيد|التفاصيل|read\s*more)/gi)];
  const detailTitle=detailTitles[detailTitles.length-1];
  const cardTitles=[...plain.matchAll(/(العطاء\s*(?:المحلي\s*)?الخاص\s*[\s\S]{8,260}?)(?:\d{1,2}[\/-]\d{1,2}[\/-]20\d{2})/gi)];
  const cardTitle=cardTitles[cardTitles.length-1];
  const title=(detailTitle?('العطاء المحلي رقم ('+number+') '+detailTitle[1]):cardTitle?cardTitle[1]:'العطاء المحلي رقم ('+number+')').replace(/\s+/g,' ').trim();
  seen.add(id);
  items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,
   summary:plain.slice(0,1800),publishedAt:dates.length>1?dates[0]:null,closingAt,
   sourceUrl:link,applicationUrl:null,status:closingAt&&closingAt<today?'closed':'open',language:'ar'});
 }
 return items;
}
function parseYWC(html,source,today=ammanToday()){
 const raw=String(html||''),items=[],seen=new Set();
 for(const match of raw.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const row=match[0];
  const cells=[...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell=>decode(cell[1]));
  if(cells.length<7)continue;
  const number=(cells[0].match(/[A-Z0-9][A-Z0-9\s–—-]{3,35}\d[A-Z0-9\s–—-]*/i)||[])[0]?.replace(/\s+/g,' ').trim();
  const title=(cells[1]||'').replace(/\s+/g,' ').trim();
  if(!number||title.length<8||/tender number|اسم العطاء|رقم العطاء/i.test(number+' '+title))continue;
  const id=source.key+':'+number.toUpperCase().replace(/[^A-Z0-9]/g,'');
  if(seen.has(id))continue;
  const dates=cells.slice(2,8).map(dateISO).filter(Boolean);
  if(!dates.length)continue;
  const closingAt=dates[dates.length-1];
  const links=[...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])})).filter(a=>a.url);
  const docs=links.map((a,i)=>({label:a.label|| (i===0?'إعلان العطاء':'ملاحق العطاء'),url:a.url,availability:'public-source-link'}));
  const detail=links[0]?.url||source.url;
  seen.add(id);
  items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:'المياه والصرف الصحي',
   tenderNumber:number,summary:'تاريخ طرح العطاء: '+(dates[0]||'غير مذكور')+' | آخر موعد للإيداع: '+closingAt,
   publishedAt:dates[0]||null,closingAt,sourceUrl:detail,applicationUrl:detail,documents:docs,
   status:closingAt<today?'closed':'open',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
 }
 return items;
}
function parseMOJ(html,source,today=ammanToday()){
 const raw=String(html||''),items=[],seen=new Set();
 const tenderTitle=/(?:دعوة\s*(?:مناقصة|عطاء)|مناقصة\s*(?:رقم|محلية)?|عطاء\s*(?:رقم|توريد|تركيب|صيانة|شراء|تقديم)?|طلب\s*(?:عروض|شراء)|استدراج\s*عروض)/i;
 const excluded=/(?:مزاد|بيع\s+لوازم|وظائف|تعيين|مقابلات|اختبار|كفايات|نتائج|تهنئة)/i;
 for(const match of raw.matchAll(/<a\b[^>]*href=["']([^"']*\/AR\/ListDetails\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  let detailUrl;try{detailUrl=new URL(match[1],source.url);}catch(_){continue;}
  if(detailUrl.protocol!=='https:'||detailUrl.hostname!=='www.moj.gov.jo'||!/^\/AR\/ListDetails\//i.test(detailUrl.pathname))continue;
  const anchorAt=match.index||0;
  const before=raw.slice(Math.max(0,anchorAt-2400),anchorAt);
  const headings=[...before.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi)];
  const heading=headings[headings.length-1];
  const title=heading?decode(heading[1]):decode(match[2]);
  if(!title||!tenderTitle.test(title)||excluded.test(title))continue;
  // Read only this notice card's text after its heading to avoid borrowing
  // the publication date from the preceding announcement.
  const cardText=heading?decode(before.slice(heading.index+heading[0].length)):decode(before.slice(-700)+' '+match[2]);
  const dateMatch=cardText.match(/(20\d{2}[\/-]\d{1,2}[\/-]\d{1,2})/);
  const publishedAt=dateMatch?dateISO(dateMatch[1]):null;
  const idMatch=detailUrl.pathname.match(/\/(\d+)\/?$/);
  const externalId=idMatch?idMatch[1]:detailUrl.pathname;
  if(seen.has(externalId))continue;seen.add(externalId);
  const number=(title.match(/(?:رقم\s*)[()\s]*([\w\-/]+\d[\w\-/]*)/i)||[])[1]||null;
  items.push({id:source.key+':'+externalId,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,
   summary:'إعلان شراء منشور على موقع وزارة العدل الرسمي. يرجى فتح الإعلان الأصلي للتحقق من موعد الإغلاق والوثائق وشروط المشاركة.',
   publishedAt,closingAt:null,sourceUrl:detailUrl.toString(),applicationUrl:null,status:'closed',language:'ar'});
 }
 return items;
}

function parseNCC(html,source,today=ammanToday()){
 // The public /tender route currently renders site navigation and links to
 // News/Home/Contact, not a structured tender register. Do not let generic
 // keyword scraping turn those navigation links into fake tender notices.
 const raw=String(html||''),items=[],seen=new Set();
 for(const block of candidateBlocks(raw)){
  const plain=decode(block);
  if(!/(?:tender|عطاء|مناقصة|request for quotation|rfq|invitation to bid)/i.test(plain))continue;
  const dateMatches=[...plain.matchAll(/(?:20\d{2}[\/-]\d{1,2}[\/-]\d{1,2}|\d{1,2}[\/-]\d{1,2}[\/-]20\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[,]?\s+20\d{2})/gi)].map(m=>dateISO(m[0])).filter(Boolean);
  const links=[...block.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])}))
   .filter(a=>a.url&&!/(?:^|\/)(?:tender|news|contact-us|get-quotes|let-us-know|about-us|products|)$/.test(new URL(a.url).pathname.replace(/\/$/,'')));
  // Require a real notice identifier plus a published/deadline date and a
  // non-navigation detail URL. A generic "Tender" menu item is insufficient.
  const number=(plain.match(/(?:tender\s*(?:no\.?|#)?|عطاء\s*(?:رقم)?|مناقصة\s*(?:رقم)?|rfq)[:#№\s-]*([A-Z0-9][A-Z0-9\/-]{2,})/i)||[])[1]||null;
  if(!number||!dateMatches.length||!links.length)continue;
  const title=links.map(a=>a.label).find(label=>label.length>8&&!/read more|details|download|المزيد|التفاصيل|تحميل/i.test(label))||plain.slice(0,220);
  const id=source.key+':'+number.replace(/\s+/g,'');
  if(seen.has(id))continue;seen.add(id);
  const closingAt=dateMatches[dateMatches.length-1];
  items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:null,tenderNumber:number,
   summary:plain.slice(0,2500),publishedAt:dateMatches.length>1?dateMatches[0]:null,closingAt,
   sourceUrl:links[0].url,applicationUrl:null,status:closingAt&&closingAt<today?'closed':'open',
   language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
 }
 return items;
}

function parseEHS(html,source,today=ammanToday()){
 const items=[],seen=new Set();
 for(const match of String(html||'').matchAll(/<tr\b[\s\S]*?<\/tr>/gi)){
  const row=match[0];
  const cells=[...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell=>decode(cell[1]));
  if(cells.length<6||/tender\s*no\.?|رقم العطاء/i.test(cells[0]))continue;
  const number=cells[0].trim(),title=cells[1].trim();
  if(!/^RFP[-/]/i.test(number)||title.length<10)continue;
  const purchaseAt=dateISO(cells[4]),closingAt=dateISO(cells[5]);
  if(!purchaseAt||!closingAt)continue;
  const pdf=[...row.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
   .map(a=>({url:allowedUrl(a[1],source.url),label:decode(a[2])}))
   .find(a=>a.url&&/\.pdf(?:$|[?#])/i.test(a.url));
  // EHS rows are only importable when the official row exposes its own PDF.
  // Keep the listing page as the official notice URL and store the individual PDF
  // as a public document; otherwise syncOne records zero documents for every EHS row.
  if(!pdf)continue;
  const id=source.key+':'+number;if(seen.has(id))continue;seen.add(id);
  const status=closingAt<today?'closed':'open';
  items.push({id,title:title.slice(0,300),authority:source.authority,country:'JO',sector:'تقنية المعلومات والاتصالات',
   tenderNumber:number,summary:'ثمن نسخة العطاء: '+(cells[2]||'غير مذكور')+' JOD | كفالة الدخول: '+(cells[3]||'غير مذكورة')+' JOD | آخر موعد لشراء الوثائق: '+purchaseAt+' | آخر موعد لتقديم العروض: '+closingAt,
   publishedAt:null,closingAt,sourceUrl:pdf.url,applicationUrl:pdf.url,
   documents:[{label:pdf.label||('ملف العطاء '+number),url:pdf.url,availability:'public-source-link'}],status,language:'en'});
 }
 return items;
}

function parseDGMarket(html,source,today=ammanToday()){
 const raw=String(html||''),items=[],seen=new Set();
 const matches=[...raw.matchAll(/<a\b[^>]*href=["']([^"']*\/Notice\/\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)];
 for(const a of matches){
  let detail;
  try{detail=new URL(a[1],source.url);}catch(_){continue;}
  if(detail.protocol!=='https:'||!/(?:^|\.)dgmarket\.(?:com|in)$/i.test(detail.hostname))continue;
  const idMatch=detail.pathname.match(/\/Notice\/(\d+)/i);
  if(!idMatch)continue;
  const noticeId=idMatch[1],title=decode(a[2]).replace(/\s+/g,' ').trim();
  if(seen.has(noticeId)||title.length<8||/^(?:view details|details|read more)$/i.test(title))continue;
  const pos=a.index||0;
  // Keep metadata scoped to the notice's own HTML container. A wide character
  // window can leak a neighbour's deadline/type into this notice and create false cards.
  const before=raw.slice(0,pos),after=raw.slice(pos);
  const containerStart=Math.max(before.lastIndexOf('<div'),before.lastIndexOf('<tr'),before.lastIndexOf('<li'),before.lastIndexOf('<article'));
  const containerEndCandidates=['</div>','</tr>','</li>','</article>'].map(tag=>after.indexOf(tag)).filter(n=>n>=0);
  const containerEnd=containerEndCandidates.length?Math.min(...containerEndCandidates):Math.min(after.length,2200);
  const scoped=containerStart>=0?raw.slice(containerStart,pos+containerEnd):raw.slice(pos,Math.min(raw.length,pos+2200));
  const context=decode(scoped).replace(/\\s+/g,' ');
  const deadline=context.match(/(?:deadline|closing\s*date|آخر\s*موعد(?:\s*للتقديم)?|تاريخ\s*الإغلاق)\s*[:：]?\s*(20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[,]?\s+20\d{2})/i);
  const closingAt=deadline?dateISO(deadline[1]):null;
  if(!closingAt)continue;
  const type=context.match(/(?:type|notice\s*type|نوع\s*الإعلان)\s*[:：]?\s*(Invitation for Bids|Request for Proposals?|Request for Quotations?|Request for Expressions of Interest|Expression of Interest|IFB|RFP|RFQ|طلب تقديم عروض|دعوة لتقديم العطاءات|دعوة مناقصة|Contract Award|Prequalification Notice)/i);
  const noticeType=type?type[1]:'';
  if(/contract\s*award|منح\s*العقد|إحالة/i.test(noticeType))continue;
  if(noticeType&&!/(invitation for bids|request for proposals?|request for quotations?|request for expressions of interest|expression of interest|\bifb\b|\brfp\b|\brfq\b|طلب تقديم عروض|دعوة لتقديم العطاءات|دعوة مناقصة)/i.test(noticeType))continue;
  const buyerMatch=context.match(/buyer\s*[:：]?\s*(.{2,180}?)(?=\s+(?:create\/change date|countries|deadline|type|original language|estimated value)\s*[:：]?|$)/i);
  const buyer=buyerMatch?buyerMatch[1].trim().replace(/\s+/g,' ').slice(0,180):'جهة الشراء غير محددة — يلزم التحقق';
  const numberMatch=context.match(/(?:notice\/contract\s*number|tender\s*(?:no\.?|number)|رقم\s*العطاء)\s*[:：]?\s*([A-Z0-9][A-Z0-9\/-]{2,})/i);
  seen.add(noticeId);
  items.push({id:source.key+':'+noticeId,title:title.slice(0,300),authority:buyer,country:source.country||'JO',sector:null,
   tenderNumber:numberMatch?numberMatch[1]:null,
   summary:'إعلان مناقصة في '+(source.country||'JO')+' كما نشره DGMarket. الجهة المشترية: '+buyer+
    (noticeType?' | النوع: '+noticeType:'')+' | آخر موعد المنشور: '+closingAt+
    ' | مصدر تجميعي؛ يلزم مراجعة الجهة الأصلية ووثائقها قبل التقديم.',
   publishedAt:null,closingAt,sourceUrl:detail.toString(),applicationUrl:null,
   status:closingAt<today?'closed':'open',language:/[\u0600-\u06FF]/.test(title)?'ar':'en'});
 }
 return items;
}

function parseSource(html,source,today=ammanToday()){
 if(source.key.startsWith('dgmarket_'))return parseDGMarket(html,source,today);
 if(source.key==='ehs')return parseEHS(html,source,today);
 if(source.key==='ncc')return parseNCC(html,source,today);
 if(source.key==='mpwh')return parseMPWH(html,source,today);
 if(source.key==='ywc')return parseYWC(html,source,today);
 if(source.key==='moj')return parseMOJ(html,source,today);
 if(source.key==='bau')return parseBAU(html,source,today);
 if(source.key==='just')return parseJUST(html,source,today);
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
  extractionStatus:hasStructuredNoticeDetails({bondAmount:bond,documentFee:fee,eligibility:qualification,scope,submissionMethod:method,documents:docs})?'public-page-extracted':'page-loaded-no-structured-details',documents:docs
 };
}
function hasStructuredNoticeDetails(details){
 if(!details)return false;
 return !!(details.bondAmount||details.documentFee||details.eligibility||details.scope||details.submissionMethod||
  (Array.isArray(details.documents)&&details.documents.length>0));
}
function normalizeOpportunityStatus(item,source,today=ammanToday()){
 if(source&&source.archivedOnly)return 'closed';
 if(item&&item.status==='cancelled')return 'cancelled';
 // SQLite stores only open/closed/cancelled/draft; the public API derives 'undated' from a missing closing_at.
 if(!item||!item.closingAt)return 'closed';
 if(source&&source.notBefore&&today<source.notBefore)return 'closed';
 return item.closingAt>=today?'open':'closed';
}
function hasExplicitNoCurrentTenders(html){
 const text=decode(String(html||'')).replace(/\s+/g,' ');
 return /(?:لا\s*(?:يوجد|توجد)\s*عطاءات?\s*(?:حالي(?:ة|اً)?|مطروحة)?|there\s+are\s+no\s+current\s+tenders)/i.test(text);
}
function discoverPaginationUrls(pageHtml,baseUrl){
 const base=new URL(baseUrl),urls=[];
 for(const match of String(pageHtml||'').matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
  const label=decode(match[2]);
  if(!/^\d+$/.test(label)&&!/^(?:التالي|السابق|\u2039|\u203a|next|previous|last|first|\.\.\.)$/i.test(label))continue;
  let candidate;try{candidate=new URL(match[1],base);}catch(_){continue;}
  if(candidate.protocol!=='https:'||candidate.hostname!==base.hostname||candidate.pathname!==base.pathname)continue;
  candidate.hash='';
  const href=candidate.toString();
  if(href!==base.toString()&&!urls.includes(href))urls.push(href);
 }
 return urls;
}
async function syncOne(source,options={}){
 const requestHtml=options.fetchHtml||(source.key==='modee'?fetchHtmlModee:fetchHtml);
 let html=await requestHtml(source.url);
 let pagesFetched=1;
 if(source.pagination&&source.pagination.discoverLinks){
  // Follow the official site's own numbered pagination links rather than guessing
  // its query-string parameter or assuming that page 1 contains every notice.
  const base=new URL(source.url),maxPages=Math.max(1,Number(source.pagination.maxPages)||40);
  const queue=[],visited=new Set([base.toString()]);
  const discover=pageHtml=>{
   for(const href of discoverPaginationUrls(pageHtml,source.url)){
    if(!visited.has(href)&&!queue.includes(href))queue.push(href);
   }
  };
  discover(html);
  while(queue.length&&pagesFetched<maxPages){
   const nextUrl=queue.shift();
   if(visited.has(nextUrl))continue;
   visited.add(nextUrl);
   const pageHtml=await requestHtml(nextUrl);
   if(!pageHtml||pageHtml.length<200)throw new Error(source.key+' pagination returned an empty or invalid page: '+nextUrl);
   html+='\n'+pageHtml;
   pagesFetched++;
   discover(pageHtml);
  }
  if(queue.length)throw new Error(source.key+' pagination incomplete: reached maxPages='+maxPages+' with '+queue.length+' discovered page(s) still pending; no records imported.');
  console.log('[jordan-public-pagination] source='+source.key+' fetchedPages='+pagesFetched);
 }else if(source.pagination&&source.pagination.queryParam&&Number(source.pagination.maxPages)>1){
  const base=new URL(source.url);
  const first=Number(base.searchParams.get(source.pagination.queryParam)||1);
  for(let page=first+1;page<=Number(source.pagination.maxPages);page++){
   const next=new URL(source.url);next.searchParams.set(source.pagination.queryParam,String(page));
   const pageHtml=await requestHtml(next.toString());
   const pageItems=parseSource(pageHtml,source);
   if(!pageItems.length)break;
   html+='\n'+pageHtml;
   pagesFetched++;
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
 if(!items.length&&['moh','mol'].includes(source.key)&&hasExplicitNoCurrentTenders(html))return {added:0,updated:0,detailsReceived:0,documentsAdded:0,received:0,normalized:0,pagesFetched,detailAttempts:0,detailSuccesses:0,detailFailures:0,detailParseFailures:0,source:source.key,sourceUrl:source.url,empty:true,confirmedEmpty:true};
 if(!items.length&&source.allowEmpty)return {added:0,updated:0,detailsReceived:0,documentsAdded:0,received:0,normalized:0,pagesFetched,detailAttempts:0,detailFailures:0,source:source.key,sourceUrl:source.url,empty:true};
 if(!items.length)throw new Error('Official page loaded, but no tender notices were found; no records imported. undated='+undated);
 const detailById=new Map();
 const detailItems=options.fetchDetails===false?[]:items.filter(item=>item.status==='open'&&!['ssc','freetender_jo','ehs','ywc'].includes(source.key)&&item.sourceUrl&&item.sourceUrl!==source.url);
 let detailFailures=0,detailParseFailures=0,detailSuccesses=0;
 for(let i=0;i<detailItems.length;i+=4){
  const batch=await Promise.all(detailItems.slice(i,i+4).map(async item=>{
   if(!item.sourceUrl||item.sourceUrl===source.url)return {id:item.id,details:null};
   try{
    const detailHtml=await requestHtml(item.sourceUrl);
    const details=extractNoticeDetails(detailHtml,source,item);
    if(hasStructuredNoticeDetails(details))detailSuccesses++;
    else detailParseFailures++;
    return {id:item.id,details};
   }catch(error){
   let host='unknown';
   try{host=new URL(item.sourceUrl).hostname;}catch(_){}
   const code=String(error&&(error.code||(error.cause&&error.cause.code))||'UPSTREAM_ERROR').slice(0,80);
   console.warn('[jordan-public-detail] source='+source.key+' host='+host+' code='+code+' message='+String(error&&error.message||error).slice(0,180));
   detailFailures++;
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
 return {...tx(items),received:items.length,normalized:items.length,pagesFetched,detailAttempts:detailItems.length,detailSuccesses,detailFailures,detailParseFailures,source:source.key,sourceUrl:source.url};
}
async function syncGAM(){
 // GAM needs the official ASP.NET detail postback to expose closing dates and documents,
 // so the live connector runs instead of the date-less list parser.
 return require('./gam-live-sync').syncGAMLive();
}
async function syncJordanPublicSources(options={}){
 const results={};
 const selected=Array.isArray(options.includeKeys)&&options.includeKeys.length
  ? SOURCES.filter(source=>options.includeKeys.includes(source.key)) : SOURCES;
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
module.exports={SOURCES,ammanToday,dateISO,resolveNoticeRefresh,normalizeOpportunityStatus,hasStructuredNoticeDetails,discoverPaginationUrls,hasExplicitNoCurrentTenders,parseMPWH,parseYWC,parseGAM,parseGTD,parseIDECO,parseMODEE,parseSSC,parseMOEHRD,parseMOA,parseMOJ,parseBAU,parseJUST,parseJRMS,parseYarmouk,parseHashemite,parseFreeTender,parseDGMarket,parseNCC,parseEHS,parseSource,syncOne,syncGAM,syncJordanPublicSources};
