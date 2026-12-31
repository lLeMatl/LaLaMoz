/* حساب کاربری: ورود و ساخت حساب با شماره و رمز.
   ------------------------------------------------------------------
   ساخت حساب همان آنبوردینگ است (نام + شماره + رمز، بدون کد یک‌بارمصرف).
   اگر شماره قبلاً ثبت شده باشد، رمز حساب را پیدا می‌کند و نام ورودی جدید
   روی همان حساب ذخیره می‌شود. رمز فقط تا پایان درخواست در ورودی می‌ماند؛
   نشست با کوکی HttpOnly مدیریت می‌شود.
   اتصال‌ها: AOPAuthUI.open(cb) و AOPAuthUI.requireSession(). */
(function () {
  'use strict';

  /* API را هنگام استفاده می‌خوانیم؛ api-client.js پیش از این اسکریپت بارگذاری می‌شود. */
  var gate = null;
  var card = null;
  var errBox = null;
  var userInput = null;
  var passInput = null;
  var passwordInput = null;
  var submitBtn = null;
  var tabLogin = null;
  var tabRegister = null;
  var tabs = null;
  var gateShield = null; /* فقط وقتی سرور در دسترس است پوسته inert می‌شود */
  var mode = 'login';
  var busy = false;
  var retry = null;
  var healthChecked = false;

  var TEXT = {
    title: 'ورود به حساب',
    login: 'ورود',
    register: 'ساخت حساب',
    user: 'نام نمایشی',
    pass: 'شمارهٔ موبایل',
    password: 'رمز حساب',
    note: 'با شماره و رمز وارد شو؛ نام واردشده روی حساب ذخیره می‌شود.',
    loginBtn: 'ورود',
    registerBtn: 'ساخت حساب و ورود',
    busy: 'لطفاً صبر کنید…',
    fail: 'ورود ناموفق؛ دوباره تلاش کنید.',
    close: 'بستن'
  };

  function extractErr(err) {
    if (!err) return TEXT.fail;
    var data = err.data || {};
    if (typeof data.detail === 'string' && data.detail) return data.detail;
    var keys = Object.keys(data);
    for (var i = 0; i < keys.length; i++) {
      var v = data[keys[i]];
      if (typeof v === 'string' && v) return v;
      if (Object.prototype.toString.call(v) === '[object Array]' && v.length && typeof v[0] === 'string') return v[0];
    }
    if (typeof err.message === 'string' && err.message && err.message !== 'net') return TEXT.fail;
    return TEXT.fail;
  }

  function showErr(msg) {
    if (!errBox) return;
    errBox.textContent = msg || '';
    errBox.hidden = !msg;
  }

  /* یک فرم ورود با نام نمایشی + شماره + رمز؛ تب ثبت‌نام جدا وجود ندارد. */
  function setMode() {
    mode = 'login';
    if (!card) return;
    if (tabs) tabs.hidden = true;
    if (submitBtn) submitBtn.textContent = TEXT.loginBtn;
    showErr('');
  }

  function build() {
    if (gate) return;
    gate = document.createElement('div');
    gate.className = 'aop-auth-gate';
    gate.hidden = true;

    card = document.createElement('section');
    card.className = 'aop-dialog aop-auth-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'aop-auth-title');

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'aop-auth-close';
    closeBtn.setAttribute('aria-label', TEXT.close);
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', function () { close(); });

    var title = document.createElement('h2');
    title.id = 'aop-auth-title';
    title.className = 'aop-auth-title';
    title.textContent = TEXT.title;

    tabs = document.createElement('div');
    tabs.className = 'aop-auth-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.hidden = true;
    tabLogin = document.createElement('button');
    tabLogin.type = 'button';
    tabLogin.className = 'aop-auth-tab';
    tabLogin.setAttribute('role', 'tab');
    tabLogin.textContent = TEXT.login;
    tabLogin.addEventListener('click', function () { setMode('login'); userInput.focus(); });
    tabRegister = document.createElement('button');
    tabRegister.type = 'button';
    tabRegister.className = 'aop-auth-tab';
    tabRegister.setAttribute('role', 'tab');
    tabRegister.textContent = TEXT.register;
    tabRegister.addEventListener('click', function () { setMode('register'); userInput.focus(); });
    tabs.appendChild(tabLogin);
    tabs.appendChild(tabRegister);

    var form = document.createElement('form');
    form.className = 'aop-auth-form';
    form.setAttribute('novalidate', '');

    function field(labelText, type, autocomplete, id) {
      var wrap = document.createElement('div');
      wrap.className = 'aop-auth-field';
      var label = document.createElement('label');
      label.setAttribute('for', id);
      label.textContent = labelText;
      var input = document.createElement('input');
      input.type = type;
      input.id = id;
      input.name = id;
      input.autocomplete = autocomplete;
      input.required = true;
      input.minLength = type === 'password' ? 8 : 1;
      wrap.appendChild(label);
      wrap.appendChild(input);
      form.appendChild(wrap);
      return input;
    }

    userInput = field(TEXT.user, 'text', 'given-name', 'aop-auth-user');
    passInput = field(TEXT.pass, 'tel', 'tel', 'aop-auth-phone');
    passInput.inputMode = 'numeric';
    passInput.dir = 'ltr';
    passInput.maxLength = 16;
    passwordInput = field(TEXT.password, 'password', 'current-password', 'aop-auth-password');
    passwordInput.minLength = 8;

    errBox = document.createElement('p');
    errBox.className = 'aop-auth-err';
    errBox.setAttribute('role', 'alert');
    errBox.hidden = true;
    form.appendChild(errBox);

    submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'aop-auth-submit';
    form.appendChild(submitBtn);

    var note = document.createElement('p');
    note.className = 'aop-auth-note';
    note.textContent = TEXT.note;

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      submit();
    });

    card.appendChild(closeBtn);
    card.appendChild(title);
    card.appendChild(tabs);
    card.appendChild(form);
    card.appendChild(note);
    gate.appendChild(card);
    document.body.appendChild(gate);

    gate.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { ev.stopPropagation(); close(); }
    });

    setMode('login');
  }

  function toLatinDigits(value) {
    return String(value || '')
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String('\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9'.indexOf(d)); })
      .replace(/[\u0660-\u0669]/g, function (d) { return String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(d)); });
  }

  /* همان قاعدهٔ سرور: ۰۹۱۲… / +۹۸… / 0098… → «+98912…» */
  function normalizePhone(value) {
    var digits = toLatinDigits(value).replace(/[^0-9]/g, '');
    if (digits.indexOf('0098') === 0) digits = digits.slice(4);
    else if (digits.length === 12 && digits.indexOf('98') === 0) digits = digits.slice(2);
    else if (digits.charAt(0) === '0') digits = digits.slice(1);
    return digits.length === 10 && digits.charAt(0) === '9' ? '+98' + digits : '';
  }

  /* شماره + رمز احراز هویت می‌کنند؛ نام ورودی روی حساب موجود ذخیره می‌شود. */
  function signIn(name, phone, password) {
    var api = window.AOPApi;
    if (typeof api.loginByPhone === 'function') {
      return api.loginByPhone({ display_name: name, phone_number: phone, password: password });
    }
    return api.register({ username: 'u' + phone.replace(/[^0-9]/g, ''), password: password, display_name: name, phone_number: phone });
  }

  function submit() {
    if (busy) return;
    build();
    var name = (userInput.value || '').trim();
    var phone = normalizePhone(passInput.value || '');
    var password = passwordInput.value || '';
    if (!name) { showErr('نام نمایشی را وارد کن.'); try { userInput.focus(); } catch (e) {} return; }
    if (!phone) { showErr('شمارهٔ موبایل رو کامل و درست وارد کن (مثل ۰۹۱۲۳۴۵۶۷۸۹).'); try { passInput.focus(); } catch (e) {} return; }
    if (password.length < 8) { showErr('رمز حساب باید حداقل ۸ نویسه باشد.'); try { passwordInput.focus(); } catch (e) {} return; }

    busy = true;
    submitBtn.disabled = true;
    submitBtn.textContent = TEXT.busy;
    showErr('');

    var api = window.AOPApi;
    if (!api || (typeof api.loginByPhone !== 'function' && typeof api.register !== 'function')) {
      busy = false; submitBtn.disabled = false;
      passwordInput.value = '';
      setMode();
      showErr('دروازهٔ حساب در دسترس نیست؛ صفحه را تازه کنید و دوباره تلاش کنید.');
      return;
    }
    signIn(name, phone, password).then(function (session) {
      busy = false;
      submitBtn.disabled = false;
      passwordInput.value = '';
      setMode();
      /* فقط ثبت‌نام تازه (created:true): مودال نصب PWA ۳۰ ثانیه پس از آن پیشنهاد
         می‌شود. هیچ نام یا شماره‌ای در رخداد نیست؛ فقط زمان. */
      if (session && session.created === true) {
        try { window.dispatchEvent(new Event('aop:auth-signed-in')); } catch (e) {}
      }
      if (session && session.user && window.AOPSync &&
          typeof window.AOPSync.hasPendingOnboardingPush === 'function' &&
          window.AOPSync.hasPendingOnboardingPush() &&
          typeof window.AOPSync.start === 'function') {
        try {
          var syncSt = typeof window.AOPSync.status === 'function' ? window.AOPSync.status() : null;
          if (!syncSt || !syncSt.active) {
            window.AOPSync.start(session.user).then(function () {
              if (typeof window.AOPSync.configure === 'function') {
                var curSt = typeof window.AOPSync.status === 'function' ? window.AOPSync.status() : null;
                window.AOPSync.configure({
                  backend: true,
                  aiProxy: !!(lastHealthAiProxy || (curSt && curSt.aiProxy))
                });
              }
            }, function () {});
          }
        } catch (e) {}
      }
      var done = retry;
      retry = null;
      close();
      if (typeof done === 'function') {
        window.setTimeout(function () { try { done(); } catch (e) { /* noop */ } }, 150);
      }
    }, function (err) {
      busy = false;
      submitBtn.disabled = false;
      /* A rejected credential must not remain in a DOM input, browser form
         history, or a subsequent retry.  The user can re-enter it deliberately. */
      passwordInput.value = '';
      setMode();
      showErr(extractErr(err));
    });
  }

  var lastHealthAiProxy = false;

  /* لایهٔ لازم برای «ورود به سایت فقط با حساب»: اگر سرور در دسترس است و نشست
     نداریم، کارت ورود را باز می‌کنیم و بعد از ورود callback را صدا می‌زنیم. */
  function requireSession(cb, onSkip, onRedirect) {
    var api = window.AOPApi;
    function skip() { if (typeof onSkip === 'function') onSkip(); }
    if (!api || typeof api.me !== 'function') { skip(); return; } /* میزبان استاتیک: فقط محلی */
    /* ۵ ثانیه + یک تلاش مجدد (داخل AOPApi.health): مسیر کند/پرافت‌وخیز فیلترشکن
       نباید کارت ورود را پنهان کند. */
    var health = typeof api.health === 'function' ? api.health(5000) : Promise.resolve({ status: 'ok' });
    health.then(function (h) {
      /* بک‌اند نیست / سلامت نامعلوم: چیزی برای ورود نیست و کاربر نباید قفل شود. */
      if (!h || h.status !== 'ok') { skip(); return; }
      lastHealthAiProxy = !!h.ai_proxy;
      /* پیش از بازکردن کارت ورود، دورهٔ آنبوردینگ را چک کن تا کاربر قدیمی یک بار
         مستقیم به آنبوردینگ هدایت شود و پشت کارت ورود گیر نکند. */
      if (h.onboarding_epoch && window.AOPSync &&
          typeof window.AOPSync.ensureOnboardingEpoch === 'function' &&
          window.AOPSync.ensureOnboardingEpoch(h.onboarding_epoch)) {
        if (typeof onRedirect === 'function') onRedirect();
        return;
      }
      return api.me().then(function (me) {
        if (me && me.user) { if (typeof cb === 'function') cb(me.user); return; }
        open(cb);
      }, function (err) {
        /* 401 = نشست نیست → کارت ورود. خطای شبکه/5xx = «نمی‌دانیم»؛ قفل کردن
           کاربر پشت کارتی که نمی‌تواند کار کند بدتر از باز گذاشتن است. */
        if (err && (err.status === 401 || err.status === 403)) open(cb);
        else skip();
      });
    }, function () { skip(); });
  }

  /* «ورود به سایت فقط با حساب»: تا نشست برقرار نشود، پوستهٔ اصلی دیده نمی‌شود.
     محتوای پوسته نمایشی inert می‌شود (نه پنهان) تا بعد از ورود هیچ‌چیز دوباره
     mount نشود و رفتار برنامه دست‌نخورده بماند. اگر بک‌اند در دسترس نباشد
     (میزبان استاتیک/آفلاین) رفتار قبلی حفظ می‌شود و چیزی مسدود نمی‌شود. */
  function gateMainShell() {
    var api = window.AOPApi;
    var main = document.getElementById('aop-main');
    if (!api || !main || typeof api.health !== 'function') return;
    var opened = false;
    /* Skeleton Loading: while the session check is in flight the shell may already
       be painted, and gating it left an empty page. The skeleton of the page is
       shown over it instead — same blocks, same shape — and is removed the
       moment the check answers (either way). It is presentation only and it
       never consumes input: the shield below still blocks the shell. */
    var skel = null;
    function showSkeleton() {
      if (skel || opened) return;
      var S = window.AOP && window.AOP.Skeleton;
      if (!S || typeof S.template !== 'function') return;
      var page = document.createElement('div');
      page.className = 'aop-auth-skeleton';
      page.setAttribute('aria-hidden', 'true');
      page.appendChild(S.template('page'));
      document.body.appendChild(page);
      skel = page;
      /* only if the check is slow enough to be seen (no flash on a fast LAN) */
      var t = window.setTimeout(function () { if (skel === page) page.classList.add('is-visible'); }, 120);
      /* The wait must never outlive its usefulness: a slow health check would
         otherwise keep a skeleton over content the user can already read. */
      var cap = window.setTimeout(hideSkeleton, 1500);
      page.dataset.timer = String(t);
      page.dataset.cap = String(cap);
    }
    function hideSkeleton() {
      if (!skel) return;
      try { window.clearTimeout(Number(skel.dataset.timer || 0)); } catch (e) {}
      try { window.clearTimeout(Number(skel.dataset.cap || 0)); } catch (e) {}
      if (skel.parentNode) skel.parentNode.removeChild(skel);
      skel = null;
    }
    function shield() {
      if (opened) return;
      opened = true;
      main.inert = true;
      main.setAttribute('aria-hidden', 'true');
      hideSkeleton();
    }
    function release() {
      opened = false;
      main.inert = false;
      main.removeAttribute('aria-hidden');
      hideSkeleton();
    }
    var visitor = false;
    try { visitor = sessionStorage.getItem('aop.visitor.v1') === '1'; } catch (e) { visitor = false; }
    if (!visitor) {
      /* پوسته فقط وقتی inert می‌شود که مطمئن باشیم کارت ورود واقعاً بالای آن
         می‌آید (سرور در دسترس است). روی میزبان استاتیک/آفلاین هیچ‌چیز مسدود
         نمی‌شود — وگرنه کاربرِ بدون بک‌اند یک پوستهٔ مرده می‌دید. */
      gateShield = shield;
      showSkeleton();
      requireSession(
        function () { release(); },
        function () { gateShield = null; release(); },
        function () {
          main.inert = true;
          main.setAttribute('aria-hidden', 'true');
        }
      );
    }
    /* بازدیدکنندهٔ آگاه («ادامهٔ مهمان») از دفعهٔ بعد در همین تب پوسته را می‌بیند. */
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' || !opened || !isOpen()) return;
      try { sessionStorage.setItem('aop.visitor.v1', '1'); } catch (e) {}
      close();
      release();
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', gateMainShell, { once: true });
    else gateMainShell();
  }

  function open(retryFn) {
    if (typeof gateShield === 'function') { try { gateShield(); } catch (e) {} }
    build();
    retry = typeof retryFn === 'function' ? retryFn : null;
    showErr('');
    gate.hidden = false;
    window.setTimeout(function () { try { userInput.focus({ preventScroll: true }); } catch (e) { userInput.focus(); } }, 40);
  }

  function close() {
    if (!gate) return;
    gate.hidden = true;
    retry = null;
    busy = false;
    /* رمز هرگز در DOM نمی‌ماند. */
    if (passInput) passInput.value = '';
    if (passwordInput) passwordInput.value = '';
    if (submitBtn) { submitBtn.disabled = false; setMode(mode); }
  }

  function isOpen() { return !!gate && !gate.hidden; }

  window.AOPAuthUI = { open: open, close: close, isOpen: isOpen, requireSession: requireSession };
})();
