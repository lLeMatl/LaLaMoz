/* AOP — ارقام فارسی در همهٔ اعداد نمایشی (`.num`)
 *
 * چرا این فایل هست: قاعدهٔ محصول این است که هر عددی که کاربر می‌بیند با ارقام
 * فارسی باشد (۱۲۳ نه 123). پیش از این هر کامپوننت باید خودش رقم را تبدیل می‌کرد؛
 * نتیجه این بود که بعضی جاها فارسی و بعضی جاها لاتین می‌ماند.
 *
 * قواعد:
 *   - فقط گره‌های متنیِ داخل `.num` تبدیل می‌شوند؛ متن لاتین فنی (`.tech`، کد،
 *     نام مدل) دست‌نخورده می‌ماند.
 *   - گره‌های ورودی و ویرایش‌پذیر هرگز تغییر نمی‌کنند.
 *   - تبدیل idempotent است: ارقام فارسی دیگر با /[0-9]/ تطبیق نمی‌خورند.
 *
 * بارگذاری: پیش از app.js با defer. تست: scripts/test_numeral_fa.mjs
 */
(function (root) {
  'use strict';
  if (root.AOPNumeralFa) return;

  var FA = '۰۱۲۳۴۵۶۷۸۹';
  /* فقط وقتی عنصر «خودش» ورودی/غیرمتنی است رد می‌شود، نه وقتی فرزندی از این نوع دارد:
     `.num` می‌تواند درون #root باشد که input هم دارد. */
  var SKIP = 'input,textarea,select,option,script,style,code,pre,[contenteditable],[data-no-fa-num]';

  function toFa(text) {
    /* ممیز لاتین بین دو رقم → ممیز فارسی؛ بقیهٔ نقطه‌ها (پایان جمله) دست‌نخورده */
    return String(text)
      .replace(/(\d)\.(?=\d)/g, '$1\u066B')
      .replace(/[0-9]/g, function (d) { return FA[+d]; });
  }

  function blocked(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.matches && n.matches(SKIP)) return true;
    }
    return false;
  }

  /* حروف فارسی/عربی (بدون ارقام فارسی که در بازهٔ ۰x06F0–۰x06F9 هستند) */
  var FA_LETTERS = /[\u0621-\u064A\u066E-\u06D3\u06FA-\u06FF]/;

  /* در متن راست‌به‌چپ، «۰ / ۱۱۰ XP» به شکل «XP ۱۱۰ / ۰» بازچینش می‌شد و
     نسبتِ «فعلی/حداکثر» برعکس خوانده می‌شد. اگر کل متنِ گره فقط عدد و واحد
     لاتین باشد (هیچ حرف فارسی نداشته باشد) آن را یک واحد چپ‌به‌راست می‌کنیم. */
  function isolateDirection(el) {
    var text = el.textContent || '';
    if (!text.trim()) return;
    if (FA_LETTERS.test(text)) return;
    if (!/[\d\u06F0-\u06F9]/.test(text)) return;
    if (el.getAttribute('dir') !== 'ltr') el.setAttribute('dir', 'ltr');
  }

  function localizeElement(el) {
    if (!el || el.nodeType !== 1 || !el.matches || !el.matches('.num')) return false;
    if (blocked(el)) return false;
    var doc = el.ownerDocument || root.document;
    var walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */, null);
    var changed = false, node;
    while ((node = walker.nextNode())) {
      var next = toFa(node.nodeValue);
      if (next !== node.nodeValue) { node.nodeValue = next; changed = true; }
    }
    isolateDirection(el);
    return changed;
  }

  function localizeAll(scope) {
    var target = scope && scope.querySelectorAll ? scope : root.document;
    var nodes = target.querySelectorAll ? target.querySelectorAll('.num') : [];
    var count = 0;
    for (var i = 0; i < nodes.length; i++) { if (localizeElement(nodes[i])) count++; }
    return count;
  }

  /* ── رندر دیرهنگام ──
     ری‌اکت بعد از hydration دوباره رندر می‌کند و متن لاتین را برمی‌گرداند.
     دو لایه پوشش: observer برای تغییرات DOM، و یک نگهبان کوتاه برای موج اول
     رندرها که با تعویض درخت همراه نیست. هر دو ارزان و idempotent هستند. */
  var queued = false, pending = [];

  function flush() {
    queued = false;
    var batch = pending; pending = [];
    for (var i = 0; i < batch.length; i++) {
      var node = batch[i];
      if (!node || !node.isConnected) continue;
      if (node.nodeType === 1) localizeElement(node);
      else if (node.parentElement) localizeElement(node.parentElement);
    }
  }

  function schedule(node) {
    pending.push(node);
    if (queued) return;
    queued = true;
    (root.requestAnimationFrame || function (f) { setTimeout(f, 16); })(flush);
  }

  function burst(durationMs, everyMs) {
    localizeAll(root.document);
    var deadline = Date.now() + durationMs;
    var timer = setInterval(function () {
      localizeAll(root.document);
      if (Date.now() > deadline) clearInterval(timer);
    }, everyMs);
  }

  function start() {
    localizeAll(root.document);
    if (typeof root.MutationObserver === 'function') {
      var obs = new root.MutationObserver(function (records) {
        for (var i = 0; i < records.length; i++) {
          var r = records[i];
          if (r.type === 'characterData') { schedule(r.target); continue; }
          for (var j = 0; j < r.addedNodes.length; j++) schedule(r.addedNodes[j]);
        }
      });
      obs.observe(root.document.documentElement, { childList: true, subtree: true, characterData: true });
      root.AOPNumeralFa.observer = obs;
    }
    /* موج اول: ۱۰ ثانیه، هر ۲۰۰ms. */
    burst(10000, 200);
    /* مسیرهای SPA با hash عوض می‌شوند و صفحهٔ تازه یک‌جا رندر می‌شود؛ بدون این
       قلاب، هر ناوبری بعد از پایان موج اول ارقام لاتین نشان می‌داد. */
    ['hashchange', 'popstate'].forEach(function (evt) {
      root.addEventListener(evt, function () { burst(2500, 150); });
    });
  }

  root.AOPNumeralFa = {
    toFa: toFa,
    localizeElement: localizeElement,
    localizeAll: localizeAll,
    observer: null,
    ready: false
  };

  function boot() {
    if (root.AOPNumeralFa.ready) return;
    root.AOPNumeralFa.ready = true;
    start();
  }

  if (root.document.readyState === 'loading') {
    root.document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})(typeof window !== 'undefined' ? window : globalThis);
