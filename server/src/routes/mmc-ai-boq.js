'use strict';
/** Project BOQ and estimate workspace. No tender/procurement tables are modified. */
const express=require('express');
const {getDB,uid}=require('../db');
const {E,wrap}=require('../lib/errors');
const A=require('../lib/auth');
const router=express.Router();
router.use(A.requireAuth);
const EDIT=new Set(['owner','project_manager','engineer','quantity_surveyor']);
function member(projectId,userId){return getDB().prepare(`SELECT m.role,p.status FROM ai_project_members m JOIN ai_projects p ON p.id=m.project_id WHERE m.project_id=? AND m.user_id=?`).get(projectId,userId)||null;}
function access(req,edit=false){const m=member(req.params.projectId,req.user.id);if(!m||m.status!=='active')throw E.notFound('المشروع غير موجود.');if(edit&&!EDIT.has(m.role))throw E.forbidden('لا تملك صلاحية تعديل جدول الكميات.');return m;}
function audit(db,req,action,itemId,detail){db.prepare(`INSERT INTO ai_audit_log(id,project_id,actor_user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?,?)`).run(uid('aial_'),req.params.projectId,req.user.id,action,'boq_item',itemId,JSON.stringify(detail||{}));}
function clean(v,max){return String(v==null?'':v).trim().slice(0,max);}
function number(v,label){const n=Number(v);if(!Number.isFinite(n)||n<0||n>1e12)throw E.validation(label+' يجب أن يكون رقماً موجباً صالحاً.');return n;}
function itemView(x){const missing=x.rate===null||x.rate===undefined;return {...x,rateMissing:missing,line_total:missing?null:Number((x.quantity*x.rate).toFixed(3))};}

