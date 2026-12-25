import {vocabulary, visibleVocabulary} from './voice-vocabulary.js?v=3';
import {parseVoiceCommand, normalizeVoice} from './voice-commands.js?v=13';
import {candidates, currentScope, isAvailable, needsConfirmation, isTextControl, spokenLabel, discoverTargets} from './voice-targets.js?v=12';
import {canDictate, insertDictation} from './voice-dictation.js?v=2';
import {safeSpeechAlternative} from './voice-alternatives.js?v=9';
import {isDuplicateVoiceResult} from './voice-timing.js?v=3';
import './reply-lang.js?v=1';
import {createLocalVoiceRecognizer} from './voice-stt.js?v=5';

/* ضبط صدا با اجازهٔ صریح کاربر؛ STT فقط با Whisper خودمیزبان LaLaMoz انجام می‌شود. */
const root=document.createElement('div');root.id='aop-voice-control';root.dir='rtl';
root.innerHTML=`
  <div class="vc-consent-layer" hidden>
    <section class="vc-consent" role="dialog" aria-modal="true" aria-labelledby="vc-consent-title" aria-describedby="vc-consent-description">
      <div class="vc-consent-kicker">VOICE TUTORIAL · شروع یک‌باره</div>
      <h2 id="vc-consent-title">راهنمای شروع فرمان صوتی</h2>
      <p id="vc-consent-description">فرمان‌های کوتاه و روشن بگویید؛ مثلاً «برو به سلامت» یا «ثبت خوراک». برای پرسش‌های آزاد، سؤال‌تان را بگویید تا آرمان پاسخ بدهد؛ متن پاسخ اینجا می‌ماند و با صدای فارسی پخش می‌شود. فرمان‌های سایت در مرورگر بررسی می‌شوند و برای تفسیرشان درخواست AI نمی‌رود.</p>
      <p class="vc-consent-privacy">حریم خصوصی: فایل صوتی از اتصال امن هم‌مبدأ به سرور LaLaMoz می‌رود و فقط Whisper خودمیزبان آن را به متن تبدیل می‌کند؛ صدای خام به سرویس ثالث فرستاده یا در پایگاه داده ذخیره نمی‌شود. فقط اگر پرسش آزاد بپرسید، متن تشخیص‌داده‌شده برای پاسخ آرمان ارسال می‌شود. با توقف شنیدن، ضبط و ارسال قطعهٔ تازه متوقف می‌شود.</p>
      <div class="vc-consent-actions"><button type="button" class="vc-consent-accept">پذیرش، اجازه و شروع</button><button type="button" class="vc-consent-dismiss" aria-label="بستن">فعلاً نه</button></div>
    </section>
  </div>
  <div class="vc-target-layer" hidden>
    <section class="vc-target" role="dialog" aria-modal="true" aria-labelledby="vc-target-title" aria-describedby="vc-target-message">
      <h2 id="vc-target-title">انتخاب فرمان</h2><p id="vc-target-message"></p>
      <div class="vc-target-list"></div>
      <div class="vc-target-actions"><button type="button" class="vc-target-cancel" aria-label="بستن">انصراف</button></div>
    </section>
  </div>
  <div class="vc-tutorial-layer" hidden>
    <section class="vc-tutorial" role="dialog" aria-modal="true" aria-labelledby="vc-tutorial-title">
      <span class="vc-consent-kicker">VOICE GUIDE</span><h2 id="vc-tutorial-title">آموزش کنترل صوتی</h2>
      <p>نام دکمه یا پیوند قابل‌مشاهده را بگویید؛ مثلاً در بخش سلامت بگویید «ثبت خوراک». اگر چند گزینه هم‌نام باشند، انتخاب می‌کنید. برخی عملیات پیش از اجرا تأیید می‌خواهند.</p>
      <p>برای نوشتن، کادر را انتخاب و «شروع دیکته» بگویید؛ پایان آن «پایان دیکته» است. برای تمرین بی‌خطر «شروع آزمون» را بزنید و بگویید «آزمایش فرمان».</p>
      <p class="vc-tutorial-status" role="status" aria-live="polite">در این تمرین چیزی در سایت تغییر نمی‌کند.</p>
      <div class="vc-tutorial-actions"><button type="button" class="vc-tutorial-start">شروع آزمون</button><button type="button" class="vc-tutorial-finish" disabled>پایان آموزش</button><button type="button" class="vc-tutorial-skip" aria-label="بستن">رد کردن آموزش</button></div>
      <p>بعداً از تنظیمات صوتی می‌توانید آموزش را دوباره ببینید. برای توقف میکروفون بگویید «توقف شنیدن» یا به منو بروید.</p>
    </section>
  </div>
  <div class="vc-live" role="status" aria-live="polite"></div>
  <div class="vc-toast" hidden>
    <section class="vc-toast-card" role="region" aria-label="پاسخ گفتاری آرمان">
      <p class="vc-toast-text" role="status" aria-live="polite" aria-atomic="true"></p>
      <button type="button" class="vc-toast-close" aria-label="بستن پاسخ">بستن</button>
    </section>
  </div>
  <dialog class="vc-panel" role="dialog" aria-modal="true" aria-labelledby="vc-panel-title" aria-label="کنترل صوتی" hidden>
    <header class="vc-head"><div><span class="vc-kicker">VOICE CONTROL</span><h2 id="vc-panel-title">کنترل با فرمان صوتی</h2></div><button type="button" class="vc-close" aria-label="بستن پنل صوتی">✕</button></header>
    <p>با اجازهٔ تو میکروفون فعال می‌شود. صدا فقط از اتصال امن هم‌مبدأ به سرور LaLaMoz می‌رود و Whisper خودمیزبان آن را به متن تبدیل می‌کند؛ سرویس گفتار مرورگر یا سرویس ثالث استفاده نمی‌شود.</p>
    <div class="vc-status" role="status" aria-live="polite">میکروفون خاموش است.</div>
    <p class="vc-result">آخرین فرمان: <span>—</span></p>
    <form class="vc-manual" hidden>
      <label for="vc-manual-command">فرمان جایگزین</label>
      <p>فرمان را بنویسید؛ اگر صفحه‌کلید دستگاه دیکته دارد، می‌توانید از آن استفاده کنید. سایت در این حالت خودش صدا را تشخیص نمی‌دهد.</p>
      <input id="vc-manual-command" type="text" maxlength="140" autocomplete="off" placeholder="مثلاً برو به سلامت">
      <button type="submit">اجرای فرمان</button>
    </form>
    <button type="button" class="vc-tutorial-reopen">آموزش و آزمون فرمان صوتی</button>
    <div class="vc-actions"><button type="button" class="vc-start">فعال‌سازی میکروفون</button><button type="button" class="vc-stop" disabled>توقف شنیدن</button></div>
    <p class="vc-note">فرمان‌ها پس از شناسایی نهایی اجرا می‌شوند؛ ثبت ماموریت نیاز به بررسی و تأیید جداگانه دارد؛ نام دکمه یا پیوند صفحه را نیز می‌توانید بگویید؛ برای عملیات حساس تأیید لازم است. برای توقف بگویید «توقف شنیدن» یا از دکمه استفاده کنید.</p>
    <details><summary>فرمان‌های فارسی</summary><p><a href="./docs/voice-vocabulary.md" target="_blank" rel="noopener noreferrer">فرهنگ کامل بخش‌ها، دکمه‌ها و راهنمای توسعه</a> · <a href="./assets/data/voice-inventory.json" target="_blank" rel="noopener noreferrer">فهرست ماشینی</a></p><p>مثلاً «برو به سلامت سپس ثبت خوراک را بزن». عبارت‌های ترکیبی فقط یک بخش و یک دکمه را انتخاب می‌کنند؛ ثبت یا حذف تأیید جداگانه می‌خواهد.</p><ul><li>«برو به خانه»، «میخوام برم به صفحه سلامت»، «برو به تمرین»</li><li>«برو به اهداف»، «برو به نقشه ذهنی»، «برو به ماموریت‌ها»</li><li>«برو به بازیکن»، «برو به مهارت‌ها»، «برو به انبار»، «برو به آمار»، «برو به تنظیمات»، «برو به هوش مصنوعی»</li><li>«اسکرول پایین»، «اسکرول بالا»، «اسکرول چپ»، «اسکرول راست»</li><li>برای نوشتن، کادر را انتخاب و «شروع دیکته» بگویید؛ برای پایان «پایان دیکته» بگویید. در فهرست انتخاب‌شده بگویید «گزینه» و نام گزینه را بگویید. متن پیش از ثبت باید بازبینی شود.</li><li>«ابتدای صفحه»، «انتهای صفحه»، «توقف شنیدن»</li><li>«یک ماموریت جدید ثبت کن»؛ یا «ماموریت با عنوان مطالعه ثبت کن»</li><li>در پیش‌نویس: «عنوان مطالعه»، «توضیح نیم ساعت مطالعه»، «سختی آسان»، «مهلت فردا»، سپس «تأیید ثبت ماموریت» یا «انصراف از ماموریت»</li><li>«برو به سلامت و دیروز»، «برو به ماموریت‌ها و فیلتر در انتظار»</li><li>در سلامت: «امروز»، «دیروز»</li><li>در مأموریت‌ها: «فیلتر همه»، «ماموریت‌های در انتظار»، «ماموریت‌های تکمیل‌شده»، «ماموریت‌های ناموفق»، «ماموریت‌های سخت»</li><li>«راهنمای صوتی»، «بستن پنل صوتی»؛ یا میان‌بر توقف Ctrl + Shift + M</li></ul></details>
    <p class="vc-note">لب‌خوانی فارسی در این نسخه فعال نیست؛ تشخیص گفتار از میکروفون، لب‌خوانی نیست. برای لب‌خوانی واقعی به مدل فارسی و ارزیابی جداگانه نیاز است.</p>
  </dialog>`;
