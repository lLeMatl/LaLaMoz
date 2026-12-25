/*
 * AOP chat refs patch (?v=1) — دکمهٔ «دیدن {بخش}» برای محتوای ساخته‌شده توسط AI
 *
 * وقتی هستهٔ هوش مصنوعی در چت (پاسخ با برچیپ ابزار) یا در لاگ «AI EXECUTION LOG»
 * خانه محتوا می‌سازد — ماموریت، هدف، پروژه، گرهٔ ذهنی، سلامت، مهارت و… — یک
 * دکمهٔ «دیدن {بخش}» کنار همان پیام/ردیف درج می‌شود که با کلیک، بخش مربوطه را
 * باز می‌کند (window.AOP.go → navigate → location.hash).
 *
 * قرارداد:
 *  - بدون دست زدن به app.js/state/localStorage: فقط DOM را رصد می‌کند
 *    (MutationObserver + debounce با requestAnimationFrame؛ الگوی chat-copy.js).
 *  - idempotent: علامت data-aop-refs روی footer و data-aop-ref روی دکمه‌ها؛
 *    اسکن مجدد دکمهٔ تکراری نمی‌سازد (محافظ حلقهٔ رصد — ریشهٔ chat-freeze).
 *  - مسیر از متن برچیپ/ردیف استنباط می‌شود؛ برچسب‌های فقط-خواندنی skip می‌شوند.
 *  - قابلیت تست: window.AOPChatRefs = { routeForLabel, go }.
 */
