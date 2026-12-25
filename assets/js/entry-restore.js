/* Continue with existing data without an interrupting or destructive choice.
   ?fresh=1 → لینک «شروع دوبارهٔ هسته» در پیام بوت: ریدایرکت را رد می‌کند،
   ولی فقط با تأیید صریح خودِ کاربر. بدون این پارامتر رفتار قبلی دست‌نخورده می‌ماند.

   حساب، صاحبِ داده است نه مرورگر (رفع باگِ «بعد از نصب، اطلاعات ریست شد»):
   اگر حافظهٔ محلی خالی باشد ولی کوکیِ نشست معتبر باشد — نصب PWA روی iOS،
   «پاک‌کردن داده‌های سایت»، دستگاه دیگر — پیش از این کاربر مستقیم روی
   «مرحلهٔ ۱ از ۱۱» می‌افتاد و حس می‌کرد همه‌چیزش پاک شده، در حالی که سندش
   روی سرور سالم بود. حالا اول از سرور می‌پرسیم؛ اگر حساب، آنبوردینگ‌شده
   بود، همان سند در حافظهٔ محلی نوشته می‌شود و کاربر به داشبورد برمی‌گردد.
   هیچ نوشتنی به سرور انجام نمی‌شود و اگر پاسخ نیامد/نشست نبود، رفتار قبلی
   (همان آنبوردینگ) دست‌نخورده می‌ماند. */
(function () {
  'use strict';
  var API = '/api/v1/';
  var STATE_KEY = 'aop.state.v1';
  var RESTORE_TIMEOUT_MS = 4000;

  function read(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function write(key, value) {
    try { window.localStorage.setItem(key, String(value)); } catch (e) { /* حبس/خصوصی */ }
  }
  function parse(raw) {
    try { return JSON.parse(raw || 'null'); } catch (e) { return null; }
  }
  function isOnboarded(data) {
    return !!(data && ((data.settings && data.settings.onboarded) ||
      (data.profile && data.profile.name)));
  }
  /* مقصدِ بازگشت: همان index.html (+hash معتبر) — هم‌مبدأ و ثابت. */
  function backToUrl() {
    var hash = /^#\/?[A-Za-z0-9_-]/.test(location.hash) ? location.hash : '';
    return new URL('./index.html', location.href).href.split('#')[0] + hash;
  }
  function jsonFetch(path, signal) {
    return fetch(API + path, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: signal,
    }).then(function (res) {
      if (!res.ok) return null;                 /* 401/403/5xx → «نمی‌دانیم» */
      return res.json().catch(function () { return null; });
    });
  }

  /* برگرداندن حساب از سرور — فقط وقتی حافظهٔ محلی چیزی برای گفتن ندارد. */
  function restoreFromAccount() {
    if (typeof window.fetch !== 'function') return;
    var backTo = backToUrl();
    /* اگر کاربر تا رسیدن پاسخ شروع به لمس/تایپ کرد، صفحه را از زیر پایش
       نمی‌کشیم؛ آنبوردینگِ نیمه‌کاره هم بی‌دلیل دور ریخته نمی‌شود. */
    var interacted = false;
    function mark() { interacted = true; }
    ['pointerdown', 'keydown', 'touchstart'].forEach(function (type) {
      document.addEventListener(type, mark, { once: true, passive: true });
    });
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = window.setTimeout(function () {
      if (controller) { try { controller.abort(); } catch (e) { /* ignore */ } }
    }, RESTORE_TIMEOUT_MS);
    var signal = controller ? controller.signal : undefined;

    jsonFetch('auth/me/', signal)
      .then(function (user) {
        if (!user || interacted) return null;   /* مهمان → همان آنبوردینگ */
        return jsonFetch('state/', signal);
      })
      .then(function (doc) {
        if (!doc || interacted) return;
        var data = doc.data || doc.state || null;   /* سندِ ذخیره‌شده در سرور */
        if (!isOnboarded(data)) return;             /* حسابِ نیمه‌کاره → آنبوردینگ */
        if (read(STATE_KEY) !== null) return;       /* در این فاصله چیزی ساخته شد */
        write(STATE_KEY, JSON.stringify(data));
        try { window.__aopRestoredFromSession = true; } catch (e) { /* ignore */ }
        /* نشانهٔ epoch: بدون آن، گیتِ epochِ پوسته همین state تازه را «ریست»
           تلقی می‌کند، پاک می‌کند و کاربر را به صفحهٔ معرفی برمی‌گرداند —
           همان بازگشتِ گزارش‌شده. pending-local را خودِ index به epoch سرور
           تازه می‌کند؛ نیازی به درخواست health اینجا نیست. */
        try { write('aop.onboarding.epoch.v1', 'pending-local'); } catch (e) { /* ignore */ }
        location.replace(backTo);
      })
      .catch(function () { /* شبکه قطع/تایم‌اوت → همان آنبوردینگ */ })
      .then(function () { window.clearTimeout(timer); });
  }

  try {
    /* اگر همین چند لحظه پیش (≤۱۵ ثانیه) به خاطر تغییر epoch آنبوردینگ از
       index.html به اینجا آمدیم و تب دیگر/app.js حین خروج دوباره aop.state.v1
       را نوشت، همان را پاک کن و کاربر را در آنبوردینگ نگه دار تا حلقه نشود. */
    var redirectAt = 0;
    try {
      redirectAt = parseInt(sessionStorage.getItem('aop.onboarding.redirecting.v1') || '0', 10) || 0;
      if (redirectAt) sessionStorage.removeItem('aop.onboarding.redirecting.v1');
    } catch (e) { redirectAt = 0; }
    if (redirectAt && Date.now() - redirectAt < 15000 && Date.now() >= redirectAt - 5000) {
      try { localStorage.removeItem(STATE_KEY); } catch (e) { /* ignore */ }
      return;
    }
    var backTo = backToUrl();
    var state = parse(read(STATE_KEY));
    var onboarded = isOnboarded(state);
    var wantsFresh = /(?:\?|&)fresh=1(?:&|$)/.test(location.search);
    if (!onboarded) {
      /* شروعِ صریحِ دوباره (fresh=1) نباید با بازیابی حساب قربانی شود. */
      if (!wantsFresh) restoreFromAccount();
      return;
    }
    if (wantsFresh) {
      var ok = window.confirm('می‌خوای از اول شروع کنی؟ داده‌های فعلی پاک نمی‌شن؛ هر وقت بخوای برمی‌گردی.');
      if (ok) return;          /* ورود صریح به آنبوردینگ؛ ریدایرکت انجام نمی‌شود. */
      location.replace(backTo); /* انصراف → برگشت به همان‌جا که بودی. */
      return;
    }
    location.replace(backTo);
  } catch (error) { /* Preserve unreadable data; do not reset it. */ }
})();
