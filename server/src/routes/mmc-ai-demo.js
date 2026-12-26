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
router.post('/start',A.requireAuth,(req,res,next)=>{try{return response(res,startTrial(req.user,req));}catch(e){next(e);}});
router.get('/status',A.requireAuth,(req,res,next)=>{try{if(req.user.role==='admin'||A.hasActivePaidSubscription(req.user.id,'contractor')){res.setHeader('Cache-Control','no-store');return res.json({active:true,paid:true});}return response(res,checkTrial(req.user,req));}catch(e){next(e);}});
module.exports=router;
