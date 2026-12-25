/* Skeleton loading (اسکلت بارگذاری) برای کل محتوای صفحه‌ها — فقط UI؛ هیچ داده یا
   منطقی تغییر نمی‌کند. این فایل عمداً همزمان (sync) در <head> است تا پیش از نقاشی
   اول، حالت اسکلت فعال باشد.
   - ورود: کلاس aop-skel-on از همان اول؛ بعد از مانت شدن اپ (و در اولین بازدیدِ نشست،
     بعد از پایان بوت درون‌برنامه‌ای Rx) حداقل دیده‌شدن. در هر بارگذاری/رفرش یک بار.
   - جابه‌جایی صفحه: فقط «اولین بازدید هر صفحه» در همین بارگذاری aop-skel-cards
     می‌گیرد. کلید، بخش اول location.hash است (نشست در حافظهٔ JS؛ رفرش دوباره از اول).
     رهاشدن با hashchange و «تعویض واقعی صفحه» تأیید می‌شود: گرهٔ wrapper صفحه در
     React با کلیدِ route عوض می‌شود — هشِ ناشناخته که اپ نمی‌پذیرد پالس نمی‌گیرد.
     این یک راه برای همهٔ مسیرهای ناوبری است (سایدبار، نوار پایین، منو، هدر،
     دسترسی سریع، پیوند چت، back/forward).
   - پوشش «همه چیز»: markCards عناصر محتوا را با .aop-skel-card نشان می‌گذارد —
     کارت‌های قاب‌دار و همچنین «کارت‌های برگ» (نوار ابزار، فیلترها، آمارها و صفحه‌های
     بدون کارت) — تا همه یک اسکلت واحد با سایه ببینند؛ دیالوگ‌ها همیشه مستثنی‌اند. */
