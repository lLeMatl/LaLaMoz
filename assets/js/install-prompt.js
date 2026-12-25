/* Optional browser-managed installation; never bypasses browser consent. */
(function () {
  'use strict';
  const elapsedKey='aop.install.elapsed.v1', shownKey='aop.install.shown.v1';
  const read=k=>{try{return sessionStorage.getItem(k);}catch{return null;}};
  const save=(k,v)=>{try{sessionStorage.setItem(k,String(v));}catch{/* private browsing */}};
  const standalone=()=>window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
  let elapsed=Math.max(0,Math.min(180000,Number(read(elapsedKey))||0));
  let shown=read(shownKey)==='1',installed=standalone(),pending=null,dialog=null,trigger=null,busy=false;
  let last=document.hidden?null:performance.now();
  function close(){if(dialog?.open)dialog.close();}
  function update(){
    if(!dialog)return;
    dialog.querySelector('[data-install]').textContent=pending?'نصب برنامه':'روش نصب';
    dialog.querySelector('[data-message]').textContent=pending?
      '- را مثل یک برنامه باز کن؛ بدون جست‌وجوی دوباره در مرورگر. برای ادامه، نصب را در پنجرهٔ مرورگر تأیید کن.':
      'اگر مرورگرت پشتیبانی کند، می‌توانی - را به صفحهٔ اصلی یا برنامه‌های دستگاه اضافه کنی.';
  }
  function show(){
    if(shown||installed||document.hidden||!document.body||document.querySelector('#aop-boot,.aop-site-tour,dialog[open],[aria-modal="true"]'))return;
    // Native modal provides top-layer placement, focus containment and inert background.
    if(typeof HTMLDialogElement==='undefined')return;
    shown=true;save(shownKey,1);trigger=document.activeElement;
    dialog=document.createElement('dialog');dialog.className='aop-install-dialog';dialog.dir='rtl';
    dialog.setAttribute('aria-labelledby','aop-install-title');dialog.setAttribute('aria-describedby','aop-install-message');
    dialog.innerHTML='<div class="aop-install-head"><span lang="en">Install -</span><button type="button" data-close aria-label="بستن پیشنهاد نصب">بستن</button></div><h2 id="aop-install-title">- همیشه دم دستت باشد</h2><p id="aop-install-message" data-message></p><p data-help hidden></p><div class="aop-install-actions"><button type="button" data-install>نصب برنامه</button><button type="button" data-later>فعلاً نه</button></div><p class="aop-install-note">نصب، جای پشتیبان‌گیری از اطلاعاتت را نمی‌گیرد.</p>';
    dialog.querySelector('[data-close]').onclick=close;dialog.querySelector('[data-later]').onclick=close;
    dialog.querySelector('[data-install]').onclick=async()=>{
      if(busy)return;
      const event=pending;
      if(!event){
        const help=dialog.querySelector('[data-help]');help.hidden=false;
        const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
        help.textContent=ios?'در Safari یا Chrome از منوی اشتراک‌گذاری، Add to Home Screen را انتخاب کن؛ اگر Open as Web App نمایش داده شد آن را روشن کن و Add را بزن. در نسخه‌های قدیمی iOS از Safari استفاده کن.':
          'منوی مرورگر را باز کن و Install app یا Install and create shortcut را انتخاب کن. اگر گزینهٔ نصب نیست، Add to Home screen یا Create shortcut را بررسی کن؛ در مرورگر داخلی، ابتدا سایت را در Chrome یا Safari باز کن.';
        return;
      }
      busy=true;pending=null;
      const button=dialog.querySelector('[data-install]');button.disabled=true;
      try{
        // Must remain in the actual click handler to preserve user activation.
        await event.prompt();
        const choice=await event.userChoice;
        if(choice?.outcome==='accepted')close();else update();
      }catch{
        if(!dialog)return;
        update();const help=dialog.querySelector('[data-help]');help.hidden=false;help.textContent='پنجرهٔ نصب باز نشد؛ از منوی مرورگر گزینهٔ نصب یا افزودن به صفحهٔ اصلی را انتخاب کن.';
      }finally{busy=false;button.disabled=false;}
    };
    dialog.addEventListener('close',()=>{dialog.remove();dialog=null;if(trigger?.isConnected)trigger.focus({preventScroll:true});else document.querySelector('#aop-main')?.focus({preventScroll:true});});
    document.body.append(dialog);update();dialog.showModal();dialog.querySelector('[data-close]').focus({preventScroll:true});
  }
  window.addEventListener('beforeinstallprompt',event=>{
    if(installed)return;
    event.preventDefault();pending=event;update();
  });
  window.addEventListener('appinstalled',()=>{installed=true;pending=null;shown=true;save(shownKey,1);close();});
  function tick(){
    if(shown||installed)return;
    const now=performance.now();
    if(last!==null)elapsed=Math.min(180000,elapsed+Math.max(0,now-last));
    last=document.hidden?null:now;save(elapsedKey,elapsed);
    if(standalone()){installed=true;close();}
    if(elapsed>=180000)show();
  }
  document.addEventListener('visibilitychange',tick);
  window.addEventListener('pagehide',tick);
  setInterval(tick,1000);
})();
