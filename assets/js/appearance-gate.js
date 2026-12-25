/* ── دروازهٔ «ظاهر سیستم» بعد از آنبوردینگ ──────────────────────────────────
   کاربر تازه‌آنبوردینگ‌شده نباید مستقیم به صفحهٔ اصلی بیاید: اول صفحهٔ
   aop-appearance.html (انتخاب/ساخت تم، تایید) و بعد ورود با انیمیشن.
   این فایل دو کار می‌کند و هیچ‌کدام روی کاربر عادی اثر ندارد:
   ۱) تور ایمنی: اگر نشستی پیش از این تغییر آنبوردینگ شده و تم را تایید
      نکرده، یک‌بار به صفحهٔ ظاهر سیستم می‌رود (با گارد تا حلقه نشود).
   ۲) انیمیشن ورود از آن صفحه به داخل داشبورد (فقط یک‌بار، کمتر از ۳۰ ثانیه).
   پیش از app.js و به‌صورت defer بارگذاری می‌شود تا ریدایرکت بدون پرش باشد. */
(function () {
  "use strict";
  var DONE_KEY = "aop.appearance.onboarded.v1";
  var DONE_KEY2 = "aop.onboarding.appearanceDone.v1";
  var ENTER_KEY = "aop.gate.enter.v1";
  var GUARD_KEY = "aop.gate.guard.v1";
  var GATE_URL = "./aop-appearance.html";

  /* NOTE: these helpers talk to localStorage directly (no wrapper object) —
     long-running setups in this app proxy Storage.prototype, so caching the
     object or the method is not reliable. */
  function lsGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* private mode */ }
  }
  function ssGet(key) {
    try { return sessionStorage.getItem(key); } catch (e) { return null; }
  }
  function ssSet(key, value) {
    try { sessionStorage.setItem(key, value); } catch (e) { /* private mode */ }
  }
  var picked = lsGet(DONE_KEY) === "1" || lsGet(DONE_KEY2) === "1";
  var onboarded = false;
  try {
    var state = JSON.parse(lsGet("aop.state.v1") || "null");
    onboarded = !!(state && ((state.settings && state.settings.onboarded) ||
      (state.profile && state.profile.name)));
  } catch (e) { onboarded = false; }

  /* ۱) تور ایمنی ─ فقط یک‌بار برای هر نشست.
     ?skip-entry همان پرچمِ قدیمیِ «مراسم ورود را انجام نده» است (تست‌های
     مرورگری و لینک‌های دیباگ از آن استفاده می‌کنند)؛ ?skipAppearanceGate=1 هم
     راه فرار صریح همین دروازه است. هیچ‌کدام برای کاربر عادی پیش نمی‌آید. */
  var bypass = /[?&](?:skipAppearanceGate|skip-entry|skip_entry)(?:=1?)?(?:&|$)/.test(location.search);
  if (onboarded && !picked && !bypass && ssGet(GUARD_KEY) !== "1") {
    ssSet(GUARD_KEY, "1");
    location.replace(GATE_URL);
    return;
  }

  /* ۲) انیمیشن ورود ─ فقط وقتی همین چند لحظه پیش از صفحهٔ ظاهر سیستم آمده‌ایم */
  var stamp = parseInt(ssGet(ENTER_KEY) || "0", 10);
  ssSet(ENTER_KEY, "");
  if (!stamp || Date.now() - stamp > 30000) return;

  var reduce = false;
  try { reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}

  function play() {
    var body = document.body;
    if (!body) return;
    body.classList.add("aop-enter");
    if (reduce) {
      body.classList.add("aop-enter-quiet");
      setTimeout(function () {
        body.classList.remove("aop-enter", "aop-enter-quiet");
      }, 240);
      return;
    }
    /* NOTE: no full-screen veil here. index.html already shows its own
       «SYSTEM BOOT» splash while the bundle mounts; stacking a second loading
       screen on top of it only made the hand-off feel twice as long. The
       hand-off is therefore a slim accent sweep at the top edge plus the
       dashboard rising in — it reads as one continuous movement. */
    /* observable mark for the QA browser test (the sweep itself is removed
       again after 1.4s, so a poll cannot rely on catching it) */
    try { window.__aopEnteredFromAppearance = true; } catch (e) {}
    var sweep = document.createElement("div");
    sweep.className = "aop-enter-sweep";
    sweep.setAttribute("aria-hidden", "true");
    body.appendChild(sweep);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        body.classList.add("aop-enter-play");
      });
    });
    setTimeout(function () {
      if (sweep.parentNode) sweep.parentNode.removeChild(sweep);
      body.classList.remove("aop-enter", "aop-enter-play");
    }, 1400);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", play, { once: true });
  } else {
    play();
  }

  /* برای تست‌ها و دیباگ */
  window.AopAppearanceGateBoot = {
    picked: function () { return picked; },
    onboarded: function () { return onboarded; },
    play: play
  };
})();
