import {vocabulary, visibleVocabulary} from './voice-vocabulary.js?v=3';
import {parseVoiceCommand, normalizeVoice} from './voice-commands.js?v=11';
import {candidates, currentScope, isAvailable, needsConfirmation, isTextControl, spokenLabel, discoverTargets} from './voice-targets.js?v=11';
import {canDictate, insertDictation} from './voice-dictation.js?v=2';
import {safeSpeechAlternative} from './voice-alternatives.js?v=8';
import {isDuplicateVoiceResult, RESTART_DELAY_MS, INTERIM_ENABLED, INTERIM_MIN_CHARS} from './voice-timing.js?v=3';

/* Opt-in speech recognition. The browser selects the recognition provider. */
const root=document.createElement('div');root.id='aop-voice-control';root.dir='rtl';
root.innerHTML=`
  <div class="vc-consent-layer" hidden>
    <section class="vc-consent" role="dialog" aria-modal="true" aria-labelledby="vc-consent-title" aria-describedby="vc-consent-description">
      <div class="vc-consent-kicker">VOICE CONTROL</div>
      <h2 id="vc-consent-title">کنترل سایت با فرمان صوتی</h2>
      <p id="vc-consent-description">فرمان‌های فارسی در خود سایت تفسیر می‌شوند و به API هوش مصنوعی نیاز ندارند. برای شنیدن، پس از انتخاب فعال‌سازی، درخواست میکروفون مرورگر را تأیید کنید.</p>
      <p class="vc-consent-privacy">در Chrome و برخی مرورگرها صدا ممکن است برای تشخیص به سرویس مرورگر ارسال شود و اینترنت لازم باشد. توقف از منو یا با «توقف شنیدن» ممکن است. اگر مجوز مسدود است، تنظیمات مرورگر و دستگاه را بررسی کنید. این قابلیت لب‌خوانی نیست.</p>
      <div class="vc-consent-actions"><button type="button" class="vc-consent-accept">درخواست اجازه و فعال‌سازی</button><button type="button" class="vc-consent-dismiss" aria-label="بستن">فعلاً نه</button></div>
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
  <div class="vc-toast" hidden></div>
  <section class="vc-panel" aria-label="کنترل صوتی" hidden>
    <header class="vc-head"><div><span class="vc-kicker">VOICE CONTROL</span><h2>کنترل با فرمان صوتی</h2></div><button type="button" class="vc-close" aria-label="بستن پنل صوتی">✕</button></header>
    <p>با اجازهٔ شما میکروفون برای اجرای فرمان‌های مشخص فعال می‌شود. در Chrome و بعضی مرورگرها صدا ممکن است برای تشخیص به سرویس مرورگر ارسال شود و اینترنت لازم باشد.</p>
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
  </section>`;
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
let recognition=null, active=false, manualMode=false, generation=0, restartTimer=0, startupTimer=0, heartbeatTimer=0, lastCommand='', lastAt=0;
let pendingNavigation=0;
let targetState=null, tutorialStep='', tutorialObserver=null, tutorialTimer=0, dictation=null, dictationArmTimer=0;
const TUTORIAL_KEY='aop.voice.tutorial.completed.v1';
function setStatus(message){
  if(status.textContent===message)return;
  status.textContent=message;$('.vc-live').textContent=panel.hidden?message:'';
  window.AOPControlState=window.AOPControlState||{};window.AOPControlState.voiceMessage=message;
  window.dispatchEvent(new Event('aop:control-feedback'));
}
function toast(message){
  /* روی گوشی پنل بسته است؛ بازخورد باید همان‌جا دیده شود. */
  const el=$('.vc-toast');
  if(!el||!message){return}
  el.textContent=message;el.hidden=false;el.classList.remove('is-out');
  clearTimeout(toast.timer);
  toast.timer=setTimeout(()=>{el.classList.add('is-out');toast.timer=setTimeout(()=>{el.hidden=true;el.classList.remove('is-out')},260)},3200);
}
function feedback(message){setStatus(message);toast(message);const draft=document.querySelector('[data-voice-quest] .aop-voice-draft-feedback');if(draft)draft.textContent=message;}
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
function showTutorial(){if(!active){feedback('برای آزمون، ابتدا میکروفون را فعال کنید.');return;}closeTarget();panel.hidden=true;tutorialStep='intro';$('.vc-tutorial-status').textContent='در این تمرین چیزی در سایت تغییر نمی‌کند.';$('.vc-tutorial-start').disabled=false;$('.vc-tutorial-finish').disabled=true;$('.vc-tutorial-layer').hidden=false;}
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
  dictation={el,scope};el.focus({preventScroll:true});
  if(active){dictationState(el,'دیکته روشن است؛ متن را بگویید و برای پایان «پایان دیکته» بگویید.');return;}
  /* میکروفون خاموش بود: همین یک کلیک هم میکروفون را روشن می‌کند و هم دیکته را
     مسلح می‌کند. قبلاً کلیک اول فقط میکروفون را روشن می‌کرد و هر چه کاربر تا
     کلیک دوم می‌گفت به‌جای نوشتن در کادر، فرمان سایت حساب می‌شد. */
  dictationState(el,'میکروفون روشن می‌شود؛ دیکته به‌محض آماده‌شدن شنیدن، در همین کادر شروع می‌شود.');
  window.dispatchEvent(new Event('aop:voice-open'));
  if(active)return; /* روی «شنیدن» رفت؛ ادامه در onstart */
  clearTimeout(dictationArmTimer);dictationArmTimer=0;
  endDictation(manualMode?'تشخیص گفتار در این مرورگر در دسترس نیست؛ متن را با صفحه‌کلید بنویس.':'میکروفون فعال نشد؛ دوباره دکمهٔ دیکته را بزنید.');
}
window.addEventListener('aop:dictation-toggle',event=>{const el=document.getElementById(event.detail?.id||'');if(dictation?.el===el)endDictation();else beginDictation(el);});
document.addEventListener('focusout',event=>{if(dictation?.el===event.target)setTimeout(()=>{if(dictation&&document.activeElement!==dictation.el)endDictation('دیکته متوقف شد؛ کادر انتخابی دیگر فعال نیست.');},0);});
function toggleFullscreen(activeValue){window.AOPControlState=window.AOPControlState||{};window.AOPControlState.voice=activeValue;window.dispatchEvent(new CustomEvent('aop:voice-control',{detail:{active:activeValue}}));}
function releaseRecognizer(instance){
  if(!instance)return;
  for(const name of ['onstart','onend','onerror','onresult','onaudiostart','onspeechstart','onspeechend','onnomatch'])instance[name]=null;
  try{instance.abort();}catch(_){}
}
function stop(message='میکروفون خاموش است.'){
  generation++;active=false;manualMode=false;endDictation('دیکته به همراه میکروفون متوقف شد.');closeTarget();tutorialStep='';$('.vc-tutorial-layer').hidden=true;clearTimeout(tutorialTimer);if(tutorialObserver){tutorialObserver.disconnect();tutorialObserver=null;}delete window.AOPVoiceQuestDraft;clearTimeout(restartTimer);clearTimeout(startupTimer);clearInterval(heartbeatTimer);restartTimer=0;startupTimer=0;heartbeatTimer=0;const instance=recognition;recognition=null;
  releaseRecognizer(instance);
  toggleFullscreen(false);startButton.disabled=false;stopButton.disabled=true;feedback(message);
}
function visibleModal(){return [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some(e=>!e.closest('[hidden],[inert]')&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');}
function scrollTarget(axis){
  const target=document.elementsFromPoint(innerWidth/2,innerHeight/2).find(e=>!e.closest('#aop-voice-control'));
  for(let e=target;e&&e!==document.body;e=e.parentElement){const st=getComputedStyle(e),value=axis==='x'?st.overflowX:st.overflowY;if(/auto|scroll/.test(value)&&(axis==='x'?e.scrollWidth>e.clientWidth+1:e.scrollHeight>e.clientHeight+1))return e;}
  return document.scrollingElement;
}
function execute(command){
  if(command.type==='stop'){stop('شنیدن فرمان‌ها متوقف شد.');return 'شنیدن متوقف شد.';}
  if(['quest-title','quest-field','quest-confirm','quest-cancel'].includes(command.type)){
    const dialogs=[...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(e=>!e.closest('[hidden],[inert]')&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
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
  if(command.type==='subroute'){
    const token=generation, navigation=pendingNavigation;
    location.hash='#/'+command.route;
    const deadline=performance.now()+5000;
    function attempt(){
      if(document.hidden||(!active&&!manualMode)||token!==generation||navigation!==pendingNavigation||location.hash!=='#/'+command.route||visibleModal())return;
      if(document.querySelector('.aop-fs-page')){feedback('آینده‌نگری باز است.');return;}
      const entry=document.querySelector('.aop-route-magicbox .aop-magic-cell.is-open');
      if(entry&&!entry.disabled){entry.click();feedback('آینده‌نگری باز شد.');return;}
      if(performance.now()<deadline)requestAnimationFrame(attempt);else feedback('این زیربخش در دسترس نبود؛ دوباره تلاش کنید.');
    }
    requestAnimationFrame(attempt);return 'در حال باز کردن آینده‌نگری…';
  }
  if(command.type==='navigate-target'){
    const token=generation, navigation=pendingNavigation, route=command.route;
    location.hash='#/'+route;
    const deadline=performance.now()+5000;
    // Allow React to render before resolving; use exactly the normal confirmation path.
    let readyAt=performance.now()+180;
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
  if(command.type==='guide'){panel.hidden=false;panel.querySelector('details').open=true;return 'راهنمای فرمان صوتی باز شد.';}
  if(command.type==='close-panel'){panel.hidden=true;return 'پنل صوتی بسته شد.';}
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
  if(error==='not-allowed'||error==='service-not-allowed')return 'دسترسی میکروفون یا سرویس گفتار مسدود است. مجوز میکروفون را در تنظیمات مرورگر، سایت و دستگاه بررسی کنید.';
  if(error==='audio-capture')return 'میکروفون در دسترس نیست؛ تنظیمات و برنامه‌های دیگر را بررسی کنید.';
  if(error==='network')return 'اتصال سرویس تشخیص گفتار برقرار نشد؛ اینترنت و پشتیبانی مرورگر را بررسی کنید.';
  if(error==='language-not-supported')return 'تشخیص گفتار فارسی در این مرورگر یا سرویس پشتیبانی نمی‌شود.';
  return 'تشخیص گفتار متوقف شد؛ مجوز میکروفون و پشتیبانی مرورگر را بررسی کنید.';
}
function showManual(message){
  /* مسیر دکمهٔ هدر نباید پنل را باز کند؛ پیام در ناحیهٔ زنده اعلام می‌شود و
     پنل فقط اگر از قبل باز بوده همان‌جا می‌ماند. */
  manualMode=true;
  if(!panel.hidden){$('.vc-manual').hidden=false;}
  feedback(message);
}
function start(){
  if(active)return;
  if(!window.isSecureContext){showManual('فعال‌سازی میکروفون به HTTPS یا localhost نیاز دارد.');return;}
  const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!Speech){showManual('تشخیص گفتار در این مرورگر در دسترس نیست. فرمان را بنویسید یا مرورگر پشتیبانی‌شده را امتحان کنید.');return;}
  try{const policy=document.permissionsPolicy||document.featurePolicy;if(policy?.allowsFeature&&!policy.allowsFeature('microphone')){showManual('این قاب اجازهٔ استفاده از میکروفون ندارد؛ سایت را مستقیماً در مرورگر باز کنید.');return;}}catch(_){}
  const token=++generation;
  active=true;manualMode=false;$('.vc-manual').hidden=true;lastCommand='';lastAt=0;
  let firstStart=true,failures=0,lastActivity=performance.now(),speaking=false;
  function valid(instance){return token===generation&&active&&recognition===instance;}
  function retry(instance,reason){
    if(!valid(instance))return;
    clearTimeout(startupTimer);recognition=null;releaseRecognizer(instance);speaking=false;
    if(reason!=='silence'&&reason!=='idle'&&reason!=='ended')failures++;
    if(failures>3){const message='ارتباط سرویس گفتار برقرار نماند؛ دوباره فعال کنید یا مجوز مرورگر را بررسی کنید.';stop(message);showManual(message);return;}
    setStatus('در حال اتصال دوبارهٔ میکروفون…');
    clearTimeout(restartTimer);
    restartTimer=setTimeout(connect,Math.max(RESTART_DELAY_MS,reason==='network'?Math.min(2000,500*failures):0));
  }
  function connect(){
    restartTimer=0;
    if(token!==generation||!active)return;
    let instance;
    try{instance=new Speech();}catch(_){stop('راه‌اندازی تشخیص گفتار ممکن نشد؛ دوباره تلاش کنید.');return;}
    recognition=instance;speaking=false;lastActivity=performance.now();
    instance.lang='fa-IR';instance.continuous=true;instance.interimResults=INTERIM_ENABLED;instance.maxAlternatives=3;
    let startedAt=0,heard=false;
    instance.onstart=()=>{
      if(!valid(instance))return;
      clearTimeout(startupTimer);clearTimeout(dictationArmTimer);dictationArmTimer=0;startedAt=lastActivity=performance.now();setStatus('در حال شنیدن فرمان فارسی…');
      if(dictation)dictationState(dictation.el,'دیکته روشن است؛ متن را بگویید و برای پایان بگویید «پایان دیکته».');
      if(firstStart){firstStart=false;const wasFocused=panel.contains(document.activeElement);panel.hidden=true;if(wasFocused)document.querySelector('.aop-menu-trigger')?.focus({preventScroll:true});}
    };
    instance.onaudiostart=()=>{if(valid(instance))lastActivity=performance.now();};
    instance.onspeechstart=()=>{if(valid(instance)){speaking=true;lastActivity=performance.now();}};
    instance.onspeechend=()=>{if(valid(instance)){speaking=false;lastActivity=performance.now();}};
    instance.onnomatch=()=>{if(valid(instance))lastActivity=performance.now();};
    instance.onresult=event=>{if(!valid(instance))return;lastActivity=performance.now();failures=0;heard=true;interimPreview(event);handleResult(event);};
    instance.onerror=event=>{
      if(!valid(instance))return;
      const err=event.error||'';
      if(err==='no-speech'){failures=0;retry(instance,'silence');return;}
      if(err==='network'||err==='aborted'){retry(instance,err);return;}
      const message=errorMessage(err);stop(message);showManual(message);
    };
    instance.onend=()=>{
      if(!valid(instance))return;
      const healthy=heard||(startedAt&&performance.now()-startedAt>=2000);
      if(healthy)failures=0;
      retry(instance,healthy?'ended':'early-end');
    };
    startupTimer=setTimeout(()=>retry(instance,'startup-timeout'),12000);
    try{instance.start();}catch(_){retry(instance,'start-failed');}
  }
  startButton.disabled=true;stopButton.disabled=false;toggleFullscreen(true);setStatus('درخواست مجوز میکروفون ارسال شد؛ پیام مرورگر را تأیید کنید.');
  connect();
  if(active&&token===generation)heartbeatTimer=setInterval(()=>{
    const instance=recognition;
    if(token!==generation||!active||!instance)return;
    if((!speaking&&performance.now()-lastActivity>45000)||performance.now()-lastActivity>90000)retry(instance,'idle');
  },5000);
}
// Shows what was heard while the engine is still finalising. Nothing is executed here:
// execute() only ever runs on a final result, so a half-heard phrase can never act.
function interimPreview(event){
  if(!INTERIM_ENABLED||dictation||targetState||tutorialStep)return false;
  const result=event.results&&event.results[event.resultIndex];
  if(!result||result.isFinal)return false;
  const phrase=String(result[0]&&result[0].transcript||'').trim();
  if(phrase.length<INTERIM_MIN_CHARS)return false;
  lastText.textContent=phrase;
  const current=parseVoiceCommand(phrase);
  setStatus(current?'در حال اجرا: «'+phrase+'»':'شنیدم: «'+phrase+'»');
  return true;
}
function handleResult(event){
    if(!active&&!manualMode)return;
    for(let i=event.resultIndex;i<event.results.length;i++){
      const result=event.results[i];if(!result.isFinal||!result[0])continue;
      const phrase=String(result[0].transcript||'').trim().slice(0,dictation?350:140);lastText.textContent=phrase||'—';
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
      if(!command){const alternative=!visibleModal()?safeSpeechAlternative(result):null;if(alternative){lastText.textContent=alternative.phrase;feedback(execute(alternative.command));continue;}feedback('فرمان شناخته نشد؛ نام دکمه یا بخش را واضح‌تر بگویید.');continue;}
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
function offerPrompt(){
  if(promptDone||document.hidden||document.readyState!=='complete'||!document.querySelector('#aop-main main'))return;
  if(readConsent()){promptDone=true;return;}
  if(document.documentElement.classList.contains('aop-fullscreen-required')||document.documentElement.classList.contains('aop-start-choice-active')||visibleModal())return;
  promptDone=true;if(promptObserver){promptObserver.disconnect();promptObserver=null;}consent.hidden=false;
}
function schedulePrompt(){if(promptDone||promptTimer)return;promptTimer=setTimeout(()=>{promptTimer=null;offerPrompt();},1200);}
function watchPrompt(){if(promptDone||promptObserver)return;promptObserver=new MutationObserver(schedulePrompt);promptObserver.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['class','hidden','aria-modal','inert']});schedulePrompt();}
watchPrompt();window.addEventListener('load',schedulePrompt,{once:true});document.addEventListener('visibilitychange',schedulePrompt);
window.addEventListener('pageshow',event=>{if(event.persisted){promptDone=false;watchPrompt();}});
$('.vc-consent-dismiss').addEventListener('click',()=>{writeConsent('dismissed');closePromptAndRestoreFocus();});
$('.vc-consent-accept').addEventListener('click',()=>{writeConsent('accepted');finishPrompt();panel.hidden=false;start();const s=$('.vc-start');if(s&&typeof s.focus==='function'){try{s.focus({preventScroll:true});}catch(_){}}});
/* دکمهٔ «فرمان صوتی» در هدر یک کلید دوحالته است: یک بار زدن = روشن، دفعهٔ بعد = خاموش.
   کاربرها اینجا هیچ مودالی نباید ببینند — نه رضایت‌نامهٔ قبلی، نه پنل کنترل.
   (پنل و رضایت‌نامه فقط از مسیرهای صریح قبلی مثل دکمه‌های منو باز می‌شوند.) */
window.addEventListener('aop:voice-open',()=>{
  if(active){stop('میکروفون خاموش شد.');return;}
  finishPrompt();        // رضایت پیشین را ببند
  consent.hidden=true;   // و دیگر نشانش نده
  start();               // مستقیم روشن کن
});
$('.vc-close').addEventListener('click',()=>{panel.hidden=true;restoreFocus();});
startButton.addEventListener('click',start);stopButton.addEventListener('click',()=>stop());
window.addEventListener('aop:voice-stop',()=>stop('شنیدن فرمان‌ها متوقف شد.'));
window.addEventListener('keydown',e=>{if(e.ctrlKey&&e.shiftKey&&e.code==='KeyM'&&active){e.preventDefault();stop('شنیدن فرمان‌ها متوقف شد.');}});
document.addEventListener('visibilitychange',()=>{if(document.hidden)endDictation('دیکته به دلیل پنهان شدن برگه متوقف شد.');if(!document.hidden||!active)return;setTimeout(()=>{if(document.hidden&&active)stop('به دلیل پنهان شدن برگه، شنیدن متوقف شد.');},1500);});
window.addEventListener('hashchange',()=>{endDictation('دیکته با تغییر بخش متوقف شد.');if(location.hash!=='#/quests')delete window.AOPVoiceQuestDraft;if(targetState)closeTarget();});
window.addEventListener('pagehide',()=>{stop();});
