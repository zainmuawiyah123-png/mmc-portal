/* يملأ بيانات الدفع من الخادم (متغيرات البيئة PAYMENT_*). لا توجد قيم مكتوبة داخل الصفحات. */
(function(){
  var ar=(document.documentElement.lang||'').indexOf('ar')===0;
  var missing=ar?'غير مضبوط بعد — تواصل مع الإدارة':'not configured yet — contact the administrator';
  function all(k){return [].slice.call(document.querySelectorAll('[data-pay="'+k+'"]'));}
  function fill(k,v){all(k).forEach(function(el){el.textContent=v||missing;});}
  var paymentInfo=null;
  var initialMethod=document.querySelector('#method');
  if(initialMethod){var initialPaypal=initialMethod.querySelector('option[value="paypal"]');if(initialPaypal)initialPaypal.disabled=true;}
  function paypalReadyForSelection(info){
    var pp=info&&info.paypal;
    if(!pp||!pp.webhookConfigured)return false;
    var audience=new URLSearchParams(location.search).get('audience')||'contractor';
    if(audience==='tenders')return !!(pp.plans&&pp.plans.tenders10);
    if(audience==='consultant')return !!(pp.plans&&pp.plans.consultant20);
    var key=document.querySelector('#plan')&&document.querySelector('#plan').value;
    var planKey={starter:'starter',pro:'pro',ent:'enterprise'}[key];
    return !!(planKey&&pp.contractorPlans&&pp.contractorPlans[planKey]);
  }
  function syncAvailableMethods(payment,paypalReady){
    var select=document.querySelector('#method');
    if(!select)return;
    var cliq=select.querySelector('option[value="cliq"]');
    var bank=select.querySelector('option[value="bank_transfer"]');
    var paypal=select.querySelector('option[value="paypal"]');
    if(cliq)cliq.disabled=!(payment&&payment.cliqAlias);
    /* التحويل البنكي ليس طريقة دفع جديدة في الواجهة؛ تبقى بياناته القديمة محفوظة. */
    if(bank)bank.disabled=true;
    if(paypal)paypal.disabled=!paypalReady;
    if(select.selectedOptions.length && select.selectedOptions[0].disabled){
      var first=[].slice.call(select.options).find(function(option){return !option.disabled;});
      if(first)select.value=first.value;
    }
    var form=select.form;
    var submit=form&&form.querySelector('button[type="submit"]');
    if(submit)submit.disabled=![].slice.call(select.options).some(function(option){return !option.disabled;});
    select.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function refreshPaymentMethods(){
    syncAvailableMethods(paymentInfo&&paymentInfo.payment,paypalReadyForSelection(paymentInfo));
  }
  fetch('/api/payment-info',{credentials:'same-origin'}).then(function(r){return r.ok?r.json():null}).then(function(d){
    paymentInfo=d;
    var p=d&&d.payment;
    if(!p){
      ['bank','iban','cliq','paypal'].forEach(function(k){fill(k,'');});
      [].forEach.call(document.querySelectorAll('[data-pay-method="cliq"],[data-pay-method="bank_transfer"],[data-pay-method="paypal"]'),function(el){el.hidden=true;});
      syncAvailableMethods(null,paypalReadyForSelection(d));
      return;
    }
    fill('bank',p.bankName); fill('iban',p.iban); fill('cliq',p.cliqAlias); fill('paypal',p.paypalEmail);
    var extra=[]; if(p.swift) extra.push('SWIFT: '+p.swift); if(p.accountHolder) extra.push((ar?'المستفيد: ':'Beneficiary: ')+p.accountHolder); if(p.contactEmail) extra.push(p.contactEmail);
    all('extra').forEach(function(el){el.textContent=extra.length?' — '+extra.join(' — '):'';});
    /* لا نعرض ولا نسمح باختيار طريقة دفع لم تُضبط بياناتها في الخادم. */
    [].forEach.call(document.querySelectorAll('[data-pay-method="cliq"]'),function(el){el.hidden=!p.cliqAlias;});
    [].forEach.call(document.querySelectorAll('[data-pay-method="bank_transfer"]'),function(el){el.hidden=!p.iban;});
    /* PayPal checkout uses API credentials + plan + webhook; a display email is optional. */
    [].forEach.call(document.querySelectorAll('[data-pay-method="paypal"]'),function(el){el.hidden=!paypalReadyForSelection(d);});
    syncAvailableMethods(p,paypalReadyForSelection(d));
  }).catch(function(){
    ['bank','iban','cliq','paypal'].forEach(function(k){fill(k,'');});
    [].forEach.call(document.querySelectorAll('[data-pay-method="cliq"],[data-pay-method="bank_transfer"],[data-pay-method="paypal"]'),function(el){el.hidden=true;});
    paymentInfo=null;
    syncAvailableMethods(null,false);
  });
  var planSelect=document.querySelector('#plan');
  if(planSelect)planSelect.addEventListener('change',refreshPaymentMethods);
})();