/** CSV import. XLSX is deliberately rejected until a real workbook parser is installed. */
const multer=require('multer');
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:10*1024*1024,files:1}});
function parseCsv(text){
 const rows=[];let row=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i],n=text[i+1];
  if(quoted){if(c==='"'&&n==='"'){cell+='"';i++;}else if(c==='"')quoted=false;else cell+=c;}
  else if(c==='"')quoted=true;
  else if(c===','){row.push(cell);cell='';}
  else if(c==='\\n'||c==='\\r'){if(c==='\\r'&&n==='\\n')i++;row.push(cell);cell='';if(row.some(v=>String(v).trim()))rows.push(row);row=[];}
  else cell+=c;
 }
 if(quoted)throw E.validation('ملف CSV يحتوي على اقتباس غير مغلق.');
 row.push(cell);if(row.some(v=>String(v).trim()))rows.push(row);return rows;
}
function normHeader(v){return String(v||'').trim().toLowerCase().replace(/[\\s_\\-./()]+/g,'');}
router.post('/projects/:projectId/boq/import',upload.single('file'),wrap(async(req,res)=>{
 access(req,true);
 if(!req.file)throw E.validation('اختر ملف CSV أولاً.');
 const filename=String(req.file.originalname||'').toLowerCase();
 if(!filename.endsWith('.csv'))throw E.validation('الاستيراد المدعوم حالياً هو CSV فقط. احفظ ملف Excel بصيغة CSV UTF-8 ثم أعد رفعه.');
 const text=req.file.buffer.toString('utf8').replace(/^\\uFEFF/,'');
 const rows=parseCsv(text);if(rows.length<2)throw E.validation('ملف CSV لا يحتوي على صفوف بيانات.');
 const headers=rows[0].map(normHeader);
 const aliases={code:['itemno','itemcode','code','رقمالبند','رمزالبند'],description:['description','itemdescription','workdescription','الوصف','وصفالبند','البيان'],unit:['unit','uom','الوحدة'],quantity:['quantity','qty','الكمية'],rate:['unitrate','rate','price','سعرالوحدة','سعر']};
 const index={};for(const [key,names] of Object.entries(aliases))index[key]=headers.findIndex(h=>names.includes(h));
 if(['description','unit','quantity'].some(k=>index[k]<0))throw E.validation('الأعمدة المطلوبة: Description, Unit, Quantity (أو العناوين العربية: الوصف، الوحدة، الكمية).');
 const db=getDB(),seen=new Set(),valid=[],errors=[],duplicates=[];
 for(let i=1;i<rows.length;i++){
  const row=rows[i],get=k=>index[k]<0?'':String(row[index[k]]??'').trim();
  const description=get('description'),unit=get('unit'),quantityRaw=get('quantity'),rateRaw=get('rate'),code=get('code');
  const issues=[];const quantity=Number(quantityRaw),rate=rateRaw===''?null:Number(rateRaw);
  if(description.length<3)issues.push('وصف البند غير صالح');
  if(!unit)issues.push('الوحدة مطلوبة');
  if(!quantityRaw||!Number.isFinite(quantity)||quantity<0||quantity>1e12)issues.push('الكمية غير صالحة');
  if(rateRaw!==''&&(!Number.isFinite(rate)||rate<0||rate>1e12))issues.push('سعر الوحدة غير صالح');
  if(issues.length){errors.push({rowNumber:i+1,issues});continue;}
  const key=[code.toLowerCase(),description.toLowerCase(),unit.toLowerCase()].join('|');
  if(seen.has(key)){duplicates.push({rowNumber:i+1,duplicateOfRowNumber:seen.get(key)});continue;}seen.set(key,i+1);
  valid.push({code:code||null,description,unit,quantity,rate,rowNumber:i+1});
 }
 let imported=0;
 const add=db.prepare('INSERT INTO ai_boq_items(id,project_id,item_code,description,unit,quantity,rate,created_by) VALUES(?,?,?,?,?,?,?,?)');
 const tx=db.transaction(items=>{for(const x of items){add.run(uid('aiboq_'),req.params.projectId,x.code,x.description,x.unit,x.quantity,x.rate,req.user.id);imported++;}});
 tx(valid);
 audit(db,req,'boq_items_imported',null,{imported,errors:errors.length,duplicates:duplicates.length,filename:req.file.originalname});
 res.status(201).json({summary:{imported,validItems:valid.length,errorRows:errors.length,duplicateRows:duplicates.length,missingRates:valid.filter(x=>x.rate===null).length},errors,duplicates,warnings:[],sourceSheets:[],notice:'تم استيراد CSV إلى جدول المشروع. البنود والأسعار والكميات تتطلب مراجعة واعتماداً قبل الاستخدام التعاقدي.'});
}));

