/* LaLaMoz — idle warm-up (speed without changing behaviour or quality).
 *
 * One job, in the browser's idle time and only on the app shell: warm the public
 * workout dataset in the background, then leave both a parsed window.AopWorkoutData
 * and a small JSON twin in localStorage behind. The dashboard's workout card and
 * the workout screen read that instead of waiting on ~28 KB gzip of JSON.
 *
 * The onboarding video is not warmed here any more: its own <video preload="auto">
 * already downloads it from the first paint, so a second fetch would only waste
 * the user's data.
 *
 * Deliberate limits (no fake speed):
 *   — never on saveData or a 2g link, never in a background tab,
 *   — one warm-up per document, and a failure is silently ignored,
 *   — it joins the workout module's in-flight request instead of racing it, and
 *     never trusts what it reads back (size-capped, parsed defensively).
 *
 * No state, storage schema or business logic is touched.
 */
(function () {
  'use strict';

  var w = window;
  if (!w || w.__aopWarmup) return;
  w.__aopWarmup = true;

  var doc = document;
  var conn = null;
  try { conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null; } catch (_) { conn = null; }
  function slow() {
    if (!conn) return false;
    if (conn.saveData) return true;                       // user asked to save data
    return /(^|-)2g$/.test(String(conn.effectiveType || '')); // very slow links only
  }

  /* Only the app shell warms anything. The onboarding page's own <video
     preload="auto"> already downloads its clip, and the game has its own service
     worker and cache policy, so neither has anything to gain here. */
  var shell = doc.body && doc.body.getAttribute('data-aop-shell');
  if (shell !== 'main') return;

  var done = {};
  function once(key) {
    if (done[key]) return false;
    done[key] = true;
    return true;
  }

  function idle(fn, timeout) {
    if (typeof w.requestIdleCallback === 'function') {
      w.requestIdleCallback(fn, { timeout: timeout || 4000 });
    } else {
      w.setTimeout(fn, 1200);
    }
  }

  /* Workout dataset (public, unauthenticated). Warm it in the background, then
        leave two things behind: window.AopWorkoutData (so the workout module
        renders its first frame without downloading again) and, best effort, a
        local JSON twin that the long-lived router can read synchronously.

        Only one request ever happens: if the workout module already started the
        same fetch, this joins that promise instead of asking twice. */
  var CORE_URL = './assets/data/workout-core.js?v=16';
  var CORE_COPY_KEY = 'aop.workout-core.v1';
  var CORE_COPY_MAX = 400 * 1024;

  function mergeCoreData(raw) {
    try {
      if (!raw || typeof raw !== 'object' || !raw.exercises) return;
      /* merge, never replace: the module may already have decorated these plans */
      var target = w.AopWorkoutData || (w.AopWorkoutData = {});
      Object.keys(raw).forEach(function (k) {
        if (target[k] === undefined) target[k] = raw[k];
      });
    } catch (_) {}
  }

  function keepCoreCopy(raw) {
    try {
      var text = JSON.stringify(raw);
      if (text.length <= CORE_COPY_MAX) w.localStorage.setItem(CORE_COPY_KEY, text);
    } catch (_) { /* private mode / quota: the HTTP cache still serves the file */ }
  }

  function warmWorkoutData() {
    if (slow()) return;
    if (w.AopWorkoutData) { mergeCoreData(w.AopWorkoutData); return; }  // already in memory
    if (!once('workout')) return;
    try {
      if (typeof w.fetch !== 'function') return;
      /* The workout module publishes its in-flight request: join it (and publish
         it if this runs first) so the dataset is never requested twice. */
      var shared = w.AopWorkoutCoreFetch;
      var req;
      if (shared && typeof shared.then === 'function') {
        req = shared;
      } else {
        req = w.fetch(CORE_URL, { credentials: 'same-origin', cache: 'default' }).then(function (res) {
          return res.ok ? res.text() : '';
        });
        w.AopWorkoutCoreFetch = req;
      }
      req.then(function (payload) {
        if (!payload) return;
        /* The shared promise already resolves to parsed+shaped data; a plain
           response body arrives as text and is parsed here. */
        var raw = typeof payload === 'string'
          ? JSON.parse(String(payload).slice(String(payload).indexOf('{')).replace(/;\s*$/, ''))
          : payload;
        if (w.AopWorkoutData) { mergeCoreData(raw); return; }
        w.AopWorkoutData = raw;
        keepCoreCopy(raw);
      }).catch(function () {});
    } catch (_) {}
  }

  function start() {
    idle(function () {
      if (doc.visibilityState === 'hidden') return;
      warmWorkoutData();
    }, 3000);
  }

  if (doc.readyState === 'complete') start();
  else w.addEventListener('load', start, { once: true });
})();
