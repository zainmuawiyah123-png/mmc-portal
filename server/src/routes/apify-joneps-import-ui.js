'use strict';
const express = require('express');
const router = express.Router();

router.get('/', (req, res) => {
  if (process.env.JONEPS_ONLY_TEST !== 'true') return res.sendStatus(404);
  res.setHeader('Cache-Control', 'no-store');
  res.type('html').send(`<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MMC · استيراد عطاءات JONEPS</title>
<style>
body{font-family:Arial,sans-serif;max-width:760px;margin:40px auto;padding:0 18px;background:#f6f7f9;color:#18202b}
main{background:white;padding:24px;border:1px solid #ddd;border-radius:12px}
label{display:block;margin:18px 0 8px;font-weight:bold}input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #bbb;border-radius:7px}
button{margin-top:20px;padding:12px 22px;background:#172b4d;color:white;border:0;border-radius:7px;cursor:pointer}
button:disabled{opacity:.5}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f3f5;padding:14px;border-radius:8px}
small{color:#555}h1{font-size:23px}
</style></head><body><main>
<h1>استيراد عطاءات JONEPS من ملف Apify</h1>
<p>هذه صفحة اختبار مستقلة. يتم إرسال السجلات إلى خدمة MMC التجريبية فقط، ولا يتم إرسال الملف إلى ChatGPT.</p>
<label for="file">ملف JSON الذي نزّلته من Apify</label><input id="file" type="file" accept=".json,application/json">
<label for="token">رمز PREVIEW_INGEST_TOKEN من إعدادات خدمة الاختبار في Render</label><input id="token" type="password" autocomplete="off" placeholder="الصق الرمز هنا">
<button id="go">فحص الملف واستيراد العطاءات</button>
<pre id="out">بانتظار اختيار الملف.</pre>
<small>لا تحفظ الصفحة الرمز. أغلقها بعد الانتهاء.</small>
</main>
<script>
const $=id=>document.getElementById(id), out=$('out'), btn=$('go');
function date(v){if(!v)return null;const s=String(v).trim();if(/^\\d{4}-\\d{2}-\\d{2}/.test(s)){const d=new Date(s.slice(0,10)+'T00:00:00Z');return Number.isNaN(d.getTime())?null:s.slice(0,10)}const m=s.match(/^(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4})$/);if(m){const d=new Date(Date.UTC(+m[3],+m[2]-1,+m[1]));return d.getUTCFullYear()===+m[3]&&d.getUTCMonth()===+m[2]-1&&d.getUTCDate()===+m[1]?d.toISOString().slice(0,10):null}const d=new Date(s);return Number.isNaN(d.getTime())?null:d.toISOString().slice(0,10)}
function normalize(x){
 if(!x||typeof x!=='object'||Array.isArray(x))return {reason:'not_object'};
 if(x.detailIssue)return {reason:'detail_issue'};
 const no=String(x.tendNo||'').trim(),seq=String(x.tendSeq||'').trim();
 if(!/^\\d{4,}$/.test(no)||!/^\\d{1,6}$/.test(seq))return {reason:'invalid_tender_number'};
 let u;try{u=new URL(x.url||x.detailUrl||'')}catch{return {reason:'invalid_official_detail_url'}}
 if(u.protocol!=='https:'||!['www.joneps.gov.jo','joneps.gov.jo'].includes(u.hostname.toLowerCase())||u.username||u.password||(u.port&&u.port!=='443')||u.pathname!=='/ep/invt/ServiceDetails.do'||u.searchParams.get('tendNo')!==no||u.searchParams.get('tendSeq')!==seq)return {reason:'invalid_official_detail_url'};
 const title=String(x.title||x.titleEnglish||'').trim();if(!title)return {reason:'missing_title'};
 const docs=[];for(const d of Array.isArray(x.documents)?x.documents:[]){try{const z=new URL(d.url);if(z.protocol==='https:'&&['www.joneps.gov.jo','joneps.gov.jo'].includes(z.hostname.toLowerCase())&&!z.username&&!z.password&&(!z.port||z.port==='443')&&/^\\/um\\/attachment\\/[A-Za-z0-9-]+\\/download$/.test(z.pathname))docs.push({label:String(d.name||'Tender document').slice(0,240),url:z.toString()})}catch{}if(docs.length>=30)break}
 const closing=date(x.closingAt),raw=[x.status,x.stage].filter(Boolean).join(' ').toLowerCase();let status=/cancel|لغ|ملغ/.test(raw)?'cancelled':closing&&closing<new Date().toISOString().slice(0,10)?'closed':/closed|close|مغلق|منتهي|انته/.test(raw)?'closed':'open';
 return {record:{sourceKey:'joneps',externalId:no+'-'+seq,title:title.slice(0,500),authority:String(x.procuringEntity||'جهة حكومية أردنية').slice(0,300),country:'JO',sector:x.tenderType?String(x.tenderType).slice(0,120):null,tenderNumber:String(x.tenderNumber||no+'-'+seq).slice(0,160),summary:String(x.description||'إعلان عطاء منشور على نظام الشراء الإلكتروني الأردني JONEPS.').trim().slice(0,5000),publishedAt:date(x.publishedAt),closingAt:closing,sourceUrl:u.toString(),applicationUrl:null,status,language:/[ء-ي]/.test(title)?'ar':'en',details:{titleEnglish:x.titleEnglish||null,procuringEntityCode:x.procuringEntityCode||null,buyerAddress:x.buyerAddress||null,questionsDeadline:date(x.questionsDeadline),openingAt:date(x.openingAt),tenderType:x.tenderType||null,tenderSubType:x.tenderSubType||null,procurementMethod:x.procurementMethod||null,estimatedValue:x.estimatedValue??null,currency:x.currency||null,scrapedAt:x.scrapedAt||null,source:'Apify JONEPS export'},documents:docs}};
}
btn.onclick=async()=>{btn.disabled=true;try{
 const file=$('file').files[0],token=$('token').value.trim();if(!file)throw Error('اختر ملف JSON أولاً.');if(!token)throw Error('أدخل رمز الخدمة أولاً.');
 const raw=JSON.parse(await file.text()),items=Array.isArray(raw)?raw:Array.isArray(raw.items)?raw.items:null;if(!items)throw Error('يجب أن يكون JSON مصفوفة سجلات أو يحتوي على items.');
 const records=[],reasons={},seen=new Set();for(const item of items){const r=normalize(item);if(!r.record){reasons[r.reason]=(reasons[r.reason]||0)+1;continue}if(seen.has(r.record.externalId)){reasons.duplicate_in_export=(reasons.duplicate_in_export||0)+1;continue}seen.add(r.record.externalId);records.push(r.record)}
 if(!records.length)throw Error('لم يجتز أي سجل الفحص؛ لم يتم إرسال شيء.');
 let added=0,updated=0,received=0,documents=0;
 for(let i=0;i<records.length;i+=100){const response=await fetch('/api/ingest/tenders/batch',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({records:records.slice(i,i+100)})});const data=await response.json().catch(()=>({}));if(!response.ok||data.ok!==true)throw Error('فشل الاستيراد HTTP '+response.status+': '+(data.error||'unknown'));added+=data.added||0;updated+=data.updated||0;received+=data.received||0;documents+=data.documents||0}
 out.textContent=JSON.stringify({الملف:file.name,السجلات_الموجودة:items.length,اجتازت_الفحص:records.length,المرفوضة:Object.values(reasons).reduce((a,b)=>a+b,0),أسباب_الرفض:reasons,استقبلها_الخادم:received,المضافة:added,المحدثة:updated,الوثائق:documents},null,2);
 $('token').value='';
 }catch(e){out.textContent='لم يكتمل الاستيراد: '+e.message}finally{btn.disabled=false}};
</script></body></html>`);
});

