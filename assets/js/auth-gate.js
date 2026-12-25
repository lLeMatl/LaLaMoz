/* AOP Auth Gate — دروازهٔ ورود/ثبت‌نام/بازیابی رمز + پنل حساب کاربری.
 * فارسی RTL، مطابق تم فعلی. فقط در حالت بک‌اند فعال می‌شود؛
 * روی GitHub Pages/آفلاین اپ مثل قبل محلی کار می‌کند (حالت اعلام‌شده).
 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  var doc = root.document;
  if (!doc || !root.AOPApi || !root.AOPSync) return;

  var els = {};
  var mode = 'unknown'; /* unknown | static | backend */
  var healthCache = null;
  var currentUser = null;
  var gateView = 'login';
  var resetPair = null;
  var booted = false;

  /* ───────────────────────── ساخت DOM ───────────────────────── */
  function build() {
    var wrap = doc.createElement('div');
    wrap.innerHTML =
      '<div id="aop-auth-gate" class="aop-auth-gate" role="dialog" aria-modal="true" aria-labelledby="aop-auth-title" hidden>' +
        '<div class="aop-auth-card" role="document">' +
          '<h1 id="aop-auth-title" class="aop-auth-title">ورود به <span class="aop-auth-wordmark">LaLaMoz</span></h1>' +
          '<p class="aop-auth-sub" id="aop-auth-sub">داده‌هایت در حساب خودت روی سرور ذخیره می‌شوند.</p>' +
          '<div class="aop-auth-tabs" role="tablist" aria-label="ورود یا ثبت‌نام">' +
            '<button type="button" role="tab" id="aop-tab-login" aria-selected="true" data-view="login">ورود</button>' +
            '<button type="button" role="tab" id="aop-tab-register" aria-selected="false" data-view="register">ثبت‌نام</button>' +
          '</div>' +
          '<form id="aop-form-login" class="aop-auth-form" novalidate>' +
            '<label>نام کاربری<input name="username" autocomplete="username" required maxlength="150" autocapitalize="none" spellcheck="false"></label>' +
            '<label>رمز عبور<input name="password" type="password" autocomplete="current-password" required maxlength="128"></label>' +
            '<button type="submit" class="aop-auth-primary">ورود</button>' +
            '<button type="button" class="aop-auth-link" data-view="reset">رمزم را فراموش کرده‌ام</button>' +
          '</form>' +
          '<form id="aop-form-register" class="aop-auth-form" novalidate hidden>' +
            '<label>نام کاربری<input name="username" autocomplete="username" required maxlength="150" autocapitalize="none" spellcheck="false"></label>' +
            '<label>نام نمایشی <span class="aop-opt">(اختیاری)</span><input name="display_name" autocomplete="nickname" maxlength="80"></label>' +
            '<label>ایمیل <span class="aop-opt">(برای بازیابی رمز)</span><input name="email" type="email" autocomplete="email" maxlength="254" dir="ltr"></label>' +
            '<label>رمز عبور <span class="aop-opt">(دست‌کم ۸ نویسه)</span><input name="password" type="password" autocomplete="new-password" required minlength="8" maxlength="128"></label>' +
            '<button type="submit" class="aop-auth-primary">ساخت حساب</button>' +
          '</form>' +
          '<form id="aop-form-reset" class="aop-auth-form" novalidate hidden>' +
            '<p class="aop-auth-note">ایمیل حسابت را وارد کن؛ لینک بازیابی فرستاده می‌شود.</p>' +
            '<label>ایمیل<input name="email" type="email" required maxlength="254" dir="ltr"></label>' +
            '<button type="submit" class="aop-auth-primary">ارسال لینک بازیابی</button>' +
            '<button type="button" class="aop-auth-link" data-view="login">بازگشت به ورود</button>' +
          '</form>' +
          '<form id="aop-form-newpass" class="aop-auth-form" novalidate hidden>' +
            '<p class="aop-auth-note">رمز تازه‌ات را انتخاب کن.</p>' +
            '<label>رمز تازه<input name="new_password" type="password" autocomplete="new-password" required minlength="8" maxlength="128"></label>' +
            '<button type="submit" class="aop-auth-primary">ثبت رمز تازه</button>' +
          '</form>' +
          '<div id="aop-auth-msg" class="aop-auth-msg" role="alert" aria-live="assertive"></div>' +
        '</div>' +
      '</div>' +
      '<div id="aop-auth-import" class="aop-auth-gate aop-auth-import" role="dialog" aria-modal="true" aria-labelledby="aop-import-title" hidden>' +
        '<div class="aop-auth-card">' +
          '<h2 id="aop-import-title" class="aop-auth-title">داده‌های این دستگاه پیدا شد</h2>' +
          '<p class="aop-auth-sub">روی این مرورگر دادهٔ قبلی هست. به حساب تازه‌ات منتقل شود یا از صفر شروع کنی؟</p>' +
          '<div class="aop-auth-actions">' +
            '<button type="button" id="aop-import-yes" class="aop-auth-primary">انتقال به حساب</button>' +
            '<button type="button" id="aop-import-fresh" class="aop-auth-secondary">شروع تازه</button>' +
          '</div>' +
          '<div id="aop-import-msg" class="aop-auth-msg" role="alert" aria-live="assertive"></div>' +
        '</div>' +
      '</div>' +
      '<button type="button" id="aop-account-chip" class="aop-account-chip" aria-label="حساب کاربری" aria-haspopup="dialog" hidden>' +
        '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="3.4"/><path d="M5 19.5c1.4-3.2 4-4.8 7-4.8s5.6 1.6 7 4.8"/></svg>' +
        '<span class="aop-account-chip-name" id="aop-chip-name"></span>' +
      '</button>' +
      '<div id="aop-account-panel" class="aop-account-panel" role="dialog" aria-modal="false" aria-labelledby="aop-panel-title" hidden>' +
        '<div class="aop-panel-head">' +
          '<h2 id="aop-panel-title">حساب کاربری</h2>' +
          '<button type="button" id="aop-panel-close" class="aop-panel-close" aria-label="بستن پنل حساب">✕</button>' +
        '</div>' +
        '<p class="aop-panel-user"><span id="aop-panel-username" dir="auto"></span> <span class="aop-panel-sync" id="aop-panel-sync" role="status" aria-live="polite"></span></p>' +
        '<div class="aop-panel-actions">' +
          '<button type="button" id="aop-sync-now" class="aop-auth-secondary">همگام‌سازی الآن</button>' +
          '<button type="button" id="aop-logout" class="aop-auth-danger">خروج از حساب</button>' +
        '</div>' +
        '<form id="aop-panel-profile" class="aop-auth-form">' +
          '<h3>پروفایل</h3>' +
          '<label>نام نمایشی<input name="display_name" maxlength="80"></label>' +
          '<label>ایمیل<input name="email" type="email" maxlength="254" dir="ltr"></label>' +
          '<button type="submit" class="aop-auth-secondary">ذخیرهٔ پروفایل</button>' +
        '</form>' +
        '<form id="aop-panel-password" class="aop-auth-form">' +
          '<h3>تغییر رمز</h3>' +
          '<label>رمز فعلی<input name="current_password" type="password" autocomplete="current-password" required maxlength="128"></label>' +
          '<label>رمز تازه<input name="new_password" type="password" autocomplete="new-password" required minlength="8" maxlength="128"></label>' +
          '<button type="submit" class="aop-auth-secondary">تغییر رمز</button>' +
        '</form>' +
        '<div id="aop-panel-msg" class="aop-auth-msg" role="alert" aria-live="assertive"></div>' +
      '</div>' +
      '<div id="aop-net-banner" class="aop-net-banner" role="status" aria-live="polite" hidden></div>';
    while (wrap.firstChild) doc.body.appendChild(wrap.firstChild);

    ['aop-auth-gate', 'aop-auth-title', 'aop-auth-sub', 'aop-auth-msg', 'aop-form-login',
     'aop-form-register', 'aop-form-reset', 'aop-form-newpass', 'aop-tab-login', 'aop-tab-register',
     'aop-auth-import', 'aop-import-yes', 'aop-import-fresh', 'aop-import-msg',
     'aop-account-chip', 'aop-chip-name', 'aop-account-panel', 'aop-panel-close',
     'aop-panel-username', 'aop-panel-sync', 'aop-sync-now', 'aop-logout',
     'aop-panel-profile', 'aop-panel-password', 'aop-panel-msg', 'aop-net-banner'
    ].forEach(function (id) { els[id] = doc.getElementById(id); });
  }

  /* ───────────────────────── ابزارها ───────────────────────── */
  function msg(el, text, kind) {
    el.textContent = text || '';
    el.className = 'aop-auth-msg' + (kind ? ' is-' + kind : '');
  }
  function busy(form, on, label) {
    var btn = form.querySelector('button[type="submit"]');
    if (!btn) return;
    btn.disabled = !!on;
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || 'صبر کن…'; }
    else if (btn.dataset.label) { btn.textContent = btn.dataset.label; }
  }
  function formData(form) {
    var out = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      if (el.name) out[el.name] = el.value;
    });
    return out;
  }
  function setInert(on) {
    var main = doc.getElementById('root') || doc.getElementById('aop-main');
    if (main && 'inert' in main) main.inert = !!on;
  }
  /* اورلی‌های اپ (fullscreen-gate) همهٔ فرزندان body را inert می‌کنند؛
     دروازهٔ ورود باید مستثنا بماند وگرنه کلیک‌ها به آن نمی‌رسند. */
  function keepInteractive(el) {
    try { el.inert = false; } catch (_) {}
    if (el._aopInertObs) return;
    try {
      el._aopInertObs = new MutationObserver(function () {
        if (!el.hidden && el.inert) { try { el.inert = false; } catch (_) {} }
      });
      el._aopInertObs.observe(el, { attributes: true, attributeFilter: ['inert'] });
    } catch (_) {}
  }
  function trapFocus(container, e) {
    if (e.key !== 'Tab') return;
    var focusables = container.querySelectorAll('button, input, [href], [tabindex]:not([tabindex="-1"])');
    focusables = Array.prototype.filter.call(focusables, function (el) {
      return !el.disabled && el.offsetParent !== null;
    });
    if (!focusables.length) return;
    var first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  /* ───────────────────────── دروازه ───────────────────────── */
  function showGate(view, message) {
    gateView = view || 'login';
    els['aop-auth-gate'].hidden = false;
    /* دروازه باید بالاترین لایهٔ تعاملی باشد؛ اورلی‌های اپ تا زمان ورود غیرفعال می‌شوند */
    doc.documentElement.classList.add('aop-auth-open');
    doc.body.appendChild(els['aop-auth-gate']);
    keepInteractive(els['aop-auth-gate']);
    setInert(true);
    ['login', 'register', 'reset', 'newpass'].forEach(function (v) {
      els['aop-form-' + v].hidden = v !== gateView;
    });
    var isTabbed = gateView === 'login' || gateView === 'register';
    els['aop-tab-login'].parentElement.hidden = !isTabbed;
    els['aop-tab-login'].setAttribute('aria-selected', gateView === 'login' ? 'true' : 'false');
    els['aop-tab-register'].setAttribute('aria-selected', gateView === 'register' ? 'true' : 'false');
    els['aop-auth-title'].textContent =
      gateView === 'register' ? 'ساخت حساب تازه' :
      gateView === 'reset' ? 'بازیابی رمز عبور' :
      gateView === 'newpass' ? 'رمز تازه' : 'ورود به هسته';
    msg(els['aop-auth-msg'], message || '', message ? 'error' : '');
    var first = els['aop-form-' + gateView].querySelector('input');
    if (first) setTimeout(function () { first.focus(); }, 30);
  }
  function hideGate() {
    els['aop-auth-gate'].hidden = true;
    doc.documentElement.classList.remove('aop-auth-open');
    setInert(false);
  }

  async function afterAuth(user) {
    currentUser = user;
    hideGate();
    els['aop-account-chip'].hidden = false;
    try { els['aop-account-chip'].inert = false; } catch (_) {}
    els['aop-chip-name'].textContent = user.display_name || user.username;
    els['aop-panel-username'].textContent = user.display_name ? user.display_name + ' · ' + user.username : user.username;
    els['aop-panel-profile'].elements.display_name.value = user.display_name || '';
    els['aop-panel-profile'].elements.email.value = user.email || '';
    await root.AOPSync.start(user);
    root.AOPSync.configure({ backend: true, aiProxy: !!(healthCache && healthCache.ai_proxy) });
    routeAfterHydration();
  }

  function routeAfterHydration() {
    if (root.AOPSync.status().importPending) return; /* منتظر انتخاب کاربر */
    var state = null;
    try { state = JSON.parse(root.localStorage.getItem('aop.state.v1') || 'null'); } catch (_) {}
    var onboarded = !!(state && ((state.settings && state.settings.onboarded) || (state.profile && state.profile.name)));
    var onEntry = /aop-entry\.html$/i.test(root.location.pathname);
    var hash = /^#\/?[A-Za-z0-9_-]/.test(root.location.hash) ? root.location.hash : '';
    var wantsFresh = /(?:\?|&)fresh=1(?:&|$)/.test(root.location.search);
    if (onboarded && onEntry && !wantsFresh) {
      root.location.replace('./index.html' + hash);
    } else if (!onboarded && !onEntry) {
      root.location.replace('./aop-entry.html' + hash);
    }
  }

  /* ───────────────────────── فرم‌ها ───────────────────────── */
  function wireForms() {
    els['aop-tab-login'].addEventListener('click', function () { showGate('login'); });
    els['aop-tab-register'].addEventListener('click', function () { showGate('register'); });
    Array.prototype.forEach.call(doc.querySelectorAll('.aop-auth-link'), function (btn) {
      btn.addEventListener('click', function () { showGate(btn.dataset.view); });
    });

    els['aop-form-login'].addEventListener('submit', async function (e) {
      e.preventDefault();
      var data = formData(this);
      if (!data.username || !data.password) { msg(els['aop-auth-msg'], 'نام کاربری و رمز را کامل کن.', 'error'); return; }
      busy(this, true, 'در حال ورود…');
      msg(els['aop-auth-msg'], '');
      try {
        var res = await root.AOPApi.login({ username: data.username.trim(), password: data.password });
        await afterAuth(res.user);
      } catch (err) {
        msg(els['aop-auth-msg'], err.message || 'ورود ناموفق بود.', 'error');
      } finally { busy(this, false); }
    });

    els['aop-form-register'].addEventListener('submit', async function (e) {
      e.preventDefault();
      var data = formData(this);
      if (!data.username || !data.password) { msg(els['aop-auth-msg'], 'نام کاربری و رمز الزامی است.', 'error'); return; }
      if (data.password.length < 8) { msg(els['aop-auth-msg'], 'رمز باید دست‌کم ۸ نویسه باشد.', 'error'); return; }
      busy(this, true, 'در حال ساخت…');
      msg(els['aop-auth-msg'], '');
      try {
        var payload = { username: data.username.trim(), password: data.password };
        if (data.display_name.trim()) payload.display_name = data.display_name.trim();
        if (data.email.trim()) payload.email = data.email.trim();
        var res = await root.AOPApi.register(payload);
        await afterAuth(res.user);
      } catch (err) {
        var text = err.message || 'ثبت‌نام ناموفق بود.';
        if (err.data && err.data.username) text = Array.isArray(err.data.username) ? err.data.username.join(' ') : String(err.data.username);
        if (err.data && err.data.password) text = Array.isArray(err.data.password) ? err.data.password.join(' ') : String(err.data.password);
        if (err.data && err.data.email) text = Array.isArray(err.data.email) ? err.data.email.join(' ') : String(err.data.email);
        msg(els['aop-auth-msg'], text, 'error');
      } finally { busy(this, false); }
    });

    els['aop-form-reset'].addEventListener('submit', async function (e) {
      e.preventDefault();
      var data = formData(this);
      if (!data.email) { msg(els['aop-auth-msg'], 'ایمیل را وارد کن.', 'error'); return; }
      busy(this, true, 'در حال ارسال…');
      try {
        var res = await root.AOPApi.requestReset(data.email.trim());
        msg(els['aop-auth-msg'], res.detail || 'اگر ایمیل ثبت شده باشد، لینک ارسال شد.', 'ok');
      } catch (err) {
        msg(els['aop-auth-msg'], err.message || 'ارسال ناموفق بود.', 'error');
      } finally { busy(this, false); }
    });

    els['aop-form-newpass'].addEventListener('submit', async function (e) {
      e.preventDefault();
      var data = formData(this);
      if (!resetPair) return;
      if (!data.new_password || data.new_password.length < 8) {
        msg(els['aop-auth-msg'], 'رمز باید دست‌کم ۸ نویسه باشد.', 'error'); return;
      }
      busy(this, true);
      try {
        await root.AOPApi.confirmReset({ uid: resetPair[0], token: resetPair[1], new_password: data.new_password });
        resetPair = null;
        try { root.history.replaceState(null, '', root.location.pathname); } catch (_) {}
        showGate('login', '');
        msg(els['aop-auth-msg'], 'رمز تازه ثبت شد؛ حالا وارد شو.', 'ok');
      } catch (err) {
        msg(els['aop-auth-msg'], err.message || 'لینک بازیابی نامعتبر است.', 'error');
      } finally { busy(this, false); }
    });

    els['aop-auth-gate'].addEventListener('keydown', function (e) { trapFocus(this, e); });

    /* انتخاب انتقال دادهٔ محلی */
    els['aop-import-yes'].addEventListener('click', async function () {
      this.disabled = true;
      msg(els['aop-import-msg'], 'در حال انتقال…');
      try {
        await root.AOPSync.importLocal();
        els['aop-auth-import'].hidden = true;
        doc.documentElement.classList.remove('aop-auth-open');
        setInert(false);
        routeAfterHydration();
      } catch (err) {
        msg(els['aop-import-msg'], err.message || 'انتقال ناموفق بود.', 'error');
        this.disabled = false;
      }
    });
    els['aop-import-fresh'].addEventListener('click', async function () {
      this.disabled = true;
      try {
        await root.AOPSync.startFresh();
        els['aop-auth-import'].hidden = true;
        doc.documentElement.classList.remove('aop-auth-open');
        setInert(false);
        routeAfterHydration();
      } catch (err) {
        msg(els['aop-import-msg'], err.message || 'شروع تازه ناموفق بود.', 'error');
        this.disabled = false;
      }
    });
    els['aop-auth-import'].addEventListener('keydown', function (e) { trapFocus(this, e); });
  }

  /* ───────────────────────── پنل حساب ───────────────────────── */
  function syncStatusText() {
    var s = root.AOPSync.status();
    if (!s.online) return 'آفلاین — همگام‌سازی بعداً';
    if (s.pushing) return 'در حال ذخیره…';
    if (s.dirty) return 'تغییرات ذخیره‌نشده';
    if (s.lastSaved) return 'ذخیره شد ✓';
    if (s.active) return 'همگام ✓';
    return '';
  }
  function refreshSyncStatus() {
    els['aop-panel-sync'].textContent = syncStatusText();
    els['aop-account-chip'].classList.toggle('is-offline', !root.AOPApi.isOnline());
    els['aop-account-chip'].classList.toggle('is-dirty', root.AOPSync.status().dirty);
  }
  function openPanel() {
    els['aop-account-panel'].hidden = false;
    refreshSyncStatus();
    var first = els['aop-panel-profile'].elements.display_name;
    if (first) first.focus();
  }
  function closePanel() {
    els['aop-account-panel'].hidden = true;
    els['aop-account-chip'].focus();
  }
  function wirePanel() {
    els['aop-account-chip'].addEventListener('click', function () {
      if (els['aop-account-panel'].hidden) openPanel(); else closePanel();
    });
    els['aop-panel-close'].addEventListener('click', closePanel);
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !els['aop-account-panel'].hidden) closePanel();
    });
    els['aop-sync-now'].addEventListener('click', async function () {
      this.disabled = true;
      try { await root.AOPSync.push(); await root.AOPSync.checkRevision(); }
      catch (_) {}
      refreshSyncStatus();
      this.disabled = false;
    });
    els['aop-logout'].addEventListener('click', async function () {
      if (!root.confirm('از حساب خارج می‌شوی؟ داده‌ها روی سرور می‌مانند و با ورود بعدی برمی‌گردند.')) return;
      this.disabled = true;
      try { await root.AOPApi.logout(); } catch (_) {}
      root.AOPSync.stop({ clearLocal: true });
      currentUser = null;
      els['aop-account-panel'].hidden = true;
      els['aop-account-chip'].hidden = true;
      this.disabled = false;
      showGate('login', 'خروج انجام شد.');
    });
    els['aop-panel-profile'].addEventListener('submit', async function (e) {
      e.preventDefault();
      var data = formData(this);
      busy(this, true);
      msg(els['aop-panel-msg'], '');
      try {
        var res = await root.AOPApi.updateMe({
          display_name: data.display_name.trim(),
          email: data.email.trim()
        });
        currentUser = res.user;
        els['aop-chip-name'].textContent = res.user.display_name || res.user.username;
        els['aop-panel-username'].textContent = res.user.display_name ? res.user.display_name + ' · ' + res.user.username : res.user.username;
        msg(els['aop-panel-msg'], 'پروفایل ذخیره شد.', 'ok');
      } catch (err) {
        var text = err.message;
        if (err.data && err.data.email) text = Array.isArray(err.data.email) ? err.data.email.join(' ') : String(err.data.email);
        msg(els['aop-panel-msg'], text || 'ذخیره ناموفق بود.', 'error');
      } finally { busy(this, false); }
    });
    els['aop-panel-password'].addEventListener('submit', async function (e) {
      e.preventDefault();
      var data = formData(this);
      busy(this, true);
      msg(els['aop-panel-msg'], '');
      try {
        await root.AOPApi.changePassword({
          current_password: data.current_password,
          new_password: data.new_password
        });
        this.reset();
        msg(els['aop-panel-msg'], 'رمز عبور تغییر کرد.', 'ok');
      } catch (err) {
        var text = err.message;
        if (err.data && err.data.new_password) text = Array.isArray(err.data.new_password) ? err.data.new_password.join(' ') : String(err.data.new_password);
        msg(els['aop-panel-msg'], text || 'تغییر رمز ناموفق بود.', 'error');
      } finally { busy(this, false); }
    });
  }

  /* ───────────────────────── رویدادهای شبکه/نشست ───────────────────────── */
  function wireEvents() {
    root.AOPApi.on('auth:expired', function () {
      if (mode !== 'backend') return;
      root.AOPSync.stop({ clearLocal: false });
      els['aop-account-chip'].hidden = true;
      els['aop-account-panel'].hidden = true;
      showGate('login', 'نشست منقضی شد؛ دوباره وارد شو.');
    });
    root.AOPSync.on('auth-expired', function () {
      if (mode !== 'backend') return;
      els['aop-account-chip'].hidden = true;
      showGate('login', 'نشست منقضی شد؛ دوباره وارد شو.');
    });
    root.AOPSync.on('import-choice', function () {
      els['aop-auth-import'].hidden = false;
      doc.documentElement.classList.add('aop-auth-open');
      doc.body.appendChild(els['aop-auth-import']);
      keepInteractive(els['aop-auth-import']);
      setInert(true);
      setTimeout(function () { els['aop-import-yes'].focus(); }, 30);
    });
    root.AOPSync.on('saved', refreshSyncStatus);
    root.AOPSync.on('saving', refreshSyncStatus);
    root.AOPSync.on('error', function (err) {
      refreshSyncStatus();
      if (err && err.status === 400 && err.code === 'state_too_large') {
        banner('حجم داده از سقف سرور بیشتر است؛ چت‌های قدیمی را پاک کن.');
      }
    });
    root.AOPApi.on('net:offline', function () {
      banner('آفلاین — تغییرات پس از اتصال همگام می‌شوند.');
      refreshSyncStatus();
    });
    root.AOPApi.on('net:online', function () {
      banner('');
      refreshSyncStatus();
    });
  }
  function banner(text) {
    els['aop-net-banner'].textContent = text || '';
    els['aop-net-banner'].hidden = !text;
  }

  /* ───────────────────────── بوت ───────────────────────── */
  async function boot() {
    if (booted) return;
    booted = true;
    build();
    wireForms();
    wirePanel();
    wireEvents();

    var health = null;
    try { health = await root.AOPApi.health(4000); }
    catch (_) { health = null; }
    healthCache = health;

    if (!health || health.status !== 'ok') {
      /* بک‌اند در دسترس نیست (GitHub Pages/آفلاین) → رفتار محلی قبلی، بدون دروازه */
      mode = 'static';
      root.AOPSync.configure({ backend: false, aiProxy: false });
      return;
    }

    mode = 'backend';
    /* پروکسی AI فقط برای کاربر واردشده باز است (IsAuthenticated). پیش از ورود
       خاموش می‌ماند تا درخواست‌ها بی‌دلیل 401 نگیرند؛ پس از احراز هویت روشن می‌شود. */
    root.AOPSync.configure({ backend: true, aiProxy: false });
    doc.documentElement.classList.add('aop-backend-mode');

    /* لینک بازیابی رمز: ?reset=uid.token */
    try {
      var params = new URLSearchParams(root.location.search);
      var pair = params.get('reset');
      if (pair && pair.indexOf('.') > 0) {
        resetPair = pair.split('.');
        showGate('newpass');
        return;
      }
    } catch (_) {}

    var me = null;
    try { me = await root.AOPApi.me(); }
    catch (_) { me = null; }

    if (me && me.user) await afterAuth(me.user);
    else showGate('login');
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
