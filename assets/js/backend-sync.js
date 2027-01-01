/* AOP Backend Sync — پل بین ذخیره‌سازی محلی اپ و بک‌اند.
 * منطق تجاری app.js دست‌نخورده می‌ماند:
 *  - نوشتن localStorage["aop.state.v1"] رهگیری و با دی‌بانس به سرور push می‌شود.
 *  - hydration از مسیر رسمی خود اپ (رویداد storage) انجام می‌شود.
 *  - تداخل revision با merge در سطح کلیدهای بالایی حل می‌شود.
 *  - fetch هوش مصنوعی در حالت بک‌اند به پروکسی同源 هدایت می‌شود (کلید جاسازی‌شده حذف).
 * تست: scripts/test_backend_sync.mjs
 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  var KEY = 'aop.state.v1';
  var EPOCH_DONE_KEY = 'aop.onboarding.epoch.v1';
  var EPOCH_RESET_KEY = 'aop.onboarding.resetEpoch.v1';
  var EPOCH_PENDING_PUSH_KEY = 'aop.onboarding.pendingPush.v1';
  var EPOCH_VERIFIED_SESSION_KEY = 'aop.onboarding.epochVerified.v1';
  var EPOCH_REDIRECT_SESSION_KEY = 'aop.onboarding.redirecting.v1';
  var EPOCH_PENDING_LOCAL = 'pending-local';
  var DRAFT_LOCAL_KEY = 'aop_onboarding_v1';
  var STALE_LOCAL_KEYS = [
    KEY,
    'aop.profile',
    'aop_arman_session',
    'aop.appearance.onboarded.v1',
    'aop.onboarding.appearanceDone.v1',
    EPOCH_PENDING_PUSH_KEY,
    EPOCH_DONE_KEY
  ];
  var STALE_SESSION_KEYS = [
    'aop.visitor.v1',
    'aop.gate.guard.v1',
    'aop.gate.enter.v1',
    'aop.onboarding.video-arrival.v1',
    'aop.account.mode.v1',
    EPOCH_VERIFIED_SESSION_KEY
  ];
  var AI_ORIGIN = 'https://crowllm.com/v1';
  var PUSH_DEBOUNCE = 1500;
  var INTERVAL = 20000;
  var KEEPALIVE_LIMIT = 55000;

  var st = {
    backend: false, aiProxy: false, probed: false,
    active: false, hydrated: false, importPending: false,
    baseRevision: 0, lastHashes: null, lastUser: null,
    dirty: false, pushing: false, pushTimer: null, interval: null,
    lastSaved: null, lastError: null
  };
  var origSetItem = null, origRemoveItem = null, aiInstalled = false, epochRedirecting = false;
  var listeners = Object.create(null);

  function emit(name, detail) {
    var arr = listeners[name] || [];
    for (var i = 0; i < arr.length; i++) { try { arr[i](detail); } catch (_) {} }
  }
  function on(name, fn) {
    (listeners[name] = listeners[name] || []).push(fn);
    return function () {
      var arr = listeners[name] || [];
      var idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    };
  }

  /* ── هش پایدار (ترتیب کلیدها مهم نیست؛ JSONB پستگرس ترتیب را عوض می‌کند) ── */
  function stable(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    var keys = Object.keys(value).sort();
    var parts = [];
    for (var i = 0; i < keys.length; i++) parts.push(JSON.stringify(keys[i]) + ':' + stable(value[keys[i]]));
    return '{' + parts.join(',') + '}';
  }
  function hash(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16);
  }
  function hashesOf(data) {
    var out = {};
    var keys = Object.keys(data || {});
    for (var i = 0; i < keys.length; i++) out[keys[i]] = hash(stable(data[keys[i]]));
    return out;
  }
  function sameHashes(a, b) {
    if (!a || !b) return false;
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) if (a[ka[i]] !== b[ka[i]]) return false;
    return true;
  }

  function storage() { return root.localStorage; }
  function readLocal() {
    try { var raw = storage().getItem(KEY); return raw ? JSON.parse(raw) : null; }
    catch (_) { return null; }
  }
  function writeLocalRaw(raw) { origSetItem.call(storage(), KEY, raw); }
  function notifyApp(oldRaw, newRaw) {
    try {
      root.dispatchEvent(new StorageEvent('storage', {
        key: KEY, oldValue: oldRaw, newValue: newRaw,
        storageArea: storage(), url: root.location ? root.location.href : ''
      }));
    } catch (_) {}
  }

  function hydrate(data, revision) {
    var obj = data == null ? {} : data;
    var raw = JSON.stringify(obj);
    var old = null;
    try { old = storage().getItem(KEY); } catch (_) {}
    writeLocalRaw(raw);
    st.baseRevision = revision || 0;
    st.lastHashes = hashesOf(obj);
    st.dirty = false;
    st.hydrated = true;
    if (old !== raw) notifyApp(old, raw);
    emit('hydrated', { revision: st.baseRevision });
  }

  /* ── رهگیری نوشتن اپ (بدون تغییر app.js) ── */
  function schedulePush() {
    if (!st.active || !st.hydrated) return;
    if (st.pushTimer) clearTimeout(st.pushTimer);
    st.pushTimer = setTimeout(function () {
      st.pushTimer = null;
      push();
    }, PUSH_DEBOUNCE);
  }
  function markDirty() {
    if (!st.active || !st.hydrated) return;
    st.dirty = true;
    schedulePush();
  }
  function installInterceptor() {
    if (origSetItem) return;
    var ls = storage();
    if (typeof root.Storage !== 'undefined' && root.Storage.prototype) {
      origSetItem = root.Storage.prototype.setItem;
      origRemoveItem = root.Storage.prototype.removeItem;
      root.Storage.prototype.setItem = function (k, v) {
        if (epochRedirecting && this === ls && k === KEY) return;
        origSetItem.apply(this, arguments);
        if (this === ls && k === KEY) markDirty();
      };
      root.Storage.prototype.removeItem = function (k) {
        origRemoveItem.apply(this, arguments);
        if (this === ls && k === KEY) markDirty();
      };
    } else {
      origSetItem = ls.setItem.bind(ls);
      origRemoveItem = ls.removeItem.bind(ls);
      ls.setItem = function (k, v) {
        if (epochRedirecting && k === KEY) return;
        origSetItem(k, v);
        if (k === KEY) markDirty();
      };
      ls.removeItem = function (k) { origRemoveItem(k); if (k === KEY) markDirty(); };
    }
  }

  function hasMeaningfulData(data) {
    if (!data || typeof data !== 'object') return false;
    return !!((data.profile && data.profile.name) ||
      (data.settings && data.settings.onboarded) ||
      (Array.isArray(data.quests) && data.quests.length) ||
      (Array.isArray(data.goals) && data.goals.length) ||
      (Array.isArray(data.chat) && data.chat.length) ||
      (data.health && Object.keys(data.health).length));
  }

  function isOnboarded(data) {
    return !!(data && ((data.settings && data.settings.onboarded) ||
      (data.profile && data.profile.name)));
  }

  /* ── merge در تداخل: تغییرات محلی روی سند سرور ── */
  function merge(serverData, localData, lastHashes) {
    var merged = {};
    var k;
    for (k in serverData) merged[k] = serverData[k];
    for (k in localData) {
      if (!lastHashes || !lastHashes[k] || lastHashes[k] !== hash(stable(localData[k]))) {
        merged[k] = localData[k];
      }
    }
    if (lastHashes) {
      for (k in lastHashes) {
        if (!(k in localData) && (k in merged)) delete merged[k];
      }
    }
    return merged;
  }

  async function push(opts) {
    if (!st.active || !st.hydrated || st.pushing) return;
    var data = readLocal();
    if (data == null) data = {};
    var current = hashesOf(data);
    if (sameHashes(current, st.lastHashes)) {
      st.dirty = false;
      if (hasPendingOnboardingPush()) clearPendingOnboardingPush();
      return;
    }
    if (!root.AOPApi || !root.AOPApi.isOnline()) { emit('offline'); return; }
    st.pushing = true;
    emit('saving');
    try {
      var res = await root.AOPApi.putState(st.baseRevision, data, opts);
      st.baseRevision = res.revision;
      st.lastHashes = current;
      st.dirty = !sameHashes(hashesOf(readLocal() || {}), current);
      st.lastSaved = res.updated_at || new Date().toISOString();
      st.lastError = null;
      if (!st.dirty && hasPendingOnboardingPush()) clearPendingOnboardingPush();
      emit('saved', { revision: res.revision, at: st.lastSaved });
      if (st.dirty) schedulePush();
    } catch (err) {
      if (err.status === 409 && err.data && err.data.data) {
        var latestLocal = readLocal() || data;
        var merged = merge(err.data.data, latestLocal, st.lastHashes);
        var raw = JSON.stringify(merged);
        var old = null;
        try { old = storage().getItem(KEY); } catch (_) {}
        writeLocalRaw(raw);
        if (old !== raw) notifyApp(old, raw);
        st.baseRevision = err.data.revision;
        try {
          var res2 = await root.AOPApi.putState(st.baseRevision, merged, opts);
          st.baseRevision = res2.revision;
          st.lastHashes = hashesOf(merged);
          st.dirty = !sameHashes(hashesOf(readLocal() || {}), st.lastHashes);
          st.lastSaved = res2.updated_at || new Date().toISOString();
          st.lastError = null;
          if (!st.dirty && hasPendingOnboardingPush()) clearPendingOnboardingPush();
          emit('saved', { revision: res2.revision, at: st.lastSaved, merged: true });
          if (st.dirty) schedulePush();
        } catch (e2) {
          st.lastError = e2;
          emit('error', e2);
        }
      } else if (err.status === 401) {
        st.active = false;
        emit('auth-expired');
      } else if (err.status === 400 || err.status === 413) {
        st.lastError = err;
        /* اگر payload در حال ارسال با ویرایش تازه‌ای جایگزین شده، آن ویرایش را
           به‌خاطر خطای payload قبلی بی‌صدا «ذخیره‌شده» علامت نزن. */
        st.dirty = !sameHashes(hashesOf(readLocal() || {}), current);
        if (st.dirty) schedulePush();
        emit('error', err);
      } else {
        st.lastError = err;
        emit('error', err); /* dirty می‌ماند برای تلاش بعدی */
      }
    } finally {
      st.pushing = false;
    }
  }

  async function keepCompletedLocalOnboarding(local, serverData, revision) {
    var baseline = serverData && typeof serverData === 'object' ? serverData : {};
    /* The server has no completed onboarding yet. Treat the locally completed
       setup as the source of truth, while retaining any server-only top-level
       fields. This avoids turning a successful setup back into a first visit
       during startup hydration. */
    var data = merge(baseline, local || {}, null);
    var raw = JSON.stringify(data);
    var old = null;
    try { old = storage().getItem(KEY); } catch (_) {}
    writeLocalRaw(raw);
    st.baseRevision = revision || 0;
    st.lastHashes = hashesOf(baseline);
    st.hydrated = true;
    st.dirty = true;
    if (old !== raw) notifyApp(old, raw);
    await push();
    if (!st.dirty && !st.lastError && st.active && hasPendingOnboardingPush()) {
      clearPendingOnboardingPush();
    }
    emit('hydrated', { revision: st.baseRevision, onboardingPreserved: true });
  }

  async function pull() {
    var res = await root.AOPApi.getState();
    var local = readLocal();
    if (res.data == null) {
      if (isOnboarded(local)) {
        await keepCompletedLocalOnboarding(local, {}, res.revision);
        return;
      }
      if (hasMeaningfulData(local)) {
        st.importPending = true;
        st.hydrated = true;
        emit('import-choice', { local: local });
        return;
      }
      if (hasPendingOnboardingPush()) clearPendingOnboardingPush();
      hydrate({}, 0);
      return;
    }
    if (isOnboarded(local) && (!isOnboarded(res.data) || hasPendingOnboardingPush())) {
      await keepCompletedLocalOnboarding(local, res.data, res.revision);
      return;
    }
    if (hasPendingOnboardingPush()) clearPendingOnboardingPush();
    hydrate(res.data, res.revision);
  }

  async function checkRevision() {
    if (!st.active || !st.hydrated || st.pushing || st.importPending) return;
    if (st.dirty) { await push(); return; }
    try {
      var res = await root.AOPApi.getRevision();
      if (res.revision > st.baseRevision) await pull();
    } catch (_) {}
  }

  function startTimers() {
    stopTimers();
    st.interval = setInterval(function () {
      if (st.dirty) push(); else checkRevision();
    }, INTERVAL);
    if (root.addEventListener) {
      root.addEventListener('visibilitychange', onVisibility);
      root.addEventListener('pagehide', onPageHide);
      root.addEventListener('online', onOnline);
    }
  }
  function stopTimers() {
    if (st.interval) clearInterval(st.interval);
    st.interval = null;
    if (st.pushTimer) clearTimeout(st.pushTimer);
    st.pushTimer = null;
    if (root.removeEventListener) {
      root.removeEventListener('visibilitychange', onVisibility);
      root.removeEventListener('pagehide', onPageHide);
      root.removeEventListener('online', onOnline);
    }
  }
  function onVisibility() {
    if (!st.active) return;
    if (root.document && root.document.visibilityState === 'hidden') push();
    else checkRevision();
  }
  function onPageHide() {
    if (!st.active || !st.dirty) return;
    try {
      var raw = storage().getItem(KEY) || '{}';
      if (raw.length <= KEEPALIVE_LIMIT) push({ keepalive: true });
    } catch (_) {}
  }
  function onOnline() { if (st.active) { push(); checkRevision(); } }

  async function start(user) {
    if (epochRedirecting) return;
    installInterceptor();
    st.active = true;
    st.lastUser = user ? user.username : null;
    st.hydrated = false;
    st.importPending = false;
    emit('started');
    try {
      await pull();
    } catch (err) {
      if (err.status === 401) { st.active = false; emit('auth-expired'); return; }
      /* بوت آفلاین با کش محلی؛ بعداً همگام می‌شود */
      st.hydrated = true;
      st.baseRevision = 0;
      if (hasPendingOnboardingPush()) {
        st.lastHashes = null;
        st.dirty = true;
      } else {
        st.lastHashes = hashesOf(readLocal() || {});
      }
      st.lastError = err;
      emit('error', err);
    }
    if (!epochRedirecting && st.active) startTimers();
  }

  async function importLocal() {
    st.importPending = false;
    st.hydrated = true;
    st.baseRevision = 0;
    st.lastHashes = {};
    st.dirty = true;
    await push();
    emit('hydrated', { revision: st.baseRevision });
  }
  async function startFresh() {
    st.importPending = false;
    hydrate({}, 0);
    st.lastHashes = null; /*forces the initial empty-doc push*/
    st.dirty = true;
    await push();
  }

  function stop(opts) {
    st.active = false;
    st.hydrated = false;
    stopTimers();
    if (opts && opts.clearLocal) {
      try {
        var old = storage().getItem(KEY);
        origRemoveItem.call(storage(), KEY);
        notifyApp(old, null);
      } catch (_) {}
    }
    emit('stopped');
  }

  /* ── پروکسی هوش مصنوعی: هدایت fetchهای ارائه‌دهندهٔ خارجی به مسیر هم‌مبدأ ── */
  function installAiProxy() {
    if (aiInstalled || !root.fetch) return;
    aiInstalled = true;
    var origFetch = root.fetch.bind(root);
    root.fetch = async function (input, init) {
      try {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        var isAiOrigin = url.indexOf(AI_ORIGIN) === 0;
        var isAiSelf = url.indexOf('/api/v1/ai/') === 0;
        if ((isAiOrigin || isAiSelf) && root.AOPApi) {
          /* همهٔ درخواست‌های مدل فقط از مسیر هم‌مبدأ و HTTPS عبور می‌کنند. */
          if (isAiOrigin && !st.aiProxy) {
            return Promise.reject(new TypeError('AI proxy unavailable; refusing direct external request'));
          }
          /* کلید شخصی اختیاری فقط در هدر HTTPS به سرور خودمان فرستاده می‌شود؛
             در غیر این صورت سرور کلید محرمانهٔ خودش را انتخاب می‌کند. */
          var target = isAiSelf ? url : '/api/v1/ai' + url.slice(AI_ORIGIN.length);
          var opts = {};
          var src = init || {};
          for (var key in src) opts[key] = src[key];
          var headers = new Headers(src.headers || {});
          var ownKey = root.AOPAiKey ? root.AOPAiKey.get() : '';
          if (ownKey) headers.set('Authorization', 'Bearer ' + ownKey);
          else headers.delete('Authorization'); /* کلید جاسازی‌شدهٔ باندل وجود ندارد */
          var method = (opts.method || 'GET').toUpperCase();
          if (method !== 'GET' && method !== 'HEAD') {
            var token = headers.get('X-CSRFToken') || root.AOPApi.getCsrf();
            if (!token) { try { await root.AOPApi.ensureCsrf(); token = root.AOPApi.getCsrf(); } catch (_) {} }
            if (!token) {
              /* P0 (بررسی api-contract): بدون توکن، ارسال = 403 قطعی. درخواست را
                 اصلاً نفرست؛ خطاِ صادقانهٔ شبکه بده (پیام با نگاشت NET در app.js هم‌خوان). */
              return Promise.reject(new DOMException('Failed to fetch', 'TypeError'));
            }
            headers.set('X-CSRFToken', token);
          }
          opts.headers = headers;
          opts.credentials = 'same-origin';
          var res = await origFetch(target, opts);
          /* توکن CSRF چرخیده/منقضی شده؟ (403 با code=csrf_failed) → یک بار
             توکن تازه بگیر و همان درخواست را دوباره بفرست؛ وگرنه پاسخ 403
             به‌شکلِ گمراه‌کنندهٔ «کلید API نامعتبر» به کاربر می‌رسید. */
          if (res && res.status === 403 && method !== 'GET' &&
              typeof res.clone === 'function' && root.AOPApi) {
            try {
              var data403 = await res.clone().json();
              if (data403 && data403.code === 'csrf_failed') {
                var fresh = await root.AOPApi.ensureCsrf(true);
                if (fresh) {
                  headers.set('X-CSRFToken', fresh);
                  opts.headers = headers;
                  return await origFetch(target, opts);
                }
              }
            } catch (_) { /* پاسخ غیر-JSON → همان پاسخ اصلی برگردد */ }
          }
          return res;
        }
      } catch (_) { /* در صورت خطا، رفتار اصلی حفظ می‌شود */ }
      return origFetch(input, init);
    };
  }

  function configure(opts) {
    st.backend = !!opts.backend;
    st.aiProxy = !!opts.aiProxy;
    st.probed = true;
    if (root.AOPApi) installAiProxy();
    emit('configured', status());
  }

  function status() {
    return {
      backend: st.backend, active: st.active, hydrated: st.hydrated,
      dirty: st.dirty, pushing: st.pushing, importPending: st.importPending,
      revision: st.baseRevision, lastSaved: st.lastSaved,
      lastError: st.lastError ? (st.lastError.message || String(st.lastError)) : null,
      online: root.AOPApi ? root.AOPApi.isOnline() : true,
      aiProxy: st.aiProxy, probed: st.probed, user: st.lastUser
    };
  }

  /* ── دورهٔ آنبوردینگ (یک‌بار شروع دوباره پس از ریست دیتابیس یا تغییر epoch) ── */
  function lsGet(k) {
    try { var ls = storage(); return ls ? ls.getItem(k) : null; } catch (_) { return null; }
  }
  function lsSetRaw(k, v) {
    try {
      var ls = storage();
      if (!ls) return false;
      var str = String(v);
      if (origSetItem) origSetItem.call(ls, k, str);
      else ls.setItem(k, str);
      return ls.getItem(k) === str;
    } catch (_) { return false; }
  }
  function lsRemoveRaw(k) {
    try {
      var ls = storage();
      if (!ls) return false;
      if (origRemoveItem) origRemoveItem.call(ls, k);
      else ls.removeItem(k);
      return ls.getItem(k) === null;
    } catch (_) { return false; }
  }
  function normalizeEpoch(value) {
    if (typeof value !== 'string') return '';
    var v = value.trim();
    if (!v || v === EPOCH_PENDING_LOCAL || v.length > 160) return '';
    return v;
  }
  function skipEntryRequested() {
    try {
      var search = root.location && typeof root.location.search === 'string' ? root.location.search : '';
      return search.indexOf('skip-entry') >= 0 || /(?:[?&]|^)skip_entry(?:=1?)?(?:&|$)/.test(search);
    } catch (_) { return false; }
  }
  function hasPendingOnboardingPush() {
    return lsGet(EPOCH_PENDING_PUSH_KEY) === '1';
  }
  function clearPendingOnboardingPush() {
    lsRemoveRaw(EPOCH_PENDING_PUSH_KEY);
  }
  function ssSetSafe(k, v) {
    try { if (root.sessionStorage) root.sessionStorage.setItem(k, String(v)); } catch (_) {}
  }
  function ssRemoveSafe(k) {
    try { if (root.sessionStorage) root.sessionStorage.removeItem(k); } catch (_) {}
  }
  function rememberOnboardingEpoch(epoch) {
    var clean = normalizeEpoch(epoch);
    if (!clean) return;
    /* در مسیر ?fresh=1 اگر کاربر دادهٔ قبلی دارد و انصراف داد، resetEpoch را دست نزن. */
    if (!lsGet(KEY)) lsSetRaw(EPOCH_RESET_KEY, clean);
  }
  function markOnboardingComplete(epoch, opts) {
    var clean = normalizeEpoch(epoch) || normalizeEpoch(lsGet(EPOCH_RESET_KEY));
    var isOffline = !!(opts && opts.offline);
    if (clean) {
      lsSetRaw(EPOCH_DONE_KEY, clean);
      lsSetRaw(EPOCH_RESET_KEY, clean);
      lsSetRaw(EPOCH_PENDING_PUSH_KEY, '1');
      lsRemoveRaw('aop_arman_session');
      ssSetSafe(EPOCH_VERIFIED_SESSION_KEY, clean);
      ssRemoveSafe(EPOCH_REDIRECT_SESSION_KEY);
      return clean;
    }
    if (isOffline) {
      lsSetRaw(EPOCH_DONE_KEY, EPOCH_PENDING_LOCAL);
      lsSetRaw(EPOCH_PENDING_PUSH_KEY, '1');
      lsRemoveRaw('aop_arman_session');
      ssRemoveSafe(EPOCH_REDIRECT_SESSION_KEY);
      return EPOCH_PENDING_LOCAL;
    }
    return '';
  }
  function clearStaleSessionKeys() {
    try {
      var ss = root.sessionStorage;
      if (!ss) return;
      for (var i = 0; i < STALE_SESSION_KEYS.length; i++) ss.removeItem(STALE_SESSION_KEYS[i]);
      var toDrop = [];
      for (var j = 0; j < ss.length; j++) {
        var sk = typeof ss.key === 'function' ? ss.key(j) : null;
        if (sk && sk.indexOf('aop.commit.') === 0) toDrop.push(sk);
      }
      for (var k = 0; k < toDrop.length; k++) ss.removeItem(toDrop[k]);
    } catch (_) {}
  }
  function ensureOnboardingEpoch(epoch) {
    if (epochRedirecting) return true;
    var clean = normalizeEpoch(epoch);
    if (!clean || skipEntryRequested()) return false;
    var ls = null;
    try { ls = storage(); } catch (_) { ls = null; }
    if (!ls || typeof ls.getItem !== 'function') return false;

    var done = lsGet(EPOCH_DONE_KEY);
    if (done === clean) {
      ssSetSafe(EPOCH_VERIFIED_SESSION_KEY, clean);
      return false;
    }
    if (done === EPOCH_PENDING_LOCAL) {
      lsSetRaw(EPOCH_DONE_KEY, clean);
      lsSetRaw(EPOCH_RESET_KEY, clean);
      ssSetSafe(EPOCH_VERIFIED_SESSION_KEY, clean);
      return false;
    }
    if (!root.location || typeof root.location.replace !== 'function') return false;

    var reset = lsGet(EPOCH_RESET_KEY);
    if (st.active) stop({ clearLocal: false });
    try { installInterceptor(); } catch (_) {}
    /* از همین لحظه نوشتن‌های ناخواستهٔ app.js روی aop.state.v1 هنگام خروج
       صفحه مسدود می‌شود تا entry-restore.js دوباره کاربر را برنگرداند. */
    epochRedirecting = true;
    /* پیش‌نویس آنبوردینگ فقط یک بار در هر epoch پاک می‌شود تا تب دوم پاسخ‌های
       تازهٔ کاربر در حال تکمیل آنبوردینگ را از بین نبرد. */
    if (reset !== clean) lsRemoveRaw(DRAFT_LOCAL_KEY);
    var cleared = true;
    for (var i = 0; i < STALE_LOCAL_KEYS.length; i++) {
      if (!lsRemoveRaw(STALE_LOCAL_KEYS[i])) cleared = false;
    }
    clearStaleSessionKeys();
    var stamped = lsSetRaw(EPOCH_RESET_KEY, clean);
    /* بدون پاک‌شدن واقعی state محلی ریدایرکت نکن تا حلقهٔ بی‌نهایت ساخته نشود. */
    if (!cleared || !stamped || lsGet(KEY) !== null) {
      epochRedirecting = false;
      return false;
    }

    try {
      var rawHash = typeof root.location.hash === 'string' ? root.location.hash : '';
      /* فقط مسیرهای داشبورد (#/...) حفظ شوند تا هش‌هایی مثل #step=done آنبوردینگ را دور نزنند. */
      var hash = /^#\/[A-Za-z0-9_/-]+$/.test(rawHash) ? rawHash : '';
      var entryUrl = './aop-entry.html' + hash;
      ssSetSafe(EPOCH_REDIRECT_SESSION_KEY, Date.now());
      root.location.replace(entryUrl);
      return true;
    } catch (_) {}
    ssRemoveSafe(EPOCH_REDIRECT_SESSION_KEY);
    epochRedirecting = false;
    return false;
  }

  root.AOPSync = {
    configure: configure,
    start: start,
    stop: stop,
    push: push,
    pull: pull,
    checkRevision: checkRevision,
    importLocal: importLocal,
    startFresh: startFresh,
    ensureOnboardingEpoch: ensureOnboardingEpoch,
    rememberOnboardingEpoch: rememberOnboardingEpoch,
    markOnboardingComplete: markOnboardingComplete,
    hasPendingOnboardingPush: hasPendingOnboardingPush,
    status: status,
    on: on,
    /* برای تست‌ها */
    _internals: {
      stable: stable, hash: hash, hashesOf: hashesOf, merge: merge,
      hasMeaningfulData: hasMeaningfulData, hydrate: hydrate, markDirty: markDirty,
      state: st, KEY: KEY,
      EPOCH_DONE_KEY: EPOCH_DONE_KEY,
      EPOCH_RESET_KEY: EPOCH_RESET_KEY,
      EPOCH_PENDING_PUSH_KEY: EPOCH_PENDING_PUSH_KEY,
      EPOCH_PENDING_LOCAL: EPOCH_PENDING_LOCAL
    }
  };
})();
