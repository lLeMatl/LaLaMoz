/* =============================================================================
   appearance-custom.js — «تم من» · the free-form colour-theme builder

   The presets in appearance.js are fixed palettes. This file adds the
   missing half of the brief: the user builds a theme of their OWN — any colours,
   any scheme — and the builder shows the palette live on a real mini page
   before it is applied.

   Design rules (deliberate):
     · Presentation only. Nothing here touches aop.state.v1 or business logic.
     · The user's colour is never replaced by a "nicer" one. If their ink does
       not have enough contrast on their canvas we KEEP their colour for the
       text and add a contrast REPORT instead (the palette table shows the
       real ratio and a warning chip). Only the two colours the user cannot
       see — on-accent label colour and the muted/faint text steps — are
       derived, and only when the user has not picked them.
     · Derived tokens are computed, never hand-picked: --t-on-accent picks the
       darker/lighter of ink/canvas, --t-mute and --t-faint are mix()ed from the
       chosen ink towards the canvas so they stay in the same family.
     · Stored as one namespaced key (aop.appearance.custom.v1); the whole
       palette is a handful of short hex strings, so storage stays tiny.
   ========================================================================== */
(function () {
  "use strict";

  var CUSTOM_KEY = "aop.appearance.custom.v1";
  var MODE_KEY = "aop.appearance.mode.v1";
  var PANEL_ID = "aopCustomTheme";
  var FAILS = 0;

  /* ── tiny helpers ─────────────────────────────────────────────────────── */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function hexToRgb(hex) {
    var h = String(hex || "").trim().replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-f]{6}$/i.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgbHex(c) {
    return "#" + c.map(function (v) {
      var s = clamp(Math.round(v), 0, 255).toString(16);
      return s.length === 1 ? "0" + s : s;
    }).join("");
  }
  function rgbTriplet(c) { return c[0] + ", " + c[1] + ", " + c[2]; }
  function lum(c) {
    var f = function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  }
  function ratio(a, b) {
    var la = lum(a), lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  /* mix a towards b by t (0..1) — used for the derived text steps */
  function mix(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  function shift(c, amount) { /* lighten (amount>0) or darken */
    return amount > 0 ? mix(c, [255, 255, 255], amount / 100)
                      : mix(c, [0, 0, 0], -amount / 100);
  }
  /* walk `ink` towards `canvas` (or away from it) until it clears `target` */
  function ensureContrast(ink, canvas, target, keepInkIfPossible) {
    if (ratio(ink, canvas) >= target) return { rgb: ink, derived: false };
    if (keepInkIfPossible) return { rgb: ink, derived: false };
    var toward = lum(canvas) > 0.4 ? [0, 0, 0] : [255, 255, 255];
    var out = ink;
    for (var i = 1; i <= 20; i++) {
      out = mix(ink, toward, i / 20);
      if (ratio(out, canvas) >= target) break;
    }
    return { rgb: out, derived: true };
  }

  /* ── storage ──────────────────────────────────────────────────────────── */
  function readMode() {
    try { return localStorage.getItem(MODE_KEY) || ""; } catch (e) { return ""; }
  }
  function writeMode(v) {
    try {
      if (!v) localStorage.removeItem(MODE_KEY);
      else localStorage.setItem(MODE_KEY, v);
    } catch (e) {}
  }
  function readCustom() {
    try {
      var raw = localStorage.getItem(CUSTOM_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !hexToRgb(o.canvas) || !hexToRgb(o.card) || !hexToRgb(o.accent) || !hexToRgb(o.ink)) return null;
      return o;
    } catch (e) { return null; }
  }
  function writeCustom(o) {
    try {
      if (!o) { localStorage.removeItem(CUSTOM_KEY); return; }
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(o));
    } catch (e) {}
  }

  /* Map a saved custom palette onto the token contract. `preview` is used for
     the un-persisted live swatch, so it can be re-computed on every drag. */
  function tokensFrom(c) {
    var canvas = hexToRgb(c.canvas), card = hexToRgb(c.card), accent = hexToRgb(c.accent), ink = hexToRgb(c.ink);
    var card2 = c.card2 && hexToRgb(c.card2) ? hexToRgb(c.card2) : shift(card, 4);
    var input = c.input && hexToRgb(c.input) ? hexToRgb(c.input) : shift(card, lum(canvas) > 0.4 ? -4 : 5);
    var hover = c.hover && hexToRgb(c.hover) ? hexToRgb(c.hover) : shift(card, lum(canvas) > 0.4 ? -6 : 8);
    var line = c.line && hexToRgb(c.line) ? hexToRgb(c.line) : mix(ink, canvas, 0.72);
    var line2 = shift(line, lum(canvas) > 0.4 ? -14 : 20);
    /* derived, never user-facing unless the user edited them */
    var mute = c.mute && hexToRgb(c.mute)
      ? ensureContrast(hexToRgb(c.mute), card, 4.5, false).rgb
      : mix(ink, canvas, 0.26);
    var faint = c.faint && hexToRgb(c.faint)
      ? ensureContrast(hexToRgb(c.faint), card, 4.5, false).rgb
      : mix(ink, canvas, 0.12);
    var onAccent = hexToRgb(c.onAccent) || (ratio(ink, accent) >= ratio(canvas, accent) ? ink : canvas);
    return {
      canvas: rgbHex(canvas), card: rgbHex(card), card2: rgbHex(card2),
      input: rgbHex(input), hover: rgbHex(hover), line: rgbHex(line), line2: rgbHex(line2),
      ink: rgbHex(ink), mute: rgbHex(mute), faint: rgbHex(faint),
      accent: rgbHex(accent), onAccent: rgbHex(onAccent),
      rgb: {
        canvas: rgbTriplet(canvas), card: rgbTriplet(card), input: rgbTriplet(input),
        line: rgbTriplet(line), ink: rgbTriplet(ink), accent: rgbTriplet(accent)
      }
    };
  }

  /* Write the palette as inline custom properties on <html>. appearance.js
     registers a MutationObserver on the style attribute, but it only reacts
     when --accent still holds the app cyan, so a custom palette is not
     clobbered. */
  function paint(t) {
    var html = document.documentElement;
    var s = html.style;
    html.setAttribute("data-theme", "custom");
    s.setProperty("--t-s0", t.canvas);
    s.setProperty("--t-s0-rgb", t.rgb.canvas);
    s.setProperty("--t-s1", t.card);
    s.setProperty("--t-s2", t.card);
    s.setProperty("--t-s2-rgb", t.rgb.card);
    s.setProperty("--t-s3", t.input);
    s.setProperty("--t-s4", t.hover);
    s.setProperty("--t-line", t.line);
    s.setProperty("--t-line2", t.line2);
    s.setProperty("--t-line-strong", t.line2);
    s.setProperty("--t-line-rgb", t.rgb.line);
    s.setProperty("--t-ink", t.ink);
    s.setProperty("--t-mute", t.mute);
    s.setProperty("--t-faint", t.faint);
    s.setProperty("--t-on-accent", t.onAccent);
    s.setProperty("--accent", t.accent);
    s.setProperty("--accent-rgb", t.rgb.accent);
    s.setProperty("--color-cyan", t.accent);
    s.setProperty("--color-blue", t.accent);
    s.setProperty("--primary-fill", t.accent);
    s.setProperty("--primary-ink", t.onAccent);
    s.setProperty("--primary-line", t.accent);
    s.setProperty("--t-grad-from", t.card);
    s.setProperty("--t-grad-to", t.card);
    s.setProperty("--t-glow", "rgba(" + t.rgb.accent + ", .22)");
    s.setProperty("--t-grid", "rgba(" + t.rgb.line + ", .35)");
    s.setProperty("--t-header-rgb", t.rgb.card);
    /* semantic colours follow the palette family */
    var inkRgb = hexToRgb(t.ink);
    s.setProperty("--gold", rgbHex(ensureContrast([201, 162, 58], hexToRgb(t.card), 4.5, false).rgb));
    s.setProperty("--success", rgbHex(ensureContrast([47, 141, 86], hexToRgb(t.card), 4.5, false).rgb));
    s.setProperty("--danger", rgbHex(ensureContrast(inkRgb, hexToRgb(t.card), 4.5, true).rgb));
    s.setProperty("--warning", s.getPropertyValue("--gold"));
    /* the shell interaction layer must follow the custom palette as well */
    s.setProperty("--shell-btn-bg", t.input);
    s.setProperty("--shell-btn-primary", "color-mix(in srgb, " + t.accent + " 84%, " + t.card + ")");
    s.setProperty("--shell-btn-primary-hover", "color-mix(in srgb, " + t.accent + " 94%, " + t.card + ")");
    s.setProperty("--shell-btn-primary-line", "color-mix(in srgb, " + t.accent + " 75%, " + t.line2 + ")");
    s.setProperty("--shell-btn-primary-line-hover", t.accent);
    s.setProperty("--shell-btn-ghost-hover", t.hover);
    s.setProperty("--shell-btn-danger-bg", "color-mix(in srgb, " + s.getPropertyValue("--danger") + " 84%, " + t.card + ")");
    s.setProperty("--shell-btn-danger-line", "color-mix(in srgb, " + s.getPropertyValue("--danger") + " 75%, " + t.line2 + ")");
    s.setProperty("--shell-btn-gold-bg", "color-mix(in srgb, " + s.getPropertyValue("--gold") + " 84%, " + t.card + ")");
    s.setProperty("--shell-btn-gold-line", "color-mix(in srgb, " + s.getPropertyValue("--gold") + " 75%, " + t.line2 + ")");
    s.setProperty("--shell-violet-line", t.line2);
    s.setProperty("--shell-level-line", t.line2);
    s.setProperty("--shell-active-bg", "color-mix(in srgb, " + t.accent + " 84%, " + t.card + ")");
    s.setProperty("--shell-btn-ink", t.onAccent);
    s.setProperty("--shell-active-ink", t.onAccent);
    try {
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", t.canvas.toUpperCase());
    } catch (e) {}
    if (window.AopAppearance && typeof window.AopAppearance.refresh === "function") {
      /* recompute the chart legibility vars for the new surfaces */
      try { window.AopAppearance.legible("#3be8ff", 4.5, false); } catch (e) {}
    }
    try { window.dispatchEvent(new CustomEvent("aop:theme", { detail: { theme: "custom", palette: t } })); } catch (e) {}
  }

  function clearPaint() {
    var html = document.documentElement;
    var names = ["--t-s0","--t-s0-rgb","--t-s1","--t-s2","--t-s2-rgb","--t-s3","--t-s4","--t-line",
      "--t-line2","--t-line-strong","--t-line-rgb","--t-ink","--t-mute","--t-faint","--t-on-accent",
      "--accent","--accent-rgb","--color-cyan","--color-blue","--primary-fill","--primary-ink",
      "--primary-line","--t-grad-from","--t-grad-to","--t-glow","--t-grid","--t-header-rgb",
      "--gold","--success","--danger","--warning",
      "--shell-btn-bg","--shell-btn-primary","--shell-btn-primary-hover","--shell-btn-primary-line",
      "--shell-btn-primary-line-hover","--shell-btn-ghost-hover","--shell-btn-danger-bg",
      "--shell-btn-danger-line","--shell-btn-gold-bg","--shell-btn-gold-line","--shell-violet-line",
      "--shell-level-line","--shell-active-bg","--shell-btn-ink","--shell-active-ink"];
    for (var i = 0; i < names.length; i++) html.style.removeProperty(names[i]);
  }

  /* ── presets shown INSIDE the builder as starting points ─────────────── */
  var STARTERS = [
    { id: "paper", name: "کاغذ و مرکب", scheme: "light",
      canvas: "#FAFAF7", card: "#FFFFFF", accent: "#43603F", ink: "#2C352A" },
    { id: "midnight", name: "نیمه‌شب", scheme: "dark",
      canvas: "#0B1220", card: "#131C2E", accent: "#5EEAD4", ink: "#E6EDF7" },
    { id: "clay", name: "خاک و آجُر", scheme: "light",
      canvas: "#F7F1EA", card: "#FFFCF7", accent: "#9A4528", ink: "#2B211B" },
    { id: "forest", name: "جنگلِ شب", scheme: "dark",
      canvas: "#0C1512", card: "#14211C", accent: "#8FD694", ink: "#E8F1E6" }
  ];

  function starterToCustom(s) {
    return {
      name: s.name, scheme: s.scheme,
      canvas: s.canvas, card: s.card, accent: s.accent, ink: s.ink
    };
  }

  /* ── the panel: a live palette TABLE + the editor ─────────────────────── */
  function buildPanel() {
    var wrap = el("section", "aop-custom");
    wrap.id = PANEL_ID;
    wrap.setAttribute("aria-labelledby", "aopCustomTitle");

    var head = el("div", "aop-custom-head");
    var titles = el("div", "aop-custom-titles");
    titles.appendChild(el("span", "aop-custom-eyebrow", "CUSTOM THEME"));
    var h = el("h3", "aop-custom-title", "تم من — رنگ دلخواهت را بساز");
    h.id = "aopCustomTitle";
    titles.appendChild(h);
    titles.appendChild(el("p", "aop-custom-sub",
      "هر رنگی که بخواهی؛ پیش‌نمایش و جدول کنتراست همان لحظه به‌روز می‌شوند."));
    head.appendChild(titles);
    var badge = el("span", "aop-custom-badge", "آزاد");
    head.appendChild(badge);
    wrap.appendChild(head);

    /* — the shell: editor on one side, live preview + contrast on the other.
         On a phone both columns stack in the same order. — */
    var shell = el("div", "aop-custom-shell");
    var colEdit = el("div", "aop-custom-col aop-custom-col-edit");
    var colView = el("div", "aop-custom-col aop-custom-col-view");
    shell.appendChild(colEdit);
    shell.appendChild(colView);
    wrap.appendChild(shell);

    /* — live preview: a miniature dashboard drawn from the draft palette — */
    var stage = el("div", "aop-custom-stage");
    stage.setAttribute("aria-hidden", "true");
    stage.innerHTML =
      '<div class="acv-page">' +
        '<div class="acv-bar"><i class="acv-dot"></i><i class="acv-dot"></i><i class="acv-dot"></i>' +
          '<span class="acv-brand">LaLaMoz</span>' +
          '<span class="acv-pill">امروز</span></div>' +
        '<div class="acv-body">' +
          '<div class="acv-card acv-hero">' +
            '<span class="acv-hero-text"><b>سلام، آزمون</b>' +
              '<small>بریم سراغ برنامهٔ امروز</small>' +
              '<span class="acv-cta">شروع ماموریت</span></span>' +
            '<span class="acv-ring"><i></i><em>۶۸٪</em></span>' +
          '</div>' +
          '<div class="acv-row">' +
            '<div class="acv-card acv-stat"><small>سطح</small><b>۱</b><span class="acv-meter"><i style="width:38%"></i></span></div>' +
            '<div class="acv-card acv-stat"><small>زنجیره</small><b>۰ روز</b><span class="acv-meter"><i style="width:14%"></i></span></div>' +
          '</div>' +
          '<div class="acv-card acv-input"><span>یک ماموریت بنویس…</span><span class="acv-key">Enter</span></div>' +
        '</div>' +
      '</div>';
    colView.appendChild(stage);

    /* — the palette table — */
    var tableWrap = el("div", "aop-custom-tablewrap");
    var table = el("table", "aop-custom-table");
    table.innerHTML =
      '<thead><tr>' +
        '<th scope="col">نقش</th>' +
        '<th scope="col">رنگ</th>' +
        '<th scope="col">نمونه</th>' +
        '<th scope="col">کنتراست</th>' +
      '</tr></thead><tbody></tbody>';
    tableWrap.appendChild(table);
    colView.appendChild(tableWrap);

    /* — editor rows — */
    var form = el("div", "aop-custom-form");
    var ROWS = [
      { key: "canvas", label: "پس‌زمینهٔ صفحه", role: "canvas", need: null },
      { key: "card", label: "کارت و پنل", role: "card", need: null },
      { key: "ink", label: "متن", role: "text", need: 4.5 },
      { key: "accent", label: "رنگ لهجه / دکمه", role: "accent", need: 3 }
    ];
    var inputs = {};
    var hexLabels = {};
    var marks = {};

    ROWS.forEach(function (r) {
      var row = el("div", "aop-custom-row");
      row.setAttribute("data-role", r.role);

      var lab = el("label", "aop-custom-label", r.label);
      lab.setAttribute("for", "aopCustom_" + r.key);
      row.appendChild(lab);

      var hexIn = el("input", "aop-custom-hex");
      hexIn.type = "text";
      hexIn.setAttribute("inputmode", "latin");
      hexIn.setAttribute("autocomplete", "off");
      hexIn.setAttribute("spellcheck", "false");
      hexIn.setAttribute("dir", "ltr");
      hexIn.setAttribute("aria-label", r.label + " — کد رنگ");
      hexIn.maxLength = 7;
      row.appendChild(hexIn);

      /* the native colour wheel sits next to the value: hex is what people
         read and copy, the wheel is what they explore with */
      var chipWrap = el("span", "aop-custom-chipwrap");
      var chip = el("input", "aop-custom-chip");
      chip.type = "color";
      chip.id = "aopCustom_" + r.key;
      chip.setAttribute("aria-label", r.label + " — انتخاب رنگ");
      chipWrap.appendChild(chip);
      row.appendChild(chipWrap);

      /* a live dot that mirrors this row in the palette table */
      var mark = el("span", "aop-custom-mark");
      mark.setAttribute("aria-hidden", "true");
      row.appendChild(mark);

      inputs[r.key] = chip;
      hexLabels[r.key] = hexIn;
      marks[r.key] = mark;
      form.appendChild(row);

      chip.addEventListener("input", function () { setField(r.key, chip.value); });
      hexIn.addEventListener("input", function () {
        var v = hexIn.value.trim();
        if (/^#?[0-9a-f]{6}$/i.test(v)) setField(r.key, v[0] === "#" ? v : "#" + v);
      });
      hexIn.addEventListener("blur", function () { syncInputs(draft); });
    });
    colEdit.appendChild(form);

    /* — starters, reset, contrast note — */
    var starts = el("div", "aop-custom-starts");
    starts.appendChild(el("span", "aop-custom-starts-label", "شروع سریع:"));
    STARTERS.forEach(function (s) {
      var b = el("button", "aop-custom-start");
      b.type = "button";
      b.textContent = s.name;
      b.setAttribute("data-starter", s.id);
      b.style.setProperty("--sw-canvas", s.canvas);
      b.style.setProperty("--sw-accent", s.accent);
      b.addEventListener("click", function () {
        draft = starterToCustom(s);
        paintDraft(true);
        syncInputs(draft);
        renderTable();
        flashStage();
      });
      starts.appendChild(b);
    });
    colEdit.appendChild(starts);

    var actions = el("div", "aop-custom-actions");
    var apply = el("button", "aop-custom-apply", "اعمال تم من");
    apply.type = "button";
    apply.addEventListener("click", function () { commit(); });
    var reset = el("button", "aop-custom-reset", "پاک‌کردن تم من");
    reset.type = "button";
    reset.addEventListener("click", function () {
      writeCustom(null);
      writeMode("");
      var saved = readCustomBeforeReset;
      readCustomBeforeReset = null;
      draft = saved || defaultDraft();
      syncInputs(draft);
      renderTable();
      if (window.AopAppearance) window.AopAppearance.apply("system");
    });
    actions.appendChild(apply);
    actions.appendChild(reset);
    colEdit.appendChild(actions);

    var note = el("p", "aop-custom-note");
    note.innerHTML = 'اگر متنی روی کارت کم‌رنگ شد، جدول همان‌جا هشدار می‌دهد؛ رنگ شما را عوض نمی‌کنیم.';
    colEdit.appendChild(note);

    var live = el("div", "aop-custom-live");
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");
    colView.appendChild(live);

    /* local state of the panel */
    var draft = null;
    var readCustomBeforeReset = null;

    function defaultDraft() {
      return starterToCustom(STARTERS[0]);
    }
    function setField(k, v) {
      if (!hexToRgb(v)) return;
      draft[k] = v.toUpperCase();
      paintDraft(true);
      syncInputs(draft, k);
      renderTable();
    }
    function syncInputs(c, except) {
      var t = tokensFrom(c);
      Object.keys(inputs).forEach(function (k) {
        var v = t[k] || c[k];
        if (marks[k]) marks[k].style.background = (c[k] || v);
        if (except !== k) hexLabels[k].value = (c[k] || v).toUpperCase();
        var rgbv = hexToRgb(c[k] || v);
        if (rgbv) inputs[k].value = rgbHex(rgbv);
      });
      if (except) hexLabels[except].value = (c[except] || "").toUpperCase();
    }
    function paintDraft(live) {
      var t = tokensFrom(draft);
      stage.style.setProperty("--p-canvas", t.canvas);
      stage.style.setProperty("--p-card", t.card);
      stage.style.setProperty("--p-input", t.input);
      stage.style.setProperty("--p-line", t.line);
      stage.style.setProperty("--p-ink", t.ink);
      stage.style.setProperty("--p-mute", t.mute);
      stage.style.setProperty("--p-accent", t.accent);
      stage.style.setProperty("--p-on-accent", t.onAccent);
      if (live) flashStage();
    }
    var flashTimer = null;
    function flashStage() {
      stage.classList.remove("is-flash");
      /* force a reflow so the animation restarts on every change */
      void stage.offsetWidth;
      stage.classList.add("is-flash");
      clearTimeout(flashTimer);
      flashTimer = setTimeout(function () { stage.classList.remove("is-flash"); }, 420);
    }

    function renderTable() {
      var t = tokensFrom(draft);
      var canvasRgb = hexToRgb(t.canvas), cardRgb = hexToRgb(t.card),
          inkRgb = hexToRgb(t.ink), accentRgb = hexToRgb(t.accent);
      var body = table.querySelector("tbody");
      body.innerHTML = "";
      var rows = [
        { role: "پس‌زمینه", hex: t.canvas, fg: inkRgb, bg: canvasRgb, need: null },
        { role: "کارت", hex: t.card, fg: inkRgb, bg: cardRgb, need: null },
        { role: "متن روی کارت", hex: t.ink, fg: inkRgb, bg: cardRgb, need: 4.5 },
        { role: "متن ثانویه", hex: t.mute, fg: hexToRgb(t.mute), bg: cardRgb, need: 4.5 },
        { role: "لهجه روی کارت", hex: t.accent, fg: accentRgb, bg: cardRgb, need: 3 },
        { role: "متن روی دکمه", hex: t.onAccent, fg: hexToRgb(t.onAccent), bg: accentRgb, need: 4.5 }
      ];
      rows.forEach(function (r) {
        var tr = el("tr");
        tr.setAttribute("data-role", r.role);
        tr.appendChild(el("td", "aop-custom-td-role", r.role));

        var tdHex = el("td", "aop-custom-td-hex");
        tdHex.textContent = r.hex.toUpperCase();
        tr.appendChild(tdHex);

        var tdSw = el("td", "aop-custom-td-sw");
        var sw = el("i", "aop-custom-sw");
        sw.style.background = r.hex;
        tdSw.appendChild(sw);
        tr.appendChild(tdSw);

        var rat = ratio(r.fg, r.bg);
        var tdC = el("td", "aop-custom-td-c");
        var chip = el("span", "aop-custom-ratio");
        chip.textContent = rat.toFixed(2) + ":1";
        var ok = r.need == null || rat >= r.need;
        chip.classList.add(ok ? "is-ok" : "is-warn");
        if (r.need != null) chip.title = "حد لازم: " + r.need + ":1";
        tdC.appendChild(chip);
        tr.appendChild(tdC);
        if (!ok) tr.classList.add("is-warn");
        body.appendChild(tr);
      });
      /* the live region only announces a real problem, not every keystroke */
      var bad = rows.filter(function (r) { return r.need != null && ratio(r.fg, r.bg) < r.need; });
      live.textContent = bad.length
        ? "هشدار کنتراست: " + bad.map(function (r) { return r.role; }).join("، ") + " زیر حد خوانایی است."
        : "کنتراست همهٔ ردیف‌ها کافی است.";
    }

    function commit() {
      var c = {
        name: (draft.name || "تم من"),
        scheme: lum(hexToRgb(draft.canvas)) > 0.4 ? "light" : "dark",
        canvas: draft.canvas.toUpperCase(), card: draft.card.toUpperCase(),
        accent: draft.accent.toUpperCase(), ink: draft.ink.toUpperCase()
      };
      draft = c;
      writeCustom(c);
      writeMode("custom");
      var t = tokensFrom(c);
      paint(t);
      syncSelection();
      renderTable();
      flashStage();
      live.textContent = "تم من ذخیره و اعمال شد.";
      try {
        document.dispatchEvent(new CustomEvent("aop:appearance-committed", { detail: { theme: "custom" } }));
      } catch (e) {}
    }

    function syncSelection() {
      var on = readMode() === "custom" && !!readCustom();
      wrap.classList.toggle("is-active-custom", on);
      apply.textContent = on ? "به‌روزرسانی تم من" : "اعمال تم من";
    }

    /* ── public-ish api used by appearance.js ─────────────────────────── */
    wrap.__aopSetMode = function () {
      readCustomBeforeReset = readCustom();
      draft = readCustomBeforeReset || draft || defaultDraft();
      paintDraft(false);
      syncInputs(draft);
      renderTable();
      syncSelection();
    };
    wrap.__aopModeChanged = function () { syncSelection(); };
    /* let a host page confirm the palette it is previewing (the post-onboarding
       «ظاهر سیستم» page does this when the user presses «تایید و ورود») */
    wrap.__aopCommit = function () { commit(); return readCustom(); };
    wrap.__aopDraft = function () { return draft; };

    readCustomBeforeReset = readCustom();
    draft = readCustomBeforeReset || defaultDraft();
    paintDraft(false);
    syncInputs(draft);
    renderTable();
    syncSelection();
    return wrap;
  }

  /* app.js re-applies settings.accent on mount, which overwrites the accent of
     a preset or custom palette. appearance.js guards that for presets; this is
     the same guard for the custom palette, and it also repaints a preset if the
     app managed to write its accent first. Runs once, after the app has mounted. */
  var guarding = false;
  function guardAgainstAppAccent() {
    if (guarding) return;
    guarding = true;
    try { guardOnce(); } finally { guarding = false; }
  }
  function guardOnce() {
    var html = document.documentElement;
    /* A preset owns --accent through `!important` CSS, so there is nothing to
       repair for presets; only a custom palette paints --accent inline. */
    if (readMode() !== "custom" || !readCustom()) return;
    var inline = html.style.getPropertyValue("--accent").trim().toUpperCase();
    /* app.js writes its own accent map (Sf) — the modern cyan/blue/gold values,
       not the legacy #3BE8FF set that appearance.js still uses. */
    var appAccents = ["#7CC7EE", "#7CA8E8", "#DFC184", "#3BE8FF", "#4F8BFF", "#F2B33D",
      /* since 2026-12-09 the shell paints katana steel; a «تم من» must still win over it */
      "#9FC6D8"];
    if (inline && appAccents.indexOf(inline) === -1) return;   /* ours already */
    paint(tokensFrom(readCustom()));
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      setTimeout(guardAgainstAppAccent, 0);
      setTimeout(guardAgainstAppAccent, 400);
      setTimeout(guardAgainstAppAccent, 1500);
    }, { once: true });
  } else {
    setTimeout(guardAgainstAppAccent, 0);
    setTimeout(guardAgainstAppAccent, 400);
    setTimeout(guardAgainstAppAccent, 1500);
  }
  /* app.js re-applies the user's accent (settings.accent) on mount and on every
     change of that setting, and its React effect can land at any moment — later
     than any fixed timeout. Watch the style attribute instead: the moment the
     app writes one of its own accents while a custom palette is active, the
     palette is repainted. paint() writes an accent that is NOT in the app map,
     so this cannot loop. */
  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(guardAgainstAppAccent).observe(document.documentElement, {
      attributes: true, attributeFilter: ["style"]
    });
  }

  /* ── boot: paint a saved custom theme as early as possible ───────────── */
  function applySavedMode() {
    if (readMode() !== "custom") return;
    var c = readCustom();
    if (!c) return;
    paint(tokensFrom(c));
  }
  applySavedMode();

  /* Move the builder above the preset grid. It has to be a real DOM move
     (not CSS order) so the tab order, the screen-reader order and the
     «تمهای آماده» heading that appearance.js owns all stay in sync. */
  function ownFirst(grid, panel) {
    var parent = grid.parentElement;
    if (!parent) return;
    /* before the ready-made presets heading, so that heading introduces the
       presets below the builder instead of floating above it */
    var presetsTitle = parent.querySelector(".aop-appearance-titles");
    if (presetsTitle && presetsTitle.parentElement === parent) {
      presetsTitle.insertAdjacentElement("beforebegin", panel);
    } else {
      grid.insertAdjacentElement("beforebegin", panel);
    }
  }

  /* ── inject the panel above the preset grid, once Settings exists ─────── */
  var scheduled = false;
  function ensurePanel() {
    if (document.getElementById(PANEL_ID)) return true;
    var host = document.querySelector("#aopAppearanceSection .aop-appearance-grid");
    if (!host || !host.parentElement) return false;
    var panel;
    try { panel = buildPanel(); } catch (e) {
      FAILS++;
      if (window.console && console.warn) console.warn("custom theme panel failed", e);
      return false;
    }
    /* «آزاد» must come FIRST: a user who wants their own colours should not
       have to scroll past the presets to find the builder. It is placed
       before the preset grid, so the order reads: my-own-theme → presets. */
    ownFirst(host, panel);
    /* keep appearance.js's selection logic aware of the extra card */
    var api = window.AopAppearance;
    if (api && typeof api.refresh === "function") { try { api.refresh(); } catch (e) {} }
    return true;
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    var run = function () {
      scheduled = false;
      ensurePanel();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      if (typeof MutationObserver !== "undefined" && document.body) {
        new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
      }
      schedule();
    }, { once: true });
  } else if (typeof MutationObserver !== "undefined" && document.body) {
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    schedule();
  }

  window.AopAppearanceCustom = {
    apply: function () {
      var c = readCustom();
      if (!c) return false;
      writeMode("custom");
      paint(tokensFrom(c));
      return true;
    },
    /* Confirm whatever the builder is currently previewing. The panel keeps a
       draft; if the panel never mounted we still have a saved palette. */
    confirm: function () {
      var panel = document.getElementById(PANEL_ID);
      if (panel && typeof panel.__aopCommit === "function") {
        try { return !!panel.__aopCommit(); } catch (e) { /* fall through */ }
      }
      if (readCustom()) { writeMode("custom"); paint(tokensFrom(readCustom())); return true; }
      return false;
    },
    clear: function () {
      writeCustom(null);
      writeMode("");
      clearPaint();
    },
    get: readCustom,
    tokens: tokensFrom,
    starters: STARTERS,
    contrast: function (a, b) {
      var x = hexToRgb(a), y = hexToRgb(b);
      return x && y ? ratio(x, y) : 0;
    }
  };
})();
