'use strict';
const { getDB, uid } = require('../db');

const SOURCE_KEY = 'ecepp';
const HOST = 'ecepp.ebrd.com';
const MAX_BYTES = 2 * 1024 * 1024;
const COUNTRY_CODES = {
  jordan:'JO', egypt:'EG', iraq:'IQ', lebanon:'LB', morocco:'MA', tunisia:'TN',
  'saudi arabia':'SA', kuwait:'KW', 'west bank and gaza':'PS', turkey:'TR', türkiye:'TR',
  georgia:'GE', armenia:'AM', ukraine:'UA', kazakhstan:'KZ', uzbekistan:'UZ', mongolia:'MN'
};
function normalizeEceppUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch (_) { throw new Error('رابط ECEPP غير صالح.'); }
  if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== HOST) throw new Error('يُقبل فقط رابط من ecepp.ebrd.com.');
  const m = u.pathname.match(/^\/respond\/([A-Za-z0-9]{6,20})\/?$/);
  if (!m) throw new Error('الرابط ليس صفحة إعلان (المتوقع /respond/<رمز>).');
  return { url: 'https://' + HOST + '/respond/' + m[1], code: m[1] };
}
const ENTITIES = {'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'",'&nbsp;':' ','&apos;':"'"};
function toLines(input) {
  let s=String(input||'');
  if (/<\/?[a-z][\s\S]*>/i.test(s)) s=s.replace(/<(script|style)[\s\S]*?<\/\1>/gi,' ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d|\/label|\/span|\/td|\/th)\s*\/?>/gi,'\n').replace(/<[^>]+>/g,' ');
  s=s.replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g,m=>ENTITIES[m]||m);
  return s.split(/\r?\n/).map(l=>l.replace(/[ \t\u00a0]+/g,' ').trim()).filter(Boolean);
}
const LABELS=['Project Name','EBRD Project ID','Country','Client Name','ECEPP ID','Procurement Exercise Name','Procurement Exercise Description','Type of Procurement','Procurement Method','Business Sector','Notice Type','Publication Date','Issue Date','Closing Date'];
const LABEL_RE=new RegExp('^(?:'+LABELS.map(l=>l.replace(/ /g,'\\s+')).join('|')+')\\s*:','i');
function field(lines,label) {
  const re=new RegExp('^'+label.replace(/ /g,'\\s+')+'\\s*:\\s*(.*)$','i');
  for(let i=0;i<lines.length;i++){const m=lines[i].match(re);if(!m)continue;let v=m[1].trim();if(!v&&lines[i+1]&&!LABEL_RE.test(lines[i+1]))v=lines[i+1].trim();if(v&&!LABEL_RE.test(v))return v;}
  return '';
}
function eceppDate(v) {
  const m=String(v||'').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);if(!m)return null;
  const d=+m[1],mo=+m[2],y=+m[3],dt=new Date(Date.UTC(y,mo-1,d));
  if(dt.getUTCFullYear()!==y||dt.getUTCMonth()!==mo-1||dt.getUTCDate()!==d)return null;
  return y+'-'+String(mo).padStart(2,'0')+'-'+String(d).padStart(2,'0');
}
function parseEceppNotice(input,url,{now=Date.now()}={}) {
  const lines=toLines(input),projectName=field(lines,'Project Name'),exerciseName=field(lines,'Procurement Exercise Name').replace(/^'+|'+$/g,'');
  const eceppId=field(lines,'ECEPP ID');
  const heading=lines.find(l=>!LABEL_RE.test(l)&&/^[A-Za-z .&-]+:\s+\S/.test(l)&&l.length<200)||'';
  if(!projectName&&!exerciseName)return null;
  let title=exerciseName||heading.replace(/^[A-Za-z .&-]+:\s*/,'');
  if(projectName&&exerciseName&&!exerciseName.toLowerCase().includes(projectName.toLowerCase()))title=projectName+' — '+exerciseName;
  else if(!title)title=projectName;
  const country=field(lines,'Country'),closingAt=eceppDate(field(lines,'Closing Date'));
  const publishedAt=eceppDate(field(lines,'Publication Date'))||eceppDate(field(lines,'Issue Date'));
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Amman'}).format(new Date(now));
  const status=!closingAt?'draft':closingAt<today?'closed':'open';
  const projectId=field(lines,'EBRD Project ID');
  const summary=[projectName&&'Project: '+projectName,projectId&&'EBRD Project ID: '+projectId,
    field(lines,'Notice Type')&&'Notice type: '+field(lines,'Notice Type'),
    field(lines,'Type of Procurement')&&'Type: '+field(lines,'Type of Procurement'),
    field(lines,'Procurement Method')&&'Method: '+field(lines,'Procurement Method'),
    field(lines,'Procurement Exercise Description')&&field(lines,'Procurement Exercise Description')].filter(Boolean).join(' | ').slice(0,2900);
  const code=url?(url.match(/\/respond\/([A-Za-z0-9]+)/)||[])[1]:'';
  return {externalId:eceppId?'ecepp-'+eceppId:'ecepp-'+code,title:title.slice(0,300),
    authority:field(lines,'Client Name')||'EBRD Client',country:COUNTRY_CODES[country.toLowerCase()]||'INT',
    sector:field(lines,'Business Sector')||field(lines,'Type of Procurement')||null,
    tenderNumber:eceppId?'ECEPP '+eceppId:null,summary,publishedAt,closingAt,status,language:'en',
    sourceUrl:url||null,applicationUrl:url||null};
}
async function fetchNotice(url,timeoutMs=30000) {
  let current=normalizeEceppUrl(url).url;
  for(let redirects=0;redirects<=4;redirects++) {
    const response=await fetch(current,{headers:{'User-Agent':'Mozilla/5.0 (compatible; MMC-TenderBot/1.0)','Accept':'text/html,*/*'},
      redirect:'manual',signal:AbortSignal.timeout(timeoutMs)});
    if([301,302,303,307,308].includes(response.status)) {
      const location=response.headers.get('location');if(!location)throw new Error('ECEPP أعاد تحويلاً بلا وجهة.');
      const next=new URL(location,current);
      if(next.protocol!=='https:'||next.hostname.toLowerCase()!==HOST)throw new Error('رُفض تحويل خارج نطاق ECEPP.');
      current=next.toString();continue;
    }
    if(!response.ok)throw new Error('HTTP '+response.status+' من ECEPP');
    const declared=Number(response.headers.get('content-length')||0);if(declared>MAX_BYTES)throw new Error('صفحة الإعلان أكبر من الحد المسموح.');
    const buf=Buffer.from(await response.arrayBuffer());if(buf.length>MAX_BYTES)throw new Error('صفحة الإعلان أكبر من الحد المسموح.');
    return buf.toString('utf8');
  }
  throw new Error('تجاوزت صفحة ECEPP عدد التحويلات المسموح.');
}
function save(item,userId) {
  const db=getDB();
  const old=db.prepare('SELECT id FROM tender_opportunities WHERE source_key=? AND external_id=?').get(SOURCE_KEY,item.externalId);
  db.prepare(`INSERT INTO tender_opportunities
    (id,source_key,external_id,title,authority,country,sector,tender_number,summary,published_at,closing_at,source_url,application_url,status,language,created_by)
    VALUES (@id,@sk,@externalId,@title,@authority,@country,@sector,@tenderNumber,@summary,@publishedAt,@closingAt,@sourceUrl,@applicationUrl,@status,@language,@by)
    ON CONFLICT(source_key,external_id) DO UPDATE SET title=excluded.title,authority=excluded.authority,country=excluded.country,
      sector=excluded.sector,tender_number=excluded.tender_number,summary=excluded.summary,
      published_at=COALESCE(excluded.published_at,tender_opportunities.published_at),closing_at=excluded.closing_at,
      source_url=excluded.source_url,application_url=excluded.application_url,
      status=CASE WHEN tender_opportunities.status='cancelled' THEN 'cancelled' ELSE excluded.status END,updated_at=unixepoch()`)
    .run({id:old?old.id:uid('opp_'),sk:SOURCE_KEY,by:userId||null,...item});
  return old?'updated':'added';
}
async function importEceppNotice({url,text=null,userId=null,now=Date.now()}) {
  const n=normalizeEceppUrl(url),body=text!=null?text:await fetchNotice(n.url);
  const item=parseEceppNotice(body,n.url,{now});
  if(!item)throw new Error('لم أجد حقول الإعلان في الصفحة (قد تحتاج JavaScript). الصق نص الإعلان بدل الرابط.');
  const action=save(item,userId);
  return {action,externalId:item.externalId,title:item.title,status:item.status,closingAt:item.closingAt,country:item.country};
}
module.exports={SOURCE_KEY,normalizeEceppUrl,parseEceppNotice,importEceppNotice,eceppDate,toLines,fetchNotice};
