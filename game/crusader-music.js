/* LaLaMoz Crusader — موسیقی تمام‌صفحه.
 *
 * فقط وقتی بازی واقعاً تمام‌صفحه می‌شود موسیقی پخش می‌شود و با خروج قطع می‌گردد.
 * اگر بازی داخل قاب هم‌مبدأی سایت (≡ ← پخش زنده) جاسازی شده باشد، صاحب موسیقی
 * خودِ والد است (quick-access.js)؛ آنجا این کنترلر ساکت می‌ماند تا صدا دوبل نشود.
 * همین‌طور اگر صفحه در پنجره‌ای باز شده که پنجرهٔ والد بازکننده دارد (opener)، باز والد صاحب صداست.
 */
(function () {
  'use strict';
  try {
    if (window.opener) return; /* پنجرهٔ بازشونده از سایت ← والد صاحب موسیقی است */
    if (window.self !== window.top) return; /* داخل قاب ← والد صاحب موسیقی است */
  } catch (_) { /* top دسترس‌ناپذیر (قاب چند-مبدأی) → همین صفحه صاحب موسیقی است */ }

  var audio = null;

  function start() {
    try {
      if (!audio) {
        /* ../S.opus از /game/ → ریشهٔ سایت؛ کش مرورگر پس از اولین دانلود صدای همین را می‌دهد */
        audio = new Audio('../S.opus');
        audio.loop = true;
        audio.preload = 'auto';
        audio.volume = 0.6;
      }
      if (!audio.paused) return;
      audio.currentTime = 0;
      var played = audio.play();
      if (played && typeof played.catch === 'function') played.catch(function () {});
    } catch (_) {}
  }

  function stop() {
    try {
      if (!audio) return;
      audio.pause();
      audio.currentTime = 0;
    } catch (_) {}
  }

  function onFullscreenChange() {
    var fsEl = document.fullscreenElement || document.webkitFullscreenElement || null;
    /* هر عنصری از بازی (ریشهٔ صفحهٔ بازی) تمام‌صفحه شود → موسیقی */
    if (fsEl && document.documentElement.contains(fsEl)) start();
    else if (!fsEl) stop();
  }

  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  window.addEventListener('pagehide', stop);

  /* اگر مستقیم (PWA/لینک مستقیم) آمده‌ایم، صفحه را که باز شد موسیقی را یک‌بار از شبکه warm کن؛ کش نگهش می‌دارد */
  window.addEventListener('load', function () {
    try {
      if (typeof window.fetch !== 'function') return;
      if (navigator.onLine === false) return;
      window.fetch('../S.opus', { cache: 'force-cache', credentials: 'same-origin', priority: 'low' })
        .then(function (res) { return res && res.blob ? res.blob() : null; })
        .catch(function () {});
    } catch (_) {}
  }, { once: true });
})();