router.get('/preview-feed', async (req, res) => {
  if (process.env.JONEPS_ONLY_TEST !== 'true') return res.sendStatus(404);
  const expected = String(process.env.PREVIEW_INGEST_TOKEN || '');
  const auth = String(req.get('authorization') || '');
  const supplied = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const left = Buffer.from(supplied, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  if (!expected || left.length !== right.length || !left.length || !require('crypto').timingSafeEqual(left, right)) {
    return res.status(401).json({ ok:false, error:'unauthorized' });
  }
  const bridgeUrl = String(process.env.JONEPS_TEST_BRIDGE_URL || '').trim();
  const bridgeToken = String(process.env.JONEPS_TEST_BRIDGE_TOKEN || '');
  if (!bridgeUrl || !bridgeToken) return res.status(503).json({ ok:false, error:'test_storage_not_configured' });
  try {
    const response = await fetch(bridgeUrl, {
      headers:{ authorization:'Bearer ' + bridgeToken, accept:'application/json' },
      signal:AbortSignal.timeout(20000)
    });
    const data = await response.json();
    if (!response.ok || data.ok !== true || !Array.isArray(data.records)) {
      return res.status(502).json({ ok:false, error:'test_storage_read_failed' });
    }
    res.setHeader('Cache-Control','no-store, no-cache, must-revalidate');
    res.setHeader('X-MMC-Data-Source','isolated-joneps-test-supabase');
    return res.json({ ok:true, environment:'test-only', readOnly:true, count:data.records.length, records:data.records });
  } catch (_) {
    return res.status(502).json({ ok:false, error:'test_storage_unavailable' });
  }
});

router.get('/results', async (req, res) => {
  if (process.env.JONEPS_ONLY_TEST !== 'true') return res.sendStatus(404);
  const bridgeUrl = String(process.env.JONEPS_TEST_BRIDGE_URL || '').trim();
  const bridgeToken = String(process.env.JONEPS_TEST_BRIDGE_TOKEN || '');
  if (!bridgeUrl || !bridgeToken) return res.status(503).send('التخزين الدائم غير مهيأ بعد.');
  let rows;
  try {
    const response = await fetch(bridgeUrl, { headers:{ authorization:'Bearer ' + bridgeToken } });
    const data = await response.json();
    if (!response.ok || data.ok !== true || !Array.isArray(data.records)) throw new Error('bridge_unavailable');
    rows = data.records;
  } catch (_) {
    return res.status(502).send('تعذر قراءة سجلات JONEPS من التخزين الدائم. حاول لاحقاً.');
  }
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[ch]));
  const rowsHtml = rows.map(row => {
    const status = row.status === 'open' ? 'مفتوح' : row.status === 'cancelled' ? 'ملغي' : row.status === 'closed' ? 'مغلق' : 'مسودة';
    const visible = row.status === 'open' && row.closing_at && String(row.closing_at).slice(0,10) >= new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Amman'}).format(new Date());
    const documents = Array.isArray(row.documents) ? row.documents : [];
    const documentLinks = documents.map((doc, index) => {
      const rawUrl = String(doc && doc.url || '');
      let parsed;
      try { parsed = new URL(rawUrl); } catch (_) { return ''; }
      if (parsed.protocol !== 'https:' ||
          !['www.joneps.gov.jo','joneps.gov.jo'].includes(parsed.hostname.toLowerCase()) ||
          !/^\/um\/attachment\/[A-Za-z0-9-]+\/download$/.test(parsed.pathname)) return '';
      const label = esc(doc.label || ('وثيقة ' + (index + 1)));
      return '<a class="doc" href="'+esc(parsed.toString())+'" target="_blank" rel="noopener noreferrer">'+label+'</a>';
    }).filter(Boolean);
    const docsHtml = documentLinks.length
      ? documentLinks.join('')
      : '<span class="muted">لا توجد روابط وثائق صالحة</span>';
    return '<tr><td>'+esc(row.tender_number)+'</td><td>'+esc(row.title)+'</td><td>'+esc(row.authority)+'</td><td>'+esc(row.published_at||'—')+'</td><td>'+esc(row.closing_at||'غير محدد')+'</td><td>'+status+'</td><td>'+Number(row.document_count||documents.length||0)+'</td><td>'+ (visible?'مؤهل للعرض':'مستبعد من السوق') +'</td><td><a href="'+esc(row.source_url)+'" target="_blank" rel="noopener noreferrer">الإعلان الرسمي</a></td><td>'+docsHtml+'</td></tr>';
  }).join('');
  res.setHeader('Cache-Control','no-store');
  res.type('html').send('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>عطاءات JONEPS المستوردة</title><style>body{font-family:Arial,sans-serif;margin:24px;background:#f5f7fa;color:#172b4d}h1{font-size:24px}p{line-height:1.8}table{border-collapse:collapse;width:100%;background:white}th,td{border:1px solid #d8e0e8;padding:9px;text-align:right;vertical-align:top}th{background:#eaf0f5}td:nth-child(2){min-width:220px}a{color:#086788}.doc{display:block;margin:3px 0}.muted{color:#777}@media(max-width:800px){main{overflow:auto}table{min-width:1050px}}</style><main><h1>سجلات JONEPS المستوردة إلى بيئة الاختبار</h1><p>عدد السجلات: <b>'+rows.length+'</b>. هذه شاشة قراءة فقط، ولا تعدّل حالة أي عطاء أو تاريخ. «مستبعد من السوق» يعني أن شرط السوق الحالي لا يعتبره مفتوحاً بتاريخ إغلاق صالح لم ينتهِ.</p><p><a href="/tools/apify-joneps/">العودة إلى صفحة الاستيراد</a></p><table><thead><tr><th>رقم العطاء</th><th>العنوان</th><th>الجهة</th><th>النشر</th><th>الإغلاق</th><th>الحالة</th><th>الوثائق</th><th>حالة العرض</th><th>المصدر</th><th>روابط الوثائق</th></tr></thead><tbody>'+rowsHtml+'</tbody></table></main></html>');
});

