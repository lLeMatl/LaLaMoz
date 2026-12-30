/* Web and installed-app updates share the same release check. No data/cache purge.
   v10 — «دقیق‌تر، بی‌صدا، بی‌وقفه»:
   • تشخیص سریع‌تر: هر ۳۰ ثانیه در برگهٔ دیده‌شده، هر ۲ دقیقه در پس‌زمینه، به‌علاوهٔ
     بازگشت به برنامه، اتصال اینترنت، بازگشت از bfcache و بازگشت به برگه.
   • انتشار تازه فقط «اعلام» می‌شود؛ هیچ reload اجباری وسط کار و هیچ پرشی رخ نمی‌دهد.
     صفحهٔ باز در دو لحظهٔ بی‌خطر تازه می‌شود: (۱) امن‌ترین لحظهٔ بیکاری و
     (۲) همان لحظه که کاربر برگه را پنهان می‌کند (تازه‌سازیِ نامرئی) یا مسیر داخلی
     را عوض می‌کند. هر دو کاملاً خودکار و بی‌صدا هستند.
   • اگر همان نسخه چند بار برنگشت (CDN کهنه)، به‌جای تعلیق همیشگی، صفحه همان نسخه را
     می‌پذیرد و تا انتشار بعدی ساکت می‌ماند: نه loop، نه پیام.
   • هیچ اعلان، بنر، دکمه یا امکان ردکردن نسخه‌ای ساخته نمی‌شود؛ همیشه خودکار. */
