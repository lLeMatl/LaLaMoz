/* تعهد روزانه — لایهٔ UI (Vanilla، بدون وابستگی، بدون build).
 *
 * قواعد سخت این لایه:
 * - هیچ محاسبهٔ مالی این‌جا نیست: مبلغ/سقف/تصمیم فقط از سرور می‌آید.
 * - بستن مدال = هیچ تصمیمی؛ پذیرش نیازمند کلیک صریح «تأیید نهایی» است.
 * - «رد می‌کنم» هیچ محدودیتی در پلتفرم ایجاد نمی‌کند و چیزی ثبت نمی‌شود (فقط لاگ سرور).
 * - پذیرش جریمه دو مرحله دارد (پیشنهاد ← تأیید نهایی)؛ پرداخت فقط با اقدام مستقیم کاربر
 *   و تأیید سمت سرور (حالت آزمایشی تا اتصال درگاه واقعی).
 * - هیچ MutationObserver ای روی document.body نیست (علت ریشه‌ای فریز قبلی چت)؛
 *   فقط یک‌بار `#aop-commit-root` ساخته می‌شود و state داخلی با replaceChildren
 *   به‌روز می‌شود — بدون حلقهٔ بازخورد.
 * - تعداد رندر محدود است (بدون setInterval، بدون polling).
 *
 * API: /api/v1/commitments/*  (نشست + CSRF، same-origin)
 */
