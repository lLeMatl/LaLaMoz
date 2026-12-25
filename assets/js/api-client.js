/* AOP API Client — لایهٔ مرکزی ارتباط با بک‌اند (Vanilla JS، بدون وابستگی)
 * نشست: کوکی HttpOnly + هدر X-CSRFToken. همهٔ درخواست‌ها同源 (same-origin).
 * رویدادها: auth:expired, net:online, net:offline, server:error
 * تست: scripts/test_api_client.mjs
 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  var BASE = '/api/v1/';
  var csrfToken = null;
  var inflightGET = Object.create(null);
  var listeners = Object.create(null);
  var online = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;

  function emit(name, detail) {
    var arr = listeners[name] || [];
    for (var i = 0; i < arr.length; i++) { try { arr[i](detail); } catch (_) { /* شنونده نباید کلاینت را بشکند */ } }
  }
  function on(name, fn) {
    (listeners[name] = listeners[name] || []).push(fn);
    return function () {
      var arr = listeners[name] || [];
      var idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    };
  }

  function ApiError(message, status, code, data) {
    this.name = 'ApiError';
    this.message = message;
    this.status = status || 0;
    this.code = code || 'error';
    this.data = data || null;
    this.network = false;
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  function cookie(name) {
    try {
      var m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
      return m ? decodeURIComponent(m[1]) : null;
    } catch (_) { return null; }
  }

  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function rawRequest(path, opts) {
    var method = (opts.method || 'GET').toUpperCase();
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, opts.timeout || 15000) : null;
    var headers = { Accept: 'application/json' };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.csrf) headers['X-CSRFToken'] = opts.csrf;
    if (opts.headers) { for (var k in opts.headers) headers[k] = opts.headers[k]; }
    var res;
    try {
      res = await fetch(BASE + path, {
        method: method,
        credentials: 'same-origin',
        headers: headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: controller ? controller.signal : undefined,
        keepalive: !!opts.keepalive
      });
    } catch (e) {
      if (timer) clearTimeout(timer);
      var err = new ApiError(
        online ? 'اتصال به سرور برقرار نشد.' : 'آفلاینی؛ تغییرات بعداً همگام می‌شن.',
        0, 'network'
      );
      err.network = true;
      emit('net:error', { path: path });
      throw err;
    }
    if (timer) clearTimeout(timer);
    if (res.status === 204) return null;
    var text = await res.text();
    var data = null;
    var parsed = false;
    try { data = text ? JSON.parse(text) : null; parsed = true; } catch (_) { /* پاسخ غیر JSON */ }
    if (!res.ok) {
      var detail = data && data.detail ? String(data.detail) : 'خطای سرور (' + res.status + ')';
      var apiErr = new ApiError(detail, res.status, data && data.code, data);
      if (res.status >= 500) emit('server:error', { status: res.status, path: path });
      throw apiErr;
    }
    if (text && !parsed) {
      // 2xx با بدنهٔ غیر JSON (صفحهٔ HTML خطا/پورتال اسیرشده) — سکوت نکن؛
      // بازگشت null باعث می‌شد caller وضعیت خالی/«ذخیره‌شد» جعلی ببیند. (یافتهٔ qa)
      var bad = new ApiError('پاسخ نامعتبر سرور (' + res.status + ')', res.status, 'bad_json');
      emit('server:error', { status: res.status, path: path });
      throw bad;
    }
    return data;
  }

  async function ensureCsrf(force) {
    if (csrfToken && !force) return csrfToken;
    var res = await rawRequest('auth/csrf/', { method: 'GET', timeout: 8000 });
    csrfToken = res && res.csrf ? res.csrf : cookie('csrftoken');
    return csrfToken;
  }

  async function request(path, opts) {
    opts = opts || {};
    var method = (opts.method || 'GET').toUpperCase();
    var unsafe = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
    var dedupe = method === 'GET' && !opts.noDedupe;
    if (dedupe && inflightGET[path]) return inflightGET[path];

    var promise = (async function () {
      if (unsafe) await ensureCsrf();
      var attempt = 0;
      var maxRetries = opts.retries != null ? opts.retries : (method === 'GET' ? 2 : 0);
      var csrfRetried = false;
      for (;;) {
        try {
          return await rawRequest(path, {
            method: method,
            body: opts.body,
            headers: opts.headers,
            timeout: opts.timeout,
            keepalive: opts.keepalive,
            csrf: unsafe ? csrfToken : null
          });
        } catch (err) {
          if (err.status === 403 && unsafe && !csrfRetried &&
              (err.code === 'csrf_failed' || /CSRF/i.test(err.message || ''))) {
            await ensureCsrf(true);
            csrfRetried = true;
            continue;
          }
          if (err.status === 401 && !opts.skipAuthEvents) {
            emit('auth:expired', { path: path });
            throw err;
          }
          var retryable = err.network && method === 'GET' && attempt < maxRetries && online;
          if (!retryable) throw err;
          await delay(400 * Math.pow(2, attempt));
          attempt++;
        }
      }
    })();

    if (dedupe) {
      inflightGET[path] = promise;
      promise.then(function () { delete inflightGET[path]; },
                   function () { delete inflightGET[path]; });
    }
    return promise;
  }

  var api = {
    BASE: BASE,
    request: request,
    ensureCsrf: ensureCsrf,
    getCsrf: function () { return csrfToken; },
    setCsrf: function (t) { csrfToken = t || null; },
    on: on,
    emit: emit,
    isOnline: function () { return online; },
    ApiError: ApiError,
    /* بررسی سلامت باید بخشنده باشد: یک بستهٔ گم‌شده در مسیر فیلترشکن نباید
     * کل نشست را «بک‌اند در دسترس نیست» علامت بزند و AI/همگام‌سازی را تا
     * رفرش بعدی خاموش کند. یک تلاش مجدد + مهلت ۵ ثانیه، بدترین حالت را
     * حدود ۱۰ ثانیه نگه می‌دارد (قبلاً ۴ ثانیه و بدون تلاش مجدد بود). */
    health: function (timeout) {
      return request('health/', { timeout: timeout || 5000, retries: 1, skipAuthEvents: true, noDedupe: true });
    },
    register: function (payload) {
      return request('auth/register/', { method: 'POST', body: payload, skipAuthEvents: true })
        .then(function (res) { csrfToken = null; return res; }); /* چرخش توکن پس از login */
    },
    login: function (payload) {
      return request('auth/login/', { method: 'POST', body: payload, skipAuthEvents: true })
        .then(function (res) { csrfToken = null; return res; });
    },
    /* ورود/ساخت حساب با نام + شماره + رمز (بدون کد یک‌بارمصرف). */
    loginByPhone: function (payload) {
      return request('auth/login-phone/', { method: 'POST', body: payload, skipAuthEvents: true })
        .then(function (res) { csrfToken = null; return res; });
    },
    logout: function () { return request('auth/logout/', { method: 'POST' }); },
    me: function () { return request('auth/me/', { skipAuthEvents: true }); },
    updateMe: function (payload) { return request('auth/me/', { method: 'PATCH', body: payload }); },
    changePassword: function (payload) {
      return request('auth/password/change/', { method: 'POST', body: payload });
    },
    requestReset: function (email) {
      return request('auth/password/reset/', { method: 'POST', body: { email: email }, skipAuthEvents: true });
    },
    confirmReset: function (payload) {
      return request('auth/password/reset/confirm/', { method: 'POST', body: payload, skipAuthEvents: true });
    },
    getState: function () { return request('state/', { timeout: 20000 }); },
    putState: function (baseRevision, data, opts) {
      return request('state/save/', {
        method: 'PUT',
        body: { base_revision: baseRevision, data: data },
        timeout: 25000,
        retries: 0,
        keepalive: !!(opts && opts.keepalive)
      });
    },
    getRevision: function () { return request('state/revision/', { timeout: 8000 }); }
  };

  root.AOPApi = api;
  if (root.addEventListener) {
    root.addEventListener('online', function () { online = true; emit('net:online'); });
    root.addEventListener('offline', function () { online = false; emit('net:offline'); });
  }
})();
