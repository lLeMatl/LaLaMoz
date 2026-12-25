/* Early onboarding guidance; browser changes require an actual user gesture. */
(function(){
  'use strict';
  const ua=navigator.userAgent;
  const ios=/iPhone|iPad|iPod/.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  const android=/Android/.test(ua);
  const embedded=/; wv\)|\bwv\b|FBAN|FBAV|Instagram|Telegram|Line\/|MicroMessenger/.test(ua);
  const chrome=/Chrome\//.test(ua)&&!/EdgA|OPR|SamsungBrowser/.test(ua)&&!embedded;
  const safari=/Safari\//.test(ua)&&!/CriOS|FxiOS|EdgiOS/.test(ua)&&!embedded;
  const iosChrome=/CriOS/.test(ua)&&!embedded;
  if((!ios&&!android)||(android&&chrome)||(ios&&(safari||iosChrome))||window.matchMedia('(display-mode: standalone)').matches||navigator.standalone)return;
  try{if(sessionStorage.getItem('aop.browser-guidance.dismissed')==='1')return;}catch{}
  const url=new URL(location.href);url.search='';
  const box=document.createElement('aside');box.className='aop-browser-guidance';box.dir='rtl';box.setAttribute('aria-label','راهنمای مرورگر مناسب');
  const details=document.createElement('details'),summary=document.createElement('summary');
  summary.textContent='برای نصب و استفادهٔ بهتر، در '+(ios?'Safari یا Chrome':'Chrome')+' باز کن';
  const text=document.createElement('p');text.textContent=ios?'از منوی اشتراک‌گذاری، Open in Safari را انتخاب کن؛ یا پیوند را کپی و در Safari یا Chrome باز کن. انتقال خودکار در همهٔ مرورگرها ممکن نیست.':
    'دکمهٔ زیر با اجازهٔ دستگاه Chrome را باز می‌کند. اگر باز نشد، پیوند را کپی و در Chrome بچسبان. ادامه در همین مرورگر هم ممکن است.';
  details.append(summary,text);
  if(android){
    const link=document.createElement('a');link.textContent='بازکردن در Chrome';
    // Fragment belongs to the Intent grammar, not the target URL. Route remains
    // available through copy; a clean pathname avoids injecting Intent fields.
    const target=new URL(url);target.hash='';
    link.href='intent://'+target.host+target.pathname+'#Intent;scheme='+target.protocol.slice(0,-1)+';package=com.android.chrome;S.browser_fallback_url='+encodeURIComponent(target.href)+';end';
    details.append(link);
  }
  const copy=document.createElement('button');copy.type='button';copy.textContent='کپی پیوند';
  const status=document.createElement('p');status.setAttribute('role','status');
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(url.href);status.textContent='پیوند کپی شد؛ آن را در مرورگر باز کن.';}
    catch{field.hidden=false;field.focus();field.select();status.textContent='پیوند را انتخاب و کپی کن.';}
  };
  const field=document.createElement('input');field.type='url';field.readOnly=true;field.value=url.href;field.hidden=true;field.setAttribute('aria-label','پیوند سایت برای کپی');
  const dismiss=document.createElement('button');dismiss.type='button';dismiss.textContent='ادامه در همین مرورگر';dismiss.onclick=()=>{box.remove();try{sessionStorage.setItem('aop.browser-guidance.dismissed','1');}catch{}};
  details.append(copy,dismiss,status,field);box.append(details);document.body.append(box);
})();