(function () {
  "use strict";

  var API = "/api/v1/commitments";
  /* قابلیت از مسیرهای رابط کاربری تا به‌روزرسانی بعدی قفل است؛ منطق اصلی دست‌نخورده می‌ماند. */
  var DAILY_COMMITMENT_LOCKED = true;
  var state = {
    open: false,
    step: "intro", // intro | confirm | invoice | invoice-confirm | home | done
    tab: "home", // home | tasks | invoices | disputes | settings
    intro: null,
    status: null,
    invoice: null,
    disputes: null,
    picker: false,
    pickerQuests: null,
    loading: false,
    error: "",
    message: "",
  };
  var root = null;
  var lastFocus = null;
  var issueTried = false;

  /* ------------------------------------------------------------------ utils */

  function fa(n) {
    try {
      if (window.AOPNumeralFa && typeof window.AOPNumeralFa.toFa === "function") {
        return window.AOPNumeralFa.toFa(n);
      }
    } catch (_) {}
    return String(n).replace(/\d/g, function (d) { return "۰۱۲۳۴۵۶۷۸۹"[d]; });
  }

  function money(n) {
    var value = Number(n) || 0;
    return fa(value.toLocaleString("en-US")) + " تومان";
  }

  function csrfToken() {
    var match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : "";
  }

  function api(path, options) {
    var opt = options || {};
    var headers = { "Content-Type": "application/json", "X-CSRFToken": csrfToken() };
    return fetch(API + path, {
      method: opt.method || "GET",
      credentials: "same-origin",
      headers: headers,
      body: opt.body ? JSON.stringify(opt.body) : undefined,
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          var error = new Error((data && data.detail) || "خطای اتصال به سرور");
          error.code = data && data.code;
          error.status = response.status;
          throw error;
        }
        return data;
      });
    });
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        if (key === "class") node.className = attrs[key];
        else if (key === "text") node.textContent = attrs[key];
        else if (key === "html") node.innerHTML = attrs[key];
        else if (key.slice(0, 2) === "on") node.addEventListener(key.slice(2), attrs[key]);
        else if (attrs[key] !== null && attrs[key] !== undefined) node.setAttribute(key, attrs[key]);
      });
    }
    (children || []).forEach(function (child) { if (child) node.appendChild(child); });
    return node;
  }

  /* «امروز» باید با سرور (Asia/Tehran) هم‌روز باشد؛ toISOString تاریخ UTC می‌دهد و
     بین ۰۰:۰۰ تا ۰۳:۳۰ بامداد تهران یک روز عقب می‌ماند. */
  function todayISO() {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit",
      }).format(new Date());
    } catch (_) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  /* نمایش تاریخ شمسی (فقط نمایش؛ مقدار ذخیره‌شده/ارسالی همان ISO می‌ماند). */
  function faDate(value) {
    var raw = String(value || "");
    if (!raw) return "—";
    var dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
    var date = dateOnly ? new Date(raw + "T12:00:00Z") : new Date(raw);
    if (isNaN(date.getTime())) return fa(raw.slice(0, 10));
    try {
      return new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
        year: "numeric", month: "long", day: "numeric",
        timeZone: dateOnly ? "UTC" : "Asia/Tehran",
      }).format(date);
    } catch (_) {
      return fa(raw.slice(0, 10));
    }
  }

  /* مبلغ‌های متن رضایت فقط از سرور می‌آیند؛ تا رسیدن پاسخ، عدد حدسی نشان نمی‌دهیم. */
  function ruleMoney(key) {
    var value = state.intro && state.intro[key];
    return value === undefined || value === null ? "—" : money(value);
  }

  function commitment() {
    return (state.status && state.status.commitment) || null;
  }

  function refreshStatus() {
    return api("/status/").then(function (data) {
      state.status = data;
      return data;
    });
  }

  /* ------------------------------------------------------------------- root */

  function ensureRoot() {
    if (root && root.isConnected) return root;
    root = document.getElementById("aop-commit-root");
    if (!root) {
      root = el("div", { id: "aop-commit-root", "aria-live": "polite" });
      document.body.appendChild(root);
    }
    /* Quick Access هم z-index 95 دارد. وقتی «تعهد روزانه» از داخل منوی دسترسی
       سریع باز می‌شود، ریشهٔ ما بعد از بستن منو در DOM می‌ماند و با تساوی
       z-index، ترتیب DOM برنده است — پس پنل تعهد باید همیشه **بعد از** منو
       در بدنه باشد تا دکمه‌هایش واقعاً دریافت‌کنندهٔ کلیک باشند. */
    if (root.parentNode === document.body && root !== document.body.lastElementChild) {
      try { document.body.appendChild(root); } catch (_) {}
    }
    return root;
  }

  function close() {
    state.open = false;
    unbindKeys();
    var host = ensureRoot();
    host.replaceChildren(); // بدون observer، بدون حلقه
    document.documentElement.style.removeProperty("overflow");
    if (lastFocus && lastFocus.focus) {
      try { lastFocus.focus({ preventScroll: true }); } catch (_) {}
    }
    lastFocus = null;
  }

  /* Esc + حبس فوکوس: **یک** شنوندهٔ سطح سند که با هر focus داخل پنل کار می‌کند.
   *
   * باگ قبلی: `trapFocus(panel)` در هر render() روی پنل **تازه** وصل می‌شد. چون
   * هر رندر کل درخت را با replaceChildren عوض می‌کند، شنونده‌های قبلی با پنل
   * قدیمی زباله می‌شدند — بی‌خطر، ولی رندرهای پیاپی (loading → داده → خطا)
   * چند شنوندهٔ هم‌زمان می‌ساختند و Esc/تب را چندبار پردازش می‌کردند. اکنون
   * شنونده فقط یک‌بار روی document ثبت می‌شود و فوکوس را داخل آخرین پنل
   * می‌گیرد؛ هیچ شنونده‌ای باقی نمی‌ماند که با DOM جدید ناهم‌خوان باشد. */
  var onKeyDown = null;

  function bindKeys() {
    if (onKeyDown) return;
    onKeyDown = function (event) {
      if (!state.open) return;
      var panel = root && root.querySelector(".aop-commit-panel");
      if (!panel) return;
      if (event.key === "Escape") {
        /* فقط وقتی فوکوس داخل پنل است می‌بندیم؛ Escape سراسری اپ را ندزدیم. */
        if (panel.contains(document.activeElement) || document.activeElement === document.body) {
          event.preventDefault();
          close();
        }
        return;
      }
      if (event.key !== "Tab") return;
      if (!panel.contains(document.activeElement)) return;
      var nodes = panel.querySelectorAll('button:not([disabled]),[href],input,select,textarea,[tabindex]:not([tabindex="-1"])');
      if (!nodes.length) return;
      var first = nodes[0];
      var last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown, true);
  }

  function unbindKeys() {
    if (!onKeyDown) return;
    document.removeEventListener("keydown", onKeyDown, true);
    onKeyDown = null;
  }

  /* مسیرهای ناوبری به‌جای بازکردن قابلیت، وضعیت قفل و زمان دسترسی را نشان می‌دهند. */
  function showLockedNotice() {
    var host = ensureRoot();
    if (host.querySelector(".aop-commit-panel--locked")) return;
    lastFocus = document.activeElement;
    state.open = true;
    state.step = "locked";
    unbindKeys();

    var panel = el("section", {
      class: "aop-commit-panel aop-commit-panel--locked",
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "aop-commit-locked-title",
      "aria-describedby": "aop-commit-lock-copy",
      dir: "rtl",
    }, [
      el("div", { class: "aop-commit-grip", "aria-hidden": "true" }),
      el("div", { class: "aop-commit-head" }, [
        el("div", {}, [
          el("span", { class: "aop-commit-latin", text: "DAILY COMMITMENT" }),
          el("h2", { class: "aop-commit-title", id: "aop-commit-locked-title", text: "تعهد روزانه" }),
        ]),
        el("button", {
          class: "aop-commit-close", type: "button", "aria-label": "بستن پیام", text: "×",
          onclick: close,
        }),
      ]),
      el("div", { class: "aop-commit-lock-state" }, [
        el("span", {
          class: "aop-commit-lock-state-icon", "aria-hidden": "true",
          html: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>',
        }),
        el("span", { text: "این بخش فعلاً قفل است" }),
      ]),
      el("p", {
        class: "aop-commit-body", id: "aop-commit-lock-copy",
        text: "تعهد روزانه در به‌روزرسانی بعدی اضافه می‌شود. تا آن زمان، این بخش در دسترس نیست.",
      }),
      el("div", { class: "aop-commit-actions" }, [
        el("button", {
          class: "aop-commit-btn aop-commit-btn--primary", type: "button", text: "متوجه شدم",
          onclick: close,
        }),
      ]),
    ]);
    var scrim = el("div", {
      class: "aop-commit-scrim aop-commit-lock-scrim",
      onclick: function (event) { if (event.target === scrim) close(); },
    }, [panel]);
    host.replaceChildren(scrim);
    bindKeys();
    var focusTarget = panel.querySelector(".aop-commit-close");
    if (focusTarget) { try { focusTarget.focus({ preventScroll: true }); } catch (_) {} }
  }

  /* ------------------------------------------------------- اعلان روزانه (Toast) */

  /* اعلان غیرمستقیم و غیرتهدیدآمیز؛ یک بار برای هر صورتحساب، فقط برای دارندگان تعهد فعال. */
  function showToast(invoice) {
    try {
      if (sessionStorage.getItem("aop.commit.seen." + invoice.id)) return;
      sessionStorage.setItem("aop.commit.seen." + invoice.id, "1");
    } catch (_) {}
    var host = document.getElementById("aop-commit-toast-root");
    if (!host) {
      host = el("div", { id: "aop-commit-toast-root" });
      document.body.appendChild(host);
    }
    host.replaceChildren();
    var toast = el("div", { class: "aop-commit-toast", role: "status" }, [
      el("p", { class: "aop-commit-toast-text",
        text: "گزارش تعهد روزانه آماده است — " + money(invoice.amount || 0) + ". تصمیم با شماست." }),
      el("div", { class: "aop-commit-toast-actions" }, [
        el("button", { class: "aop-commit-btn aop-commit-btn--primary aop-commit-toast-btn", type: "button",
          text: "مشاهده گزارش",
          onclick: function () { host.replaceChildren(); open({ invoiceId: invoice.id }); } }),
        el("button", { class: "aop-commit-btn aop-commit-btn--quiet aop-commit-toast-btn", type: "button",
          text: "بستن", onclick: function () { host.replaceChildren(); } }),
      ]),
    ]);
    host.appendChild(toast);
    setTimeout(function () { if (host.contains(toast)) host.replaceChildren(); }, 9000);
  }

  /* جایگزین cron سمت سرور (که روی VPS محدودیت دارد): سرور idempotent است؛
     کلاینت فقط یک‌بار در روز درخواست می‌زند و در صورت وجود گزارشِ تصمیم‌نشده اعلان می‌دهد. */
  function maybeIssueToday() {
    if (DAILY_COMMITMENT_LOCKED || issueTried) return;
    issueTried = true;
    var day = todayISO();
    try { if (sessionStorage.getItem("aop.commit.issued." + day)) { notifyPending(); return; } } catch (_) {}
    api("/invoices/issue/", { method: "POST", body: {} })
      .then(function (invoice) {
        try { sessionStorage.setItem("aop.commit.issued." + day, "1"); } catch (_) {}
        if (invoice && invoice.decision === "pending") showToast(invoice);
        return refreshStatus();
      })
      .then(function () { if (state.open && state.step === "home") render(); })
      .catch(function () { /* بدون تعهد فعال یا خطا — بی‌صدا؛ هیچ فشاری به کاربر */ });
  }

  function notifyPending() {
    var rows = (state.status && state.status.invoices) || [];
    var pending = rows.filter(function (row) {
      return row.date === todayISO() && row.decision === "pending";
    })[0];
    if (pending) showToast(pending);
  }

  /* ---------------------------------------------------------------- content */

  function statusBlock() {
    if (state.loading) {
      return el("div", {}, [
        el("div", { class: "aop-commit-status", "data-state": "loading", text: "در حال دریافت اطلاعات…" }),
        el("div", { class: "aop-commit-skeleton" }, [el("span"), el("span"), el("span")]),
      ]);
    }
    if (state.error) {
      return el("div", { class: "aop-commit-status", "data-state": "error", text: state.error });
    }
    if (state.message) {
      return el("div", { class: "aop-commit-status", "data-state": "success", text: state.message });
    }
    return null;
  }

  function introView() {
    var intro = state.intro || {};
    var math = el("div", { class: "aop-commit-math" }, [
      el("div", { class: "aop-commit-stat" }, [
        el("b", { text: ruleMoney("per_task_amount") }),
        el("span", { text: "به ازای هر فعالیت انجام‌نشده" }),
      ]),
      el("div", { class: "aop-commit-stat" }, [
        el("b", { text: ruleMoney("daily_cap") }),
        el("span", { text: "سقف جریمهٔ هر روز" }),
      ]),
    ]);
    return el("div", {}, [
      math,
      el("p", { class: "aop-commit-body", text: intro.body || "در حال دریافت متن تعهد…" }),
      el("div", { class: "aop-commit-actions" }, [
        el("button", {
          class: "aop-commit-btn aop-commit-btn--primary", type: "button", text: "جریمه رو قبول می‌کنم",
          disabled: (state.loading || !state.intro) ? "disabled" : null,
          onclick: function () { state.step = "confirm"; render(); },
        }),
        el("button", {
          class: "aop-commit-btn aop-commit-btn--quiet", type: "button",
          text: "رد می‌کنم و بدون تعهد ادامه می‌دم",
          onclick: decline,
        }),
      ]),
      el("p", { class: "aop-commit-hint", text: "بستن این پنجره تعهدی ایجاد نمی‌کنه. این قابلیت اختیاریه و استفاده از لالاموز رو محدود نمی‌کنه." }),
      statusBlock(),
    ]);
  }

  function confirmView() {
    return el("div", {}, [
      el("p", { class: "aop-commit-body", text: "برای فعال‌شدن تعهد، دوباره تأیید کن. از این لحظه، فعالیت‌هایی که خودت انتخاب می‌کنی و مهلتشون بگذره، مشمول جریمهٔ روزانه می‌شن." }),
      el("ul", { class: "aop-commit-list" }, [
        el("li", { class: "aop-commit-row" }, [el("span", { text: "مبلغ هر فعالیت انجام‌نشده" }), el("span", { class: "aop-commit-amount", text: ruleMoney("per_task_amount") })]),
        el("li", { class: "aop-commit-row" }, [el("span", { text: "سقف روزانه" }), el("span", { class: "aop-commit-amount", text: ruleMoney("daily_cap") })]),
        el("li", { class: "aop-commit-row" }, [el("span", { text: "پرداخت" }), el("i", { text: "فقط با اقدام خودت؛ برداشت خودکار نداریم" })]),
      ]),
      el("div", { class: "aop-commit-actions" }, [
        el("button", {
          class: "aop-commit-btn aop-commit-btn--primary", type: "button", text: "تأیید نهایی تعهد",
          disabled: state.loading ? "disabled" : null, onclick: accept,
        }),
        el("button", {
          class: "aop-commit-btn aop-commit-btn--quiet", type: "button", text: "برگشت",
          onclick: function () { state.error = ""; state.step = "intro"; render(); },
        }),
      ]),
      statusBlock(),
    ]);
  }

  function invoiceView() {
    var invoice = state.invoice || {};
    var rows = (invoice.items || []).map(function (item) {
      return el("li", { class: "aop-commit-row aop-commit-row--missed" }, [
        el("span", { text: item.title || item.quest_client_id }),
        el("span", { class: "aop-commit-amount", text: money(item.amount) }),
      ]);
    });
    if (!rows.length) {
      rows = [el("li", { class: "aop-commit-row aop-commit-row--safe" }, [el("span", { text: "هیچ فعالیت انجام‌نشده‌ای ثبت نشد." })])];
    }
    var decided = invoice.decision && invoice.decision !== "pending";
    var payable = Number(invoice.payable) || 0;
    var payRow = [];
    if (invoice.decision === "accepted" && payable > 0) {
      payRow = [
        el("div", { class: "aop-commit-actions" }, [
          el("button", {
            class: "aop-commit-btn aop-commit-btn--primary", type: "button",
            text: "پرداخت " + money(payable) + " (آزمایشی)",
            disabled: state.loading ? "disabled" : null, onclick: pay,
          }),
        ]),
        el("p", { class: "aop-commit-hint", text: "مبلغ دقیق پیش از پرداخت نمایش داده می‌شه. پرداخت واقعی فقط پس از اتصال درگاه و بررسی حقوقی فعال می‌شه؛ برداشت خودکار نداریم." }),
      ];
    }
    return el("div", {}, [
      el("div", { class: "aop-commit-math" }, [
        el("div", { class: "aop-commit-stat" }, [el("b", { text: fa(invoice.missed_count || 0) }), el("span", { text: "فعالیت انجام‌نشده" })]),
        el("div", { class: "aop-commit-stat" }, [el("b", { text: money(invoice.amount || 0) }), el("span", { text: "جریمهٔ محاسبه‌شده" })]),
      ]),
      el("ul", { class: "aop-commit-list" }, rows),
      decided
        ? el("p", { class: "aop-commit-hint", text: invoice.decision === "accepted" ? "این جریمه رو پذیرفتی. مبلغ قابل پرداخت: " + money(payable) : "این جریمه رو رد کردی؛ بدهی ثبت نشد." })
        : el("div", { class: "aop-commit-actions" }, [
            el("button", {
              class: "aop-commit-btn aop-commit-btn--danger", type: "button", text: "این جریمه را می‌پذیرم",
              disabled: state.loading ? "disabled" : null,
              onclick: function () { state.step = "invoice-confirm"; render(); },
            }),
            el("button", {
              class: "aop-commit-btn aop-commit-btn--quiet", type: "button", text: "رد می‌کنم، بدون بدهی",
              disabled: state.loading ? "disabled" : null,
              onclick: function () { decide(invoice.id, "rejected"); },
            }),
          ]),
      payRow.length ? el("div", {}, payRow) : null,
      statusBlock(),
    ]);
  }

  /* مرحلهٔ مستقل تأیید پذیرش جریمه (مأموریت بخش ۷) — بدون این مرحله هیچ چیزی ثبت نمی‌شود. */
  function invoiceConfirmView() {
    var invoice = state.invoice || {};
    return el("div", {}, [
      el("p", { class: "aop-commit-body",
        text: "آیا از پذیرش جریمهٔ " + money(invoice.amount || 0) + " اطمینان داری؟\n\nبا تأیید این مرحله، مبلغ به صورتحساب تعهداتت اضافه می‌شود." }),
      el("div", { class: "aop-commit-actions" }, [
        el("button", {
          class: "aop-commit-btn aop-commit-btn--primary", type: "button", text: "تأیید پذیرش جریمه",
          disabled: state.loading ? "disabled" : null,
          onclick: function () { decide(invoice.id, "accepted"); },
        }),
        el("button", {
          class: "aop-commit-btn aop-commit-btn--quiet", type: "button", text: "بازگشت",
          onclick: function () { state.error = ""; state.step = "invoice"; render(); },
        }),
      ]),
      el("p", { class: "aop-commit-hint", text: "بستن این پنجره بدون تأیید، جریمه‌ای ثبت نمی‌کنه." }),
      statusBlock(),
    ]);
  }

  /* --------------------------------------------------------------- داشبورد */

  var TABS = [
    { id: "home", label: "خانه" },
    { id: "tasks", label: "فعالیت‌ها" },
    { id: "invoices", label: "صورتحساب‌ها" },
    { id: "disputes", label: "اعتراض‌ها" },
    { id: "settings", label: "تنظیمات" },
  ];

  function tabsBar() {
    return el("div", { class: "aop-commit-tabs", role: "tablist" }, TABS.map(function (tab) {
      return el("button", {
        class: "aop-commit-tab" + (state.tab === tab.id ? " is-on" : ""),
        type: "button", role: "tab",
        "aria-selected": state.tab === tab.id ? "true" : "false",
        text: tab.label,
        onclick: function () { switchTab(tab.id); },
      });
    }));
  }

  function switchTab(id) {
    state.tab = id;
    state.error = "";
    state.message = "";
    if (id === "disputes" && !state.disputes) {
      state.loading = true;
      render();
      api("/disputes/list/").then(function (data) {
        state.disputes = data.results || [];
        state.loading = false;
        render();
      }).catch(function (error) {
        state.loading = false;
        state.error = error.message;
        render();
      });
      return;
    }
    render();
  }

  function decisionChip(decision) {
    if (decision === "accepted") return el("span", { class: "aop-commit-chip aop-commit-chip--warn", text: "پذیرفته‌شده" });
    if (decision === "rejected") return el("span", { class: "aop-commit-chip aop-commit-chip--ok", text: "رد‌شده" });
    return el("span", { class: "aop-commit-chip", text: "منتظر تصمیم شما" });
  }

  function homeView() {
    var st = state.status || {};
    var c = st.commitment;
    if (!c) return introView();
    var counts = c.counts || { committed: 0, done: 0, remaining: 0 };
    var invoices = st.invoices || [];
    var payments = st.payments || [];
    var todayRows = invoices.filter(function (row) { return row.date === todayISO(); });
    var pending = todayRows.filter(function (row) { return row.decision === "pending"; })[0];
    var decidedToday = todayRows.filter(function (row) { return row.decision !== "pending"; })[0];
    var acceptedUnpaid = invoices.reduce(function (sum, row) {
      return sum + (row.decision === "accepted" ? Number(row.payable) || 0 : 0);
    }, 0);
    var paidTotal = payments.reduce(function (sum, p) {
      return sum + (p.state === "paid" ? Number(p.amount) || 0 : 0);
    }, 0);

    var blocks = [
      el("div", { class: "aop-commit-math" }, [
        el("div", { class: "aop-commit-stat" }, [el("b", { text: fa(counts.committed) }), el("span", { text: "فعالیت متعهدشده" })]),
        el("div", { class: "aop-commit-stat" }, [el("b", { text: fa(counts.remaining) }), el("span", { text: "باقی‌مانده" })]),
      ]),
      el("div", { class: "aop-commit-math" }, [
        el("div", { class: "aop-commit-stat" }, [el("b", { text: fa(counts.done) }), el("span", { text: "انجام‌شده" })]),
        el("div", { class: "aop-commit-stat" }, [el("b", { text: money(acceptedUnpaid) }), el("span", { text: "پرداخت‌نشده" })]),
      ]),
      el("ul", { class: "aop-commit-list" }, [
        el("li", { class: "aop-commit-row" }, [
          el("span", {}, [el("b", { text: "گزارش امروز " }), decisionChip(pending ? "pending" : (decidedToday && decidedToday.decision))]),
          pending
            ? el("button", { class: "aop-commit-btn aop-commit-btn--primary aop-commit-inline", type: "button",
                text: "بررسی و تصمیم", onclick: function () { state.invoice = pending; state.step = "invoice"; render(); } })
            : decidedToday
              ? el("button", { class: "aop-commit-btn aop-commit-inline", type: "button",
                  text: "مشاهده", onclick: function () { state.invoice = decidedToday; state.step = "invoice"; render(); } })
              : el("button", { class: "aop-commit-btn aop-commit-inline", type: "button",
                  text: "صدور گزارش امروز", onclick: issueToday }),
        ]),
        el("li", { class: "aop-commit-row" }, [
          el("span", { text: "پرداخت‌های ثبت‌شده" }),
          el("span", { class: "aop-commit-amount", text: money(paidTotal) }),
        ]),
      ]),
      el("p", { class: "aop-commit-hint",
        text: "گزارش روزانه فقط پیشنهاده. تا وقتی خودت تأیید نکنی، بدهی ثبت نمی‌شه؛ بستن پنجره هم تصمیمی نیست." }),
      statusBlock(),
    ];
    return el("div", {}, blocks);
  }

  function statusLabel(s) {
    if (s === "done") return el("span", { class: "aop-commit-chip aop-commit-chip--ok", text: "انجام‌شده" });
    if (s === "canceled" || s === "cancelled" || s === "exempt") return el("span", { class: "aop-commit-chip aop-commit-chip--ok", text: "لغوشده — معاف" });
    if (s === "removed") return el("span", { class: "aop-commit-chip", text: "حذف‌شده از سند" });
    return el("span", { class: "aop-commit-chip aop-commit-chip--warn", text: "در انتظار" });
  }

  function tasksView() {
    var c = commitment();
    if (!c) return introView();
    var amount = (state.intro || {}).per_task_amount || 10000;
    var rows = (c.tasks || []).map(function (task) {
      var meta = el("span", { class: "aop-commit-meta" }, [
        el("b", { text: task.title || task.quest_client_id }),
        task.due_date ? el("i", { text: "مهلت: " + faDate(task.due_date) }) : el("i", { text: "مهلت نامشخص — معاف" }),
        statusLabel(task.status),
      ]);
      var canRemove = task.status !== "done" && task.status !== "canceled";
      return el("li", { class: "aop-commit-row aop-commit-task" }, [
        meta,
        el("span", { class: "aop-commit-task-side" }, [
          el("span", { class: "aop-commit-amount", text: money(task.per_task_amount || amount) }),
          canRemove
            ? el("button", { class: "aop-commit-btn aop-commit-mini", type: "button", text: "حذف",
                onclick: function () { excludeTask(task.quest_client_id); } })
            : null,
        ]),
      ]);
    });
    if (!rows.length) {
      rows = [el("li", { class: "aop-commit-row aop-commit-row--safe" },
        [el("span", { text: "هنوز فعالیتی مشمول تعهد نکردی؛ فقط با تأیید خودت اضافه می‌شه." })])];
    }

    var picker = null;
    if (state.picker) {
      var quests = state.pickerQuests;
      picker = el("div", { class: "aop-commit-picker" }, [
        el("p", { class: "aop-commit-hint",
          text: "قبل از افزودن، جریمهٔ احتمالی هر فعالیت رو می‌بینی. فعالیت‌های قبلی خودکار مشمول نمی‌شن." }),
        quests === null
          ? el("div", { class: "aop-commit-skeleton" }, [el("span"), el("span")])
          : quests.length
            ? el("ul", { class: "aop-commit-list" }, quests.map(function (q) {
                return el("li", { class: "aop-commit-row" }, [
                  el("span", { class: "aop-commit-meta" }, [
                    el("b", { text: q.title || q.id }),
                    q.due ? el("i", { text: "مهلت: " + faDate(String(q.due).slice(0, 10)) }) : null,
                    el("i", { text: "جریمهٔ احتمالی: " + money(amount) }),
                  ]),
                  el("button", { class: "aop-commit-btn aop-commit-mini aop-commit-mini--go", type: "button",
                    text: "مشمول می‌کنم", onclick: function () { includeTask(q.id); } }),
                ]);
              }))
            : el("ul", { class: "aop-commit-list" },
                [el("li", { class: "aop-commit-row aop-commit-row--safe" },
                  [el("span", { text: "فعالیت واجد شرایط دیگری نداری." })])]),
      ]);
    }

    return el("div", {}, [
      el("ul", { class: "aop-commit-list" }, rows),
      el("div", { class: "aop-commit-actions" }, [
        el("button", { class: "aop-commit-btn", type: "button",
          text: state.picker ? "بستن فهرست فعالیت‌ها" : "افزودن فعالیت به تعهد",
          onclick: togglePicker }),
      ]),
      picker,
      el("p", { class: "aop-commit-hint",
        text: "حذف فعالیت، فقط تعهدهای آینده رو متوقف می‌کنه؛ جریمه‌های قبلیِ پذیرفته‌شده باقی می‌مونن." }),
      statusBlock(),
    ]);
  }

  function invoicesView() {
    var st = state.status || {};
    var invoices = st.invoices || [];
    var payments = st.payments || [];
    var rows = invoices.map(function (inv) {
      var openInvoice = function () { state.invoice = inv; state.step = "invoice"; render(); };
      return el("li", { class: "aop-commit-row", tabindex: "0", role: "button",
        onclick: openInvoice,
        onkeydown: function (event) {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openInvoice(); }
        } }, [
        el("span", { class: "aop-commit-meta" }, [
          el("b", { text: faDate(inv.date) }),
          decisionChip(inv.decision),
        ]),
        el("span", { class: "aop-commit-amount", text: money(inv.amount) }),
      ]);
    });
    if (!rows.length) {
      rows = [el("li", { class: "aop-commit-row aop-commit-row--safe" },
        [el("span", { text: "هنوز صورتحسابی صادر نشده است." })])];
    }
    var payRows = payments.map(function (p) {
      var chip = p.state === "paid"
        ? el("span", { class: "aop-commit-chip aop-commit-chip--ok", text: "پرداخت‌شده" })
        : p.state === "failed"
          ? el("span", { class: "aop-commit-chip aop-commit-chip--bad", text: "ناموفق" })
          : el("span", { class: "aop-commit-chip", text: p.state });
      return el("li", { class: "aop-commit-row" }, [
        el("span", { class: "aop-commit-meta" }, [el("b", { text: "پرداخت #" + fa(p.id) }), chip]),
        el("span", { class: "aop-commit-amount", text: money(p.amount) }),
      ]);
    });
    if (!payRows.length) {
      payRows = [el("li", { class: "aop-commit-row aop-commit-row--safe" },
        [el("span", { text: "پرداختی ثبت نشده است." })])];
    }
    return el("div", {}, [
      el("ul", { class: "aop-commit-list" }, rows),
      el("div", { class: "aop-commit-actions" }, [
        el("button", { class: "aop-commit-btn", type: "button", text: "صدور/به‌روزرسانی گزارش امروز",
          onclick: issueToday }),
      ]),
      el("h3", { class: "aop-commit-sub", text: "سوابق پرداخت" }),
      el("ul", { class: "aop-commit-list" }, payRows),
      statusBlock(),
    ]);
  }

  function disputesView() {
    var st = state.status || {};
    var accepted = (st.invoices || []).filter(function (inv) { return inv.decision === "accepted"; });
    var list = state.disputes;
    var rows = list === null
      ? el("div", { class: "aop-commit-skeleton" }, [el("span"), el("span")])
      : list && list.length
        ? el("ul", { class: "aop-commit-list" }, list.map(function (d) {
            var chip = d.state === "accepted"
              ? el("span", { class: "aop-commit-chip aop-commit-chip--ok", text: "پذیرفته‌شده" })
              : d.state === "rejected"
                ? el("span", { class: "aop-commit-chip aop-commit-chip--bad", text: "رد‌شده" })
                : el("span", { class: "aop-commit-chip aop-commit-chip--warn", text: "در بررسی" });
            return el("li", { class: "aop-commit-row" }, [
              el("span", { class: "aop-commit-meta" }, [
                el("b", { text: "صورتحساب #" + fa(d.invoice_id) }), chip,
              ]),
              el("span", { class: "aop-commit-amount", text: money(d.amount) }),
            ]);
          }))
        : el("ul", { class: "aop-commit-list" },
            [el("li", { class: "aop-commit-row aop-commit-row--safe" },
              [el("span", { text: "اعتراضی ثبت نشده است." })])]);

    var form = null;
    if (accepted.length) {
      var select = el("select", { class: "aop-commit-input", id: "aop-commit-dispute-invoice" },
        accepted.map(function (inv) {
          return el("option", { value: String(inv.id),
            text: faDate(inv.date) + " — " + money(inv.amount) + " (قابل پرداخت: " + money(inv.payable) + ")" });
        }));
      var amountInput = el("input", { class: "aop-commit-input", type: "number", min: "0", step: "1000",
        id: "aop-commit-dispute-amount" });
      var reasonInput = el("textarea", { class: "aop-commit-input", rows: "2", maxlength: "2000",
        id: "aop-commit-dispute-reason", placeholder: "دلیل اعتراض؛ مثلاً فعالیت رو انجام دادم" });
      var syncAmount = function () {
        var inv = accepted.filter(function (row) { return String(row.id) === select.value; })[0];
        if (inv) amountInput.value = String(inv.payable || 0);
      };
      select.addEventListener("change", syncAmount);
      form = el("div", { class: "aop-commit-field" }, [
        el("label", { for: "aop-commit-dispute-invoice", text: "صورتحساب مورد اعتراض" }),
        select,
        el("label", { for: "aop-commit-dispute-amount", text: "مبلغ مورد اعتراض (تومان)" }),
        amountInput,
        el("label", { for: "aop-commit-dispute-reason", text: "دلیل" }),
        reasonInput,
        el("div", { class: "aop-commit-actions" }, [
          el("button", { class: "aop-commit-btn aop-commit-btn--primary", type: "button",
            text: "ثبت اعتراض", disabled: state.loading ? "disabled" : null,
            onclick: function () {
              createDispute(Number(select.value), Number(amountInput.value) || 0, reasonInput.value);
            } }),
        ]),
        el("p", { class: "aop-commit-hint",
          text: "مبلغ مورد اعتراض از مبلغ قابل پرداخت جدا می‌شه؛ سوابق حسابرسی پاک نمی‌شن." }),
      ]);
      syncAmount();
    }

    return el("div", {}, [rows, form, statusBlock()]);
  }

  function settingsView() {
    var c = commitment();
    if (!c) return introView();
    return el("div", {}, [
      el("ul", { class: "aop-commit-list" }, [
        el("li", { class: "aop-commit-row" }, [el("span", { text: "وضعیت" }), el("span", { class: "aop-commit-amount", text: "فعال" })]),
        el("li", { class: "aop-commit-row" }, [el("span", { text: "نسخهٔ قوانین (قفل‌شده)" }), el("span", { class: "aop-commit-amount", text: fa(c.rule_version) })]),
        el("li", { class: "aop-commit-row" }, [el("span", { text: "زمان پذیرش" }), el("span", { class: "aop-commit-amount", text: faDate(c.accepted_at) })]),
        el("li", { class: "aop-commit-row" }, [el("span", { text: "سقف روزانه" }), el("span", { class: "aop-commit-amount", text: money((state.intro || {}).daily_cap || 50000) })]),
      ]),
      el("div", { class: "aop-commit-actions" }, [
        el("button", { class: "aop-commit-btn aop-commit-btn--danger", type: "button",
          text: "توقف تعهد برای آینده", disabled: state.loading ? "disabled" : null,
          onclick: stopCommitment }),
      ]),
      el("p", { class: "aop-commit-hint",
        text: "توقف، فعالیت‌های تازه رو مشمول تعهد نمی‌کنه؛ سوابق، صورتحساب‌ها و جریمه‌های پذیرفته‌شدهٔ قبلی باقی می‌مونن. هر وقت بخوای دوباره فعالش کن." }),
      statusBlock(),
    ]);
  }

  function doneView() {
    var c = commitment();
    var actions = [el("button", { class: "aop-commit-btn", type: "button", text: "بستن", onclick: close })];
    if (!c && state.status && !state.status.commitment) {
      actions.push(el("button", { class: "aop-commit-btn aop-commit-btn--primary", type: "button",
        text: "شروع دوبارهٔ تعهد",
        onclick: function () { state.step = "intro"; state.message = ""; state.error = ""; render(); } }));
    }
    return el("div", {}, [
      el("p", { class: "aop-commit-body", text: state.message }),
      statusBlock(),
      el("div", { class: "aop-commit-actions" }, actions),
    ]);
  }

  /* ----------------------------------------------------------------- actions */

  function decline() {
    state.loading = true;
    state.error = "";
    render();
    api("/decline/", { method: "POST", body: {} })
      .then(function () {
        state.loading = false;
        state.message = "بدون تعهد ادامه بده؛ بدهی یا محدودیتی ایجاد نمی‌شه.";
        state.step = "done";
        render();
      })
      .catch(function (error) {
        state.loading = false;
        state.error = error.message;
        render();
      });
  }

  function accept() {
    if (!state.intro) {
      state.error = "متن تعهد هنوز از سرور نرسیده؛ کمی بعد دوباره تلاش کن.";
      render();
      return;
    }
    state.loading = true;
    state.error = "";
    render();
    api("/accept/", {
      method: "POST",
      body: { consent_sha256: state.intro.consent_sha256, client_request_id: "ui-" + Date.now() },
    })
      .then(function () {
        state.loading = false;
        state.message = "تعهد فعال شد؛ هر روز فقط یک صورتحساب صادر می‌شه.";
        state.step = "home";
        state.tab = "home";
        return refreshStatus();
      })
      .then(function () { render(); })
      .catch(function (error) {
        state.loading = false;
        state.error = error.message;
        if (error.status === 409) state.step = "intro";
        render();
      });
  }

  function decide(invoiceId, decision) {
    state.loading = true;
    state.error = "";
    render();
    api("/invoices/" + invoiceId + "/decide/", { method: "POST", body: { decision: decision } })
      .then(function (invoice) {
        state.invoice = invoice;
        state.loading = false;
        state.step = "invoice";
        state.message = decision === "accepted"
          ? "جریمه پذیرفته شد؛ پرداخت کاملاً اختیاری و دستی است."
          : "رد شد؛ بدهی ثبت نشد.";
        return refreshStatus();
      })
      .then(function () { render(); })
      .catch(function (error) {
        state.loading = false;
        state.error = error.message;
        render();
      });
  }

  function pay() {
    var invoice = state.invoice;
    if (!invoice || !invoice.id) return;
    state.loading = true;
    state.error = "";
    render();
    api("/payments/intent/", {
      method: "POST",
      body: { invoice_id: invoice.id, idempotency_key: "ui-" + invoice.id + "-" + Date.now() },
    })
      .then(function (intent) {
        return api("/payments/verify/", { method: "POST", body: { payment_id: intent.payment_id } });
      })
      .then(function (payment) {
        state.loading = false;
        state.message = "پرداخت آزمایشی " + money(payment.amount) + " ثبت شد؛ پرداخت واقعی پس از اتصال درگاه فعال می‌شه.";
        return refreshStatus();
      })
      .then(function () { render(); })
      .catch(function (error) {
        state.loading = false;
        state.error = error.message;
        render();
      });
  }

  function excludeTask(questId) {
    state.loading = true;
    state.error = "";
    render();
    api("/tasks/exclude/", { method: "POST", body: { quest_client_id: questId } })
      .then(function () {
        state.loading = false;
        state.message = "فعالیت از تعهدهای آینده حذف شد؛ سوابق مالی قبلی باقی موند.";
        return refreshStatus();
      })
      .then(function () { render(); })
      .catch(function (error) {
        state.loading = false;
        state.error = error.message;
        render();
      });
  }

  function includeTask(questId) {
    state.loading = true;
    state.error = "";
    render();
    api("/tasks/include/", { method: "POST", body: { quest_client_id: questId } })
      .then(function () {
        state.loading = false;
        state.message = "فعالیت به تعهد اضافه شد؛ جریمهٔ احتمالی: " +
          money((state.intro || {}).per_task_amount || 10000) + ".";
        state.picker = false;
        state.pickerQuests = null;
        return refreshStatus();
      })
      .then(function () { render(); })
      .catch(function (error) {
        state.loading = false;
        state.error = error.message;
        render();
      });
  }

  function togglePicker() {
    state.picker = !state.picker;
    state.error = "";
    if (state.picker && !state.pickerQuests) {
      state.loading = true;
      render();
      fetch("/api/v1/state/", { credentials: "same-origin" })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          var committed = {};
          (commitment() || { tasks: [] }).tasks.forEach(function (t) { committed[t.quest_client_id] = true; });
          var blocked = { done: true, canceled: true, cancelled: true, exempt: true, archived: true };
          state.pickerQuests = ((data && data.data && data.data.quests) || (data && data.quests) || [])
            .filter(function (q) {
              return q && q.id && !committed[String(q.id)] && !blocked[String(q.status || "todo").toLowerCase()];
            })
            .slice(0, 20);
          state.loading = false;
          render();
        })
        .catch(function (error) {
          state.loading = false;
          state.error = error.message;
          render();
        });
      return;
    }
    render();
  }

  function stopCommitment() {
    state.loading = true;
    state.error = "";
    render();
    api("/stop/", { method: "POST", body: {} })
      .then(function () {
        state.loading = false;
        state.message = "تعهد متوقف شد؛ سوابق و جریمه‌های پذیرفته‌شده باقی موندن.";
        state.step = "done";
        return refreshStatus();
      })
      .then(function () { render(); })
      .catch(function (error) {
        state.loading = false;
        state.error = error.message;
        render();
      });
  }

  function createDispute(invoiceId, amount, reason) {
    state.loading = true;
    state.error = "";
    render();
    api("/disputes/", { method: "POST", body: { invoice_id: invoiceId, amount: amount, reason: reason } })
      .then(function (result) {
        state.loading = false;
        state.message = "اعتراض ثبت شد (" + money(result.amount) + ")؛ مبلغ مورد اختلاف از قابل‌پرداخت جدا شد.";
        state.disputes = null;
        return Promise.all([refreshStatus(), api("/disputes/list/")]);
      })
      .then(function (res) {
        state.disputes = res[1].results || [];
        render();
      })
      .catch(function (error) {
        state.loading = false;
        state.error = error.message;
        render();
      });
  }

  /* ------------------------------------------------------------------ render */

  function render() {
    if (!state.open) return;
    var host = ensureRoot();
    var title = (state.intro && state.intro.title) || "به قولی که به خودت دادی پایبند بمون!";
    var heading = state.step === "invoice" ? "خلاصهٔ جریمهٔ امروز"
      : state.step === "invoice-confirm" ? "تأیید پذیرش جریمه"
        : state.step === "home" ? "داشبورد تعهد روزانه"
          : title;
    var body;
    if (state.step === "confirm") body = confirmView();
    else if (state.step === "invoice") body = invoiceView();
    else if (state.step === "invoice-confirm") body = invoiceConfirmView();
    else if (state.step === "home") body = el("div", {}, [tabsBar(),
      state.tab === "tasks" ? tasksView()
        : state.tab === "invoices" ? invoicesView()
          : state.tab === "disputes" ? disputesView()
            : state.tab === "settings" ? settingsView()
              : homeView()]);
    else if (state.step === "done") body = doneView();
    else body = introView();

    var panel = el("div", {
      class: "aop-commit-panel", role: "dialog", "aria-modal": "true",
      "aria-labelledby": "aop-commit-title", dir: "rtl",
    }, [
      el("div", { class: "aop-commit-grip", "aria-hidden": "true" }),
      el("div", { class: "aop-commit-head" }, [
        el("div", {}, [
          el("span", { class: "aop-commit-latin", text: "DAILY COMMITMENT" }),
          el("h2", { class: "aop-commit-title", id: "aop-commit-title", text: heading }),
        ]),
        el("button", {
          class: "aop-commit-close", type: "button", "aria-label": "بستن بدون تصمیم", text: "×",
          onclick: close,
        }),
      ]),
      body,
    ]);
    var scrim = el("div", {
      class: "aop-commit-scrim",
      onclick: function (event) { if (event.target === scrim) close(); },
    }, [panel]);
    bindKeys();
    /* فوکوس فعلی را نگه می‌داریم تا رندرهای پیاپی (loading → داده) فوکوس را از
       دکمه‌ای که کاربر انتخاب کرده ندزدند؛ فقط اگر فوکوس بیرون پنل بود جابه‌جا می‌کنیم. */
    var hadFocusInPanel = !!host.querySelector(".aop-commit-panel") &&
      host.querySelector(".aop-commit-panel").contains(document.activeElement);
    host.replaceChildren(scrim);
    /* عنصرِ فوکوس‌دار با replaceChildren از DOM حذف می‌شود و فوکوس روی body می‌افتد؛
       در این حالت حبس فوکوس غیرفعال می‌شد. پس اگر فوکوس داخل پنل جدید نیست، برمی‌گردانیمش. */
    if (!hadFocusInPanel || !panel.contains(document.activeElement)) {
      var focusTarget = panel.querySelector(".aop-commit-btn--primary:not([disabled]), .aop-commit-close");
      if (focusTarget) { try { focusTarget.focus({ preventScroll: true }); } catch (_) {} }
    }
  }

  /* -------------------------------------------------------------- public API */

  function openUnlocked(options) {
    var opt = options || {};
    lastFocus = document.activeElement;
    state.open = true;
    state.error = "";
    state.message = "";
    state.invoice = null;
    state.picker = false;
    state.pickerQuests = null;
    if (opt.invoiceId) {
      state.step = "invoice";
      state.loading = true;
      render();
      api("/status/").then(function (data) {
        state.intro = state.intro || data.rules;
        state.status = data;
        var match = (data.invoices || []).filter(function (row) { return row.id === opt.invoiceId; })[0];
        state.invoice = match || null;
        state.loading = false;
        if (!match) state.error = "صورتحساب پیدا نشد.";
        render();
      }).catch(function (error) {
        state.loading = false;
        state.error = error.message;
        render();
      });
      return;
    }
    state.step = "intro";
    state.loading = true;
    render();
    Promise.all([api("/intro/"), api("/status/")])
      .then(function (res) {
        state.intro = res[0];
        state.status = res[1];
        state.loading = false;
        if (res[1].commitment) {
          state.step = "home";
          state.tab = "home";
          state.disputes = null;
          render();
          maybeIssueToday(); // جایگزین دور صبورانهٔ سرور: صدور idempotent + اعلان یک‌بار
        } else {
          render();
        }
      })
      .catch(function (error) {
        state.loading = false;
        state.error = error.message;
        render();
      });
  }

  function open(options) {
    if (DAILY_COMMITMENT_LOCKED) { showLockedNotice(); return; }
    openUnlocked(options);
  }

  function issueToday() {
    if (DAILY_COMMITMENT_LOCKED) { showLockedNotice(); return; }
    state.open = true;
    state.step = "invoice";
    state.loading = true;
    state.error = "";
    render();
    api("/invoices/issue/", { method: "POST", body: {} })
      .then(function (invoice) {
        state.invoice = invoice;
        state.loading = false;
        return refreshStatus();
      })
      .then(function () { render(); })
      .catch(function (error) {
        state.loading = false;
        state.error = error.message;
        render();
      });
  }

  window.addEventListener("aop:commitment-open", open);

  window.AOPCommitment = { open: open, close: close, issueToday: issueToday, state: state };
})();
