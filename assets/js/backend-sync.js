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
  var AI_ORIGIN = 'https://coarena.ai/api/v1';
  var PUSH_DEBOUNCE = 1500;
  var INTERVAL = 20000;
  var KEEPALIVE_LIMIT = 55000;

  var st = {
    backend: false, aiProxy: false,
    active: false, hydrated: false, importPending: false,
    baseRevision: 0, lastHashes: null, lastUser: null,
    dirty: false, pushing: false, pushTimer: null, interval: null,
    lastSaved: null, lastError: null
  };
  var origSetItem = null, origRemoveItem = null, aiInstalled = false;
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
  function markDirty() {
    if (!st.active || !st.hydrated) return;
    st.dirty = true;
    if (st.pushTimer) clearTimeout(st.pushTimer);
    st.pushTimer = setTimeout(function () { push(); }, PUSH_DEBOUNCE);
  }
  function installInterceptor() {
    if (origSetItem) return;
    var ls = storage();
    if (typeof root.Storage !== 'undefined' && root.Storage.prototype) {
      origSetItem = root.Storage.prototype.setItem;
      origRemoveItem = root.Storage.prototype.removeItem;
      root.Storage.prototype.setItem = function (k, v) {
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
      ls.setItem = function (k, v) { origSetItem(k, v); if (k === KEY) markDirty(); };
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
    if (sameHashes(current, st.lastHashes)) { st.dirty = false; return; }
    if (!root.AOPApi || !root.AOPApi.isOnline()) { emit('offline'); return; }
    st.pushing = true;
    emit('saving');
    try {
      var res = await root.AOPApi.putState(st.baseRevision, data, opts);
      st.baseRevision = res.revision;
      st.lastHashes = current;
      st.dirty = false;
      st.lastSaved = res.updated_at || new Date().toISOString();
      st.lastError = null;
      emit('saved', { revision: res.revision, at: st.lastSaved });
    } catch (err) {
      if (err.status === 409 && err.data && err.data.data) {
        var merged = merge(err.data.data, data, st.lastHashes);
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
          st.dirty = false;
          st.lastSaved = res2.updated_at || new Date().toISOString();
          emit('saved', { revision: res2.revision, at: st.lastSaved, merged: true });
        } catch (e2) {
          st.lastError = e2;
          emit('error', e2);
        }
      } else if (err.status === 401) {
        st.active = false;
        emit('auth-expired');
      } else if (err.status === 400 || err.status === 413) {
        st.lastError = err;
        st.dirty = false; /* داده نامعتبر — تلاش بی‌فایده تکرار نمی‌شود */
        emit('error', err);
      } else {
        st.lastError = err;
        emit('error', err); /* dirty می‌ماند برای تلاش بعدی */
      }
    } finally {
      st.pushing = false;
    }
  }

  async function pull() {
    var res = await root.AOPApi.getState();
    if (res.data == null) {
      var local = readLocal();
      if (hasMeaningfulData(local)) {
        st.importPending = true;
        st.hydrated = true;
        emit('import-choice', { local: local });
        return;
      }
      hydrate({}, 0);
      return;
    }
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
      st.lastHashes = hashesOf(readLocal() || {});
      st.lastError = err;
      emit('error', err);
    }
    startTimers();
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

  /* ── پروکسی هوش مصنوعی: هدایت fetchهای coarena به مسیر同源 ── */
  function installAiProxy() {
    if (aiInstalled || !root.fetch) return;
    aiInstalled = true;
    var origFetch = root.fetch.bind(root);
    root.fetch = async function (input, init) {
      try {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        if (st.aiProxy && url.indexOf(AI_ORIGIN) === 0 && root.AOPApi) {
          var path = url.slice(AI_ORIGIN.length);
          /* ترتیب تصمیم: کلید شخصی کاربر > پروکسی سرور > درخواست مستقیم.
             (هیچ کلید جاسازی‌شده‌ای در باندل نیست.) */
          var bypass = root.AOPAiKey ? !!root.AOPAiKey.has() : false;
          var target = !bypass && st.aiProxy ? '/api/v1/ai' + path : null;
          if (!target) return origFetch(input, init);
          var opts = {};
          var src = init || {};
          for (var key in src) opts[key] = src[key];
          var headers = new Headers(src.headers || {});
          var ownKey = root.AOPAiKey ? root.AOPAiKey.get() : '';
          if (ownKey) headers.set('Authorization', 'Bearer ' + ownKey);
          else headers.delete('Authorization'); /* کلید جاسازی‌شدهٔ باندل وجود ندارد */
          var method = (opts.method || 'GET').toUpperCase();
          if (method !== 'GET' && method !== 'HEAD') {
            var token = root.AOPApi.getCsrf();
            if (!token) { try { await root.AOPApi.ensureCsrf(); token = root.AOPApi.getCsrf(); } catch (_) {} }
            if (token) headers.set('X-CSRFToken', token);
          }
          opts.headers = headers;
          opts.credentials = 'same-origin';
          return origFetch(target, opts);
        }
      } catch (_) { /* در صورت خطا، رفتار اصلی حفظ می‌شود */ }
      return origFetch(input, init);
    };
  }

  function configure(opts) {
    st.backend = !!opts.backend;
    st.aiProxy = !!opts.aiProxy;
    if (st.aiProxy) installAiProxy();
    emit('configured', status());
  }

  function status() {
    return {
      backend: st.backend, active: st.active, hydrated: st.hydrated,
      dirty: st.dirty, pushing: st.pushing, importPending: st.importPending,
      revision: st.baseRevision, lastSaved: st.lastSaved,
      lastError: st.lastError ? (st.lastError.message || String(st.lastError)) : null,
      online: root.AOPApi ? root.AOPApi.isOnline() : true,
      aiProxy: st.aiProxy, user: st.lastUser
    };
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
    status: status,
    on: on,
    /* برای تست‌ها */
    _internals: {
      stable: stable, hash: hash, hashesOf: hashesOf, merge: merge,
      hasMeaningfulData: hasMeaningfulData, hydrate: hydrate, markDirty: markDirty,
      state: st, KEY: KEY
    }
  };
})();
