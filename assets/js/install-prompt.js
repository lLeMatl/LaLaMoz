/* AOP — نصب برنامه (PWA) · v3
 * ----------------------------------------------------------------
 * هدف: کاربر همان کاری را که با «۳ نقطه ⋮ → Install and create shortcut» انجام
 * می‌دهد، از داخل خودِ برنامه و با یک دکمه انجام دهد. مرورگر اجازهٔ باز کردن آن
 * منو را نمی‌دهد؛ تنها راهِ قابل‌اتکا `beforeinstallprompt` است و این فایل همان را
 * در لحظهٔ **کلیک واقعی کاربر** به مرورگر می‌دهد (بدون دور زدن رضایت مرورگر).
 *
 * زمان‌بندی (خواستهٔ محصول):
 *   ۱) ۳۰ ثانیهٔ مفید پس از پایان ثبت‌نام (نام + شماره + رمز) → مودال نصب.
 *      منبع زمان، خودِ ثبت‌نام است: `aop:auth-signed-in` یا زمانِ ذخیرهٔ نشست؛
 *      نه «مدتی پس از باز شدن صفحه». تایمر فقط وقتی صفحه دیده می‌شود می‌شمارد.
 *   ۲) اگر پیشنهاد بومی مرورگر هنوز نرسیده باشد، مودال باز می‌ماند و به‌محض
 *      رسیدن (سیگنال آمادگی نصب) دکمه فعال می‌شود؛ اگر مرورگر پشتیبانی نکند،
 *      همان مودال راهنمای دقیق همان مرورگر (کروم/سافاری/فایرفاکس/مرورگر داخلی) را
 *      نشان می‌دهد.
 *   ۳) مسیرهای دستی: `AOPInstall.open()`، دکمهٔ «نصب برنامه» در دسترسی سریع (≡)،
 *      و رخداد `aop:install-open` (برای فرمان صوتی/میان‌برها).
 *
 * اصول:
 *   - رضایت و انتخاب با مرورگر است: هیچ‌جا نصب بی‌اجازه انجام نمی‌شود و انتخاب
 *     «رد کردن» در پنجرهٔ مرورگر به‌عنوان «فعلاً نه» ذخیره می‌شود.
 *   - اگر نصب قبلاً انجام شده باشد (standalone) هیچ مودالی نمی‌آید.
 *   - هیچ دادهٔ کاربر، شماره یا نامی خوانده/ذخیره/چاپ نمی‌شود؛ فقط زمان‌ها.
 *   - مودال بومی <dialog> است (لایهٔ بالا، حبس فوکوس، Escape) و بدون جاوااسکریپت
 *     اصلاً ساخته نمی‌شود.
 */