/* Native modal dialogs enter the browser top layer, independent of body transforms. */
document.body.append(root);
// Read-only discovery for agents and the guide; never exposes click/execute hooks.
window.AOPVoiceVocabulary=Object.freeze({
  catalog:vocabulary,
  current:()=>discoverTargets().map(item=>({...item}))
});
const liveGuide=document.createElement('details');
const liveSummary=document.createElement('summary');liveSummary.textContent='نام‌های قابل گفتن در صفحهٔ فعلی';
const liveList=document.createElement('ul');liveGuide.append(liveSummary,liveList);
root.querySelector('.vc-panel').append(liveGuide);
liveGuide.addEventListener('toggle',()=>{
  if(!liveGuide.open)return;
  liveList.replaceChildren();
  for(const label of visibleVocabulary(discoverTargets())){
    const li=document.createElement('li');li.textContent=label;liveList.append(li);
  }
  if(!liveList.children.length){const li=document.createElement('li');li.textContent='در این صفحه هدف قابل گفتن پیدا نشد.';liveList.append(li);}
});
const $=s=>root.querySelector(s),panel=$('.vc-panel'),status=$('.vc-status'),lastText=$('.vc-result span'),startButton=$('.vc-start'),stopButton=$('.vc-stop');
function openVoicePanel(){
  panel.hidden=false;
  if(typeof panel.showModal==='function'){
    if(!panel.open)panel.showModal();
  }else panel.setAttribute('open','');
  const close=$('.vc-close');
  if(close)try{close.focus({preventScroll:true});}catch(_){}
}
function closeVoicePanel(){
  if(typeof panel.close==='function'&&panel.open)panel.close();
  panel.hidden=true;
  panel.removeAttribute('open');
}
function voicePanelIsOpen(){return panel.open===true||(!panel.hidden&&panel.hasAttribute('open'));}
let localRecognizer=null, active=false, everStarted=false, manualMode=false, generation=0, startupTimer=0, heartbeatTimer=0, lastActivity=0, lastCommand='', lastAt=0;
let pendingNavigation=0;
let targetState=null, tutorialStep='', tutorialObserver=null, tutorialTimer=0, dictation=null, dictationArmTimer=0;
const TUTORIAL_KEY='aop.voice.tutorial.completed.v1';
function setStatus(message){
  if(status.textContent===message)return;
  status.textContent=message;$('.vc-live').textContent=voicePanelIsOpen()?'':message;
  window.AOPControlState=window.AOPControlState||{};window.AOPControlState.voiceMessage=message;
  window.dispatchEvent(new Event('aop:control-feedback'));
}
function closeSubtitle(){
  const el=$('.vc-toast');
  if(el)el.hidden=true;
}
function showAssistantReply(text){
  const reply=String(text||'').trim().slice(0,6000);
  if(!reply)return;
  $('.vc-toast-text').textContent=reply;
  $('.vc-toast').hidden=false;
}
$('.vc-toast-close').addEventListener('click',closeSubtitle);
root.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!$('.vc-toast').hidden){event.preventDefault();closeSubtitle();return;}
  if(event.key==='Escape'&&!panel.hidden){event.preventDefault();closeVoicePanel();restoreFocus();}
});
function feedback(message){setStatus(message);const draft=document.querySelector('[data-voice-quest] .aop-voice-draft-feedback');if(draft)draft.textContent=message;}
/* ── پل «آرمان»: عبارتِ ناشناخته به جای رد شدن، به دستیار آرمان می‌رود.
   قرارداد test_voice_local: در این فایل هیچ fetch نیست؛ شبکه با AOPArman.ask
   (arman.js) انجام می‌شود و همین‌جا فقط وضعیت/پاسخ نمایش داده می‌شود. ── */