(function (root) {
  'use strict';
  if (root.AOPChatRefs) return;

  /* ---------- پیشوندهایی که محتوایی نمی‌سازند (skip) ---------- */
  var SKIP = [
    'به‌روزرسانی',          // remember — چیزی برای دیدن نمی‌سازد
    'خواندن اطلاعات بخش',   // read_site_section — فقط خواندن است
    'ابزار نامعتبر',
    'خطای ابزار'            // خطای اجرای Ga — محتوایی ساخته نشده
  ];

  /* ---------- نقشهٔ برچسب ابزار → مسیر (route)؛ ترتیب مهم است ---------- */
  var RULES = [
    // ماموریت‌ها
    ['ساخت ماموریت', 'quests'],
    ['تکمیل', 'quests'], // تکمیل «…» / تکمیل تکراری / تکمیل ناموفق
    ['تنظیم سختی', 'quests'],       // تنظیم سختی → … / تنظیم سختی ناموفق
    ['غیرفعال', 'quests'],
    // اهداف
    ['ساخت هدف', 'goals'],
    ['هدف از گره', 'goals'],
    ['هدف موجود', 'goals'],
    ['تبدیل گره', 'goals'],
    // پروژه‌ها
    ['ساخت پروژه', 'dungeons'],
    ['افزودن مرحله', 'dungeons'],
    // نقشهٔ ذهنی
    ['گره نقشهٔ ذهنی', 'mind'],
    // سلامت
    ['ثبت سلامت', 'health'],
    ['وعده', 'health'],
    // بازیکن
    ['افزایش', 'player'],
    ['تخصیص', 'player'],            // تخصیص ناموفق
    ['پیشنهاد کلاس', 'player'],
    // مهارت‌ها
    ['ارتقای', 'skills'],           // ارتقای مهارت «…» / ارتقای ناموفق
    // آمار
    ['گزارش روزانه', 'stats'],
    ['گزارش هفتگی', 'stats'],
    // پیشنهادها (کارت AI PROPOSALS در خانه)
    ['پیشنهاد:', 'home'],
    // انبار (کسر سکه — pending یا اجراشده؛ دفترچهٔ سکه در انبار است)
    ['کسر', 'inventory']
  ];

  var ROUTE_FA = {
    quests: 'ماموریت‌ها',
    goals: 'اهداف',
    dungeons: 'پروژه‌ها',
    mind: 'نقشهٔ ذهنی',
    health: 'سلامت',
    player: 'بازیکن',
    skills: 'مهارت‌ها',
    stats: 'آمار',
    inventory: 'انبار',
    home: 'پیشنهادها'
  };

  var PENDING_PREFIX = 'در انتظار تایید: '; // پیشوند ردیف‌های pending در لاگ خانه
  var LOG_HEAD = 'AI EXECUTION LOG';

  function trim(s) {
    return String(s == null ? '' : s).replace(/^\s+|\s+$/g, '');
  }

  /* برچسب (label) ابزار/ردیف → مسیر بخش؛ null یعنی دکمه لازم نیست. */
  function routeForLabel(label) {
    var t = trim(label);
    if (t.indexOf(PENDING_PREFIX) === 0) t = trim(t.slice(PENDING_PREFIX.length));
    if (!t) return null;
    for (var i = 0; i < SKIP.length; i++) {
      if (t.indexOf(SKIP[i]) === 0) return null;
    }
    for (var j = 0; j < RULES.length; j++) {
      if (t.indexOf(RULES[j][0]) === 0) return RULES[j][1];
    }
    return null;
  }

  /* باز کردن بخش: AOP.go (اسکرول+state) → AOP.navigate (فقط hash) → hash خام. */
  function go(route) {
    if (!route) return;
    try {
      if (root.AOP && typeof root.AOP.go === 'function') { root.AOP.go(route); return; }
      if (root.AOP && typeof root.AOP.navigate === 'function') { root.AOP.navigate(route); return; }
    } catch (_) { /* به fallback پایین می‌رویم */ }
    try { root.location.hash = route; } catch (_) { /* ناوبری در دسترس نیست */ }
  }

  root.AOPChatRefs = { routeForLabel: routeForLabel, go: go, version: 'refs-1' };

  /* ---------- بخش DOM (در تست‌های vm بدون document اجرا نمی‌شود) ---------- */
  if (!root.document) return;

  var bootTries = 0;
  function boot() {
    var doc = root.document;
    if (!doc.body) {
      if (bootTries++ < 200 && typeof root.setTimeout === 'function') root.setTimeout(boot, 50);
      return;
    }
    watch(doc);
  }

  function makeBtn(route) {
    var doc = root.document;
    var fa = ROUTE_FA[route] || route;
    var b = doc.createElement('button');
    b.type = 'button';
    b.className = 'btn aop-ref';
    b.setAttribute('data-aop-ref', route);
    b.setAttribute('aria-label', 'دیدن ' + fa);
    b.setAttribute('title', 'دیدن ' + fa);
    b.appendChild(doc.createTextNode('دیدن ' + fa));
    var arrow = doc.createElement('span');
    arrow.className = 'aop-jump-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    b.appendChild(arrow);
    b.addEventListener('click', function (ev) {
      try { ev.preventDefault(); ev.stopPropagation(); } catch (_) { /* بدون اثر */ }
      go(route);
    });
    return b;
  }

  function setMark(el, v) {
    if (el.getAttribute('data-aop-refs') !== v) el.setAttribute('data-aop-refs', v);
  }

  function dropRefs(container) {
    var old = container.querySelectorAll('[data-aop-ref]');
    for (var i = old.length - 1; i >= 0; i--) {
      var p = old[i].parentNode;
      if (p) p.removeChild(old[i]);
    }
    return old.length;
  }

  /* فوتر پاسخ AI: برچیپ‌های .aop-tools → مسیرهای یکتا (حداکثر ۳) → دکمه قبل از کپی. */
  function syncFoot(foot) {
    var marker = foot.getAttribute('data-aop-refs');
    if (marker === 'none') return; // پردازش شده؛ برچیپی برای مسیر نداشت
    var existing = foot.querySelectorAll('[data-aop-ref]');
    if (marker === 'done' && existing.length > 0) return; // قبلاً درج شده

    var routes = [];
    var tools = foot.querySelector('.aop-tools');
    if (tools) {
      var kids = tools.children;
      for (var i = 0; i < kids.length; i++) {
        var r = routeForLabel(kids[i].textContent);
        if (r && routes.indexOf(r) === -1) routes.push(r);
        if (routes.length >= 3) break;
      }
    }
    dropRefs(foot); // پاک‌سازی دکمه‌های کهنه در صورت بازسازی React
    if (!routes.length) { setMark(foot, 'none'); return; }

    var copy = foot.querySelector('.aop-copy');
    for (var j = 0; j < routes.length; j++) {
      var btn = makeBtn(routes[j]);
      if (copy && copy.parentNode === foot) foot.insertBefore(btn, copy);
      else foot.appendChild(btn);
    }
    setMark(foot, 'done');
  }

  /* ردیف لاگ خانه: متن span.flex-1 (با پیشوند pending) → دکمهٔ انتهای li. */
  function syncRow(li) {
    var labelEl = li.querySelector('span.flex-1');
    if (!labelEl) return;
    var route = routeForLabel(labelEl.textContent);
    var existing = li.querySelectorAll('[data-aop-ref]');
    if (!route) {
      if (existing.length) dropRefs(li);
      return;
    }
    // برچسب ردیف با کلید index عوض می‌شود؛ اگر مسیر فرق کرد دکمه را بازسازی کن.
    if (existing.length === 1 && existing[0].getAttribute('data-aop-ref') === route) return;
    dropRefs(li);
    li.appendChild(makeBtn(route));
  }

  function scan(doc) {
    var feet = doc.querySelectorAll('.aop-bubble-foot');
    for (var i = 0; i < feet.length; i++) syncFoot(feet[i]);
    var heads = doc.querySelectorAll('span.tech');
    for (var h = 0; h < heads.length; h++) {
      if (trim(heads[h].textContent) !== LOG_HEAD) continue;
      var sec = heads[h].closest ? heads[h].closest('section') : null;
      if (!sec) continue;
      var rows = sec.querySelectorAll('ul > li');
      for (var r = 0; r < rows.length; r++) syncRow(rows[r]);
      break; // فقط یک لاگ «AI EXECUTION LOG» وجود دارد
    }
  }

  function watch(doc) {
    var scheduled = false;
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      var raf = root.requestAnimationFrame || function (fn) { return root.setTimeout(fn, 16); };
      raf(function () {
        scheduled = false;
        try { scan(doc); } catch (_) { /* هرگز نباید اسکن، صفحه را متوقف کند */ }
      });
    }
    try {
      var mo = new root.MutationObserver(schedule);
      mo.observe(doc.body, { childList: true, subtree: true, characterData: true });
    } catch (_) { return; }
    schedule();
  }

  boot();
})(typeof window !== 'undefined' ? window : this);
