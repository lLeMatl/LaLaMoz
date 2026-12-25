/* AOP — ذخیرهٔ کلید شخصی هوش مصنوعی (فقط در همین نشست مرورگر)
 *
 * چرا این فایل هست: نسخهٔ قبلی یک کلید سرویس را داخل `assets/js/app.js` داشت که
 * روی سایت عمومی قابل برداشت بود؛ آن کلید حذف شده است. حالا هیچ کلیدی در باندل
 * نیست و هر کاربر اختیاراً کلید خودش را در `sessionStorage` می‌گذارد
 * (`aop.coarena.key.v2`). روی VPS، مسیر پیشنهادی و پیش‌فرض، پروکسی سمت سرور است:
 * `AI_UPSTREAM_KEY` فقط در env سرور می‌ماند و کلاینت هیچ کلیدی لازم ندارد.
 *
 * باید پیش از backend-sync.js و app.js بارگذاری شود.
 */
(function (root) {
  'use strict';
  if (root.AOPAiKey) return;

  var KEY = 'aop.coarena.key.v2';
  var listeners = [];

  function read() {
    try { return (root.sessionStorage.getItem(KEY) || '').trim(); } catch (_) { return ''; }
  }

  function write(value) {
    var v = typeof value === 'string' ? value.trim() : '';
    try {
      if (v) root.sessionStorage.setItem(KEY, v);
      else root.sessionStorage.removeItem(KEY);
    } catch (_) { /* حالت خصوصی مرورگر: بی‌صدا رد می‌شود */ }
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](read()); } catch (_) {}
    }
    return read();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  root.AOPAiKey = {
    storageKey: KEY,
    get: read,
    set: write,
    clear: function () { return write(''); },
    has: function () { return read().length > 0; },
    onChange: subscribe
  };
})(typeof window !== 'undefined' ? window : globalThis);
