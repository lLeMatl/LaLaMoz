/* Read-only guided tour; one automatic presentation per browser generation. */
(function () {
  'use strict';
  const key = 'aop.site-tour.v1';
  const steps = [
    ['home', 'خانه و برنامهٔ امروز', 'از دکمهٔ خانه به برنامهٔ امروز برگرد. اینجا کارهای نزدیک و خلاصهٔ پیشرفتت را می‌بینی.'],
    ['player', 'بازیکن و رشد شخصیت', 'از بازیکن، سطح و امتیازهایت را ببین. امتیازهای آزاد را برای رشد ویژگی‌ها و مهارت‌ها خرج کن.'],
    ['quests', 'مأموریت‌های قابل انجام', 'از مأموریت‌ها کار تازه بساز و موعدش را مشخص کن. فقط وقتی انجام شد، تکمیلش کن.'],
    ['quests', 'کارت STATS؛ عملکرد کلی', 'این کارت تعداد مأموریت‌های کل، در انتظار و تکمیل‌شده را نشان می‌دهد؛ نرخ موفقیت هم از همین داده‌هاست.'],
    ['goals', 'نقشهٔ ذهنی و هدف‌ها', 'از هدف‌ها، نقشه و فهرست هدف‌ها را باز کن. هر هدف را به کارهای کوچک و قابل انجام تبدیل کن.'],
    ['health', 'سلامت روزانه', 'از سلامت، آب، خواب، خوراک و فعالیتت را ثبت کن. مقدار غذا را هم بنویس تا برآورد دقیق‌تر باشد.'],
    ['workout', 'ورزش با وزن بدن', 'برنامه‌ها را با بخش بدن و سطح فیلتر کن. پیش‌نمایش را ببین و برنامهٔ مناسب خودت را انتخاب کن. ورود به این صفحه از کارت TRAINING PLAN در سلامت است.'],
    ['inventory', 'انبار و آمار', 'با این زبانه‌ها بین دارایی‌ها و آمار پیشرفت جابه‌جا شو؛ بدون تغییر اطلاعات ذخیره‌شده.'],
    ['ai', 'چت؛ درخواست تا اجرا', 'در این کادر طبیعی بنویس: «برای امروز دو مأموریت بساز». نتیجه را بررسی کن؛ کار حساس تأیید می‌خواهد.'],
    ['magicbox', 'جعبهٔ جادویی', 'این خانهٔ باز، ورودی مینی اکسل است. خانه‌هایی که قفل دارند هنوز در دسترس نیستند.'],
    ['magicbox', 'مینی اکسل و پرامپت جدول', 'اینجا بگو جدول چه بسازد؛ مثلاً «A2 تا A5 نام درس‌ها، B خالی». فرمول‌ها زنده محاسبه می‌شوند.'],
    ['settings', 'ظاهر و تنظیمات', 'از این کنترل، نرمی گوشه‌ها را انتخاب کن. تغییر فوراً اعمال و در همین مرورگر ذخیره می‌شود.'],
    ['settings', 'پشتیبان و ادامهٔ راه', 'با این کارت، فایل پشتیبان بگیر. پیش از تعویض دستگاه یا پاک‌کردن داده‌های مرورگر، آن را ذخیره کن.']
  ];
  const groups = [
    {title:'شروع و مأموریت‌ها',start:0,end:3},
    {title:'هدف، سلامت و تمرین',start:4,end:6},
    {title:'انبار، چت و جعبه',start:7,end:9},
    {title:'جدول و تنظیمات',start:10,end:12}
  ];
  let eligible = false, seen = false, active = false, timer, cleanup;
  try { seen = localStorage.getItem(key) === 'seen'; } catch (_) {}
  /* #aop-fullscreen-gate یک بار که ساخته شود در DOM می‌ماند و بسته‌شدنش با
     حذفِ کلاسِ is-open است (fullscreen-gate.js:113 — attribute‌ی hidden هیچ‌وقت
     روی آن تنظیم نمی‌شود؛ start-choice.css:58/62 با display:none/flex کار می‌کند).
     پس «:not([hidden])» همیشه true بود: کاربری که «ادامه بدون تمام‌صفحه» را زد،
     دیگر هرگز پرسش راهنما را نمی‌دید — و test_site_tour روی ۲۰ ثانیه می‌مرد.
     نشانهٔ درست همان .is-open است (هم‌راستا با آنچه install-prompt.js با
     getClientRects() می‌سنجد). شرطِ aop-fullscreen-required بالارای همان hide()
     پاک می‌شود، پس دست‌نخورده ماند. */
  function blocked() {
    /* هر چیزی که «یک لایه باز است» حساب می‌شود: گیت تمام‌صفحه، مودال‌های React،
       بنر نصب، پرسش رضایت صدا و خود تور. بدون این شرط، پرسش راهنما می‌توانست روی
       گیت تمام‌صفحه بنشیند — همان «دو مودال پشت‌سرهم» که گزارش QA گرفته بود. */
    return document.hidden || !document.querySelector('main') ||
      document.documentElement.classList.contains('aop-fullscreen-required') ||
      !!document.querySelector('#aop-fullscreen-gate.is-open,.aop-tour-ask,.aop-site-tour,.aop-install-dialog[open],.vc-consent-layer:not([hidden])') ||
      [...document.querySelectorAll('[role="dialog"],.aop-quest-reward,.aop-menu-layer')].some(el => el.getBoundingClientRect().width && getComputedStyle(el).visibility !== 'hidden') ||
      document.body.innerText.includes('SYSTEM BOOT') ||
      /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
  }
  /* بند ۲ گزارش QA: تور نباید خودش باز شود. اول یک پرسش کوچک می‌آید
     («راهنمای کوتاه را ببینم؟») و فقط اگر کاربر «بله» را زد، تور شروع می‌شود.
     یک بار «نه» = دیگر پرسیده نمی‌شود (کلید seen). */
  var askKey = key + '.asked';
  function askedAlready() { try { return localStorage.getItem(askKey) === 'yes'; } catch (_) { return false; } }
  function markAsked() { try { localStorage.setItem(askKey, 'yes'); } catch (_) {} }
  function schedule() {
    if (seen || active || !eligible || timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (blocked()) { schedule(); return; }
      if (askedAlready()) { start(); return; }   // پاسخ قبلی «بله» بود
      ask();
    }, 1600);
  }
  var asker = null;
  function ask() {
    if (asker || active || seen) return;
    markAsked();
    var layer = document.createElement('div');
    layer.className = 'aop-tour-ask';
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'false');
    layer.setAttribute('aria-labelledby', 'aop-tour-ask-title');
    layer.innerHTML = '<p id="aop-tour-ask-title" class="aop-tour-ask-text">راهنمای کوتاهی از بخش‌ها ببینیم؟ هر وقت خواستی می‌توانی رد کنی.</p>' +
      '<div class="aop-tour-ask-actions">' +
      '<button type="button" data-ask="yes">بله، نشانم بده</button>' +
      '<button type="button" data-ask="no">نه، خودم می‌گردم</button>' +
      '</div>';
    document.body.appendChild(layer);
    asker = layer;
    function close(accept) {
      if (asker) { asker.remove(); asker = null; }
      try { localStorage.removeItem(askKey); } catch (_) {}
      if (accept) { try { localStorage.setItem(askKey, 'yes'); } catch (_) {} start(); }
      else { seen = true; try { localStorage.setItem(key, 'seen'); } catch (_) {} }
    }
    layer.querySelector('[data-ask="yes"]').addEventListener('click', function () { close(true); });
    layer.querySelector('[data-ask="no"]').addEventListener('click', function () { close(false); });
    layer.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); close(false); }
    });
    var yes = layer.querySelector('[data-ask="yes"]');
    if (yes && yes.focus) { try { yes.focus({ preventScroll: true }); } catch (_) {} }
  }
  function start() {
    if (active) return;
    clearTimeout(timer); timer = null;
    active = true; seen = true;
    document.documentElement.classList.add('aop-tour-active');
    try { localStorage.setItem(key, 'seen'); } catch (_) {}
    const original = location.hash, scroll = window.scrollY, focus = document.activeElement;
    const viewportEvents=window.visualViewport;
    const layer = document.createElement('div'); layer.className = 'aop-site-tour';
    const ring = document.createElement('div'); ring.className = 'aop-site-tour-ring'; ring.setAttribute('aria-hidden', 'true');
    const tip = document.createElement('section'); tip.className = 'aop-site-tour-tip';
    tip.setAttribute('role', 'dialog'); tip.setAttribute('aria-modal', 'true'); tip.setAttribute('aria-labelledby', 'aop-tour-title');
    tip.setAttribute('aria-describedby','aop-tour-body');
    tip.innerHTML = '<div class="aop-site-tour-top"><p class="aop-site-tour-count" aria-live="polite"></p><button type="button" data-action="menu" aria-label="فهرست راهنما">بخش‌ها</button><button type="button" data-action="skip" aria-label="بستن راهنما">رد کردن ×</button></div><progress max="13" value="1" aria-label="پیشرفت راهنما"></progress><span class="aop-site-tour-kind"></span><h2 id="aop-tour-title" tabindex="-1"></h2><p id="aop-tour-body" class="aop-site-tour-body"></p><div class="aop-site-tour-picker" hidden></div><p class="aop-site-tour-status" role="status"></p><div class="aop-site-tour-actions"><button type="button" data-action="prev" aria-keyshortcuts="ArrowRight">→ قبلی</button><button type="button" data-action="next" aria-keyshortcuts="ArrowLeft">بعدی ←</button></div>';

    // Header and navigation never scroll out of reach. Only instructional content
    // may scroll when an actual target leaves too little room for the panel.
    const content=document.createElement('div');content.className='aop-site-tour-content';
    const header=tip.querySelector('.aop-site-tour-top'),actions=tip.querySelector('.aop-site-tour-actions');
    [...tip.children].filter(el=>el!==header&&el!==actions).forEach(el=>content.append(el));
    header.after(content);
    const pointer=document.createElement('div');pointer.className='aop-site-tour-pointer';pointer.hidden=true;pointer.setAttribute('aria-hidden','true');
    layer.append(ring, pointer, tip); document.body.appendChild(layer);
    if(typeof layer.showPopover==='function'){layer.setAttribute('popover','manual');layer.showPopover();}
    const roots = [...document.body.children].filter(el => el !== layer && el instanceof HTMLElement && !['SCRIPT','STYLE','LINK'].includes(el.tagName));
    const inert = roots.map(el => [el, el.inert]); roots.forEach(el => { el.inert = true; });
    let step = 0, choosing = true, frame, observer, targetObserver, tipObserver, trackingFrame;
    const anchors = [
      '[data-aop-page="home"]', '[data-aop-page="player"]', '[data-aop-page="quests"]', '@stats',
      '[data-aop-page="goals"]', '[data-aop-page="health"]', '.aw-filters', '.aop-unified-tabs', '.aop-composer',
      '.aop-magic-cell.is-open', '.aop-fs-composer', '.aop-corner-settings', '@backup'
    ];
    const FA='۰۱۲۳۴۵۶۷۸۹';
    const toFa=n=>String(n).replace(/\d/g,d=>FA[+d]);
    let target = null, waiting = false, deadline = 0, readiness;
    function resolveTarget() {
      if (location.hash.replace(/^#\/?/, '') !== steps[step][0]) return null;
      if (anchors[step] === '.aop-fs-composer' && !document.querySelector('.aop-fs-page')) {
        document.querySelector('.aop-magic-cell.is-open')?.click();
        return null;
      }
      if (anchors[step] === '@stats') return [...document.querySelectorAll('main .frame')].find(el=>[...el.querySelectorAll('.tech')].some(t=>t.textContent.trim()==='STATS')) || null;
      if (anchors[step] === '@backup') return [...document.querySelectorAll('main button')].find(el => el.textContent.includes('دانلود پشتیبان'))?.closest('.hair') || null;
      return document.querySelector(anchors[step]);
    }
    const groupForStep=()=>groups.find(g=>step>=g.start&&step<=g.end);
    const picker=tip.querySelector('.aop-site-tour-picker');
    groups.forEach((group,index)=>{
      const button=document.createElement('button');button.type='button';button.dataset.group=String(index);
      const title=document.createElement('strong');title.textContent=group.title;
      const detail=document.createElement('span');detail.textContent=toFa(group.end-group.start+1)+' مرحلهٔ کوتاه';
      button.append(title,detail);picker.appendChild(button);
    });
    function showMenu(){
      choosing=true;pointer.hidden=true;layer.classList.add('is-picker');waiting=false;target=null;clearInterval(readiness);targetObserver?.disconnect();ring.hidden=true;
      tip.dataset.mode='menu';tip.dataset.side='none';tip.dataset.step='menu';
      /* در حالت انتخاب بخش، شمارنده معنا ندارد؛ متن باید کامل و بی‌جای‌نگهدار باشد. */
      tip.querySelector('.aop-site-tour-count').textContent='راهنمای تعاملی';
      tip.querySelector('h2').textContent='از کجا شروع کنیم؟';
      tip.querySelector('.aop-site-tour-body').textContent='هر بخش ۳ تا ۴ مرحله دارد. بخش دلخواهت را انتخاب کن؛ هیچ اطلاعاتی تغییر نمی‌کند.';
      tip.querySelector('.aop-site-tour-status').textContent='';
      picker.hidden=false;
      tip.querySelector('h2').focus({preventScroll:true});position();
    }
    function advance(){if(choosing||waiting)return;const group=groupForStep();if(step===group.end)showMenu();else{step++;render();}}
    const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
    function viewportBounds(){
      const vv=window.visualViewport,style=getComputedStyle(layer);
      const width=vv?.width||document.documentElement.clientWidth||innerWidth;
      const height=vv?.height||innerHeight;
      const x=vv?.offsetLeft||0,y=vv?.offsetTop||0;
      return {l:x+12+(parseFloat(style.paddingLeft)||0),r:x+width-12-(parseFloat(style.paddingRight)||0),
        t:y+12+(parseFloat(style.paddingTop)||0),b:y+height-12-(parseFloat(style.paddingBottom)||0)};
    }
    const schedulePosition=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(position);};
    function position() {
      if (!active) return;
      const bounds=viewportBounds(),w=Math.max(1,bounds.r-bounds.l),h=Math.max(1,bounds.b-bounds.t);
      Object.assign(tip.style,{width:Math.min(352,w)+'px',maxHeight:h+'px',overflowY:'visible'});
      if(choosing){
        pointer.hidden=true;
        tip.style.left=(bounds.l+(w-tip.offsetWidth)/2)+'px';
        tip.style.top=(bounds.t+Math.max(0,(h-tip.offsetHeight)/2))+'px';return;
      }
      const found = resolveTarget();
      if (!found || !found.getBoundingClientRect().width) {
        ring.hidden = true;pointer.hidden=true;
        tip.style.left=(bounds.l+(w-tip.offsetWidth)/2)+'px';
        tip.style.top=(bounds.t+Math.max(0,(h-tip.offsetHeight)/2))+'px';
        if (waiting && Date.now() > deadline) {
          waiting = false; clearInterval(readiness);
          tip.querySelector('.aop-site-tour-status').textContent = 'این قسمت فعلاً در دسترس نیست؛ می‌توانی به مرحلهٔ بعد بروی.';
          tip.querySelector('[data-action="next"]').disabled = false;
        }
        return;
      }
      const changed = target !== found; target = found;
      if(changed){
        targetObserver?.disconnect();
        if(typeof ResizeObserver!=='undefined'){
          targetObserver=new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(position);});
          targetObserver.observe(target);
        }
      }
      const currentRect = target.getBoundingClientRect();
      const outside = currentRect.bottom < bounds.t || currentRect.top > bounds.b;
      if (waiting || changed || outside) {
        target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
        waiting = false; clearInterval(readiness);
        tip.querySelector('.aop-site-tour-status').textContent = '';
        tip.querySelector('[data-action="next"]').disabled = false;
      }
      const r = target.getBoundingClientRect(), pad = 0;
      // Clip the actual target, never move a guessed rectangle to the screen edge.
      const box = {l:Math.max(bounds.l,r.left-pad),t:Math.max(bounds.t,r.top-pad),r:Math.min(bounds.r,r.right+pad),b:Math.min(bounds.b,r.bottom+pad)};
      ring.hidden = box.r <= box.l || box.b <= box.t;
      if (ring.hidden) {
        pointer.hidden=true;
        tip.querySelector('.aop-site-tour-status').textContent='این قسمت بیرون از محدودهٔ دید است؛ صفحه‌کلید را ببند یا اندازهٔ صفحه را تغییر بده.';
        tip.style.left=(bounds.l+(w-tip.offsetWidth)/2)+'px';
        tip.style.top=(bounds.t+Math.max(0,(h-tip.offsetHeight)/2))+'px';return;
      }
      tip.querySelector('.aop-site-tour-status').textContent='';
      Object.assign(ring.style,{left:box.l+'px',top:box.t+'px',width:(box.r-box.l)+'px',height:(box.b-box.t)+'px'});
      ring.dataset.target = anchors[step];
      const gap = 14, tw = tip.getBoundingClientRect().width;
      const sideRoom = Math.max(box.l-bounds.l,bounds.r-box.r);
      const verticalRoom = Math.max(box.t-bounds.t-gap,bounds.b-box.b-gap);
      if (sideRoom < tw+gap && verticalRoom >= Math.min(180,h) && tip.offsetHeight > verticalRoom) {
        tip.style.maxHeight=verticalRoom+'px';
        tip.style.overflowY='visible';
      }
      const th = tip.getBoundingClientRect().height;
      const cx = (box.l+box.r)/2, cy = (box.t+box.b)/2;
      const choices = [
        ['bottom',cx-tw/2,box.b+gap],['top',cx-tw/2,box.t-th-gap],
        ['left',box.l-tw-gap,cy-th/2],['right',box.r+gap,cy-th/2]
      ].map(([side,x,y])=>{
        const left=clamp(x,bounds.l,bounds.r-tw),top=clamp(y,bounds.t,bounds.b-th);
        const overlap=Math.max(0,Math.min(left+tw,box.r)-Math.max(left,box.l))*Math.max(0,Math.min(top+th,box.b)-Math.max(top,box.t));
        return {side,left,top,overlap,score:overlap*100+Math.abs(left-x)+Math.abs(top-y)};
      }).sort((a,b)=>a.score-b.score);
      const best=choices[0];
      tip.dataset.placement=best.overlap>1?'bounded-fallback':'spotlight';
      Object.assign(tip.style,{left:best.left+'px',top:best.top+'px'});
      tip.dataset.side=best.side;
      tip.style.setProperty('--tour-arrow-x',clamp(cx-best.left,22,tw-22)+'px');
      tip.style.setProperty('--tour-arrow-y',clamp(cy-best.top,22,th-22)+'px');
      pointer.hidden=best.score>=100;
      pointer.dataset.side=best.side;
      const px=best.side==='left'?best.left+tw-6:best.side==='right'?best.left-6:best.left+clamp(cx-best.left,22,tw-22)-6;
      const py=best.side==='top'?best.top+th-6:best.side==='bottom'?best.top-6:best.top+clamp(cy-best.top,22,th-22)-6;
      Object.assign(pointer.style,{left:px+'px',top:py+'px'});

    }
    function render() {
      const [route, title, body] = steps[step];
      choosing=false;layer.classList.remove('is-picker');picker.hidden=true;tip.dataset.mode="step";tip.dataset.side="none";
      clearInterval(readiness); targetObserver?.disconnect(); target=null; waiting=true; deadline=Date.now()+6000;
      ring.hidden=true;pointer.hidden=true;content.scrollTop=0;
      tip.dataset.step=String(step);
      const kind=anchors[step].startsWith('[data-aop-page')?'صفحه':anchors[step]==='@stats'||anchors[step]==='@backup'?'کارت':'ابزار';
      tip.querySelector('.aop-site-tour-kind').textContent=kind;
      tip.dataset.kind=kind;
      tip.querySelector('.aop-site-tour-count').textContent = `${groupForStep().title} · ${toFa(step-groupForStep().start+1)} از ${toFa(groupForStep().end-groupForStep().start+1)}`;
      tip.querySelector('progress').max=groupForStep().end-groupForStep().start+1;tip.querySelector('progress').value=step-groupForStep().start+1;
      tip.querySelector('h2').textContent = title; tip.querySelector('.aop-site-tour-body').textContent = body;
      tip.querySelector('.aop-site-tour-status').textContent='در حال پیدا کردن بخش…';
      tip.querySelector('[data-action="prev"]').disabled = step === groupForStep().start;
      const next=tip.querySelector('[data-action="next"]');next.disabled=true;
      next.textContent = step === groupForStep().end ? 'پایان این بخش' : 'بعدی ←';
      if (location.hash.replace(/^#\/?/, '') !== route) location.hash = '#/' + route;
      if (route === 'magicbox' && anchors[step] === '.aop-magic-cell.is-open') window.dispatchEvent(new Event('aop:magicbox-board'));
      cancelAnimationFrame(frame); frame=requestAnimationFrame(position);
      readiness=setInterval(position,120);
      tip.querySelector('h2').focus({preventScroll:true});
    }
    function close() {
      if (!active) return;
      active = false; document.documentElement.classList.remove('aop-tour-active'); clearInterval(readiness); cancelAnimationFrame(frame);cancelAnimationFrame(trackingFrame); observer.disconnect(); targetObserver?.disconnect();tipObserver?.disconnect();
      window.removeEventListener('resize', schedulePosition); window.removeEventListener('orientationchange',schedulePosition);window.removeEventListener('scroll', schedulePosition, true);
      document.removeEventListener('animationend',position,true);
      viewportEvents?.removeEventListener('resize', schedulePosition);viewportEvents?.removeEventListener('scroll',schedulePosition);
      document.removeEventListener('keydown', keyboard);
      layer.remove(); inert.forEach(([el,value]) => { el.inert = value; });
      location.hash = original;
      requestAnimationFrame(() => { window.scrollTo({top:scroll,behavior:'instant'}); const destination=focus?.isConnected?focus:document.querySelector('main');destination?.focus({preventScroll:true}); });
      cleanup = null;
    }
    function keyboard(e) {
      if (e.defaultPrevented) return;
      if(e.key==='ArrowLeft'&&!choosing&&!waiting){e.preventDefault();advance();return;}
      if(e.key==='ArrowRight'&&!choosing&&step>groupForStep().start){e.preventDefault();step--;render();return;}
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') {
        const buttons = [...tip.querySelectorAll('button:not(:disabled)')].filter(el=>el.getBoundingClientRect().width), at = buttons.indexOf(document.activeElement);
        e.preventDefault(); buttons[at<0?(e.shiftKey?buttons.length-1:0):(at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }
    }
    tip.addEventListener('click', e => {
      const button=e.target.closest('button');if(!button||button.disabled)return;
      if(button.dataset.group!==undefined){step=groups[Number(button.dataset.group)].start;render();return;}
      const action=button.dataset.action;
      if(action==='skip')close();
      else if(action==='menu')showMenu();
      else if(action==='next')advance();
      else if(action==='prev'&&!choosing&&step>groupForStep().start){step--;render();}

    });
    observer = new MutationObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(position); });
    observer.observe(document.querySelector('#root'), {childList:true,subtree:true});
    document.addEventListener('animationend',position,true);
    document.addEventListener('keydown', keyboard); window.addEventListener('resize', schedulePosition);window.addEventListener('orientationchange',schedulePosition);window.addEventListener('scroll', schedulePosition, true);
    viewportEvents?.addEventListener('resize', schedulePosition);viewportEvents?.addEventListener('scroll',schedulePosition);
    if(typeof ResizeObserver!=='undefined'){tipObserver=new ResizeObserver(schedulePosition);tipObserver.observe(tip);}
    document.fonts?.ready.then(()=>{if(active)schedulePosition();});
    // ResizeObserver cannot detect position-only shifts (transforms, expanding
    // siblings, browser scroll animations). Follow the actual DOM rect per frame;
    // only re-layout the overlay when geometry changes, never guessed coordinates.
    let previousGeometry='';
    function trackGeometry(){
      if(!active)return;
      if(!choosing&&target?.isConnected){
        const r=target.getBoundingClientRect(),v=viewportBounds();
        const geometry=[r.x,r.y,r.width,r.height,v.l,v.t,v.r,v.b].join(',');
        if(geometry!==previousGeometry){previousGeometry=geometry;position();}
      }
      trackingFrame=requestAnimationFrame(trackGeometry);
    }
    cleanup = close; showMenu();trackingFrame=requestAnimationFrame(trackGeometry);
  }
  window.AopSiteTour = { update(state) { eligible = !!state?.settings?.onboarded; schedule(); }, close() { cleanup?.(); } };
  window.addEventListener('aop:training', start);
})();
