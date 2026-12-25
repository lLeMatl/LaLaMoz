/* =============================================================================
   appearance.js — APPEARANCE / ظاهر سیستم
   User-selectable colour themes for LaLaLaMoz.

   Responsibilities
     1. Paint the saved theme as early as possible (this file is synchronous in
        <head>) so there is no flash of the wrong palette.
     2. Render the three preset cards inside the real Settings page.
     3. Keep the user's own accent choice (settings.accent in the app state)
        working with every theme: while a theme is active the app's accent is
        re-derived from the theme, and when the user later picks cyan/blue/gold
        the theme is released instead of silently ignoring the click.

   Themes are pure presentation: the palette itself lives in appearance.css and
   nothing here touches the aop.state.v1 schema or any app business logic.
   ========================================================================== */
(function () {
  "use strict";

  var KEY = "aop.appearance.v1";
  var ACCENT_KEY = "aop.appearance.accentOverride.v1";
  var SECTION_ID = "aopAppearanceSection";
  var SECTION_CLASS = "aop-appearance";
  var BRIGHTNESS_KEY = "aop.appearance.brightness.v1";
  var brightnessLevels = readBrightnessLevels();

  function readBrightnessLevels() {
    try {
      var parsed = JSON.parse(localStorage.getItem(BRIGHTNESS_KEY) || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (e) { return {}; }
  }
  function brightnessTheme() {
    try {
      if (localStorage.getItem("aop.appearance.mode.v1") === "custom") {
        var custom = JSON.parse(localStorage.getItem("aop.appearance.custom.v1") || "null");
        if (custom && ["canvas", "card", "accent", "ink"].every(function (key) {
          return /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(custom[key] || "").trim());
        })) return "custom";
      }
    } catch (e) {}
    var id = getSaved();
    return isValid(id) ? id : "ninja"; // the system default and ninja share a palette
  }
  function brightnessValue(id) {
    var n = Number(brightnessLevels[id]);
    return Number.isFinite(n) && n >= 80 && n <= 120 ? Math.round(n) : 100;
  }
  function paintBrightness() {
    var value = brightnessValue(brightnessTheme());
    var html = document.documentElement;
    var amount = Math.abs(value - 100) / 100;
    html.style.setProperty("--aop-brightness-veil", value < 100 ? "#000" : "#fff");
    html.style.setProperty("--aop-brightness-opacity", String(amount));
    if (value === 100) html.removeAttribute("data-aop-brightness");
    else html.setAttribute("data-aop-brightness", "adjusted");
    var slider = document.getElementById("aopBrightnessRange");
    if (slider) {
      slider.value = String(value);
      slider.setAttribute("aria-valuetext", new Intl.NumberFormat("fa-IR").format(value) + " درصد");
      var output = document.getElementById("aopBrightnessValue");
      if (output) output.textContent = new Intl.NumberFormat("fa-IR").format(value) + "٪";
    }
  }
  function setBrightness(value) {
    var n = Number(value);
    if (!Number.isFinite(n)) return;
    n = Math.max(80, Math.min(120, Math.round(n)));
    brightnessLevels[brightnessTheme()] = n;
    try { localStorage.setItem(BRIGHTNESS_KEY, JSON.stringify(brightnessLevels)); } catch (e) {}
    paintBrightness();
  }

  /* Preset samples. `swatches` are the exact chips drawn on each card and
     `preview` paints the miniature UI so the choice is visible before it is
     applied (a colour chip alone does not show what a page will look like). */
  var THEMES = [
    {
      id: "ninja",
      name: "شب زغالی",
      latin: "NINJA",
      desc: "ذغالی عمیق با تأکید فولادی؛ مناسب تمرکز در نور کم. تم پیش‌فرض.",
      scheme: "dark",
      swatches: ["#0B0D10", "#151B21", "#9FC6D8", "#E8EEF3"],
      preview: {
        canvas: "#0B0D10", bar: "#101418", card: "#151B21", line: "#43525E",
        ink: "#E8EEF3", accent: "#9FC6D8"
      }
    },
    {
      id: "sage",
      name: "سبز مریم‌گلی",
      latin: "CALM SAGE",
      desc: "سبز ملایم روی زمینهٔ روشن؛ برای استفادهٔ روزانه.",
      scheme: "light",
      swatches: ["#A8B5A0", "#C7D3C1", "#F2F5EF", "#FAFAF7"],
      preview: {
        canvas: "#FAFAF7", bar: "#F2F5EF", card: "#FFFFFF", line: "#DDE5D8",
        ink: "#2C352A", accent: "#43603F"
      }
    },
    {
      id: "navy",
      name: "سرمه‌ای و شن",
      latin: "NAVY & SAND",
      desc: "سرمه‌ای عمیق با جزئیات شنی؛ خوانا و آرام برای شب.",
      scheme: "dark",
      swatches: ["#24344D", "#FCF3B2", "#2C3F5E", "#F4F1E4"],
      preview: {
        canvas: "#1B2740", bar: "#141D33", card: "#24344D", line: "#55719C",
        ink: "#F4F1E4", accent: "#FCF3B2"
      }
    },
    {
      id: "dawn",
      name: "سپیده‌دم",
      latin: "WARM DAWN",
      desc: "کرم گرم با تأکید فیروزه‌ای؛ مناسب مطالعهٔ طولانی.",
      scheme: "light",
      swatches: ["#F7F2E9", "#FFFDF7", "#0F5F5C", "#8A5A0B"],
      preview: {
        canvas: "#F7F2E9", bar: "#F1EADE", card: "#FFFDF7", line: "#CFBFA9",
        ink: "#2B211B", accent: "#0F5F5C"
      }
    },
    {
      id: "samurai",
      name: "کاغذ و مهر",
      latin: "SAMURAI",
      desc: "الهام از کاغذ واشی، مرکب تیره و مهر شنگرف؛ روشن و آرام.",
      scheme: "light",
      swatches: ["#F3EDE1", "#FBF7EE", "#A3312A", "#1E1A16"],
      preview: {
        canvas: "#F3EDE1", bar: "#EAE2D3", card: "#FBF7EE", line: "#C4B49A",
        ink: "#1E1A16", accent: "#A3312A"
      }
    },
    {
      id: "achaemenid",
      name: "هخامنشی",
      latin: "ACHAEMENID",
      desc: "رنگ‌های لعاب شوش؛ لاجوردی و فیروزه‌ای روی عاجی گرم.",
      scheme: "light",
      swatches: ["#F3EBDD", "#235B8F", "#1B7775", "#76500A"],
      preview: {
        canvas: "#F3EBDD", bar: "#EAE1D0", card: "#FFFCF5", line: "#B9A987",
        ink: "#28231D", accent: "#235B8F"
      }
    }
  ];

  function byId(id) {
    for (var i = 0; i < THEMES.length; i++) if (THEMES[i].id === id) return THEMES[i];
    return null;
  }
  function isValid(id) { return !!byId(id); }

  function getSaved() {
    try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; }
  }
  function save(id) {
    try {
      if (!id || id === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, id);
    } catch (e) {}
  }
  function currentId() {
    var v = getSaved();
    return isValid(v) ? v : "";
  }

  /* ── the accent the *shell* paints (settings.accent: cyan | blue | gold) ──
     Since 2026-12-09 the site has ONE palette: «شب زغالی» with the katana-steel
     accent. The three keys stay because settings.accent and the Settings chips
     are part of the app state schema; the cyan entry is steel, so a saved
     "cyan" (the default for every existing account) paints this shell instead
     of the old #3BE8FF. Nothing is written back to aop.state.v1. */
  var APP_ACCENT = { cyan: "#9FC6D8", blue: "#9FC6D8", gold: "#9FC6D8" };
  var APP_ACCENT_RGB = { cyan: "159, 198, 216", blue: "159, 198, 216", gold: "159, 198, 216" };
  var SHELL_ACCENT = { hex: "#9FC6D8", rgb: "159, 198, 216", canvas: "#0B0D10" };

  function readAppAccent() {
    try {
      var raw = localStorage.getItem("aop.state.v1");
      var st = raw ? JSON.parse(raw) : null;
      var k = st && st.settings && st.settings.accent;
      return APP_ACCENT[k] ? k : "cyan";
    } catch (e) { return "cyan"; }
  }

  function syncMetaColor(theme) {
    try {
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta && theme && theme.preview && theme.preview.canvas) {
        meta.setAttribute("content", theme.preview.canvas);
      }
    } catch (e) {}
  }

  /* Paint. A preset owns the accent; with no theme the shell paints its steel
     accent (see applyTheme below), so every path ends on the same palette. */
  function applyTheme(id) {
    var html = document.documentElement;
    var theme = byId(id);
    if (!theme) {
      /* keep data-theme="system" so the token layer stays active (removing the
         attribute would silently drop every --t-* token). The shell palette is
         «شب زغالی», so the default accent is its steel — not the app's legacy
         settings.accent (that choice now only matters inside a custom palette). */
      html.setAttribute("data-theme", "system");
      applyAccentVars(SHELL_ACCENT.hex, SHELL_ACCENT.rgb);
      try {
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute("content", SHELL_ACCENT.canvas);
      } catch (e) {}
      if (typeof refreshLegibleVars === "function") refreshLegibleVars();
      return;
    }
    clearAccentVars();
    html.setAttribute("data-theme", theme.id);
    syncMetaColor(theme);
    if (typeof refreshLegibleVars === "function") refreshLegibleVars();
  }

  function applyAccentVars(hex, rgb) {
    var s = document.documentElement.style;
    s.setProperty("--accent", hex);
    s.setProperty("--accent-rgb", rgb);
    s.setProperty("--color-cyan", hex);
  }

  /* یک پیش‌تنظیم «مالکِ accent است» (بالا همین نوشته شده)، پس وقتی تم انتخاب
     می‌شود باید ردّ inlineِ مسیرِ system پاک شود: پیش از این، --accentِ
     #9FC6D8 روی <html> می‌ماند و — چون appearance.css دیگر !important ندارد —
     روی accentِ خودِ پیش‌تنظیم غلبه می‌کرد. clearPaint() در
     appearance-custom.js همین کار را برای پالت سفارشی می‌کند؛ این نسخهٔ
     سه‌توکنیِ همان قاعده برای لایهٔ تم است. */
  function clearAccentVars() {
    var s = document.documentElement.style;
    s.removeProperty("--accent");
    s.removeProperty("--accent-rgb");
    s.removeProperty("--color-cyan");
  }
  window.AopAppearanceApplyAccent = applyAccentVars;

  /* Run immediately (this file is in <head>, before first paint). */
  applyTheme(getSaved());

  // Render immediately to avoid a flash on reload, including a saved custom theme.
  paintBrightness();
  window.addEventListener("aop:theme", paintBrightness);
  window.addEventListener("storage", function (event) {
    if (event.key === BRIGHTNESS_KEY || event.key === null) {
      brightnessLevels = readBrightnessLevels();
      paintBrightness();
    }
  });

  /* The chat overlay starts below the app header. Measure the real header
     height instead of guessing it, so the ≡ row is never covered on phones
     (where the header wraps to two rows) and the composer is never pushed off
     screen. */
  function syncHeaderHeight() {
    var hdr = document.querySelector("header.sticky");
    if (!hdr) return;
    var h = Math.round(hdr.getBoundingClientRect().height);
    if (h > 0) {
      document.documentElement.style.setProperty("--aop-header-h", h + "px");
      /* the sticky header is the only thing that may sit above the chat
         overlay; keep the panel's offset equal to its measured height */
      document.documentElement.style.setProperty("--aop-chat-top", h + "px");
    }
  }
  if (typeof ResizeObserver !== "undefined") {
    var watched = null;
    var observeHeader = function () {
      var hdr = document.querySelector("header.sticky");
      if (!hdr || hdr === watched) return;
      watched = hdr;
      new ResizeObserver(syncHeaderHeight).observe(hdr);
      syncHeaderHeight();
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", observeHeader, { once: true });
    } else {
      observeHeader();
    }
    window.addEventListener("resize", syncHeaderHeight);
    window.addEventListener("orientationchange", syncHeaderHeight);
  }

  /* Bottom-navigation band — same policy as the header: measure, never guess.
     app.js paints `nav.fixed.bottom-0` after mount (it is not in the static HTML),
     its five tabs wrap on narrow phones (73px at 320px vs 58px at 390px) and it
     disappears entirely on desktop, while a keyboard is open, or when the mindmap
     is expanded. Everything anchored to the bottom of the viewport reads
     `--aop-nav-h` from this measurement, so the chat composer — and any future
     bottom sheet — can never slide underneath the tabs again. */
  var navWatched = null;
  var navRO = (typeof ResizeObserver !== "undefined") ? new ResizeObserver(syncNavHeight) : null;
  function syncNavHeight() {
    var nav = (navWatched && navWatched.isConnected) ? navWatched
                                                 : document.querySelector("nav.fixed.bottom-0");
    var root = document.documentElement;
    if (!nav) {
      /* not mounted (or gone): let the CSS fallback own the band */
      navWatched = null;
      root.style.removeProperty("--aop-nav-h");
      return;
    }
    if (nav !== navWatched) {
      navWatched = nav;
      if (navRO) navRO.observe(nav);      /* a display:none nav reports 0 — which is correct */
    }
    root.style.setProperty("--aop-nav-h", Math.round(nav.getBoundingClientRect().height) + "px");
  }
  if (typeof MutationObserver !== "undefined") {
    var navScanQueued = false;
    /* React mounts the shell later than this file runs; look again on every DOM
       change, but only while the nav is still missing — the callback is a cheap
       isConnected check once it has been found. */
    new MutationObserver(function () {
      if (navScanQueued || (navWatched && navWatched.isConnected)) return;
      navScanQueued = true;
      requestAnimationFrame(function () { navScanQueued = false; syncNavHeight(); });
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncNavHeight, { once: true });
  } else {
    syncNavHeight();
  }
  window.addEventListener("resize", syncNavHeight);
  window.addEventListener("orientationchange", syncNavHeight);


  /* app.js re-writes the accent from settings.accent on every mount. When a
     theme is chosen we take the accent back, otherwise the theme's own accent
     would be overwritten by the app's cyan and the palette would half-apply. */
  if (typeof MutationObserver !== "undefined") {
    var guard = function () {
      if (!currentId()) return;
      var inline = document.documentElement.style.getPropertyValue("--accent").trim().toUpperCase();
      /* app.js re-writes its own accent (#7CC7EE/#7CA8E8/#DFC184) on mount.
         Preset palettes own --accent through `!important` CSS, so this guard
         does NOT need to react to those values — and must not, because
         re-applying on every mutation would loop. Only the legacy cyan is
         treated as "the app wrote over us". */
      if (inline && inline !== "#3BE8FF") return;         /* someone else set it: leave it */
      if (!inline) return;
      applyTheme(currentId());
    };
    new MutationObserver(guard).observe(document.documentElement, {
      attributes: true, attributeFilter: ["style"]
    });
  }

  /* ── Settings section ──────────────────────────────────────────────────── */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function buildBrightnessControl() {
    var box = el("section", "aop-brightness");
    var row = el("div", "aop-brightness-head");
    var label = el("label", "aop-brightness-label", "روشنایی تم");
    label.htmlFor = "aopBrightnessRange";
    var value = el("output", "aop-brightness-value");
    value.id = "aopBrightnessValue";
    value.htmlFor = "aopBrightnessRange";
    row.appendChild(label);
    row.appendChild(value);
    box.appendChild(row);
    var range = el("input", "aop-brightness-range");
    range.id = "aopBrightnessRange";
    range.type = "range";
    range.min = "80";
    range.max = "120";
    range.step = "1";
    range.addEventListener("input", function () { setBrightness(range.value); });
    box.appendChild(range);
    var footer = el("div", "aop-brightness-foot");
    footer.appendChild(el("p", "aop-brightness-hint", "برای هر تم جدا ذخیره می‌شود؛ روشنایی خودِ نمایشگر تغییر نمی‌کند. روشن‌تر یا تیره‌تر کردن ممکن است خوانایی را کاهش دهد."));
    var reset = el("button", "aop-brightness-reset", "بازنشانی روشنایی");
    reset.type = "button";
    reset.addEventListener("click", function () { setBrightness(100); });
    footer.appendChild(reset);
    box.appendChild(footer);
    return box;
  }

  function buildPreview(t, tall) {
    var wrap = el("span", "aop-appearance-preview" + (tall ? " is-tall" : ""));
    wrap.style.background = t.preview.canvas;
    wrap.setAttribute("aria-hidden", "true");
    function box(cls, bg, extra) {
      var b = el("i", cls);
      b.style.background = bg;
      if (extra) for (var k in extra) b.style[k] = extra[k];
      wrap.appendChild(b);
    }
    box("ap-bar", t.preview.bar, { borderBottom: "1px solid " + t.preview.line });
    box("ap-card", t.preview.card, { border: "1px solid " + t.preview.line });
    box("ap-dot", t.preview.accent);
    box("ap-dot2", t.preview.ink, { opacity: ".35" });
    return wrap;
  }

  function buildSection() {
    var sec = el("section", SECTION_CLASS);
    sec.id = SECTION_ID;
    sec.setAttribute("aria-labelledby", "aop-appearance-title");

    /* header, mirroring the surrounding Settings cards */
    var head = el("header", "aop-appearance-head");
    head.style.padding = "14px 16px 0";
    var titles = el("div", "aop-appearance-titles");
    titles.appendChild(el("span", "aop-appearance-eyebrow", "APPEARANCE"));
    var h2 = el("h2", "aop-appearance-title", "ظاهر سیستم");
    h2.id = "aop-appearance-title";
    titles.appendChild(h2);
    head.appendChild(titles);
    var meta = el("span", "tech aop-appearance-meta", "THEME");
    meta.style.cssText = "font-size:12px;letter-spacing:.18em;color:var(--t-mute)";
    head.appendChild(meta);
    sec.appendChild(head);

    var rule = el("div");
    rule.style.cssText = "margin:8px 16px 10px;height:1px;background:var(--t-line)";
    rule.setAttribute("role", "presentation");
    sec.appendChild(rule);

    var body = el("div");
    body.style.cssText = "padding:0 16px 16px";

    var desc = el("p", "aop-appearance-desc",
      "یک تم رنگی انتخاب کن؛ کل سایت با همان پالت رنگ می‌شود و انتخابت روی همین دستگاه ذخیره می‌ماند.");
    body.appendChild(desc);

    var grid = el("div", "aop-appearance-grid");
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", "نمونهٔ تم‌های رنگی");

    THEMES.forEach(function (t) {
      var card = el("button", "aop-appearance-card");
      card.type = "button";
      card.setAttribute("data-theme-id", t.id);
      card.setAttribute("aria-label", t.name + " — " + t.desc);

      var check = el("span", "aop-appearance-check", "✓");
      check.setAttribute("aria-hidden", "true");

      var sw = el("span", "aop-appearance-swatches");
      sw.setAttribute("aria-hidden", "true");
      t.swatches.forEach(function (c) {
        var dot = el("span", "aop-appearance-swatch");
        dot.style.background = c;
        sw.appendChild(dot);
      });

      card.appendChild(check);
      card.appendChild(buildPreview(t));
      card.appendChild(sw);
      card.appendChild(el("span", "aop-appearance-card-name", t.name));
      card.appendChild(el("span", "aop-appearance-card-desc", t.desc));
      card.addEventListener("click", function () { selectTheme(t.id); });
      grid.appendChild(card);
    });
    body.appendChild(grid);
    body.appendChild(buildBrightnessControl());

    var reset = el("button", "aop-appearance-reset", "بازگشت به تم پیش‌فرض (شب زغالی)");
    reset.type = "button";
    reset.addEventListener("click", function () { selectTheme("system"); });
    body.appendChild(reset);

    sec.appendChild(body);
    syncSelection(sec);
    return sec;
  }

  function selectTheme(id) {
    if (id !== "system" && !isValid(id)) return;
    /* leaving «تم من»: the preset owns the palette again, so drop the inline
       custom tokens and the custom mode flag */
    try {
      if (localStorage.getItem("aop.appearance.mode.v1") === "custom") {
        localStorage.removeItem("aop.appearance.mode.v1");
        if (window.AopAppearanceCustom) window.AopAppearanceCustom.clear();
      }
    } catch (e) {}
    save(id);
    applyTheme(id);
    syncSelection();
    try {
      window.dispatchEvent(new CustomEvent("aop:theme", { detail: { theme: id } }));
    } catch (e) {}
  }

  function syncSelection(root) {
    var sec = root || document.getElementById(SECTION_ID);
    if (!sec) return;
    var active = currentId();
    var cards = sec.querySelectorAll(".aop-appearance-card");
    for (var i = 0; i < cards.length; i++) {
      var on = cards[i].getAttribute("data-theme-id") === active;
      cards[i].classList.toggle("is-selected", on);
      cards[i].setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  /* The Settings screen is a normal page (it used to be a dialog, which is why
     the picker silently disappeared once it became a page). React owns that
     subtree, so the section is re-asserted after every render: find the
     real APPEARANCE card by its eyebrow text, then insert right after it — or
     after the settings header when that card is not rendered. */
  function findAppearanceAnchor() {
    var heads = document.querySelectorAll(".aop-settings-head");
    if (!heads.length) return null;
    var scope = heads[0].parentElement || document;
    var frames = scope.querySelectorAll(".frame");
    for (var i = 0; i < frames.length; i++) {
      var eyebrow = frames[i].querySelector(".tech");
      if (eyebrow && eyebrow.textContent.trim().toUpperCase() === "APPEARANCE") return frames[i];
      if (frames[i].querySelector(".aop-corner-settings")) return frames[i];
    }
    return heads[0];
  }

  /* The Settings page already has an APPEARANCE card (corner radius + accent
     picker). Rendering a second card with the same title read as a duplicate,
     so the theme picker is appended INSIDE that card, under its accent row. */
  function ensureInjected() {
    if (document.getElementById(SECTION_ID)) { syncSelection(); return true; }
    var anchor = findAppearanceAnchor();
    if (!anchor) return false;
    var sec = buildSection();
    if (anchor.classList && anchor.classList.contains("frame")) {
      var cardHeader = anchor.querySelector(".tech");
      if (cardHeader && cardHeader.textContent.trim().toUpperCase() === "APPEARANCE") {
        /* The outer card already says APPEARANCE / ظاهر سیستم, so the inner
           block becomes an explicit SUB-section: a titled row, not a pile of
           unlabelled swatch cards floating under the accent picker. */
        var head = sec.querySelector(".aop-appearance-head");
        if (head) {
          head.style.padding = "14px 16px 0";
          head.innerHTML = "";
          var titles = el("div", "aop-appearance-titles");
          titles.appendChild(el("span", "aop-appearance-eyebrow", "SITE THEME"));
          var h3 = el("h3", "aop-appearance-title", "تم رنگی سایت");
          h3.id = "aop-appearance-title";
          titles.appendChild(h3);
          var sub = el("p", "aop-appearance-subtitle",
            "نمونه‌های آماده؛ با یک کلیک کل سایت همان پالت می‌شود.");
          sub.style.cssText = "margin:4px 0 0;font-size:12px;line-height:1.9;color:var(--t-mute)";
          titles.appendChild(sub);
          head.appendChild(titles);
          sec.setAttribute("aria-labelledby", "aop-appearance-title");
        }
        var rule = sec.querySelector('[role="presentation"]');
        if (rule) rule.style.margin = "12px 16px 10px";
        anchor.appendChild(sec);
        paintBrightness();
        return true;
      }
    }
    anchor.insertAdjacentElement("afterend", sec);
    paintBrightness();
    return true;
  }

  var scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      ensureInjected();
    });
  }

  function start() {
    if (typeof MutationObserver === "undefined" || !document.body) return;
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    schedule();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }

  /* Resolve a semantic chart colour for the *active* theme, so canvas/SVG
     charts and their legends never paint a dark-theme neon on paper. */
  var COLOR_TOKEN = {
    accent: "--accent", ink: "--t-ink", mute: "--t-mute", faint: "--t-faint",
    surface4: "--t-s4",
    gold: "--gold", violet: "--shadow-violet", success: "--success",
    danger: "--danger", warning: "--warning", line: "--t-line2", surface: "--t-s2"
  };
  function themeColor(name, fallback) {
    var prop = COLOR_TOKEN[name] || name;
    var v = "";
    try {
      v = getComputedStyle(document.documentElement).getPropertyValue(prop).trim();
    } catch (e) { v = ""; }
    return v || fallback || "";
  }
  /* ── legibility helper ────────────────────────────────────────────────────
     Canvas/SVG charts carry literal hex values that were chosen for the dark
     shell. Instead of hand-picking 11 extra colours per theme, darken a literal
     just enough to reach the WCAG ratio against the current card surface. On
     dark themes the input is already legible and returned unchanged, so the
     default look is untouched. */
  function hexToRgb(hex) {
    var h = String(hex || "").replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6 || /[^0-9a-f]/i.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function relLum(c) {
    var f = function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  }
  function contrast(a, b) {
    var la = relLum(a), lb = relLum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  function rgbToHex(c) {
    return "#" + c.map(function (v) {
      var s = Math.max(0, Math.min(255, Math.round(v))).toString(16);
      return s.length === 1 ? "0" + s : s;
    }).join("");
  }
  function toHsl(c) {
    var r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, h = 0, sat = 0;
    if (max !== min) {
      var d = max - min;
      sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return [h, sat, l];
  }
  function fromHsl(hsl) {
    var h = hsl[0], s = hsl[1], l = hsl[2];
    if (!s) return [l * 255, l * 255, l * 255];
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    var conv = function (t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [conv(h + 1 / 3) * 255, conv(h) * 255, conv(h - 1 / 3) * 255];
  }
  var legibleCache = {};
  var legibleRegistry = {};   /* input hex -> css var that must be refreshed */

  function computeLegible(hex, target) {
    var rgb = hexToRgb(hex);
    if (!rgb) return hex;
    var surf = hexToRgb(themeColor("surface", "#121c2b")) || [18, 28, 43];
    /* s4 is the largest step away from s2, so clearing the ratio against both
       guarantees the colour works on every card step */
    var surf2 = hexToRgb(themeColor("surface4", "#172335")) || surf;
    var worst = function (c) { return Math.min(contrast(c, surf), contrast(c, surf2)); };
    if (worst(rgb) >= target) return hex;
    var hsl = toHsl(rgb);
    var goDarker = relLum(surf) > 0.35;   /* light canvas: walk the colour down */
    var out = hex;
    for (var i = 0; i < 60; i++) {
      hsl[2] = Math.max(0, Math.min(1, hsl[2] + (goDarker ? -0.02 : 0.02)));
      var cand = fromHsl(hsl);
      out = rgbToHex(cand);
      if (worst(cand) >= target) break;
      if (hsl[2] === 0 || hsl[2] === 1) break;
    }
    return out;
  }

  function legible(hex, min, asVar) {
    var target = min || 4.5;
    var themeId = document.documentElement.getAttribute("data-theme") || "system";
    var cacheKey = themeId + "|" + hex + "|" + target;
    if (!legibleCache[cacheKey]) legibleCache[cacheKey] = computeLegible(hex, target);
    var out = legibleCache[cacheKey];
    if (!asVar) return out;
    /* A CSS variable keeps the colour correct even when React re-renders an
       element with an inline style captured under a previous theme; the
       variable is refreshed whenever the theme changes. */
    var cname = "--aop-r-" + String(hex).replace("#", "") + "-" + String(target).replace(".", "");
    legibleRegistry[cname] = { hex: hex, target: target };
    document.documentElement.style.setProperty(cname, out);
    return "var(" + cname + ", " + out + ")";
  }

  function refreshLegibleVars() {
    legibleCache = {};
    for (var cname in legibleRegistry) {
      var entry = legibleRegistry[cname];
      document.documentElement.style.setProperty(cname, computeLegible(entry.hex, entry.target));
    }
  }

  /* Resolve a semantic chart colour for the *active* theme, so canvas/SVG
     charts and their legends never paint a dark-theme neon on paper. */
  var COLOR_TOKEN = {
    accent: "--accent", ink: "--t-ink", mute: "--t-mute", faint: "--t-faint",
    surface4: "--t-s4",
    gold: "--gold", violet: "--shadow-violet", success: "--success",
    danger: "--danger", warning: "--warning", line: "--t-line2", surface: "--t-s2"
  };
  function themeColor(name, fallback) {
    var prop = COLOR_TOKEN[name] || name;
    var v = "";
    try {
      v = getComputedStyle(document.documentElement).getPropertyValue(prop).trim();
    } catch (e) { v = ""; }
    return v || fallback || "";
  }
  /* ── legibility helper ────────────────────────────────────────────────────
     Canvas/SVG charts carry literal hex values that were chosen for the dark
     shell. Instead of hand-picking 11 extra colours per theme, darken a literal
     just enough to reach the WCAG ratio against the current card surface. On
     dark themes the input is already legible and returned unchanged, so the
     default look is untouched. */
  function hexToRgb(hex) {
    var h = String(hex || "").replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6 || /[^0-9a-f]/i.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function relLum(c) {
    var f = function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  }
  function contrast(a, b) {
    var la = relLum(a), lb = relLum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  function rgbToHex(c) {
    return "#" + c.map(function (v) {
      var s = Math.max(0, Math.min(255, Math.round(v))).toString(16);
      return s.length === 1 ? "0" + s : s;
    }).join("");
  }
  function toHsl(c) {
    var r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, h = 0, sat = 0;
    if (max !== min) {
      var d = max - min;
      sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return [h, sat, l];
  }
  function fromHsl(hsl) {
    var h = hsl[0], s = hsl[1], l = hsl[2];
    if (!s) return [l * 255, l * 255, l * 255];
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    var conv = function (t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [conv(h + 1 / 3) * 255, conv(h) * 255, conv(h - 1 / 3) * 255];
  }
  window.AopAppearance = {
    apply: function (id) { selectTheme(id || "system"); },
    /* Build the preset cards inside a host that already provides
       #aopAppearanceSection (+ .aop-appearance-grid). Used by the
       post-onboarding «ظاهر سیستم» page (aop-appearance.html), which is a
       standalone shell and has no Settings page to anchor to. */
    mount: function (host) {
      try {
        var target = typeof host === "string" ? document.getElementById(host) : host;
        if (!target) return false;
        if (!target.querySelector("#" + SECTION_ID)) return false;
        if (target.querySelector(".aop-appearance-card")) { syncSelection(); return true; }
        var grid = target.querySelector(".aop-appearance-grid");
        if (!grid) return false;
        THEMES.forEach(function (t) {
          var card = el("button", "aop-appearance-card");
          card.type = "button";
          card.setAttribute("data-theme-id", t.id);
          card.setAttribute("aria-label", t.name + " — " + t.desc);
          var check = el("span", "aop-appearance-check", "✓");
          check.setAttribute("aria-hidden", "true");
          var sw = el("span", "aop-appearance-swatches");
          sw.setAttribute("aria-hidden", "true");
          t.swatches.forEach(function (c) {
            var dot = el("span", "aop-appearance-swatch");
            dot.style.background = c;
            sw.appendChild(dot);
          });
          card.appendChild(check);
          card.appendChild(buildPreview(t, t.id === "dawn"));
          card.appendChild(sw);
          card.appendChild(el("span", "aop-appearance-card-name", t.name));
          card.appendChild(el("span", "aop-appearance-card-desc", t.desc));
          card.addEventListener("click", function () { selectTheme(t.id); });
          grid.appendChild(card);
        });
        var section = target.querySelector("#" + SECTION_ID);
        if (section && !section.querySelector("#aopBrightnessRange")) {
          grid.parentNode.insertBefore(buildBrightnessControl(), grid.nextSibling);
        }
        syncSelection();
        paintBrightness();
        return true;
      } catch (e) { return false; }
    },
    legible: legible,
    get: currentId,
    list: THEMES,
    color: themeColor,
    refresh: ensureInjected,
    /* custom palettes are owned by appearance-custom.js; these two only report
       and clear the shared mode flag so the preset cards stay in sync */
    isCustom: function () {
      try { return localStorage.getItem("aop.appearance.mode.v1") === "custom"; } catch (e) { return false; }
    },
    /* called by the app when the user picks cyan/blue/gold in Settings */
    syncAppAccent: function () {
      if (currentId()) return;   /* a theme owns the accent */
      var k = readAppAccent();
      applyAccentVars(APP_ACCENT[k], APP_ACCENT_RGB[k]);
    }
  };
})();
