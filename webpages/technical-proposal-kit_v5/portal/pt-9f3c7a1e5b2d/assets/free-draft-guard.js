(function () {
  'use strict';
  if (!window.API || typeof API.me !== 'function') return;

  API.me().then(function (data) {
    var user = data && data.user;
    var plan = data && data.plan && data.plan.plan;
    if (!user || user.role !== 'contractor' || !plan || plan.key !== 'free') return;

    var english = document.documentElement.lang === 'en';
    var note = document.createElement('div');
    note.className = 'free-draft-limit';
    note.style.cssText = 'margin-top:14px;padding:14px 16px;border:1px solid #fedf89;border-radius:10px;background:#fffaeb;color:#7a2e0e;line-height:1.7';
    var message = document.createElement('p');
    message.textContent = english
      ? 'Free access is limited to one tender draft with basic details only. File uploads, file viewing/downloads, requests and proposal-preparation tools require an active paid contractor subscription.'
      : 'تقتصر السماحية المجانية على مسودة عطاء واحدة ببيانات أساسية فقط. رفع الملفات وعرضها وتنزيلها والطلبات وأدوات تجهيز العرض تتطلب اشتراك مقاول مدفوعاً وفعّالاً.';
    var link = document.createElement('a');
    link.href = 'upgrade.html';
    link.style.cssText = 'display:inline-block;margin-top:5px;color:#175cd3;font-weight:700';
    link.textContent = english ? 'View paid plans' : 'عرض الاشتراكات المدفوعة';
    note.appendChild(message);
    note.appendChild(link);

    var hero = document.querySelector('.hero');
    if (hero) hero.appendChild(note);
    var tools = document.querySelector('.grid');
    if (tools) tools.hidden = true;
    var upload = document.getElementById('upload');
    if (upload) upload.hidden = true;
  }).catch(function () {});
})();