(function(){
  'use strict';
  var meta=document.querySelector('meta[name="aop-release"]');
  var current=meta&&meta.content;
  if(!/^[a-f0-9]{40}$/.test(current||''))return; // Unstamped local development.
  var endpoint=new URL('./assets/data/release.json',document.baseURI);
  var CHECK_MS=30000;                       // دقیق: حداکثر ~۳۰ ثانیه تا تشخیص.
  var HIDDEN_CHECK_MS=120000;               // برگهٔ پنهان: سبک‌تر، ولی تازه‌تر از قبل.
  var IDLE_CHECK_MS=300000;                 // یادآوریِ دوره‌ای برای صفحهٔ کاملاً بیکار.
  var FAILURE_SLOW_MS=900000;               // پس از خطاهای پیاپی، فشار روی شبکه کم می‌شود.
  var SAFE_IDLE_MS=2000;                    // «کار نمی‌کند» = بیش از ۲ ثانیه بدون ورودی/تمرکز تازه؛
                                          // کوتاه است تا پس از هر تعامل، تازه‌سازی سریع و بی‌صدا باشد.
  var retryAt=0, failures=0, publicRecord=null, recordTrusted=false, nextCheck=0;
  var recordKey="aop.release.check.v1:"+endpoint.pathname;
  var sharedKey='aop.release.shared.v1';    // یک پاسخ برای همهٔ «الان نسخه چنده؟»ها
  var pending='',checking=false,navigating=false,dead='';
  var lastInput=0,lastActivity=0,dirty=new Set();
  // Text-like editors only: a <select>, checkbox or range keeps a value forever,
  // so tracking it would defer the update for the rest of the session.
  var TEXT_EDITOR='input:not([type]),input[type=text],input[type=search],input[type=email],input[type=url],input[type=tel],input[type=password],input[type=number],input[type=date],input[type=time],input[type=datetime-local],input[type=month],input[type=week],textarea,[contenteditable=true]';
  function editable(el){return !!(el&&el.matches&&el.matches('input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=true]'));}
  function textEditor(el){return !!(el&&el.matches&&el.matches(TEXT_EDITOR));}
  function painted(el){
    if(!el||el.isConnected===false)return false;
    try{if(el.closest&&el.closest('[hidden],[inert]'))return false;}catch(_){}
    return typeof el.getClientRects!=='function'||el.getClientRects().length>0;
  }
  // Re-validate every tracked draft instead of trusting the moment it was typed.
  // React clears the composer (and every other controlled field) by assigning .value,
  // which fires no event — the old set-only tracker kept that element in `dirty` for
  // the rest of the session, so the update could never land.
  function unsaved(){
    dirty.forEach(function(el){
      if(!textEditor(el)||el.isConnected===false||!(el.value||el.textContent))dirty.delete(el);
    });
    return dirty.size>0;
  }
  function chatBusy(){
    // A reply being typed out, or a message still waiting for its answer, is an
    // operation in progress. Having the chat page open is not.
    var msgs=document.querySelector('.aop-msgs');
    if(!msgs)return false;
    if(msgs.querySelector('.anim-blink'))return true;
    var last=msgs.lastElementChild;
    return !!(last&&last.classList&&last.classList.contains('aop-msg-user'));
  }
  function audioBusy(){
    // A sentence being spoken must never be cut off by a refresh.
    try{
      var tts=window.AOP&&window.AOP.tts;
      var st=tts&&typeof tts.getStatus==='function'?tts.getStatus():null;
      if(st&&(st.speaking||st.queued))return true;
    }catch(_){}
    try{if(window.speechSynthesis&&window.speechSynthesis.speaking)return true;}catch(_){}
    return false;
  }
  function dialogOpen(){
    var list=document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    for(var i=0;i<list.length;i++)if(painted(list[i]))return true;
    return false;
  }
  /* Nothing the user could lose or is waiting for is in flight. */
  function safe(){
    if(unsaved())return false;
    if(Date.now()-lastInput<2000)return false;
    // A focused editor inside a closed dialog keeps document.activeElement without
    // being something the user is working in.
    if(editable(document.activeElement)&&painted(document.activeElement))return false;
    // Focus is checked for *any* field, including the chat composer and the many
    // .aop-magic-input editors that persist immediately (they are excluded from the
    // draft set, but the user is still working in them).
    if(editable(document.activeElement)&&painted(document.activeElement))return false;
    var state=window.AOPControlState||{};
    if(state.voice||state.dictationTarget)return false;
    if(chatBusy())return false;
    if(audioBusy())return false;
    if(document.querySelector('[aria-busy="true"],.aop-meal-form.is-busy'))return false;
    var fill=document.querySelector('.aop-fs-request');
    if(fill&&/در حال پر کردن/.test(fill.textContent||''))return false;
    if(dialogOpen())return false;
    return true;
  }
  /* «بیکار» = امن، و هیچ ورودی تازه‌ای در چند ثانیهٔ گذشته هم نبوده (فقط خواندن/اسکرول).
     تا کاربر واقعاً کار نمی‌کند refresh انجام نمی‌شود؛ ولی لحظه که دست از کار بکشد،
     بدون پرسش و بدون اعلان تازه می‌شود. */
  function idle(){
    if(!safe())return false;
    // Any real interaction (typing, tapping, scrolling, playing) counts as «working»:
    // the refresh waits for the first quiet moment instead of interrupting it.
    return Date.now()-Math.max(lastInput,lastActivity)>=SAFE_IDLE_MS;
  }
  // حلقهٔ محافظ: ناوبری‌های ناموفق ابتدا با فاصلهٔ ۴۵ ثانیه و سپس هر ۵ دقیقه
  // خودکار تکرار می‌شوند؛ به دخالت کاربر نیاز ندارند و امکان ردکردن نسخه نیست.
  var ATTEMPT_COOLDOWN=45000, ATTEMPT_MAX=3, AUTO_RETRY_MS=300000;
  function readAttempt(){
    var raw=null;
    try{raw=sessionStorage.getItem('aop.update.attempt');}catch(_){return null;}
    if(!raw)return null;
    try{
      var o=JSON.parse(raw);
      if(o&&typeof o.v==='string')return{v:o.v,at:Number(o.at)||0,n:Number(o.n)||0};
    }catch(_){}
    // قالب قدیمی (رشتهٔ خام نسخه): «همین حالا تلاش شده» فرض می‌شود تا سد حلقه پابرجا بماند
    return{v:raw,at:Date.now(),n:1};
  }
  function writeAttempt(v,n){
    try{sessionStorage.setItem('aop.update.attempt',JSON.stringify({v:v,at:Date.now(),n:n}));return true;}catch(_){return false;}
  }
  function navigate(url){
    try{location.replace(url.href);}catch(_){return false;} // Cache-bust HTML; its versioned assets follow.
    return true;
  }
  function apply(force){
    if(!pending||navigating)return;
    // force = the document just left the visible state; the refresh happens off-screen,
    // so the user never sees a jump. Otherwise the safest idle moment is used.
    if(!force&&document.hidden)return;
    if(!idle())return;
    var st=readAttempt();
    if(st&&st.v===pending){
      var age=Date.now()-(st.at||0);
      if(st.n>ATTEMPT_MAX){
        // نسخه‌ای که پس از چند تلاش برنگشت (CDN کهنه): صفحه همان را می‌پذیرد و
        // تا انتشار بعدی ساکت می‌ماند؛ تعلیق نامحدود و reload پی‌درپی، هیچ‌کدام.
        if(age>=AUTO_RETRY_MS)giveUp();
        return;
      }
      if(st.n>=ATTEMPT_MAX&&age<AUTO_RETRY_MS)return;
      // مهلت تلاش فقط دربارهٔ تلاش‌های تازه در همین نشست است؛ نسخه‌ای که یک‌بار در
      // نشستِ قبل رها شده، در نشست بعد بدون معطلی پذیرفته می‌شود (بدون reload پی‌درپی).
      if(st.n<ATTEMPT_MAX&&age<ATTEMPT_COOLDOWN)return;
    }
    if(!writeAttempt(pending,(st&&st.v===pending?st.n:0)+1)){
      // Storage blocked: avoid a same-release redirect loop while still updating silently.
      if(new URL(location.href).searchParams.get('_aop_release')===pending)return;
    }
    navigating=true;
    var url=new URL(location.href);url.searchParams.set('_aop_release',pending);
    if(!navigate(url))navigating=false;
    setTimeout(function(){navigating=false;},8000); // ناوبری ناموفق قفل نکند.
  }
  /* نسخه‌ای که CDN آن را سرو نمی‌کند کنار گذاشته می‌شود: بدون reload پی‌درپی و بدون
     تعلیق همیشگی؛ به‌محض انتشار نسخهٔ بعدی، همه‌چیز از نو و خودکار بررسی می‌شود. */
  function giveUp(){
    dead=pending;pending='';
    try{sessionStorage.setItem('aop.update.attempt',JSON.stringify({v:dead,at:Date.now(),n:ATTEMPT_MAX+1}));}catch(_){}
  }
  /* اتاقکِ تأیید: پیش از refresh، یک بار دیگر در پایانِ نوبت جاری (پس از اعمال ورودی،
     رندر و ذخیرهٔ خودکار) همه‌چیز بررسی می‌شود — همان «دقیق‌تر و بی‌خطر». */
  function confirm(){
    if(!pending||navigating||document.hidden)return;
    if(!safe())return;
    var st=readAttempt();
    if(st&&st.v===pending&&st.n>=ATTEMPT_MAX&&Date.now()-(st.at||0)<AUTO_RETRY_MS)return;
    apply();
  }
  function readRecord(){
    try{
      var saved=JSON.parse(localStorage.getItem(recordKey)||'null');
      if(saved&&Number.isFinite(saved.at)&&saved.at<=Date.now()&&/^[a-f0-9]{40}$/.test(saved.version||'')&&(!publicRecord||saved.at>publicRecord.at))publicRecord=saved;
    }catch(_){} // Storage blocked/full: per-document coalescing still works.
    return publicRecord;
  }
  function accept(version){
    if(version!==current){
      if(version===dead)return; // رها شده؛ تا انتشار بعدی ساکت می‌مانیم.
      pending=version;
      // A brand-new release invalidates an earlier "gave up" decision for the old one.
      var st=readAttempt();
      if(st&&st.v!==version){try{sessionStorage.removeItem('aop.update.attempt');}catch(_){}}
      return;
    }
    pending='';
    // The navigation landed: release the loop guard so a failed refresh can retry.
    // (قالب جدید JSON است و با رشتهٔ نسخه قابل‌مقایسه نیست → هر دو قالب پاک می‌شوند)
    try{sessionStorage.removeItem('aop.update.attempt');}catch(_){}
  }
  function reuse(){
    var record=readRecord(),age=record?Date.now()-record.at:-1;
    /* A record shared by another tab is useful only after this document has
       fetched an authoritative answer, or when it describes this document's
       own meta version. Release hashes have no chronological order: a stored
       record from an older document can otherwise send a fresh page backwards
       to an old release before the endpoint is asked. */
    if(record&&age>=0&&age<CHECK_MS&&(recordTrusted||record.version===current)){
      accept(record.version);return true;
    }
    return false;
  }
  async function refresh(){
    // Recheck after acquiring a cross-tab lock: another tab may have just fetched.
    if(reuse()||Date.now()<retryAt)return;
    var controller=typeof AbortController!=='undefined'?new AbortController():null;
    var timer=controller?setTimeout(function(){controller.abort();},8000):0;
    try{
      // Stable URL enables ETag/Last-Modified revalidation instead of new CDN keys.
      var res=await fetch(endpoint.href,{cache:'no-cache',credentials:'same-origin',signal:controller?controller.signal:undefined});
      if(!res.ok)throw new Error('release');
      var data=await res.json();
      if(!/^[a-f0-9]{40}$/.test(data.version||''))throw new Error('release');
      publicRecord={at:Date.now(),version:data.version};
      recordTrusted=true;
      try{localStorage.setItem(recordKey,JSON.stringify(publicRecord));}catch(_){}
      // One fresh answer, already paid for, for anything else that asks "which build?".
      try{localStorage.setItem(sharedKey,JSON.stringify(publicRecord));}catch(_){}
      failures=0;retryAt=0;accept(data.version);
    }catch(_){
      failures=Math.min(failures+1,4);
      // Two failures in a row mean the endpoint (not the user) is quiet: back off to
      // 15 minutes instead of hammering. Recovery is still automatic on reconnect.
      var base=failures>=2?FAILURE_SLOW_MS:CHECK_MS;
      retryAt=Date.now()+Math.min(base*Math.pow(2,Math.max(0,failures-1)),FAILURE_SLOW_MS);
    }finally{clearTimeout(timer);}
  }
  async function check(){
    if(checking||navigating||document.hidden||navigator.onLine===false)return;
    checking=true;
    try{
      if(!reuse()){
        // Only public release metadata is shared; never profile/AI data or keys.
        if(navigator.locks&&navigator.locks.request){
          try{await navigator.locks.request(recordKey,{ifAvailable:true},async function(lock){if(lock)await refresh();});}
          catch(_){await refresh();} // A denied lock API must not disable update checks.
        }else await refresh();
      }
    }catch(_){} // Release checks must never interrupt the app.
    finally{checking=false;}
    // اگر تب *همین حالا* که این fetch باز بود مخفی شد، همان درخواست باید
    // تازه‌سازیِ بی‌صدا را انجام دهد: apply()ِ بدون force در صفحهٔ مخفی عمداً
    // برمی‌گردد، پس pending در این نشست می‌ماند و پرش به دیدِ کاربر منتقل می‌شود
    // (بازتولیدِ قطعی: scripts/test_hidden_update_race.mjs).
    apply(document.hidden);
    // Keep the freshness bound even if focus checks shift phase.
    clearTimeout(nextCheck);
    if(!navigating&&!document.hidden){
      var record=readRecord();
      var due=Math.max(retryAt,record?record.at+CHECK_MS:Date.now()+CHECK_MS);
      nextCheck=setTimeout(check,Math.max(1000,due-Date.now()));
    }
  }
  async function backgroundCheck(){
    // The same freshness, while hidden: one cheap GET, no timers left running.
    if(checking||navigating||navigator.onLine===false)return;
    var record=readRecord();
    if(record&&Date.now()-record.at<HIDDEN_CHECK_MS)return;
    checking=true;
    try{await refresh();}catch(_){}
    finally{checking=false;}
    // پاسخِ تازه را همان‌جا مصرف می‌کنیم: در حالت مخفی هیچ تایمرِ apply‌ی وجود
    // ندارد (setInterval(apply,4000) خودش force ندارد و hidden را رد می‌کند).
    apply(document.hidden);
  }
  // «مشغول» فقط تایپ نیست: لمس، اسکرول و کلید هم یعنی کاربر همین حالا کار می‌کند.
  ['pointerdown','keydown','wheel','scroll','touchstart'].forEach(function(name){
    document.addEventListener(name,function(){lastActivity=Date.now();},{passive:true,capture:true});
  });
  document.addEventListener('input',function(ev){
    lastInput=Date.now();lastActivity=lastInput;var el=ev.target;
    // These editors persist immediately in the existing region store.
    if(textEditor(el)&&!el.matches('.aop-magic-input,.aop-fs-lane-name,.aop-fs-size-controls input')){if(el.value||el.textContent)dirty.add(el);else dirty.delete(el);}
  },true);
  document.addEventListener('submit',function(){
    // A submit alone is not proof of save: retain fields until their form disappears
    // or the user explicitly clears/resets them.
    lastInput=Date.now();
  },true);
  document.addEventListener('change',function(ev){if(editable(ev.target)&&!ev.target.value)dirty.delete(ev.target);},true);
  document.addEventListener('reset',function(ev){dirty.forEach(function(el){if(ev.target.contains(el))dirty.delete(el);});},true);
  document.addEventListener('focusout',function(){setTimeout(apply,2200);});
  // پس از هر تعامل، وقتی صفحه آرام شد یک بررسی نهایی (بدون اعلان) انجام می‌شود.
  ['click','keyup','pointerup','touchend','submit','change'].forEach(function(name){
    document.addEventListener(name,function(){setTimeout(confirm,2500);},true);
  });
  // Leaving the page: refresh off-screen (invisible), otherwise just re-check.
  document.addEventListener('visibilitychange',function(){
    if(document.hidden){apply(true);backgroundCheck();}else check();
  });
  // Back/forward cache restore keeps the document in memory; meta is old, so ask again.
  window.addEventListener('pageshow',function(ev){if(ev&&ev.persisted){retryAt=0;failures=0;check();}});
  window.addEventListener('storage',function(ev){if(ev.key===recordKey)check();});
  window.addEventListener('online',function(){retryAt=0;failures=0;check();});
  window.addEventListener('focus',check);
  window.addEventListener('aop:voice-control',function(){setTimeout(apply,2200);});
  // An in-app route change replaces the view anyway: the safest instant to refresh.
  window.addEventListener('hashchange',function(){setTimeout(function(){apply();},600);});
  setInterval(check,CHECK_MS);
  setInterval(apply,4000);
  setInterval(backgroundCheck,HIDDEN_CHECK_MS);
  setInterval(function(){if(!document.hidden&&!navigating)check();},IDLE_CHECK_MS);
  // Other features can ask for the latest answer without a second request.
  window.AOPRelease={
    get version(){return current;},
    get pending(){return pending;},
    check:function(){retryAt=0;return check();},
    latest:function(){
      try{
        var shared=JSON.parse(localStorage.getItem(sharedKey)||'null');
        if(shared&&/^[a-f0-9]{40}$/.test(shared.version||'')&&Number.isFinite(shared.at)&&shared.at<=Date.now())return shared;
      }catch(_){}
      return null;
    }
  };
  check();
})();
