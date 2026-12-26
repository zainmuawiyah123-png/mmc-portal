'use strict';
const express=require('express');
const A=require('../lib/auth');
const {startTrial,checkTrial,trialSummary}=require('../lib/mmc-ai-demo');
const router=express.Router();
function response(res,result){
  if(!result.allowed) return res.status(result.reason==='email_unverified'?403:(result.reason==='not_started'?200:410)).json({
    active:false,reason:result.reason,
    message:result.reason==='email_unverified'?'أكد بريدك الإلكتروني أولاً لتفعيل حساب الديمو.':
      result.reason==='not_started'?'اضغط «ابدأ تجربة 7 أيام» لتفعيل حساب الديمو.':
      'انتهت التجربة أو سبق استخدام التجربة لهذا الحساب أو البريد الإلكتروني.'
  });
  res.setHeader('Cache-Control','no-store');
  return res.json({active:true,trial:trialSummary(result.trial),existing:!!result.existing});
}
router.post('/start',A.requireAuth,(req,res,next)=>{try{if(req.user.role==='admin'||require('../lib/auth').hasActivePaidSubscription(req.user.id,'mmc_ai'))return res.json({active:true,paid:true});if(req.user.access_purpose!=='mmc_ai_demo')return res.status(403).json({active:false,reason:'demo_registration_required',message:'أنشئ حساب ديمو من الزر أعلى صفحة MMC AI وأكد بريدك الإلكتروني.'});return response(res,startTrial(req.user,req));}catch(e){next(e);}});
router.get('/status',A.requireAuth,(req,res,next)=>{try{if(req.user.role==='admin'||require('../lib/auth').hasActivePaidSubscription(req.user.id,'mmc_ai')){res.setHeader('Cache-Control','no-store');return res.json({active:true,paid:true});}return response(res,checkTrial(req.user,req));}catch(e){next(e);}});
module.exports=router;
