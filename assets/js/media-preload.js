/* Background media warm-up — silent, cache-only.
 *
 * From the moment the user enters the site (both entry pages), the photos,
 * videos and music the app will need are fetched in the background with the
 * user's own connection so they are already in the browser HTTP cache when
 * playback or display happens. Nothing is shown, announced, played, or saved
 * anywhere: no <a download>, no blob URL handed to the OS, no gallery /
 * downloads / localStorage copy — the response body is drained and discarded,
 * only the ordinary HTTP cache keeps the bytes for the next <img>/<video>/
 * <audio> use. Repeat visits reuse that same cached copy (`force-cache`), so
 * each file is fetched over the network only once.
 *
 * - Starts after `load` + idle (never competes with first paint / bundle).
 * - One item at a time, low priority, `cache: 'force-cache'` (network fetch happens once).
 * - Already-played reward videos and the onboarding clip for onboarded users
 *   are skipped; `Save-Data` / 2G connections get photos only.
 * - Failures are silent and never break the page.
 */
(function () {
  'use strict';

  var IMAGES = [
    './assets/images/aop-male.webp?v=8',
    './assets/images/aop-female.webp?v=8',
    './assets/images/dashboard-background.webp?v=8',
    './assets/images/icon-192.png?v=17',
    './assets/images/icon-512.png?v=17',
    './assets/images/apple-touch-icon.png?v=17'
  ];
  var AUDIO = [
    './S.opus'
  ];
  var VIDEOS = [
    { url: './VID_20261201_113305_613.mp4', skip: 'onboarding' },
    { url: './WATER.mp4', skip: 'water' },
    { url: './VID_20261202_192047_882.mp4', skip: 'quest' }
  ];

  var LIST = IMAGES.map(function (url) { return { url: url, type: 'image' }; })
    .concat(VIDEOS.map(function (v) { return { url: v.url, type: 'video', skip: v.skip }; }))
    .concat(AUDIO.map(function (url) { return { url: url, type: 'audio' }; }));

  var started = false;
  var running = false;

  function storageGet(key) {
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  }

  function isOnboarded() {
    try {
      var raw = storageGet('aop.state.v1');
      if (!raw) return false;
      var s = JSON.parse(raw);
      return !!(s && ((s.settings && s.settings.onboarded) || (s.profile && s.profile.name)));
    } catch (_) { return false; }
  }

  function shouldSkip(item) {
    if (!item || !item.skip) return false;
    if (item.skip === 'quest') return storageGet('aop.reward.two-quests.v1') === 'played';
    if (item.skip === 'water') return storageGet('aop.reward.first-water.v1') === 'played';
    if (item.skip === 'onboarding') {
      if (isOnboarded()) return true;
      // On the onboarding page the <video preload="auto"> element itself is
      // already downloading this clip — do not fetch it a second time.
      try { if (window.document && window.document.getElementById('onboardingVideo')) return true; } catch (_) {}
      return false;
    }
    return false;
  }

  function connection() {
    try { return window.navigator && window.navigator.connection; } catch (_) { return null; }
  }

  function mediaWanted() {
    var c = connection();
    if (c && c.saveData) return false;
    var t = c && c.effectiveType;
    if (t === 'slow-2g' || t === '2g') return false;
    return true;
  }

  /* ویدیو پرمصرف‌ترین آیتم است (۲٫۹MB + ۲MB + ۰٫۴MB در برابر ۸۸KB عکس).
     روی ۳G یا لینکی که خودش را ۳G جا می‌زند، warm-up فقط عکس و صدا را می‌گیرد؛
     روی ۴G هیچ چیز عوض نمی‌شود. عدد از NetworkInformation می‌آید، نه حدس. */
  function videoWanted() {
    var c = connection();
    if (!mediaWanted()) return false;
    var t = c && c.effectiveType;
    if (t === '3g') return false;
    if (c && typeof c.downlink === 'number' && c.downlink > 0 && c.downlink < 2) return false;
    return true;
  }

  function fetchOne(url) {
    if (typeof window.fetch !== 'function') return Promise.resolve(false);
    return window.fetch(url, { cache: 'force-cache', credentials: 'same-origin', priority: 'low' })
      .then(function (res) {
        if (!res || !res.ok) return false;
        // Drain the body so the bytes really land in the HTTP cache, then
        // drop them — they are never stored as a file / gallery item.
        if (typeof res.blob === 'function') return res.blob().then(function () { return true; });
        if (typeof res.arrayBuffer === 'function') return res.arrayBuffer().then(function () { return true; });
        return true;
      })
      .catch(function () { return false; });
  }

  function run() {
    if (running) return Promise.resolve();
    running = true;
    var wantHeavy = mediaWanted();
    var wantVideo = videoWanted();
    var chain = Promise.resolve();
    LIST.forEach(function (item) {
      chain = chain.then(function () {
        /* تبِ پنهان ۸٫۷ مگابایت از کاربر نمی‌گیرد: صبر می‌کنیم دیده شود. */
        if (window.document && window.document.visibilityState === 'hidden') return null;
        if (item.type === 'video' && !wantVideo) return null;
        if ((item.type === 'video' || item.type === 'audio') && !wantHeavy) return null;
        if (shouldSkip(item)) return null;
        return fetchOne(item.url);
      });
    });
    return chain.then(function () { running = false; }, function () { running = false; });
  }

  function schedule() {
    if (started) return;
    started = true;
    var begin = function () {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(function () { run(); }, { timeout: 2500 });
      } else {
        window.setTimeout(run, 600);
      }
    };
    if (window.document && window.document.readyState === 'complete') begin();
    else window.addEventListener('load', begin, { once: true });
  }

  /* اگر schedule در تبِ پنهان اجرا شد، دوباره وقتی دیده شد تلاش می‌کند —
     یک‌بار، با همان limit. */
  window.addEventListener('visibilitychange', function () {
    if (window.document.visibilityState === 'visible') { started = false; schedule(); }
  });

  window.AopMediaPreload = {
    urls: LIST.map(function (i) { return i.url; }),
    list: LIST.slice(),
    start: run,
    schedule: schedule,
    _shouldSkip: shouldSkip,
    _fetchOne: fetchOne
  };

  if (window.document && window.document.readyState === 'loading') {
    window.document.addEventListener('DOMContentLoaded', schedule, { once: true });
  } else {
    schedule();
  }
})();
