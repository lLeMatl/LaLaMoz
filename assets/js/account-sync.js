/* AOP Account Sync — حسابِ نامرئی: بدون مودال ورود، بدون ثبت‌نام، بدون چیپ حساب.
 *
 * سیاست محصول (خواستهٔ صاحب پروژه):
 *   - «ثبت‌نام» همان آنبوردینگ است (aop-entry.html). هیچ فرم ورود/ثبت‌نامی وجود ندارد.
 *   - چیپ/پنل حسابِ گوشهٔ صفحه هم حذف شده است؛ کاربر هیچ‌جا نام کاربری نمی‌بیند.
 *
 * کار این فایل فقط نگه‌داشتن همگام‌سازی است، آن هم کاملاً خاموش:
 *   ۱) اگر کوکی نشست معتبر از قبل وجود دارد (روی همین مرورگر) → همان سند را همگام می‌کند،
 *      با احترام به قانون «دادهٔ سرور بر دادهٔ محلی مقدم است» (importPending → سرور).
 *   ۲) اگر نشست نداریم → هیچ درخواستی نمی‌فرستد، هیچ بنری نشان نمی‌دهد، داده محلی می‌ماند.
 *   ۳) اگر نشست منقضی شد → ساکت به حالت محلی برمی‌گردد؛ چیزی از کاربر پرسیده نمی‌شود.
 *
 * هرگز: importLocal روی حساب دارای داده (بازنویسی)، هیچ نوشتن/پاک‌کردن محلی، هیچ UI.
 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  var doc = root.document;
  if (!doc || !root.AOPApi || !root.AOPSync) return;

  /* فقط پوستهٔ اصلی؛ صفحهٔ آنبوردینگ هیچ شبکه‌ای لازم ندارد. */
  var shell = doc.body ? doc.body.getAttribute('data-aop-shell') : '';
  if (shell !== 'main') return;

  var started = false;
  /* یک تلاش ناموفقِ /health/ (بستهٔ گم‌شده در مسیر VPN، سرد بودن سرور) نباید
     AI/همگام‌سازی را تا رفرش بعدی خاموش کند؛ تا سه بار با فاصله دوباره تلاش
     می‌شود. بدون این، «سایت با فیلترشکن کار نمی‌کند» با یک قطعیِ لحظه‌ای برمی‌گشت. */
  var probeAttempts = 0;
  var probeTimer = null;
  var probing = false;
  var PROBE_DELAYS = [2500, 7000, 20000];
  /* بعد از نردبان سریع، تا موفقیت با فاصلهٔ آرام ادامه می‌دهیم؛ قطعیِ VPN
     که از ~۳۲ ثانیه بگذرد نباید چت/همگام‌سازی را تا رفرش بعدی مرده نگه دارد. */
  var SLOW_PROBE_DELAY = 60000;

  function silentConfigure(backend, aiProxy) {
    try { root.AOPSync.configure({ backend: !!backend, aiProxy: !!aiProxy }); } catch (_) {}
  }

  function scheduleProbe() {
    if (probeTimer) return;
    var delay;
    if (probeAttempts < PROBE_DELAYS.length) {
      delay = PROBE_DELAYS[probeAttempts];
      probeAttempts += 1;
    } else {
      delay = SLOW_PROBE_DELAY;
    }
    probeTimer = root.setTimeout(function () {
      probeTimer = null;
      detect();
    }, delay);
  }

  async function detect() {
    if (probing) return;
    probing = true;
    try {
      var health = null;
      try { health = await root.AOPApi.health(5000); } catch (_) { health = null; }
      if (!health || health.status !== 'ok') { silentConfigure(false, false); scheduleProbe(); return; }
      probeAttempts = 0;

      /* اگر دورهٔ آنبوردینگ سرور عوض شده (مثلاً بعد از ریست دیتابیس)، پیش از
         بررسی نشست یا سینک، فقط یک بار دادهٔ کهنه پاک و کاربر به آنبوردینگ می‌رود. */
      if (health.onboarding_epoch &&
          typeof root.AOPSync.ensureOnboardingEpoch === 'function' &&
          root.AOPSync.ensureOnboardingEpoch(health.onboarding_epoch)) {
        silentConfigure(false, false);
        return;
      }

    var me = null;
      try { me = await root.AOPApi.me(); } catch (_) { me = null; }

      // پروکسی AI به نشست وابسته نیست: بازدیدکنندهٔ ناشناس هم باید از کلید سرور
      // استفاده کند (بدون ثبت‌نام/ورود). سینک state فقط برای کاربرِ نشست‌دار روشن می‌شود.
      var aiProxy = !!health.ai_proxy;
      if (me && me.user) {
        try {
          await root.AOPSync.start(me.user);
          silentConfigure(true, aiProxy);
        } catch (_) {
          silentConfigure(false, aiProxy);
        }
      } else {
        silentConfigure(false, aiProxy);
      }
    } finally {
      probing = false;
    }
  }

  async function boot() {
    if (started) return;
    started = true;

    /* نشست منقضی: بی‌صدا به حالت محلی (بدون مودال، بدون پیام). */
    try {
      root.AOPApi.on('auth:expired', function () {
        try { root.AOPSync.stop({ clearLocal: false }); } catch (_) {}
        silentConfigure(false, false);
      });
    } catch (_) {}

    /* برگشت شبکه (روشن‌شدن VPN، تغییر Wi-Fi): بیدرنگ دوباره بررسی کن، نه تا رفرش. */
    try {
      root.addEventListener('online', function () {
        if (probeTimer) { try { root.clearTimeout(probeTimer); } catch (_) {} probeTimer = null; }
        probeAttempts = 0;
        detect();
      });
    } catch (_) {}

    await detect();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