router.get('/auth-check', async (req, res) => {
  if (process.env.JONEPS_ONLY_TEST !== 'true') return res.sendStatus(404);
  const token = String(process.env.PREVIEW_INGEST_TOKEN || '');
  if (!token) return res.status(503).json({ok:false,error:'sender_token_missing'});
  try {
    const response = await fetch('https://mmc-portal-preview.onrender.com/api/ingest/tenders/batch', {
      method:'POST',
      headers:{'content-type':'application/json',authorization:'Bearer '+token},
      body:JSON.stringify({records:[]}),
      signal:AbortSignal.timeout(15000)
    });
    const data = await response.json().catch(()=>({}));
    return res.setHeader('Cache-Control','no-store').status(200).json({
      ok:true,
      target:'preview-only',
      receiverHttpStatus:response.status,
      authentication:response.status===400?'accepted':'not_confirmed',
      receiverError:String(data.error||'').slice(0,100),
      recordsSent:0,
      productionTouched:false
    });
  } catch (error) {
    return res.status(502).json({ok:false,error:'diagnostic_request_failed',detail:String(error.message||error).slice(0,160),recordsSent:0,productionTouched:false});
  }
});

router.get('/publish-preview', async (req, res) => {
  if (process.env.JONEPS_ONLY_TEST !== 'true') return res.sendStatus(404);
  if (req.query.confirm !== 'MMC-JONEPS-PREVIEW') {
    return res.status(400).json({ ok:false, error:'confirmation_required', expected:'/tools/apify-joneps/publish-preview?confirm=MMC-JONEPS-PREVIEW' });
  }
  const bridgeUrl = String(process.env.JONEPS_TEST_BRIDGE_URL || '').trim();
  const bridgeToken = String(process.env.JONEPS_TEST_BRIDGE_TOKEN || '');
  const previewToken = String(process.env.PREVIEW_INGEST_TOKEN || '');
  const previewUrl = 'https://mmc-portal-preview.onrender.com';
  if (!bridgeUrl || !bridgeToken || !previewToken) {
    return res.status(503).json({ ok:false, error:'test_bridge_or_preview_ingest_not_configured' });
  }
  try {
    const bridgeResponse = await fetch(bridgeUrl, {
      headers:{ authorization:'Bearer ' + bridgeToken },
      signal:AbortSignal.timeout(20000)
    });
    const bridgeData = await bridgeResponse.json();
    if (!bridgeResponse.ok || bridgeData.ok !== true || !Array.isArray(bridgeData.records)) {
      return res.status(502).json({ ok:false, error:'test_bridge_read_failed' });
    }
    const sourceRows = bridgeData.records;
    const seen = new Set();
    const records = [];
    const rejected = {};
    for (const row of sourceRows) {
      const externalId = String(row.external_id || '').trim();
      const sourceUrl = String(row.source_url || '').trim();
      const title = String(row.title || '').trim();
      const status = String(row.status || '').toLowerCase();
      let url;
      try { url = new URL(sourceUrl); } catch (_) { url = null; }
      const valid = externalId && title && ['open','closed','cancelled'].includes(status) &&
        url && url.protocol === 'https:' &&
        ['www.joneps.gov.jo','joneps.gov.jo'].includes(url.hostname.toLowerCase()) &&
        url.pathname === '/ep/invt/ServiceDetails.do' &&
        url.searchParams.get('tendNo') && url.searchParams.get('tendSeq') &&
        externalId === url.searchParams.get('tendNo') + '-' + url.searchParams.get('tendSeq');
      if (!valid) {
        rejected.invalid_or_unsupported = (rejected.invalid_or_unsupported || 0) + 1;
        continue;
      }
      if (seen.has(externalId)) {
        rejected.duplicate = (rejected.duplicate || 0) + 1;
        continue;
      }
      seen.add(externalId);
      const documents = (Array.isArray(row.documents) ? row.documents : []).slice(0,30).flatMap(doc => {
        let documentUrl;
        try { documentUrl = new URL(String(doc && doc.url || '')); } catch (_) { return []; }
        if (documentUrl.protocol !== 'https:' ||
            !['www.joneps.gov.jo','joneps.gov.jo'].includes(documentUrl.hostname.toLowerCase()) ||
            documentUrl.username || documentUrl.password ||
            (documentUrl.port && documentUrl.port !== '443') ||
            !/^\/um\/attachment\/[A-Za-z0-9-]+\/download$/.test(documentUrl.pathname)) return [];
        return [{label:String(doc.label || 'وثيقة العطاء').slice(0,240),url:documentUrl.toString()}];
      });
      records.push({
        sourceKey:'joneps', externalId, title:title.slice(0,500),
        authority:String(row.authority || 'جهة حكومية أردنية').slice(0,300),
        country:'JO', sector:row.sector || null,
        tenderNumber:String(row.tender_number || externalId).slice(0,160),
        summary:String(row.summary || 'إعلان عطاء منشور على نظام الشراء الإلكتروني الأردني JONEPS.').slice(0,5000),
        publishedAt:row.published_at || null, closingAt:row.closing_at || null,
        sourceUrl:url.toString(), applicationUrl:row.application_url || null,
        status, language:row.language || 'ar',
        details:row.details_json && typeof row.details_json === 'object' ? row.details_json : null,
        documents
      });
    }
    if (!records.length) return res.status(422).json({ ok:false, error:'no_valid_records', sourceRows:sourceRows.length, rejected });
    let added=0, updated=0, received=0, batches=0;
    for (let i=0; i<records.length; i+=100) {
      const response = await fetch(new URL('/api/ingest/tenders/batch', previewUrl), {
        method:'POST',
        headers:{'content-type':'application/json', authorization:'Bearer '+previewToken},
        body:JSON.stringify({records:records.slice(i,i+100)}),
        signal:AbortSignal.timeout(30000)
      });
      const data = await response.json().catch(()=>({}));
      if (!response.ok || data.ok !== true) {
        return res.status(502).json({ok:false,error:'preview_ingestion_failed',httpStatus:response.status,detail:String(data.error || 'unknown').slice(0,200),sourceRows:sourceRows.length,validated:records.length,received,added,updated});
      }
      received += Number(data.received)||0;
      added += Number(data.added)||0;
      updated += Number(data.updated)||0;
      batches++;
    }
    res.setHeader('Cache-Control','no-store');
    return res.json({ok:true,target:'preview-only',sourceRows:sourceRows.length,validated:records.length,rejected,received,added,updated,batches,productionTouched:false});
  } catch (error) {
    return res.status(502).json({ok:false,error:'preview_publish_failed',detail:String(error.message || error).slice(0,240)});
  }
});

module.exports = router;