/* زبانِ پاسخ از قانون مشترک می‌آید (assets/js/reply-lang.js): پیش‌فرض فارسی،
   استثنا فقط درخواست صریح کاربر. اگر ماژول بارگذاری نشده باشد، محافظه‌کارانه
   فارسی می‌ماند و هیچ‌وقت خودسرانه زبان عوض نمی‌شود. */
function replyLanguageOf(value){
  const api=window.AopReplyLang||window.AopLang;
  if(api&&typeof api.forReply==='function')return api.normalize(api.forReply(value));
  return 'fa';
}
function replyVoiceLanguage(phrase,reply){
  const api=window.AopReplyLang||window.AopLang;
  const requested=replyLanguageOf(phrase);
  if(requested!=='fa')return requested;
  /* پاسخ فارسی است؛ اگر کل پاسخ به زبان دیگری نوشته شده باشد، صدای همان زبان. */
  if(api&&typeof api.languageOf==='function'){
    const actual=api.normalize(api.languageOf(reply));
    if(actual!=='fa')return actual;
  }
  return 'fa';
}
let armanBusy=false;
function hasArmanBridge(){
  return !!(window.AOPArman&&typeof window.AOPArman.ask==='function');
}
function runArman(phrase){
  if(!hasArmanBridge()){armanBusy=false;feedback('آرمان هنوز آماده نیست؛ صفحه را تازه‌سازی کنید.');return;}
  const reqToken=generation;
  armanBusy=true;
  feedback('هوش مصنوعی آرمان در حال پردازش درخواست است…');
  try{
    window.AOPArman.ask(String(phrase).slice(0,400),function(err,data){
      if(reqToken!==generation)return;
      armanBusy=false;
      if(err||!data||typeof data.reply!=='string'||!data.reply){
        feedback(armanErrText(err));
        const code=err&&(err.code||(err.data&&err.data.code));
        /* نبود نشست در DRF ممکن است HTTP 403 باشد، نه 401. */
        if(err&&(err.status===401||code==='not_authenticated')&&window.AOPAuthUI){
          window.AOPAuthUI.open(function(){askArman(phrase);});
        }
        return;
      }
      showAssistantReply(data.reply);
      const speechLanguage=replyVoiceLanguage(phrase,data.reply);
      const tts=window.AOP&&window.AOP.TTS;
      /* کاربر همین حالا فرمان صوتی را فعال کرده است؛ پاسخ آرمان باید شنیدنی باشد،
         حتی اگر autoplay چت یا صدای تمرین خاموش باشد. این مسیر فقط برای پاسخ صوتی آرمان است. */
      if(tts&&typeof tts.speakVoiceReply==='function')tts.speakVoiceReply(data.reply,speechLanguage);
      else if(window.AopTTS&&typeof window.AopTTS.say==='function')window.AopTTS.say(data.reply,{lang:speechLanguage,forceAudio:true});
      else if(tts&&typeof tts.speak==='function')tts.speak(data.reply,speechLanguage);
      else feedback('پاسخ آرمان آماده شد، اما موتور صدای فارسی بارگذاری نشده است. صفحه را تازه‌سازی کنید.');
    });
  }catch(_){
    armanBusy=false;
    feedback('ارتباط داخلی آرمان برقرار نشد؛ صفحه را تازه‌سازی کنید.');
  }
}
function askArman(phrase){
  if(armanBusy){feedback('آرمان هنوز پاسخ قبلی را نداده؛ لحظه‌ای صبر کنید.');return;}
  if(hasArmanBridge()){runArman(phrase);return;}
  /* voice-control یک ES module است؛ ممکن است پیش از اسکریپت defer آرمان اجرا شود. */
  const reqToken=generation;
  armanBusy=true;
  feedback('در حال آماده‌سازی آرمان…');
  let timer=0, settled=false;
  const cleanup=()=>{
    if(settled)return;
    settled=true;
    if(timer)window.clearTimeout(timer);
    window.removeEventListener('aop:arman-ready',onReady);
  };
  const onReady=()=>{
    if(!hasArmanBridge())return;
    cleanup();
    if(reqToken!==generation)return;
    armanBusy=false;
    runArman(phrase);
  };
  window.addEventListener('aop:arman-ready',onReady);
  if(hasArmanBridge()){onReady();return;}
  timer=window.setTimeout(()=>{
    cleanup();
    if(reqToken!==generation)return;
    armanBusy=false;
    feedback('ماژول آرمان بارگذاری نشد؛ صفحه را تازه‌سازی کنید.');
  },10000);
}
/* پیام صادقانهٔ علت خطا (بدون افشای جزئیات داخلی) — قرارداد «شکست صادقانه». */
function armanErrText(err){
  var code=(err&&(err.code||(err.data&&err.data.code)))||'';
  var st=err&&err.status;
  if(st===401||st===403||code==='not_authenticated')return 'برای پرسش از آرمان ابتدا وارد حساب خود شوید.';
  if(st===503||code==='brain_unavailable')return 'مغز آرمان موقتاً در دسترس نیست؛ چند لحظه بعد دوباره بگویید.';
  if(st===429||code==='throttled')return 'درخواست‌ها زیاد است؛ کمی صبر کنید و دوباره بگویید.';
  if(st===502||code==='bad_model_output')return 'پاسخ نامعتبر از مغز آرمان؛ دوباره بگویید.';
  if(st===0)return 'اتصال به اینترنت برقرار نشد؛ شبکه را بررسی کنید.';
  if(st>=500)return 'خطای سرور آرمان؛ دوباره تلاش کنید.';
  return 'اتصال به آرمان برقرار نشد؛ دوباره بگویید.';
}
function closeTarget(){targetState=null;$('.vc-target-layer').hidden=true;$('.vc-target-list').replaceChildren();}
function targetDo(item,phrase,scope){
  if(!isAvailable(item.el,scope)||!candidates(phrase).some(c=>c.el===item.el)){closeTarget();feedback('گزینه دیگر در دسترس نیست؛ دوباره فرمان دهید.');return;}
  closeTarget();item.el.scrollIntoView({block:'center',inline:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});if(isTextControl(item.el)){item.el.focus({preventScroll:true});feedback('کادر «'+item.label+'» انتخاب شد؛ مقدار را وارد کنید.');return;}item.el.click();feedback('گزینهٔ «'+item.label+'» اجرا شد. برخی قابلیت‌های مرورگر به لمس مستقیم نیاز دارند.');
}
function confirmTarget(item,phrase,scope){
  targetState={mode:'confirm',items:[item],phrase,scope};$('.vc-target-list').replaceChildren();
  $('#vc-target-title').textContent='تأیید عملیات';$('#vc-target-message').textContent='برای اجرای «'+item.label+'»'+(item.context?' در «'+item.context+'»':'')+' تأیید کنید.';
  const button=document.createElement('button');button.type='button';button.className='vc-target-option';button.textContent='تأیید فرمان';button.addEventListener('click',()=>targetDo(item,phrase,scope));$('.vc-target-list').append(button);$('.vc-target-layer').hidden=false;
}
function confirmSelect(select,option,scope){
  targetState={mode:'select',select,option,scope};$('.vc-target-list').replaceChildren();
  $('#vc-target-title').textContent='تأیید انتخاب';$('#vc-target-message').textContent='گزینهٔ «'+option.textContent.trim()+'» انتخاب شود؟';
  const button=document.createElement('button');button.type='button';button.className='vc-target-option';button.textContent='تأیید فرمان';button.addEventListener('click',applySelect);$('.vc-target-list').append(button);$('.vc-target-layer').hidden=false;
}
function applySelect(){
  if(!targetState||targetState.mode!=='select')return;const {select,option,scope}=targetState;
  if(!isAvailable(select,scope)||!option.isConnected||!select.contains(option)||option.disabled||option.parentElement?.disabled||option.parentElement?.hidden||option.hidden){closeTarget();feedback('این گزینه دیگر در دسترس نیست.');return;}
  const text=option.textContent.trim();closeTarget();select.focus({preventScroll:true});
  const setter=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value')?.set;if(!setter){feedback('انتخاب گزینه در این مرورگر ممکن نیست.');return;}
  setter.call(select,option.value);select.dispatchEvent(new Event('change',{bubbles:true}));feedback('گزینهٔ «'+text+'» انتخاب شد؛ مقدار را بررسی کنید.');
}
function trySelectOption(phrase){
  const select=document.activeElement;if(!(select instanceof HTMLSelectElement)||!isAvailable(select,currentScope()))return false;
  const match=normalizeVoice(phrase).match(/^(?:انتخاب گزینه|انتخاب|گزینه) (.+?)(?: را انتخاب کن| رو انتخاب کن)?$/);if(!match)return false;
  const value=spokenLabel(match[1]);const options=[...select.options].filter(option=>!option.disabled&&!option.parentElement?.disabled&&!option.parentElement?.hidden&&!option.hidden&&spokenLabel(option.textContent)===value);
  if(options.length!==1){feedback(options.length?'چند گزینهٔ هم‌نام وجود دارد؛ انتخاب را دستی انجام دهید.':'این گزینه در فهرست فعال پیدا نشد.');return true;}
  confirmSelect(select,options[0],currentScope());return true;
}
function selectTarget(index){
  if(!targetState||targetState.mode!=='choose')return;
  const {items,phrase,scope}=targetState,item=items[index];if(!item){feedback('شمارهٔ گزینه معتبر نیست.');return;}
  if(needsConfirmation(item.el))confirmTarget(item,phrase,scope);else targetDo(item,phrase,scope);
}
function tryTargets(phrase){
  const node=normalizeVoice(phrase).match(/^(?:انتخاب )?گره (.+?)(?: را انتخاب کن| رو انتخاب کن)?$/);
  const query=node?node[1]:phrase;
  const items=candidates(query).filter(item=>!node||item.el.classList.contains('aop-mindmap-node')),scope=currentScope();if(!items.length)return false;
  phrase=query;
  if(items.length===1){if(needsConfirmation(items[0].el))confirmTarget(items[0],phrase,scope);else targetDo(items[0],phrase,scope);return true;}
  if(items.length>20){feedback('گزینه‌های هم‌نام زیاد است؛ ابتدا به بخش موردنظر بروید.');return true;}
  targetState={mode:'choose',items,phrase,scope};$('#vc-target-title').textContent='چند گزینهٔ هم‌نام';$('#vc-target-message').textContent='گزینهٔ موردنظر را انتخاب کنید یا بگویید «گزینه یک»، «گزینه دو» و مانند آن.';
  const list=$('.vc-target-list');list.replaceChildren();items.forEach((item,index)=>{const button=document.createElement('button');button.type='button';button.className='vc-target-option';button.textContent=(index+1).toLocaleString('fa-IR')+' · '+item.label+(item.context?' — '+item.context:'');button.addEventListener('click',()=>selectTarget(index));list.append(button)});$('.vc-target-layer').hidden=false;return true;
}
$('.vc-target-cancel').addEventListener('click',()=>{closeTarget();feedback('انتخاب فرمان لغو شد.');});
function finishTutorial(){try{localStorage.setItem(TUTORIAL_KEY,'1')}catch(_){}tutorialStep='';$('.vc-tutorial-layer').hidden=true;}
function showTutorial(){if(!active){feedback('برای آزمون، ابتدا میکروفون را فعال کنید.');return;}closeTarget();closeVoicePanel();tutorialStep='intro';$('.vc-tutorial-status').textContent='در این تمرین چیزی در سایت تغییر نمی‌کند.';$('.vc-tutorial-start').disabled=false;$('.vc-tutorial-finish').disabled=true;$('.vc-tutorial-layer').hidden=false;}
/* آموزش فقط با کلیک صریح کاربر باز می‌شود (دکمهٔ «آموزش» در پنل).
   هیچ مسیر خودکاری نباید این را صدا بزند؛ کاربر گفته «مودال دیگه‌ای باز نشه». */