router.get('/projects/:projectId/boq',wrap(async(req,res)=>{
 access(req);
 const rows=getDB().prepare(`SELECT id,project_id,item_code,description,unit,quantity,rate,source_takeoff_item_id,created_by,updated_at,created_at FROM ai_boq_items WHERE project_id=? ORDER BY created_at,id`).all(req.params.projectId).map(itemView);
 const total=Number(rows.reduce((s,x)=>s+(x.rateMissing?0:x.line_total),0).toFixed(3));
 res.setHeader('Cache-Control','no-store');
 res.json({items:rows,summary:{itemCount:rows.length,total,missingRates:rows.filter(x=>x.rateMissing).length}});
}));
router.post('/projects/:projectId/boq',wrap(async(req,res)=>{
 access(req,true);
 const description=clean(req.body?.description,1000),unit=clean(req.body?.unit,24);
 if(description.length<3||!unit)throw E.validation('وصف البند ووحدته مطلوبان.');
 const quantity=number(req.body?.quantity,'الكمية'),rate=number(req.body?.rate,'سعر الوحدة');
 const code=clean(req.body?.itemCode,80)||null,sourceId=clean(req.body?.sourceTakeoffItemId,100)||null;
 const db=getDB(),id=uid('aiboq_');
 if(sourceId){
  const src=db.prepare(`SELECT i.id,i.quantity,i.unit,i.entity_type,i.layer_name,r.project_id,r.status FROM ai_takeoff_items i JOIN ai_takeoff_runs r ON r.id=i.run_id WHERE i.id=? AND r.project_id=?`).get(sourceId,req.params.projectId);
  if(!src)throw E.notFound('عنصر الحصر المصدر غير موجود في هذا المشروع.');
  if(src.status!=='approved')throw E.conflict('لا يمكن ربط بند BOQ بنتيجة حصر قبل اعتمادها من المراجع.');
  if(Math.abs(Number(src.quantity)-quantity)>Math.max(1e-9,Math.abs(Number(src.quantity))*1e-9)||src.unit!==unit)throw E.validation('كمية ووحدة بند BOQ المرتبط يجب أن تطابقا نتيجة الحصر المعتمدة.');
 }
 db.prepare(`INSERT INTO ai_boq_items(id,project_id,item_code,description,unit,quantity,rate,source_takeoff_item_id,created_by) VALUES(?,?,?,?,?,?,?,?,?)`).run(id,req.params.projectId,code,description,unit,quantity,rate,sourceId,req.user.id);
 audit(db,req,'boq_item_created',id,{quantity,rate,sourceId});
 const row=db.prepare('SELECT * FROM ai_boq_items WHERE id=?').get(id);
 res.status(201).json({item:itemView(row)});
}));
router.patch('/projects/:projectId/boq/:itemId',wrap(async(req,res)=>{
 access(req,true);
 const db=getDB(),old=db.prepare('SELECT * FROM ai_boq_items WHERE id=? AND project_id=?').get(req.params.itemId,req.params.projectId);
 if(!old)throw E.notFound('بند BOQ غير موجود.');
 const description=req.body?.description===undefined?old.description:clean(req.body.description,1000);
 const unit=req.body?.unit===undefined?old.unit:clean(req.body.unit,24);
 if(description.length<3||!unit)throw E.validation('وصف البند ووحدته مطلوبان.');
 const quantity=req.body?.quantity===undefined?old.quantity:number(req.body.quantity,'الكمية');
 const rate=req.body?.rate===undefined?old.rate:number(req.body.rate,'سعر الوحدة');
 if(old.source_takeoff_item_id){
  const src=db.prepare(`SELECT i.quantity,i.unit,r.status FROM ai_takeoff_items i JOIN ai_takeoff_runs r ON r.id=i.run_id WHERE i.id=? AND r.project_id=?`).get(old.source_takeoff_item_id,req.params.projectId);
  if(!src||src.status!=='approved')throw E.conflict('مصدر الحصر المرتبط غير متاح أو لم يعد معتمداً.');
  if(Math.abs(quantity-Number(src.quantity))>Math.max(1e-9,Math.abs(Number(src.quantity))*1e-9)||unit!==src.unit)throw E.validation('لا يمكن تغيير كمية أو وحدة بند مرتبط بحصر معتمد؛ أنشئ بنداً مستقلاً للتعديل.');
 }
 const code=req.body?.itemCode===undefined?old.item_code:(clean(req.body.itemCode,80)||null);
 db.prepare('UPDATE ai_boq_items SET item_code=?,description=?,unit=?,quantity=?,rate=?,updated_at=unixepoch() WHERE id=? AND project_id=?').run(code,description,unit,quantity,rate,old.id,req.params.projectId);
 audit(db,req,'boq_item_updated',old.id,{quantity,rate});
 res.json({item:itemView(db.prepare('SELECT * FROM ai_boq_items WHERE id=?').get(old.id))});
}));
router.delete('/projects/:projectId/boq/:itemId',wrap(async(req,res)=>{
 access(req,true);
 const db=getDB(),old=db.prepare('SELECT id FROM ai_boq_items WHERE id=? AND project_id=?').get(req.params.itemId,req.params.projectId);
 if(!old)throw E.notFound('بند BOQ غير موجود.');
 db.prepare('DELETE FROM ai_boq_items WHERE id=? AND project_id=?').run(old.id,req.params.projectId);
 audit(db,req,'boq_item_deleted',old.id,{});
 res.json({ok:true,id:old.id});
}));
module.exports=router;