(function () {
  "use strict";
  var root = document.documentElement;
  var MIN_VISIBLE_MS = 700;  // حداقل دیده‌شدن اسکلت بعد از مانت شدن اپ (رفرش/بازدیدهای بعدی)
  var RX_MS = 750;           // بعد از پایان بوت درون‌برنامه‌ای (اولین بازدید نشست)
  var RX_WAIT_MAX_MS = 1700; // سقف انتظار برای پایان Rx؛ اگر نیامد بی‌صدا ادامه بده
  var MAX_MS = 9000;         // سقف ایمنی: اگر اپ هرگز مانت نشد، اسکلت برداشته شود
  var PULSE_MS = 700;        // مدت اسکلت بعد از جابه‌جایی صفحه
  var FADE_MS = 240;         // مدت محو شدن لایهٔ اسکلت هنگام نمایش محتوا
  var ROUTE_CONFIRM_MS = 150;// تأیید تعویض صفحه بعد از hashchange
  var started = Date.now();
  var mountAt = 0;
  var booted = false;
  var markedOnce = false;
  var sawRx = false;
  var pulseTimer = 0;
  var routeTimer = 0;
  var markTimer = 0;
  var observer = null;
  var lastWrapper = null;
  var visitedHash = Object.create(null);
  var firstVisit = false;
  try { firstVisit = sessionStorage.getItem("aop.booted") !== "1"; } catch (e) {}
  var reduced = false;
  try { reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}

  function add(cls) { root.classList.add(cls); }
  function remove(cls) { root.classList.remove(cls); }
  function active() {
    return root.classList.contains("aop-skel-on") ||
           root.classList.contains("aop-skel-cards");
  }

  /* ── نشانه‌گذاری کارت‌ها (پوشش «همه چیز») ────────────────────────────
     قاعده: زیرِ main — دیالوگ‌ها دست‌نخورده می‌مانند؛ عنصرِ «کارتشکل» (بخش،
     لیست، قاب، …) اتمیک است و خودش کارت می‌شود؛ بقیهٔ wrapperها تا اولین
     «کارت‌برگ» باز می‌شوند و هر برگِ بدون کارتِ فرزند، خودش کارت می‌شود.
     هیچ کارتی داخل کارت دیگر نمی‌افتد → بدون انباشت سایه. */
  var CARDISH = "section, article, ul, ol, table, figure, li, header, .frame, .hair, .aop-home-stat";

  function markCards() {
    var main = document.getElementById("aop-main-content");
    if (!main) return;
    var want = [];
    collect(main, want);
    var wantSet = new Set(want);
    var have = main.querySelectorAll(".aop-skel-card");
    for (var i = 0; i < have.length; i++) {
      if (!wantSet.has(have[i])) have[i].classList.remove("aop-skel-card");
    }
    for (var j = 0; j < want.length; j++) {
      if (!want[j].classList.contains("aop-skel-card")) want[j].classList.add("aop-skel-card");
    }
    ensureObserver();

    function collect(node, out) {
      var kids = node.children;
      for (var i = 0; i < kids.length; i++) {
        var el = kids[i];
        if (el.matches('[role="dialog"], [role="dialog"] *')) continue; // دیالوگ‌ها همیشه دیده می‌شوند
        if (el.matches(CARDISH)) { out.push(el); continue; }            // کارتِ اتمیک
        if (el.querySelector(CARDISH)) collect(el, out);                // wrapper → تا برگ‌ها
        else out.push(el);                                              // برگِ بدون کارت
      }
    }
  }

  /* تغییرات DOM زیرِ main (تعویض صفحه توسط React، رندرهای بعدی) را دوباره نشان می‌گذارد.
     markCards تفاضی است؛ اگر چیزی عوض نشده هیچ mutationی ثبت نمی‌شود و حلقه قطع می‌شود. */
  function ensureObserver() {
    if (observer || typeof MutationObserver === "undefined") return;
    var main = document.getElementById("aop-main-content");
    if (!main) return;
    observer = new MutationObserver(function () {
      if (!active() || markTimer) return;
      markTimer = setTimeout(function () {
        markTimer = 0;
        if (active()) markCards();
      }, 60);
    });
    observer.observe(main, { childList: true, subtree: true });
  }

  function clearMarks() {
    var main = document.getElementById("aop-main-content");
    if (!main) return;
    var m = main.querySelectorAll(".aop-skel-card");
    for (var i = 0; i < m.length; i++) m[i].classList.remove("aop-skel-card");
  }

  /* ── پایان/شروع فازها ───────────────────────────────────────────── */
  /* پایان: اول لایهٔ اسکلت محو می‌شود (aop-skel-exit) و محتوا همزمان با
     aop-skel-reveal ظاهر می‌شود؛ اگر فاز دیگری فعال باشد فقط کلاس همین فاز می‌افتد. */
  function fadeOut(cls) {
    if (!root.classList.contains(cls)) return;
    remove(cls);
    if (active()) return;
    add("aop-skel-exit");
    setTimeout(endExit, FADE_MS + 160); // ۴۰۰ms تا پایان reveal (360ms) در CSS
  }

  function endExit() {
    if (active()) return; // پالس جدید در میانهٔ خروج شروع شده؛ خودش پاک می‌کند
    remove("aop-skel-exit");
    root.removeAttribute("aria-busy");
    clearMarks();
  }

  function pulseCards() {
    remove("aop-skel-exit"); // پالسِ روی خروجِ قبلی نباید در لایهٔ محوگیر گیر کند
    add("aop-skel-cards");
    root.setAttribute("aria-busy", "true");
    markCards();
    clearTimeout(pulseTimer);
    pulseTimer = setTimeout(function () { fadeOut("aop-skel-cards"); }, PULSE_MS);
  }

  /* ── صفحه: کلید = بخش اول هش؛ تعویض واقعی با عوض‌شدن گرهٔ wrapper ── */
  function currentSeg() {
    var raw = "";
    try { raw = String(location.hash || "").replace(/^#\/?/, "").split("/")[0]; } catch (e) {}
    return raw || "home";
  }

  function pageWrapper() {
    var main = document.getElementById("aop-main-content");
    if (!main) return null;
    var kids = main.children;
    for (var i = 0; i < kids.length; i++) if (kids[i].tagName === "DIV") return kids[i];
    return null;
  }

  function onHashChange() {
    if (!booted) return;
    clearTimeout(routeTimer);
    var seg = currentSeg();
    var shouldPulse = !visitedHash[seg];
    if (shouldPulse) {
      visitedHash[seg] = true;
      pulseCards();
    }
    var t0 = Date.now();
    routeTimer = setTimeout(function confirm() {
      /* اگر ناوبری دیگری آمده، همان onHashChange زنجیره را عوض می‌کند */
      if (currentSeg() !== seg) return;
      var prev = lastWrapper;
      if (prev && !prev.isConnected) { lastWrapper = pageWrapper(); return; } // صفحه عوض شد ✓
      var now = pageWrapper();
      if (prev && now && now !== prev) { lastWrapper = now; return; }          // صفحه عوض شد ✓
      if (Date.now() - t0 < 1200) { routeTimer = setTimeout(confirm, ROUTE_CONFIRM_MS); return; }
      /* اپ این هش را نپذیرفت (مسیر ناشناخته) — پالس برگردد و دوباره باز شود */
      if (shouldPulse) {
        visitedHash[seg] = false;
        if (root.classList.contains("aop-skel-cards")) fadeOut("aop-skel-cards");
      }
    }, ROUTE_CONFIRM_MS);
  }
  window.addEventListener("hashchange", onHashChange);

  /* ── ورود ───────────────────────────────────────────────────────── */
  function appMounted() {
    var r = document.getElementById("root");
    return !!(r && !r.querySelector(".aop-boot") && r.querySelector("header, section.frame"));
  }

  function finishBoot() {
    if (booted) return;
    if (!markedOnce) {
      markedOnce = true;
      mountAt = Date.now();
      markCards();
    }
    /* اولین بازدید نشست: تا پایان بوت درون‌برنامه‌ای (Rx) صبر کن تا اسکلت
       بعد از آن دیده شود؛ اگر Rx نیامد بیش از سقف صبر نکن. */
    if (firstVisit && !reduced) {
      var rxDone = false;
      try { rxDone = sessionStorage.getItem("aop.booted") === "1"; } catch (e) { rxDone = true; }
      if (!rxDone && Date.now() - mountAt < RX_WAIT_MAX_MS) {
        setTimeout(finishBoot, 120);
        return;
      }
      if (rxDone) sawRx = true;
    }
    booted = true;
    visitedHash[currentSeg()] = true;
    lastWrapper = pageWrapper();
    var wait = reduced ? 0
      : sawRx ? RX_MS
      : Math.max(0, MIN_VISIBLE_MS - (Date.now() - mountAt));
    setTimeout(function () { fadeOut("aop-skel-on"); }, wait);
  }

  /* سقف ایمنی: فقط برای فاز ورود؛ پالس‌های بعدی نباید در آن وسط قطع شوند */
  setTimeout(function () {
    if (root.classList.contains("aop-skel-on")) {
      remove("aop-skel-on");
      remove("aop-skel-exit");
      root.removeAttribute("aria-busy");
      clearMarks();
    }
  }, MAX_MS);

  function watch() {
    var root2 = document.getElementById("root");
    if (!root2) return;
    if (appMounted()) { finishBoot(); return; }
    var mo = new MutationObserver(function () {
      if (appMounted()) { mo.disconnect(); finishBoot(); }
    });
    mo.observe(root2, { childList: true, subtree: true });
  }

  add("aop-skel-on");
  root.setAttribute("aria-busy", "true"); // بیان وضعیت «در حال بارگذاری» برای فناوری‌های کمکی

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", watch, { once: true });
  } else {
    watch();
  }
})();