(function () {
  'use strict';

  var DELAY_MS = 30000;              /* ۳۰ ثانیه پس از ثبت‌نام */
  var SESSION_SHOWN = 'aop.install.shown.v1';        /* یک پیشنهاد در هر نشست */
  var NEVER_KEY = 'aop.install.never.v1';            /* «دیگر نشانم نده» */
  var DEFERRED_KEY = 'aop.install.deferred.v1';      /* نصب قبلاً انجام شده */
  var DISMISSED_KEY = 'aop.install.dismissed.v1';    /* پنجرهٔ مرورگر رد شد */
  var INVITE_KEY = 'aop.install.invited-at.v1';       /* لحظهٔ ثبت‌نام */
  var INVITE_SESSION_KEY = 'aop.install.invited.v1';   /* پلِ نشست برای میزبان استاتیک */
  var SEEN_ELAPSED = 'aop.install.seen.v1';          /* جلسه‌های بی‌ثبت‌نام (مهمان) */
  var GUEST_FALLBACK_MS = 180000;                    /* مهمان: ۳ دقیقه استفاده */
  var SETTLE_MS = 5000;                              /* دست‌کم ۵ ثانیه بعد از باز شدن صفحه */

  function read(key, store) {
    try { return (store || window.sessionStorage).getItem(key); } catch (e) { return null; }
  }
  function write(key, value, store) {
    try { (store || window.sessionStorage).setItem(key, String(value)); } catch (e) { /* حبس/خصوصی */ }
  }
  function remove(key) {
    try { window.sessionStorage.removeItem(key); } catch (e) { /* ignore */ }
    try { window.localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }
  function readLocal(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function writeLocal(key, value) {
    try { window.localStorage.setItem(key, String(value)); } catch (e) { /* ignore */ }
  }

  function standalone() {
    try {
      return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
        window.navigator.standalone === true;
    } catch (e) { return false; }
  }
  function isIos() {
    var ua = window.navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) ||
      (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  }
  function browser() {
    var ua = window.navigator.userAgent || '';
    if (isIos()) return /CriOS|FxiOS|EdgiOS/.test(ua) ? 'ios-other' : 'ios-safari';
    if (/SamsungBrowser/.test(ua)) return 'samsung';
    if (/Edg\//.test(ua)) return 'edge';
    if (/OPR\/|Opera/.test(ua)) return 'opera';
    if (/Firefox\//.test(ua)) return 'firefox';
    if (/Chrome\//.test(ua) && !/Chromium\//.test(ua)) return 'chrome';
    if (/Chromium\//.test(ua)) return 'chromium';
    return 'other';
  }

  /* ── حالت ── */
  var deferred = null;            /* رویداد beforeinstallprompt (فقط با کلیک مصرف می‌شود) */
  var standaloneNow = standalone();
  var dialog = null;
  var trigger = null;
  var busy = false;
  var timer = 0;                  /* شمارندهٔ تایمر ۳۰ ثانیه */
  var lastTick = document.hidden ? null : Date.now();
  var manualMode = false;         /* ورودی دستی: «دیگر نشانم نده» لازم نیست */
  var started = false;            /* اولین تیک فقط لنگر زمان است */
  var readyAt = 0;                /* لحظهٔ آماده شدن صفحه (پرهیز از پرش ناگهانی) */

  function installed() {
    return standaloneNow || readLocal(DEFERRED_KEY) === '1';
  }
  function optedOut() {
    var value = readLocal(NEVER_KEY);
    return !!value && value !== '0';
  }

  /* ── متن‌ها ── */
  /* گام‌های عینی، به‌ترتیب منوی همان مرورگر. هیچ ادعای «نصب خودکار» نداریم. */
  function guidance() {
    var b = browser();
    if (b === 'ios-safari') {
      return {
        summary: 'راهنمای Safari',
        steps: [
          'دکمهٔ اشتراک‌گذاری (مربع با فلش رو به بالا) را پایین صفحه بزن.',
          'در فهرست، «Add to Home Screen» را انتخاب کن.',
          'بالا سمت راست «Add» (افزودن) را بزن؛ آیکون LaLaMoz روی صفحهٔ اصلی می‌آید.',
        ],
        note: 'در نسخه‌های تازه iOS، اگر «Open as Web App» آمد، روشن بگذار.',
      };
    }
    if (b === 'ios-other') {
      return {
        summary: 'باز کردن در Safari',
        steps: [
          'نشانی سایت را کپی کن (یا «Open in Safari» را بزن).',
          'آن را در Safari باز کن.',
          'دکمهٔ اشتراک‌گذاری ← «Add to Home Screen» ← Add.',
        ],
        note: 'نصب از داخل مرورگر اینستاگرام/تلگرام انجام نمی‌شود.',
      };
    }
    if (b === 'firefox') {
      return {
        summary: 'راهنمای Firefox',
        steps: [
          'منوی سه‌نقطهٔ مرورگر را باز کن.',
          '«Add to Home screen» یا «Install» را انتخاب کن.',
        ],
        note: 'اگر این گزینه نبود، سایت را در Chrome باز کن تا دکمهٔ نصب مستقیم بیاید.',
      };
    }
    if (b === 'samsung') {
      return {
        summary: 'راهنمای مرورگر سامسونگ',
        steps: [
          'منوی همبرگری مرورگر را باز کن.',
          '«Add page to» و بعد «Home screen» را بزن.',
        ],
        note: '',
      };
    }
    if (b === 'chrome' || b === 'chromium' || b === 'edge' || b === 'opera') {
      return {
        summary: 'راهنمای همین مرورگر',
        steps: [
          'منوی سه‌نقطهٔ مرورگر (بالا سمت راست) را باز کن.',
          '«Install and create shortcut» یا «Install app» را انتخاب و تأیید کن.',
        ],
        note: 'اگر این گزینه نبود، «Create shortcut» یا «Add to Home screen» را ببین.',
      };
    }
    return {
      summary: 'راهنمای همین مرورگر',
      steps: [
        'منوی مرورگر را باز کن.',
        '«Install»، «Install app» یا «Add to Home screen» را انتخاب کن.',
      ],
      note: 'در مرورگر داخلی اپ‌ها (اینستاگرام، تلگرام، …) اول سایت را در Chrome باز کن.',
    };
  }

  /* متن فارسی + نام‌های لاتین: هر عبارت داخل «…» جدا (bdi) می‌شود تا جهت‌نمایی
     دوطرفه، عبارت لاتین را نصف نکند (همان چیزی که باعث می‌شد «Add to Home screen»
     به دو نیمهٔ بی‌ربط بشکند). */
  function fillText(el, text) {
    el.textContent = '';
    String(text || '').split(/(«[^»]*»)/).forEach(function (part) {
      if (!part) return;
      if (part.charAt(0) === '«' && part.charAt(part.length - 1) === '»') {
        var bdi = document.createElement('bdi');
        bdi.textContent = part.slice(1, -1);
        el.appendChild(document.createTextNode('«'));
        el.appendChild(bdi);
        el.appendChild(document.createTextNode('»'));
      } else {
        el.appendChild(document.createTextNode(part));
      }
    });
  }

  function render() {
    if (!dialog) return;
    var canInstall = !!deferred;
    var button = dialog.querySelector('[data-install]');
    var help = dialog.querySelector('[data-help]');
    var message = dialog.querySelector('[data-message]');
    var later = dialog.querySelector('[data-later]');
    var never = dialog.querySelector('[data-never]');
    var eyebrow = dialog.querySelector('.aop-install-eyebrow');

    button.disabled = busy || !canInstall;
    button.innerHTML = busy
      ? '<span>در حال باز کردن…</span>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 20h14"/></svg><span>نصب برنامه</span>';
    later.textContent = canInstall ? 'فعلاً نه' : 'باشه، خودم انجام می‌دهم';
    eyebrow.textContent = canInstall ? 'نصب روی این دستگاه' : 'نصب دستی';
    /* «دیگر نشانم نده» فقط وقتی معنا دارد که «نسخه» شناخته شده باشد و کاربر خودش
       کارت را باز نکرده باشد؛ حالت دستی، راهنمای بی‌مزاحمت است. */
    if (never) never.hidden = !!manualMode || !releaseName();

    fillText(message, canInstall
      ? 'با یک تأیید کوچک، LaLaMoz مثل یک برنامه روی دستگاهت نصب می‌شود: از صفحهٔ اصلی بازش می‌کنی، بدون نوار آدرس و سریع‌تر از همیشه.'
      : 'مرورگرت پنجرهٔ نصب خودکار برای این صفحه نمی‌دهد؛ نصب دستی هم کار سختی نیست.');

    help.hidden = canInstall;
    if (!canInstall) {
      var g = guidance();
      var title = help.querySelector('summary');
      var list = help.querySelector('ol');
      var note = help.querySelector('[data-help-note]');
      if (title) title.textContent = g.summary;
      if (list) {
        list.textContent = '';
        g.steps.forEach(function (step) {
          var li = document.createElement('li');
          fillText(li, step);
          list.appendChild(li);
        });
      }
      if (note) {
        fillText(note, g.note || '');
        note.hidden = !g.note;
      }
      /* راهنما در حالت «نصب دستی» باز است: کاربر همان‌جا جواب را می‌بیند. */
      if (!help.open) help.open = true;
    }
    dialog.setAttribute('data-ready', canInstall ? '1' : '0');
  }

  function close(remember) {
    if (remember) write(SESSION_SHOWN, 1);
    if (!dialog) return;
    if (dialog.open) dialog.close();
  }

  function build() {
    if (dialog) return;
    if (typeof HTMLDialogElement === 'undefined') return;
    var el = document.createElement('dialog');
    el.className = 'aop-install-dialog';
    el.dir = 'rtl';
    el.setAttribute('aria-labelledby', 'aop-install-title');
    el.setAttribute('aria-describedby', 'aop-install-message');
    el.tabIndex = -1;
    var icon = './assets/images/icon-192.png?v=17';
    el.innerHTML =
      '<div class="aop-install-top">' +
        '<img class="aop-install-appicon" src="' + icon + '" alt="" width="44" height="44" decoding="async">' +
        '<div>' +
          '<span class="aop-install-eyebrow">نصب LaLaMoz</span>' +
          '<h2 id="aop-install-title">LaLaMoz را نصب کن</h2>' +
        '</div>' +
        '<button type="button" class="aop-install-close" data-close aria-label="بستن پیشنهاد نصب">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>' +
        '</button>' +
      '</div>' +
      '<p id="aop-install-message" data-message></p>' +
      '<div class="aop-install-actions">' +
        '<button type="button" data-install></button>' +
        '<button type="button" data-later></button>' +
      '</div>' +
      '<details class="aop-install-help" data-help hidden>' +
        '<summary></summary>' +
        '<ol></ol>' +
        '<p class="aop-install-help-note" data-help-note></p>' +
      '</details>' +
      '<p class="aop-install-revoke" data-revoke hidden>LaLaMoz همین حالا نصب‌شده اجرا می‌شود؛ برای برداشتن، آیکون برنامه را از صفحهٔ اصلی یا فهرست برنامه‌ها حذف کن.</p>' +
      '<p class="aop-install-note">تأیید نهایی همیشه با خودت است؛ تا خودت تأیید نکنی چیزی نصب نمی‌شود.</p>' +
      '<button type="button" data-never class="aop-install-never">دیگر نشانم نده</button>';
    el.querySelector('[data-close]').onclick = function () { close(true); };
    el.querySelector('[data-later]').classList.add('aop-install-later');
    el.querySelector('[data-later]').onclick = function () { close(true); };
    el.querySelector('[data-install]').onclick = onInstallClick;
    el.querySelector('[data-never]').onclick = dismissForever;
    el.addEventListener('close', function () {
      var isCurrent = dialog === el;
      el.remove();
      if (isCurrent) dialog = null;
      if (trigger && trigger.isConnected) {
        try { trigger.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      }
    });
    el.addEventListener('cancel', function (event) {
      /* Escape فقط بسته می‌شود، ولی «دیگر نشانم نده» نمی‌شود. */
      event.preventDefault();
      close(true);
    });
    document.body.appendChild(el);
    dialog = el;
    render();
  }

  /* مرحلهٔ نصب: همین‌جا، داخل هندلر کلیک کاربر اجرا می‌شود تا «فعال‌سازی کاربر»
     برای مرورگر حفظ شود. */
  function onInstallClick() {
    if (busy) return;
    if (!deferred) { render(); return; }
    var event = deferred;
    deferred = null;
    busy = true;
    render();
    var button = dialog && dialog.querySelector('[data-install]');
    var finish = function (outcome) {
      busy = false;
      if (!dialog) return;
      if (outcome === 'accepted') {
        standaloneNow = true;
        writeLocal(DEFERRED_KEY, '1');
        close(false);
        return;
      }
      /* «رد» در پنجرهٔ مرورگر: در همین نشست دوباره نمی‌پرسیم و دفعهٔ بعد هم فقط
         یک یادآوری کوتاه (بدون مودال) نشان می‌دهیم؛ مزاحمت ممنوع. */
      writeLocal(DISMISSED_KEY, Date.now());
      close(true);
    };
    try {
      var prompted = event.prompt();
      Promise.resolve(prompted)
        .then(function () { return event.userChoice; })
        .then(function (choice) {
          finish(choice && choice.outcome === 'accepted' ? 'accepted' : 'dismissed');
        })
        .catch(function () {
          /* پنجرهٔ مرورگر باز نشد (مسدود/فعال‌سازی از دست رفته): راهنمای دستی. */
          busy = false;
          if (!dialog) return;
          render();
          var help = dialog.querySelector('[data-help]');
          help.hidden = false;
          help.textContent = 'پنجرهٔ نصب باز نشد. ' + guidance();
        })
        .then(function () {
          if (button) button.disabled = false;
        });
    } catch (e) {
      busy = false;
      render();
    }
  }

  /* ── مسیرهای باز کردن ── */
  function present(options) {
    manualMode = !!(options && options.manual);
    if (standaloneNow) standaloneNow = standalone();
    /* نصب‌شده اجرا می‌شود: هیچ پیشنهاد نصبی معنا ندارد، حتی از ورودی دستی. */
    if (standaloneNow) return false;
    if (installed() && !(options && options.force)) return false;
    build();
    if (!dialog) return false;
    if (!dialog.open) {
      var active = document.activeElement;
      trigger = active && active !== document.body && typeof active.focus === 'function' ? active : null;
      dialog.showModal();
    }
    var revoke = dialog.querySelector('[data-revoke]');
    /* اگر همین مرورگر/دستگاه پیش‌تر نصب شده باشد، همان را توضیح می‌دهیم. */
    if (revoke) revoke.hidden = !installed();
    render();
    /* فوکوس روی خودِ دیالوگ: صفحه‌خوان عنوان و متن را می‌خواند و هیچ دکمه‌ای
       به‌اشتباه «انتخاب‌شده» دیده نمی‌شود. Tab از همین‌جا داخل کارت می‌چرخد. */
    try { dialog.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    return true;
  }

  function openAutomatic() {
    return present({ manual: false });
  }

  /* نامِ یکتای نسخه: برای «دیگر نشانم نده» استفاده می‌شود. */
  function releaseName() {
    try {
      var meta = document.querySelector('meta[name="aop-release"]');
      var value = meta && meta.getAttribute('content');
      return value && value !== 'development' ? value : '';
    } catch (e) { return ''; }
  }

  /* پیشنهاد خودکار فقط در پوستهٔ اصلی: آنبوردینگ/ویدئوی پایانی و صفحهٔ ثبت‌نام
     جای شلوغ‌کردن ندارند (کاربر همان‌جاست که ثبت‌نام کرد و مسیرش ادامه دارد).
     در آنبوردینگ فقط ورودی دستی «نصب LaLaMoz» کار می‌کند. */
  function onMainShell() {
    var shell = document.body && document.body.getAttribute('data-aop-shell');
    return shell === 'main';
  }

  function dismissForever() {
    writeLocal(NEVER_KEY, releaseName() || '1');
    close(true);
  }

  /* وضعیت قابل‌خواندن برای عیب‌یابی: با `AOPInstall.debug()` در کنسول یا
     `?install-debug=1` در نشانی، دقیقاً معلوم می‌شود چرا کارت نیامده است. */
  function diagnose() {
    var blocked = [];
    if (standaloneNow) blocked.push('standalone');
    if (installed()) blocked.push('installed');
    if (readLocal(NEVER_KEY)) blocked.push('opted-out:' + readLocal(NEVER_KEY));
    if (readLocal(DISMISSED_KEY)) blocked.push('browser-dialog-dismissed');
    if (!onMainShell()) blocked.push('not-main-shell:' + (document.body && document.body.getAttribute('data-aop-shell')));
    if (read(SESSION_SHOWN) === '1') blocked.push('shown-this-session');
    if (overlayUp()) blocked.push('overlay-up');
    if (!invitedAt()) blocked.push('no-signup-time');
    var left = invitedAt() ? Math.max(0, DELAY_MS - (Date.now() - invitedAt())) : null;
    var settle = Math.max(0, SETTLE_MS - (Date.now() - readyAt));
    return {
      delayMs: DELAY_MS,
      msSinceSignup: invitedAt() ? Date.now() - invitedAt() : null,
      msUntilOffer: left,
      settleLeftMs: settle,
      blockedBy: blocked,
      canPrompt: !!deferred,
      browser: browser(),
      mainShell: onMainShell(),
      shownThisSession: read(SESSION_SHOWN) === '1',
    };
  }

  /* ── زمان‌بندی: ۳۰ ثانیهٔ مفید پس از ثبت‌نام ── */
  function invitedAt() {
    return Number(readLocal(INVITE_KEY) || 0) || 0;
  }

  function eligible() {
    if (installed() || optedOut()) return false;
    if (readLocal(DISMISSED_KEY)) return false;
    if (!onMainShell()) return false;
    if (read(SESSION_SHOWN) === '1') return false;
    if (!document.body) return false;
    if (overlayUp()) return false;
    return true;
  }

  /* آیا عنصری واقعاً روی صفحه است؟ (نه فقط در DOM یا بدون صفت hidden)
     گیت تمام‌صفحه پس از «ادامه بدون تمام‌صفحه» همچنان در DOM می‌ماند، صفت hidden
     ندارد و فقط display:none است؛ همین باعث می‌شد کارت نصب هرگز باز نشود. */
  function shown(el) {
    if (!el || !el.isConnected) return false;
    if (el.hidden) return false;
    if (typeof el.checkVisibility === 'function') {
      try { if (!el.checkVisibility({checkVisibilityCSS: true})) return false; } catch (e) { /* قدیمی */ }
    }
    var style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    if (typeof el.getClientRects === 'function' && !el.getClientRects().length) return false;
    return true;
  }

  /* لایه‌هایی که اجازه نداریم هم‌زمان با آن‌ها مودال باز کنیم. */
  function overlayUp() {
    if (document.querySelector('.aop-site-tour, .aop-tour-ask, .aop-menu-layer, .aop-quest-reward')) return true;
    var nodes = document.querySelectorAll('#aop-boot, .vc-consent-layer, #aop-fullscreen-gate, [role="dialog"][aria-modal="true"], dialog[open]');
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i] === dialog) continue;
      if (shown(nodes[i])) return true;
    }
    return false;
  }

  function tick() {
    var now = Date.now();
    if (!started) { started = true; lastTick = document.hidden ? null : now; return; }
    if (!document.hidden && lastTick !== null) {
      var delta = Math.max(0, Math.min(2000, now - lastTick));
      if (!invitedAt()) {
        var seen = Number(read(SEEN_ELAPSED) || 0);
        write(SEEN_ELAPSED, Math.min(GUEST_FALLBACK_MS, seen + delta));
      }
    }
    lastTick = document.hidden ? null : now;
    if (!eligible()) return;
    /* ملاک اصلی: ۳۰ ثانیه از ثبت‌نام. مهمان (هنوز ثبت‌نام‌نکرده): ۳ دقیقهٔ استفاده. */
    var start = invitedAt();
    /* اگر ۳۰ ثانیه در صفحهٔ ثبت‌نام گذشته و کاربر تازه به داشبورد رسیده، مودال
       وسط بارگذاری نمی‌پرد؛ چند ثانیه جا می‌افتد تا صفحه آرام بگیرد. */
    if (now - readyAt < SETTLE_MS) return;
    var due = start ? Date.now() - start >= DELAY_MS : Number(read(SEEN_ELAPSED) || 0) >= GUEST_FALLBACK_MS;
    if (due && !dialog && openAutomatic()) write(SESSION_SHOWN, 1);
  }

  function startClock() {
    if (timer) return;
    timer = window.setInterval(tick, 1000);
  }

  /* ── سیگنال‌ها ── */
  window.addEventListener('beforeinstallprompt', function (event) {
    /* بدون preventDefault، کروم نوار کوچک خودش را نشان می‌دهد؛ ما می‌خواهیم
       همان درخواست را بعداً از دکمهٔ خودمان بدهیم. رضایت مرورگر دست‌نخورده است. */
    event.preventDefault();
    deferred = event;
    render();
    announce();
  });

  window.addEventListener('appinstalled', function () {
    standaloneNow = true;
    deferred = null;
    writeLocal(DEFERRED_KEY, '1');
    if (dialog) close(false);
    announce();
  });

  /* ثبت‌نام (نام + شماره + رمز) در هر دو مسیر: آنبوردینگ و کارت ورود. */
  function signedIn() {
    if (installed()) return;
    if (!readLocal(INVITE_KEY)) writeLocal(INVITE_KEY, Date.now());
    write(INVITE_SESSION_KEY, Date.now());
    if (!optedOut() && read(SESSION_SHOWN) !== '1') startClock();
  }
  window.addEventListener('aop:auth-signed-in', signedIn);
  document.addEventListener('aop:auth-signed-in', signedIn);

  /* ثبت‌نام در صفحهٔ آنبوردینگ ممکن است پیش از همین فایل رخ بدهد؛ زمانِ ذخیره‌شده
     در نشست همان ثبت‌نام است و در اولین بارگذاری خوانده می‌شود. */
  function adoptPendingSignup() {
    if (readLocal(INVITE_KEY)) return;
    var stamp = Number(read(INVITE_SESSION_KEY) || 0);
    if (stamp > 0) writeLocal(INVITE_KEY, stamp);
  }

  window.addEventListener('aop:install-open', function () {
    startClock();
    present({ manual: true, force: true });
  });

  /* ورودی دستی (دسترسی سریع / میان‌بر): همیشه باز می‌کند، حتی اگر پیشنهاد خودکار
     قبلاً در همین نشست نشان داده شده باشد. */
  function openManual() {
    return present({ manual: true, force: true });
  }

  /* آماده شدن/نشدن قابلیت نصب: پنل‌هایی که ورودی نصب دارند خودشان را تازه کنند. */
  function announce() {
    try { document.dispatchEvent(new Event('aop:install-state')); } catch (e) { /* ignore */ }
  }

  document.addEventListener('click', function (event) {
    var target = event.target && event.target.closest ? event.target.closest('[data-aop-install]') : null;
    if (!target) return;
    event.preventDefault();
    openManual();
  }, true);

  document.addEventListener('visibilitychange', tick);
  window.addEventListener('pagehide', tick);

  function boot() {
    if (!document.body) return;
    adoptPendingSignup();
    if (readLocal(DEFERRED_KEY) === '1' && !standalone()) remove(DEFERRED_KEY);
    /* اگر همین حالا نصب‌شده باز شده است، پیشنهاد نمی‌دهیم و ردِ قبلی هم پاک می‌شود:
       یعنی کاربر بعد از «رد کردن» بالاخره نصب کرده است. */
    if (standaloneNow) { writeLocal(DEFERRED_KEY, '1'); remove(DISMISSED_KEY); }
    /* «دیگر نشانم نده» برای یک نسخه است، نه برای همیشه: با هر نسخهٔ تازه یک‌بار
       دوباره پیشنهاد می‌شود (و کاربر بازهم می‌تواند رد کند). */
    var release = releaseName();
    var never = readLocal(NEVER_KEY);
    if (never && (never === '1' || (release && never !== release))) remove(NEVER_KEY);
    readyAt = Date.now();
    startClock();
    tick();
  }
  /* عیب‌یابی صریح: ?install-debug=1 وضعیت را در کنسول چاپ می‌کند (بدون هیچ دادهٔ
     کاربری) و `AOPInstall.debug()` همیشه در دسترس است. */
  try {
    if (/[?&]install-debug=1/.test(window.location.search)) {
      window.setTimeout(function () {
        try { console.info('[AOP install]', diagnose()); } catch (e) { /* ignore */ }
      }, SETTLE_MS + 1000);
    }
  } catch (e) { /* ignore */ }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();

  window.AOPInstall = {
    open: openManual,
    close: function () { close(true); },
    dismissForever: dismissForever,
    state: function () {
      return {
        installed: installed(),
        canPrompt: !!deferred,
        deferred: !!deferred,
        optedOut: optedOut(),
        shownInSession: read(SESSION_SHOWN) === '1',
        invitedAt: invitedAt() || null,
        browser: browser(),
        standalone: standalone(),
      };
    },
    /* فقط برای تست/دیباگ: عدم وجود این تابع رفتاری را عوض نمی‌کند. */
    /* «نصب» فقط وقتی معنادار است که مرورگر پنجرهٔ نصب دهد (یا کاربر راهنما بخواهد). */
    delayMs: function () { return DELAY_MS; },
    debug: diagnose,
  };
})();
