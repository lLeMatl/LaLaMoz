/* LaLaMoz — Quick Access (≡) · v2
 *
 * جایگزین کامل منوی قبلی «فهرست بخش‌ها» است (همان دکمهٔ ≡، یک صفحه، نه یک مودال کوچک).
 *
 * هم‌هویتی با پلتفرم:
 *   - آیکون‌ها همان lucideهایی هستند که منوی اصلی پلتفرم استفاده می‌کند (استخراج‌شده
 *     از خود اپ، نه بازسازی؛ 17px، stroke 2، linecap/linejoin round).
 *   - توکن‌های رنگ/خط/گوشه دقیقاً از assets/css/app.css: :root گرفته می‌شوند
 *     (--line #50648a، --panel2 #0e1524، --r-md 12px، --accent #3be8ff).
 *   - هندسه: پنل تمام‌صفحه با همان «گوشهٔ بریده» (.frame) که کارت‌های پلتفرم دارند.
 *
 * ارتفاع پنل با فضای امن نمایشگر تنظیم می‌شود؛ در نمایشگرهای کوتاه،
 * محتوا داخل پنل اسکرول می‌شود تا همهٔ دکمه‌ها قابل دسترسی بمانند.
 *
 * همین یک لمس «تمام صفحه بازی» است که موسیقی Crusader را پخش می‌کند (فایلی که
 * مرورگر کش کرده است؛ دوباره دانلود نمی‌شود). بدون آن هیچ صدایی خودکار پخش نمی‌شود.
 * به وضعیت ذخیره‌شدهٔ کاربر دست نمی‌زند.
 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  var doc = root.document;
  if (!doc) return;

  /* ── موسیقی Crusader: فقط با لمسِ «تمام صفحه بازی» ── */
  var MUSIC_SRC = './S.opus';
  var crusaderMusic = null;
  function startCrusaderMusic() {
    try {
      if (!crusaderMusic) {
        /* preload=auto + URL یکسانی که کش مرورگر آن را نگه داشته → انتقال از کش، بدون دانلود دوم */
        crusaderMusic = new root.Audio(MUSIC_SRC);
        crusaderMusic.loop = true;
        crusaderMusic.preload = 'auto';
        crusaderMusic.volume = 0.6;
      }
      if (!crusaderMusic.paused) return; /* در حال پخش است؛ دوباره از صفر نچین */
      crusaderMusic.currentTime = 0;
      var played = crusaderMusic.play();
      if (played && typeof played.catch === 'function') played.catch(function () {});
    } catch (_) {}
  }
  function stopCrusaderMusic() {
    try {
      if (!crusaderMusic) return;
      crusaderMusic.pause();
      crusaderMusic.currentTime = 0;
    } catch (_) {}
  }
  function isGameFrame(node) {
    try {
      if (!node || node.tagName !== 'IFRAME') return false;
      var src = node.getAttribute('data-src') || node.getAttribute('src') || '';
      return /(^\.|\/)\/?game\/index\.html/.test(src) || src.indexOf('/game/') !== -1;
    } catch (_) { return false; }
  }
  function onFullscreenChange() {
    var fsEl = doc.fullscreenElement || doc.webkitFullscreenElement || null;
    /* هر مسیری که بازی را تمام‌صفحه کند (دکمهٔ ≡ یا دکمهٔ خود بازی داخل قاب) → موسیقی */
    if (fsEl && isGameFrame(fsEl)) { startCrusaderMusic(); return; }
    if (!fsEl) stopCrusaderMusic();
  }
  doc.addEventListener('fullscreenchange', onFullscreenChange);
  doc.addEventListener('webkitfullscreenchange', onFullscreenChange);

  /* ── ناوبری: اول API عمومی، بعد hash (همان قرارداد app.js) ── */
  function goto(id) {
    if (id === 'commitment') {
      /* مسیر UI تعهد از رویداد عمومی می‌گذرد تا وضعیت قفل موقت همه‌جا یکسان باشد. */
      close();
      try { root.dispatchEvent(new root.CustomEvent('aop:commitment-open')); } catch (_) {}
      return;
    }
    close(true);
    try {
      if (root.AOP && typeof root.AOP.go === 'function') { root.AOP.go(id); return; }
    } catch (_) {}
    try { root.location.hash = '#/' + id; } catch (_) {}
  }

  /* ── آیکون‌ها: عیناً از منوی پلتفرم ── */
  var S = 'stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  var I = {
    home: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
    quests: '<polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" x2="19" y1="19" y2="13"/><line x1="16" x2="20" y1="16" y2="20"/><line x1="19" x2="21" y1="21" y2="19"/><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/>',
    goals: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    health: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
    workout: '<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>',
    player: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    magic: '<path d="M14 4V2M18 6l2-2M20 10h2M6 6V2M4 4h4"/><path d="m3 19 2 2L19 7l-2-2ZM13 9l2 2"/>',
    ai: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2"/>',
    skills: '<path d="M12 2 15 9l7 .6-5.3 4.6L18.3 21 12 17.2 5.7 21l1.6-6.8L2 9.6 9 9z"/>',
    mind: '<path d="M9.5 2A5.5 5.5 0 0 0 4 7.5c0 1.2.4 2.3 1 3.2A4.5 4.5 0 0 0 7.5 19H9v3h6v-3h1.5a4.5 4.5 0 0 0 2.5-8.3c.6-.9 1-2 1-3.2A5.5 5.5 0 0 0 14.5 2c-1 0-1.9.3-2.6.9A4.4 4.4 0 0 0 9.5 2Z"/>',
    dungeons: '<path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-6a3 3 0 0 1 6 0v6"/>',
    inventory: '<path d="M4 10a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M8 10h8M8 18h8M8 22v-6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v6M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/>',
    stats: '<path d="M3 3v18h18"/><rect x="7" y="12" width="3" height="6"/><rect x="12" y="8" width="3" height="10"/><rect x="17" y="5" width="3" height="13"/>',
    settings: '<path d="M19.4 13a7.8 7.8 0 0 0 0-2l2.1-1.6a.5.5 0 0 0 .1-.6l-2-3.4a.5.5 0 0 0-.6-.2l-2.5 1a7.6 7.6 0 0 0-1.7-1l-.4-2.6a.5.5 0 0 0-.5-.4h-4a.5.5 0 0 0-.5.4l-.4 2.6a7.6 7.6 0 0 0-1.7 1l-2.5-1a.5.5 0 0 0-.6.2l-2 3.4a.5.5 0 0 0 .1.6L4.6 11a7.8 7.8 0 0 0 0 2l-2.1 1.6a.5.5 0 0 0-.1.6l2 3.4a.5.5 0 0 0 .6.2l2.5-1a7.6 7.6 0 0 0 1.7 1l.4 2.6a.5.5 0 0 0 .5.4h4a.5.5 0 0 0 .5-.4l.4-2.6a7.6 7.6 0 0 0 1.7-1l2.5 1a.5.5 0 0 0 .6-.2l2-3.4a.5.5 0 0 0-.1-.6z"/><circle cx="12" cy="12" r="3"/>',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    expand: '<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    spark: '<path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/>',
    sync: '<path d="M21 12a9 9 0 0 1-9 9 9 9 0 0 1-9-9 9 9 0 0 1 9-9"/><path d="M21 3v6h-6"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 7 3 9H3c0-2 3-2 3-9"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/>',
    pledge: '<path d="M12 21s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.5-7 10-7 10z"/>',
    /* نصب برنامه — همان آیکون «دانلود به دستگاه» */
    install: '<path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/>'
  };
  function svg(name, size) {
    var s = size || 20;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" ' + S + ' aria-hidden="true">' + (I[name] || I.spark) + '</svg>';
  }

  /* ── اولویت‌بندی: مسیر روزانهٔ کوتاه‌ترین مسیر اول.
       ردیف ۱ (کار روز) → ردیف ۲ (رشد) · کارت‌ها (محتوا) · ردیف ۳ (ابزار) ── */
  var TILES = [
    { id: 'home', label: 'خانه', en: 'HOME' },
    { id: 'quests', label: 'ماموریت‌ها', en: 'QUESTS' },
    { id: 'goals', label: 'اهداف', en: 'GOALS' },
    { id: 'health', label: 'سلامت', en: 'HEALTH' },
    { id: 'workout', label: 'ورزش', en: 'TRAINING' },
    { id: 'skills', label: 'مهارت‌ها', en: 'SKILLS' },
    { id: 'mind', label: 'نقشهٔ ذهن', en: 'MIND' },
    { id: 'ai', label: 'هستهٔ AI', en: 'AI CORE' }
  ];
  var MINIS = [
    { id: 'dungeons', label: 'پروژه‌ها' },
    { id: 'inventory', label: 'انبار' },
    { id: 'stats', label: 'آمار' },
    { id: 'settings', label: 'تنظیمات' },
    { id: 'install', label: 'نصب', aria: 'نصب برنامه' }
  ];
  var ICON_OF = {
    home: 'home', quests: 'quests', goals: 'goals', health: 'health', workout: 'workout',
    skills: 'skills', mind: 'mind', ai: 'ai', dungeons: 'dungeons', inventory: 'inventory',
    stats: 'stats', settings: 'settings', magicbox: 'magic', player: 'player',
    commitment: 'pledge', install: 'install'
  };

  var el = null, lastFocus = null, onKey = null;

  function questCount() {
    try {
      var st = JSON.parse(root.localStorage.getItem('aop.state.v1') || 'null') || {};
      var list = st.quests || [];
      var done = list.filter(function (q) { return q && (q.done || q.completed || q.status === 'done'); }).length;
      var open = list.length - done;
      return { open: open > 0 ? open : 0, done: done, total: list.length };
    } catch (_) { return { open: 0, done: 0, total: 0 }; }
  }

  function build() {
    var q = questCount();
    var tileHtml = TILES.map(function (t) {
      var badge = (t.id === 'quests' && q.open) ? '<i class="aop-qa-badge" aria-hidden="true">' + (q.open > 9 ? '۹+' : String(q.open).replace(/[0-9]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; })) + '</i>' : '';
      /* آیکون هستهٔ AI در فهرست ≡ برگشته است (درخواست مالک ۲۰۲۶-۱۲؛ پیش‌تر بی‌آیکون
         بود). کاشیِ جداگانهٔ «آرمان» همچنان وجود ندارد — ورود از Chat/صدا. */
      var glyph = svg(ICON_OF[t.id], 22);
      return '<button type="button" class="aop-qa-tile" data-go="' + t.id + '" aria-label="' + t.label + '">' +
        '<span class="aop-qa-glyph"' + (glyph ? '' : ' aria-hidden="true"') + '>' + glyph + '</span>' + badge +
        '<span class="aop-qa-t">' + t.label + '</span>' +
        '<span class="aop-qa-en">' + t.en + '</span></button>';
    }).join('');

    /* نسخهٔ نصب‌شده دیگر میان‌بر «نصب» ندارد؛ بقیه همیشه آن را می‌بینند (هم
       نصب یک‌کلیکی، هم راهنمای نصب برای مرورگرهایی که پنجرهٔ بومی نمی‌دهند). */
    var installed = false;
    try { installed = !!(root.AOPInstall && root.AOPInstall.state().installed); } catch (_) { installed = false; }
    var miniHtml = MINIS.filter(function (m) { return !(installed && m.id === 'install'); }).map(function (m) {
      /* «نصب برنامه» یک میان‌بر است، نه مسیر (data-go ندارد): مودال نصب را باز می‌کند. */
      var attr = m.id === 'install' ? ' data-aop-install' : ' data-go="' + m.id + '"';
      return '<button type="button" class="aop-qa-mini"' + attr + ' aria-label="' + (m.aria || m.label) + '">' +
        '<span class="aop-qa-glyph sm">' + svg(ICON_OF[m.id], 18) + '</span>' +
        '<span class="aop-qa-t sm">' + m.label + '</span></button>';
    }).join('');

    el = doc.createElement('div');
    el.className = 'aop-qa';
    el.id = 'aopQuickAccess';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'دسترسی سریع');
    el.innerHTML =
      '<div class="aop-qa-sheet">' +
        '<header class="aop-qa-head">' +
          '<img class="aop-qa-logo" src="./assets/images/icon-192.png?v=17" alt="" width="30" height="30">' +
          '<div class="aop-qa-title-wrap">' +
            /* هر دو سمت راست: لاتین ریز بالا، فارسی پررنگ زیرش — هر دو راست‌چین */
            '<h2 class="aop-qa-title">دسترسی سریع</h2>' +
            '<span class="aop-qa-eyebrow" aria-hidden="true">QUICK ACCESS</span>' +
          '</div>' +
          '<button type="button" class="aop-qa-close" aria-label="بستن دسترسی سریع">' + svg('close', 18) + '</button>' +
        '</header>' +

        '<section class="aop-qa-live" aria-label="پخش زنده قلمرو">' +
          '<div class="aop-qa-live-stage">' +
            '<iframe class="aop-qa-live-frame" data-src="./game/index.html?embed=1" ' +
              'title="پخش زنده لالاموز کروسیدر" loading="lazy" allow="fullscreen"></iframe>' +
          '</div>' +
          '<button type="button" class="aop-qa-fs is-live" data-live-fs>' +
            svg('expand', 16) + '<span>تمام صفحه بازی</span>' +
          '</button>' +
        '</section>' +

        '<div class="aop-qa-rule" role="separator"></div>' +

        '<section class="aop-qa-board" aria-label="بخش‌های اصلی">' +
          '<div class="aop-qa-grid">' + tileHtml + '</div>' +
        '</section>' +

        '<section class="aop-qa-cards" aria-label="کارت‌ها">' +
          '<button type="button" class="aop-qa-card" data-go="magicbox" aria-label="جعبهٔ جادویی">' +
            '<span class="aop-qa-card-veil" aria-hidden="true"></span>' +
            '<span class="aop-qa-card-t">جعبهٔ جادویی</span>' +
            '<span class="aop-qa-card-s">آمادهٔ تصویر</span>' +
          '</button>' +
          '<button type="button" class="aop-qa-card aop-qa-card--locked" data-go="commitment" ' +
            'aria-label="تعهد روزانه، در به‌روزرسانی بعدی اضافه می‌شود" aria-haspopup="dialog">' +
            '<span class="aop-qa-card-veil" aria-hidden="true"></span>' +
            '<span class="aop-qa-card-lock" aria-hidden="true">' + svg('lock', 16) + '</span>' +
            '<span class="aop-qa-card-t">تعهد روزانه</span>' +
            '<span class="aop-qa-card-s">در به‌روزرسانی بعدی</span>' +
          '</button>' +
        '</section>' +

        '<section class="aop-qa-minis" aria-label="ابزارها">' + miniHtml + '</section>' +
      '</div>';

    doc.body.appendChild(el);

    /* X-Frame-Options: DENY on the server blocks the frame (opaque origin →
       access throws) and the stage would stay white. Detect that and switch
       the «تمام صفحه» button to the same-origin popup the guard allows. */
    var liveFrame = el.querySelector('.aop-qa-live-frame');
    if (liveFrame) {
      liveFrame.addEventListener('load', function () {
        var d = null;
        try { d = liveFrame.contentDocument; } catch (err) { markBlocked(); return; }
        if (!d) { markBlocked(); return; }
        var waited = 0;
        (function look() {
          if (d.getElementById('root')) return;
          waited += 250;
          if (waited >= 3000) markBlocked();
          else setTimeout(look, 250);
        })();
      });
    }
    function markBlocked() {
      var st = el.querySelector('.aop-qa-live-stage');
      if (!st || st.classList.contains('is-blocked')) return;
      st.classList.add('is-blocked');
      var note = doc.createElement('div');
      note.className = 'aop-qa-live-note';
      note.textContent = 'پخش زنده در این صفحه مسدود است — بازی زنده را در پنجرهٔ خودش ببین.';
      st.appendChild(note);
    }

    el.addEventListener('click', function (e) {
      if (e.target === el) { close(); return; }
      /* تمام‌صفحهٔ بازی: iframe پخش زنده تمام‌صفحه می‌شود (هم‌مبدأ، بدون پنجرهٔ جدید) */
      if (e.target.closest('[data-live-fs]')) {
        var fr = el.querySelector('.aop-qa-live-frame');
        var stg = fr && fr.closest ? fr.closest('.aop-qa-live-stage') : null;
        if (stg && stg.classList.contains('is-blocked')) {
          /* قاب مسدود است → پنجرهٔ جدا؛ موسیقی اینجا (پنجرهٔ بازکننده) پخش می‌شود تا دوباره‌صا نباشد */
          startCrusaderMusic();
          try { root.open('./game/index.html?embed=1', '_blank'); } catch (_) {}
          return;
        }
        startCrusaderMusic();
        if (fr && fr.requestFullscreen) { try { fr.requestFullscreen(); } catch (_) {} }
        return;
      }
      /* نصب: پنل بسته می‌شود تا مودال نصب روی صفحهٔ اصلی بیاید. پیشنهاد بومی
         مرورگر فقط از همین کلیک واقعی باز می‌شود. */
      if (e.target.closest('[data-aop-install]')) {
        close();
        try { root.dispatchEvent(new Event('aop:install-open')); } catch (_) {}
        return;
      }
      var btn = e.target.closest('[data-go]');
      if (btn) { goto(btn.getAttribute('data-go')); return; }
      if (e.target.closest('.aop-qa-close')) { close(); }
    });
  }

  /* SECURITY-NOTE(srcdoc): content is the same-origin fetched game document; never user input; torn down on close.
     ── پخش زندهٔ قلمرو: سند بازی داخل srcdoc قاب می‌شود.
     سرور روی همهٔ پاسخ‌ها X-Frame-Options: DENY می‌گذارد، پس src معمولی در
     production سفید می‌ماند. srcdoc پاسخ HTTP ندارد (XFO معنا ندارد) و با
     <base هم‌مبدأ> تمام دارایی‌ها درست واکشی می‌شوند. فقط تا وقتی منو باز است
     زنده است: بستن پنل → srcdoc پاک می‌شود (اجرای بازی کاملاً متوقف). */
  var liveHtml = null;
  function mountLive() {
    var fr = el.querySelector('.aop-qa-live-frame');
    var st = el.querySelector('.aop-qa-live-stage');
    if (!fr || fr.getAttribute('srcdoc') || fr.getAttribute('src')) return;
    if (st) {
      st.classList.remove('is-blocked');
      var n = st.querySelector('.aop-qa-live-note');
      if (n) n.remove();
    }
    var boot = function (html) {
      if (el.contains(fr) && !fr.getAttribute('srcdoc') && !fr.getAttribute('src')) fr.srcdoc = html;
    };
    if (liveHtml) { boot(liveHtml); return; }
    fetch(fr.getAttribute('data-src'), { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('http'); return r.text(); })
      .then(function (html) {
        if (!/<head[\s>]/i.test(html)) throw new Error('markup');
        html = html.replace(/<head([\s>])/i,
          '<head$1<base href="/game/"><meta name="aop-embed" content="1">');
        /* مسیرهای نسبی ./ را مطلق کن تا preload-scanner مرورگر هم (پیش از دیدن
           <base>) دنبال ریشهٔ اشتباه نرود — درخواستِ سرگردانِ 404 حذف می‌شود. */
        html = html.replace(/(["'])\.\//g, '$1/game/');
        liveHtml = html;
        boot(html);
      })
      .catch(function () {
        /* واکشی شکست (آفلاین/شبکه) → مسیر کلاسیک src؛ اگر XFO مسدود کرد
           همان یادداشت + دکمهٔ پنجرهٔ جدا راهِ فرار است. */
        if (!fr.getAttribute('src') && !fr.getAttribute('srcdoc')) {
          fr.setAttribute('src', fr.getAttribute('data-src'));
        }
      });
  }
  function unmountLive() {
    var fr = el.querySelector('.aop-qa-live-frame');
    if (!fr) return;
    fr.removeAttribute('srcdoc');
    fr.removeAttribute('src');
  }

  function open() {
    /* هر بار از صفر ساخته می‌شود: وضعیت نصب/ماموریت‌ها تازه باشد و ورودی
       «نصب برنامه» فقط وقتی مرورگر واقعاً پیشنهاد نصب دارد ظاهر شود. */
    if (el && el.parentNode) el.parentNode.removeChild(el);
    el = null;
    build();
    /* پخش زنده فقط همین‌قدر که منو باز است زنده می‌ماند */
    mountLive();
    lastFocus = doc.activeElement;
    el.classList.add('is-open');
    doc.documentElement.classList.add('aop-qa-open');
    var first = el.querySelector('[data-go]') || el.querySelector('.aop-qa-close');
    if (first) { try { first.focus({ preventScroll: true }); } catch (_) {} }
    onKey = function (e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      var f = el.querySelectorAll('button:not([disabled])');
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    doc.addEventListener('keydown', onKey, true);
  }

  function close(silent) {
    if (!el) return;
    stopCrusaderMusic(); /* بستن پنل = پایان لحظهٔ تمام‌صفحهٔ بازی */
    unmountLive(); /* توقف کامل اجرای بازی به‌محضٔ بستن منو */
    el.classList.remove('is-open');
    doc.documentElement.classList.remove('aop-qa-open');
    if (onKey) { doc.removeEventListener('keydown', onKey, true); onKey = null; }
    if (!silent && lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (_) {} }
  }

  function isOpen() { return !!(el && el.classList.contains('is-open')); }
  function toggle() { isOpen() ? close() : open(); }

  /* ── جایگزینی منوی قدیمی: همان دکمهٔ ≡ را می‌گیریم ── */
  var SEL = '.aop-menu-trigger,[aria-label="باز کردن فهرست بخش‌ها"],.aop-nav-toggle';
  function hijack(e) {
    var t = e.target && e.target.closest ? e.target.closest(SEL) : null;
    if (!t) return;
    /* فقط اگر منوی قدیمی باز نشده باشد؛ اگر باز است، کاربر می‌خواهد ببندد → خودمان می‌بندیم */
    var oldLayer = doc.querySelector('.aop-menu-layer');
    if (oldLayer) { oldLayer.remove(); }
    e.preventDefault();
    e.stopImmediatePropagation();
    toggle();
  }
  /* فاز capture تا قبل از هندلر React اجرا شویم */
  doc.addEventListener('click', hijack, true);

  /* آماده شدن پیشنهاد نصب یا نصب شدن برنامه: پنلِ باز باید فوراً هماهنگ شود. */
  doc.addEventListener('aop:install-state', function () {
    if (!isOpen()) return;
    var was = doc.activeElement;
    close(true);
    open();
    if (was && was.isConnected && was.closest('#aopQuickAccess')) {
      try { was.focus({ preventScroll: true }); } catch (_) {}
    }
  });

  root.AOPQuickAccess = { open: open, close: close, toggle: toggle, isOpen: isOpen };
})();