function offerTutorial(){
  if(!active)return;showTutorial();
}
$('.vc-tutorial-start').addEventListener('click',()=>{tutorialStep='test';$('.vc-tutorial-status').textContent='حالا بگویید: آزمایش فرمان';});
$('.vc-tutorial-finish').addEventListener('click',finishTutorial);$('.vc-tutorial-skip').addEventListener('click',finishTutorial);
$('.vc-tutorial-reopen').addEventListener('click',showTutorial);
function dictationState(target,message){window.AOPControlState=window.AOPControlState||{};window.AOPControlState.dictationTarget=target?.id||'';window.dispatchEvent(new CustomEvent('aop:dictation-state',{detail:{target:target?.id||'',message}}));feedback(message);}
function endDictation(message='دیکته تمام شد؛ متن را بررسی کنید.') {clearTimeout(dictationArmTimer);dictationArmTimer=0;if(!dictation)return;dictation=null;lastCommand='';lastAt=0;dictationState(null,message);}
function beginDictation(el){
  if(targetState||tutorialStep){feedback('ابتدا پنجرهٔ فعال را ببندید.');return;}
  const scope=currentScope();if(!canDictate(el)||!scope.contains(el)){feedback('ابتدا یک کادر نوشتاری قابل ویرایش را انتخاب کنید.');return;}
  dictation={el,scope};
  if(active){
    /* مودال کنترل، ورودی خارج از خودش را از فوکوس می‌اندازد؛ در حالت دیکته جمعش کن. */
    closeVoicePanel();el.focus({preventScroll:true});
    dictationState(el,'دیکته روشن است؛ متن را بگویید و برای پایان «پایان دیکته» بگویید.');return;
  }
  el.focus({preventScroll:true});
  /* میکروفون خاموش بود: همین یک کلیک هم میکروفون را روشن می‌کند و هم دیکته را
     مسلح می‌کند. قبلاً کلیک اول فقط میکروفون را روشن می‌کرد و هر چه کاربر تا
     کلیک دوم می‌گفت به‌جای نوشتن در کادر، فرمان سایت حساب می‌شد. */
  dictationState(el,'میکروفون روشن می‌شود؛ دیکته به‌محض آماده‌شدن شنیدن، در همین کادر شروع می‌شود.');
  window.dispatchEvent(new CustomEvent('aop:voice-open',{detail:{forDictation:true}}));
  if(active||!consent.hidden)return; /* شنیدن فعال شد یا منتظر رضایت صریح میکروفون هستیم. */
  clearTimeout(dictationArmTimer);dictationArmTimer=0;
  endDictation(manualMode?'تشخیص گفتار در این مرورگر در دسترس نیست؛ متن را با صفحه‌کلید بنویس.':'میکروفون فعال نشد؛ دوباره دکمهٔ دیکته را بزنید.');
}
window.addEventListener('aop:dictation-toggle',event=>{const el=document.getElementById(event.detail?.id||'');if(dictation?.el===el)endDictation();else beginDictation(el);});
document.addEventListener('focusout',event=>{if(dictation?.el===event.target)setTimeout(()=>{if(dictation&&document.activeElement!==dictation.el)endDictation('دیکته متوقف شد؛ کادر انتخابی دیگر فعال نیست.');},0);});
function toggleFullscreen(activeValue){window.AOPControlState=window.AOPControlState||{};window.AOPControlState.voice=activeValue;window.dispatchEvent(new CustomEvent('aop:voice-control',{detail:{active:activeValue}}));}
function stop(message='میکروفون خاموش است.'){
  generation++;active=false;manualMode=false;armanBusy=false;endDictation('دیکته به همراه میکروفون متوقف شد.');closeTarget();tutorialStep='';$('.vc-tutorial-layer').hidden=true;clearTimeout(tutorialTimer);if(tutorialObserver){tutorialObserver.disconnect();tutorialObserver=null;}delete window.AOPVoiceQuestDraft;clearTimeout(startupTimer);clearInterval(heartbeatTimer);startupTimer=0;heartbeatTimer=0;
  const recognizer=localRecognizer;localRecognizer=null;
  if(recognizer)try{recognizer.stop();}catch(_){}
  toggleFullscreen(false);startButton.disabled=false;stopButton.disabled=true;closeVoicePanel();setStatus(message);
}
function visibleModal(){return [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some(e=>!e.closest('#aop-voice-control')&&!e.closest('.vc-toast')&&!e.closest('[hidden],[inert]')&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');}
function scrollTarget(axis){
  const target=document.elementsFromPoint(innerWidth/2,innerHeight/2).find(e=>!e.closest('#aop-voice-control'));
  for(let e=target;e&&e!==document.body;e=e.parentElement){const st=getComputedStyle(e),value=axis==='x'?st.overflowX:st.overflowY;if(/auto|scroll/.test(value)&&(axis==='x'?e.scrollWidth>e.clientWidth+1:e.scrollHeight>e.clientHeight+1))return e;}
  return document.scrollingElement;
}
function execute(command){
  if(command.type==='stop'){stop('شنیدن فرمان‌ها متوقف شد.');return 'شنیدن متوقف شد.';}
  if(['quest-title','quest-field','quest-confirm','quest-cancel'].includes(command.type)){
    const dialogs=[...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(e=>!e.closest('#aop-voice-control')&&!e.closest('[hidden],[inert]')&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
    const draft=dialogs.length===1?dialogs[0].querySelector('[data-voice-quest="true"]'):null;
    if(!draft)return 'ابتدا پیش‌نویس ماموریت صوتی را باز کنید.';
    if(command.type==='quest-confirm'&&draft.dataset.hasTitle!=='true')return 'ابتدا عنوان ماموریت را وارد کنید یا بگویید.';
    const event=command.type==='quest-title'?'aop:voice-quest-title':command.type==='quest-field'?'aop:voice-quest-field':command.type==='quest-confirm'?'aop:voice-quest-save':'aop:voice-quest-cancel';
    window.dispatchEvent(new CustomEvent(event,{detail:{title:command.title,field:command.field,value:command.value}}));
    return command.type==='quest-title'?'عنوان پیش‌نویس تغییر کرد؛ آن را بررسی کنید.':command.type==='quest-field'?'پیش‌نویس تغییر کرد؛ آن را بررسی کنید.':command.type==='quest-confirm'?'درخواست ثبت ماموریت تأیید شد.':'پیش‌نویس لغو شد.';
  }
  if(visibleModal())return 'برای اجرای فرمان، ابتدا پنجرهٔ باز را ببندید.';
  const focused=document.activeElement;
  if(!['route','subroute','up','down','left','right','top','bottom'].includes(command.type)&&focused && (focused.matches('input, textarea, select') || focused.isContentEditable))return 'برای اجرای فرمان ابتدا از کادر نوشتن خارج شوید.';
  if(command.type==='commitment-open'){window.dispatchEvent(new CustomEvent('aop:commitment-open'));return 'تعهد روزانه در به‌روزرسانی بعدی در دسترس قرار می‌گیرد.';}
  if(command.type==='subroute'){
    const token=generation, navigation=pendingNavigation;
    location.hash='#/'+command.route;
    const deadline=performance.now()+5000;
    function attempt(){
      if(document.hidden||(!active&&!manualMode)||token!==generation||navigation!==pendingNavigation||location.hash!=='#/'+command.route||visibleModal())return;
      if(document.querySelector('.aop-fs-page')){feedback('مینی اکسل باز است.');return;}
      const entry=document.querySelector('.aop-route-magicbox .aop-magic-cell.is-open');
      if(entry&&!entry.disabled){entry.click();feedback('مینی اکسل باز شد.');return;}
      if(performance.now()<deadline)requestAnimationFrame(attempt);else feedback('این زیربخش در دسترس نبود؛ دوباره تلاش کنید.');
    }
    requestAnimationFrame(attempt);return 'در حال باز کردن مینی اکسل…';
  }
  if(command.type==='navigate-target'){
    const token=generation, navigation=pendingNavigation, route=command.route;
    location.hash='#/'+route;
    const deadline=performance.now()+5000;
    // Allow React to render before resolving; use exactly the normal confirmation path.
    let readyAt=performance.now()+80;
    function attempt(){
      if(document.hidden||(!active&&!manualMode)||token!==generation||navigation!==pendingNavigation||location.hash!=='#/'+route||targetState)return;
      if(performance.now()>=readyAt && !document.activeElement?.matches('input,textarea,select') && candidates(command.target).length){tryTargets(command.target);return;}
      if(performance.now()<deadline)requestAnimationFrame(attempt);
      else feedback('بخش باز شد؛ دکمهٔ موردنظر در این بخش در دسترس نیست.');
    }
    requestAnimationFrame(attempt);return 'در حال باز کردن بخش و پیدا کردن دکمه؛ عملیات حساس نیازمند تأیید جداگانه است.';
  }
  if(command.type==='navigate-action'){
    const token=generation,route=command.route;location.hash='#/'+route;const deadline=performance.now()+5000;
    function attempt(){
      if((!active&&!manualMode)||token!==generation||location.hash!=='#/'+route)return;
      const selector=route==='health'?'.aop-day-strip .aop-day':'.aop-quest-filters .aop-filter-row.status button';
      if(document.querySelector(selector)){feedback(execute({type:command.action}));return;}
      if(performance.now()<deadline)requestAnimationFrame(attempt);else feedback('بخش باز شد اما انتخاب موردنظر در دسترس نبود.');
    }
    requestAnimationFrame(attempt);return 'در حال باز کردن بخش و اعمال انتخاب…';
  }
  if(command.type==='quest-create'){
    const request={title:command.title};window.AOPVoiceQuestDraft=request;
    if(location.hash!=='#/quests')location.hash='#/quests';
    window.dispatchEvent(new Event('aop:voice-quest-request'));
    setTimeout(()=>{if(window.AOPVoiceQuestDraft===request){delete window.AOPVoiceQuestDraft;feedback('فرم ماموریت باز نشد؛ دوباره تلاش کنید.');}},5000);
    return 'پیش‌نویس ماموریت باز می‌شود؛ عنوان را بررسی و ثبت را تأیید کنید.';
  }
  if(command.type==='guide'){openVoicePanel();panel.querySelector('details').open=true;return 'راهنمای فرمان صوتی باز شد.';}
  if(command.type==='close-panel'){closeVoicePanel();return 'پنل صوتی بسته شد.';}
  if(command.type==='today'||command.type==='yesterday'){
    if(!/^#\/?health(?:$|[/?])/.test(location.hash))return 'انتخاب روز فقط در بخش سلامت قابل اجراست.';
    const days=document.querySelectorAll('.aop-day-strip .aop-day'),button=days[days.length-(command.type==='today'?1:2)];
    if(!button)return 'روز موردنظر پیدا نشد.';button.click();return command.type==='today'?'امروز انتخاب شد.':'دیروز انتخاب شد.';
  }
  if(command.type.startsWith('quest-')){
    if(!/^#\/?quests(?:$|[/?])/.test(location.hash))return 'فیلتر فقط در بخش ماموریت‌ها قابل اجراست.';
    const difficulty=command.type.startsWith('quest-diff-');
    const index={'quest-all':0,'quest-todo':1,'quest-done':2,'quest-failed':3,'quest-diff-all':0,'quest-diff-easy':1,'quest-diff-medium':2,'quest-diff-hard':3,'quest-diff-legendary':4}[command.type];
    const button=document.querySelectorAll('.aop-quest-filters .aop-filter-row.'+(difficulty?'diff':'status')+' button')[index];
    if(!button)return 'فیلتر موردنظر پیدا نشد.';button.click();return 'فیلتر ماموریت‌ها اعمال شد.';
  }
  if(command.type==='route'){
    if(command.route==='magicbox')window.dispatchEvent(new Event('aop:magicbox-board'));
    if(window.AOP && typeof window.AOP.go==='function')window.AOP.go(command.route);
    else location.hash='#/'+command.route;
    return 'بخش موردنظر باز شد.';
  }
  if(command.type==='top'||command.type==='bottom'){
    const el=scrollTarget('y');if(el)el.scrollTo({top:command.type==='top'?0:el.scrollHeight,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});return 'صفحه جابه‌جا شد.';
  }
  const horizontal=command.type==='left'||command.type==='right';let step=Math.round((horizontal?innerWidth:innerHeight)*.6);let el=scrollTarget(horizontal?'x':'y');
  if(el)el.scrollBy({left:horizontal?(command.type==='left'?-step:step):0,top:horizontal?0:(command.type==='up'?-step:step),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
  return 'صفحه جابه‌جا شد.';
}
function errorMessage(error){
  if(error==='microphone_denied')return 'دسترسی میکروفون رد شده است؛ مجوز میکروفون را در تنظیمات مرورگر بررسی کن.';
  if(error==='microphone_not_found')return 'میکروفونی روی دستگاه پیدا نشد.';
  if(error==='microphone_unsupported'||error==='media_recorder_unavailable'||error==='audio_context_unavailable')return 'این مرورگر ضبط محلی صدا را پشتیبانی نمی‌کند؛ مرورگر را به‌روز کن یا فرمان را بنویس.';
  if(error==='https_required')return 'برای تشخیص گفتار محلی، سایت باید با HTTPS باز شود.';
  if(error==='speech_capacity')return 'ظرفیت Whisper محلی موقتاً پر است؛ چند لحظه بعد دوباره صحبت کن.';
  if(error==='speech_queue_full')return 'چند گفتار پشت سر هم رسید؛ کمی مکث کن تا Whisper محلی آن‌ها را پردازش کند.';
  if(error==='audio_too_large')return 'بخش صوتی طولانی بود؛ کوتاه‌تر و در چند جمله صحبت کن.';
  if(error==='csrf_forbidden'||error==='csrf_unavailable')return 'تأیید امنیتی درخواست برقرار نشد؛ صفحه را تازه‌سازی کن.';
  if(error==='empty_transcript')return 'گفتاری تشخیص داده نشد؛ واضح‌تر صحبت کن.';
  if(error==='local_stt_unavailable')return 'Whisper محلی روی سرور موقتاً در دسترس نیست.';
  if(error==='media_recording_failed')return 'ضبط صدا ناموفق بود؛ مجوز میکروفون و تنظیمات دستگاه را بررسی کن.';
  return 'تبدیل گفتار با Whisper محلی ناموفق بود؛ دوباره واضح صحبت کن یا فرمان را بنویس.';
}
function showManual(message){
  manualMode=true;
  openVoicePanel();
  $('.vc-manual').hidden=false;
  feedback(message);
}
async function start(){
  if(active)return;
  everStarted=true;
  /* unlock Web Audio synchronously in the user's tap, before any async microphone/network work */
  try{if(window.AopTTS&&typeof window.AopTTS.unlock==='function')window.AopTTS.unlock();}catch(_){}
  if(!window.isSecureContext){showManual('برای فعال‌سازی میکروفون باید سایت را با HTTPS باز کنی.');return;}
  if(!navigator.mediaDevices||typeof navigator.mediaDevices.getUserMedia!=='function'){showManual('دسترسی به میکروفون در این مرورگر در دسترس نیست.');return;}
  try{const policy=document.permissionsPolicy||document.featurePolicy;if(policy?.allowsFeature&&!policy.allowsFeature('microphone')){showManual('این قاب اجازهٔ استفاده از میکروفون ندارد؛ سایت را مستقیماً در مرورگر باز کن.');return;}}catch(_){}
  const token=++generation;
  active=true;manualMode=false;$('.vc-manual').hidden=true;lastCommand='';lastAt=0;lastActivity=performance.now();
  localRecognizer=createLocalVoiceRecognizer({
    onActivity:()=>{if(token===generation&&active)lastActivity=performance.now();},
    onTranscript:phrase=>{
      if(token!==generation||!active||!phrase)return;
      const result=Object.assign([{transcript:String(phrase).slice(0,dictation?350:2000),confidence:1}],{isFinal:true});
      handleResult({resultIndex:0,results:[result]});
    },
    onStatus:message=>{
      if(token!==generation||!active)return;
      setStatus(message);
      if(message.includes('در حال شنیدن فرمان فارسی با تشخیص محلی')) {
        clearTimeout(startupTimer);startupTimer=0;
        /* مودال وسط صفحه هنگام شنیدن باز می‌ماند تا وضعیت و دکمهٔ توقف دیده شوند. */
        if(dictation)dictationState(dictation.el,'دیکته روشن است؛ متن را بگویید و برای پایان بگویید «پایان دیکته».');
      }
    },
    onError:error=>{
      if(token!==generation||!active)return;
      feedback(errorMessage(error));
    },
  });
  startButton.disabled=true;stopButton.disabled=false;toggleFullscreen(true);
  setStatus('درخواست مجوز میکروفون؛ صدا فقط برای Whisper محلی ارسال می‌شود…');
  startupTimer=setTimeout(()=>{
    if(token===generation&&active){
      stop();
      showManual('فعال‌سازی میکروفون بیش از حد طول کشید؛ مجوز دستگاه را بررسی کن.');
    }
  },20000);
  try{
    await localRecognizer.start();
    if(token!==generation||!active)return;
    clearTimeout(startupTimer);startupTimer=0;
    lastActivity=performance.now();
    heartbeatTimer=setInterval(()=>{
      if(token!==generation||!active)return;
      if(performance.now()-lastActivity>90000)stop('به‌دلیل ۹۰ ثانیه بی‌صدایی، میکروفون خودکار خاموش شد.');
    },5000);
  }catch(error){
    if(token!==generation)return;
    const message=errorMessage(error&&error.message?error.message:'local_stt_failed');
    stop();
    showManual(message);
  }
}
function handleResult(event){
    if(!active&&!manualMode)return;
    for(let i=event.resultIndex;i<event.results.length;i++){
      const result=event.results[i];if(!result.isFinal||!result[0])continue;
      const phrase=String(result[0].transcript||'').trim().slice(0,dictation?350:2000);lastText.textContent=phrase||'—';
      const confidence=Number(result[0].confidence),command=parseVoiceCommand(phrase),key=normalizeVoice(phrase),now=performance.now();
      if(command?.type==='stop'){stop('شنیدن فرمان‌ها متوقف شد.');continue;}
      if(Number.isFinite(confidence)&&confidence>0&&confidence<.55){feedback('فرمان واضح نبود؛ دوباره بگویید.');continue;}
      if(dictation){
        if(command?.type==='stop'){stop('شنیدن فرمان‌ها متوقف شد.');continue;}
        if(key==='پایان دیکته'||key==='توقف دیکته'){endDictation();continue;}
        const {el,scope}=dictation;if(document.hidden||currentScope()!==scope||document.activeElement!==el||!canDictate(el)){endDictation('دیکته متوقف شد؛ کادر انتخابی دیگر فعال نیست.');continue;}
        const inserted=insertDictation(el,phrase);if(!inserted.ok)endDictation(inserted.reason==='limit'?'ظرفیت کادر پر است؛ متن را بررسی کنید.':inserted.reason==='number'?'برای کادر عددی، عدد را با رقم بگویید؛ دوباره دیکته را شروع کنید.':'دیکته متوقف شد؛ کادر در دسترس نیست.');else if(inserted.truncated)endDictation('ظرفیت کادر پر شد؛ متن را بررسی کنید.');else dictationState(el,'دیکته روشن است؛ برای پایان بگویید «پایان دیکته».');continue;
      }
      if(isDuplicateVoiceResult(key,lastCommand,now,lastAt))continue;
      pendingNavigation++;lastCommand=key;lastAt=now;
      if(tutorialStep){
        if(command?.type==='stop'){stop('شنیدن فرمان‌ها متوقف شد.');continue;}
        if(tutorialStep==='test'&&(key==='آزمایش فرمان'||key==='تست فرمان')){tutorialStep='success';$('.vc-tutorial-status').textContent='آزمون موفق بود؛ فرمان شما شنیده شد. می‌توانید آموزش را تمام کنید.';$('.vc-tutorial-finish').disabled=false;$('.vc-tutorial-start').disabled=true;}
        else $('.vc-tutorial-status').textContent=tutorialStep==='intro'?'ابتدا دکمهٔ شروع آزمون را بزنید.':tutorialStep==='success'?'آزمون موفق بود؛ پایان آموزش را بزنید.':'لطفاً بگویید: آزمایش فرمان';
        continue;
      }
      if(targetState){
        if(command?.type==='stop'){stop('شنیدن فرمان‌ها متوقف شد.');continue;}
        if(key==='لغو فرمان'||key==='انصراف از فرمان'){closeTarget();feedback('انتخاب فرمان لغو شد.');continue;}
        if(targetState.mode==='select'&&(key==='تایید فرمان'||key==='تایید این فرمان')){applySelect();continue;}
        if(targetState.mode==='confirm'&&(key==='تایید فرمان'||key==='تایید این فرمان')){const {items,phrase,scope}=targetState;targetDo(items[0],phrase,scope);continue;}
        if(targetState.mode==='choose'){const match=key.match(/^گزینه (یک|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده|[۰-۹0-9]+)$/);if(match){const words=['یک','دو','سه','چهار','پنج','شش','هفت','هشت','نه','ده'];const raw=match[1],value=words.includes(raw)?words.indexOf(raw)+1:Number(raw.replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))));selectTarget(value-1);continue;}}
        feedback('ابتدا گزینه را انتخاب یا فرمان را لغو کنید.');continue;
      }
      if(key==='شروع دیکته'||key==='دیکته را شروع کن'){beginDictation(document.activeElement);continue;}
      if(trySelectOption(phrase))continue;
      if((key==='آموزش فرمان صوتی'||key==='آموزش کنترل صوتی')&&!visibleModal()){showTutorial();continue;}
      const preserveCommand=!!command;
      if(!preserveCommand){if(tryTargets(phrase))continue;}
      if(!command){const alternative=!visibleModal()?safeSpeechAlternative(result):null;if(alternative){lastText.textContent=alternative.phrase;feedback(execute(alternative.command));continue;}askArman(phrase);continue;}
      const message=execute(command);if(command.type!=='stop')feedback(message);
    }
}
$('.vc-manual').addEventListener('submit',event=>{
  event.preventDefault();if($('.vc-manual').hidden||active)return;manualMode=true;
  const input=$('#vc-manual-command'),phrase=input.value.trim();if(!phrase)return;
  input.value='';input.blur();handleResult({resultIndex:0,results:[Object.assign([{transcript:phrase,confidence:1}],{isFinal:true})]});
});
// Offer once, and only until the visitor has answered once — the answer is
// persisted so the dialog never re-opens on the next page load.
// No browser speech API is started until the explicit acceptance click.
const consent=$('.vc-consent-layer');
const CONSENT_KEY='aop.voice.consent.v1';
let promptDone=false,promptObserver=null,promptTimer=null;
function readConsent(){
  try{return localStorage.getItem(CONSENT_KEY);}catch(_){return null;}
}
function writeConsent(value){
  try{localStorage.setItem(CONSENT_KEY,value);}catch(_){/* private mode: session-only fallback */}
}
function restoreFocus(){
  const main=document.getElementById('aop-main');
  const target=(main&&document.contains(main))?main:document.getElementById('root');
  if(target&&typeof target.focus==='function'){try{target.focus({preventScroll:true});}catch(_){try{target.focus();}catch(__){}}}
}
function finishPrompt(){
  promptDone=true;consent.hidden=true;clearTimeout(promptTimer);
  if(promptObserver){promptObserver.disconnect();promptObserver=null;}
}
function closePromptAndRestoreFocus(){
  const wasOpen=!consent.hidden;
  finishPrompt();
  if(wasOpen)restoreFocus();
}
/* هیچ شمارنده/ناظری برای بازکردن خودکار رضایت‌نامه وجود ندارد (بند ۲ گزارش QA). */
document.addEventListener('visibilitychange',()=>{if(document.hidden)finishPrompt();});
$('.vc-consent-dismiss').addEventListener('click',()=>{writeConsent('dismissed');closePromptAndRestoreFocus();if(dictation)endDictation('برای دیکته اجازهٔ میکروفون داده نشد.');});
$('.vc-consent-accept').addEventListener('click',()=>{
  writeConsent('accepted');
  try{localStorage.setItem(TUTORIAL_KEY,'1');}catch(_){}
  finishPrompt();
  const dictationLaunch=!!dictation;
  start();
  if(dictationLaunch&&dictation?.el)try{dictation.el.focus({preventScroll:true});}catch(_){}
});
/* دکمهٔ «فرمان صوتی» در هدر یک کلید دوحالته است: یک بار زدن = روشن، دفعهٔ بعد = خاموش.
   کاربرها اینجا هیچ مودالی نباید ببینند — نه رضایت‌نامهٔ قبلی، نه پنل کنترل.
   (پنل و رضایت‌نامه فقط از مسیرهای صریح قبلی مثل دکمه‌های منو باز می‌شوند.) */
/* رضایت‌نامهٔ میکروفون فقط با **لمس خودِ دکمهٔ صدا** پرسیده می‌شود.
   قبلاً watchPrompt() آن را ۱٫۲ ثانیه پس از بارگذاری خودکار باز می‌کرد، یعنی
   درست همان چند ثانیهٔ اول ورود که گیت تمام‌صفحه/شروع و راهنما هم سر می‌رسند —
   کاربر پشت سر هم دو پنجره می‌دید و دومی را نمی‌فهمید. اکنون هیچ پنجره‌ای
   خودبه‌خود باز نمی‌شود: پیش از هر گوش‌دادن، یا رضایت قبلی هست یا کاربر
   دقیقاً همین لحظه دکمه را زده است. */
function needsConsent(){return readConsent()!=='accepted';}
function askConsentForTap(){
  promptDone=true;
  if(promptObserver){promptObserver.disconnect();promptObserver=null;}
  consent.hidden=false;
  const accept=$('.vc-consent-accept');
  if(accept&&typeof accept.focus==='function'){try{accept.focus({preventScroll:true});}catch(_){}}
}
window.addEventListener('aop:voice-open',(event)=>{
  const forDictation=event?.detail?.forDictation===true;
  if(active){
    if(forDictation&&dictation?.el){closeVoicePanel();dictation.el.focus({preventScroll:true});return;}
    stop('میکروفون خاموش شد.');closeVoicePanel();restoreFocus();return;
  }
  finishPrompt();               // رضایت پیشین را ببند
  if(needsConsent()){           // اولین بار: فقط حالا و فقط به‌خاطر این لمس بپرس
    consent.hidden=true;
    askConsentForTap();
    return;
  }
  consent.hidden=true;
  if(forDictation)closeVoicePanel(); // مودال باقیمانده، ورودی دیکته را قفل می‌کند.
  const firstTutorial=!forDictation&&(()=>{try{return localStorage.getItem(TUTORIAL_KEY)!=='1';}catch(_){return true;}})();
  const startTask=start();
  if(firstTutorial)void startTask.then(()=>{if(active)showTutorial();});
  if(forDictation){
    const field=dictation?.el;
    if(field)try{field.focus({preventScroll:true});}catch(_){}
  }
});
$('.vc-close').addEventListener('click',()=>{closeVoicePanel();restoreFocus();});
startButton.addEventListener('click',start);stopButton.addEventListener('click',()=>stop());
window.addEventListener('aop:voice-stop',()=>stop('شنیدن فرمان‌ها متوقف شد.'));
window.addEventListener('keydown',e=>{if(e.ctrlKey&&e.shiftKey&&e.code==='KeyM'&&active){e.preventDefault();stop('شنیدن فرمان‌ها متوقف شد.');}});
document.addEventListener('visibilitychange',()=>{if(document.hidden)endDictation('دیکته به دلیل پنهان شدن برگه متوقف شد.');if(!document.hidden||!active)return;setTimeout(()=>{if(document.hidden&&active)stop('به دلیل پنهان شدن برگه، شنیدن متوقف شد.');},1500);});
window.addEventListener('hashchange',()=>{endDictation('دیکته با تغییر بخش متوقف شد.');if(location.hash!=='#/quests')delete window.AOPVoiceQuestDraft;if(targetState)closeTarget();});
window.addEventListener('pagehide',()=>{stop();});
