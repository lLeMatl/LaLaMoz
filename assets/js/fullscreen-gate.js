/* Mandatory fullscreen gate for AOP.
 * The platform is fullscreen-first: the gate is a hard stop until the document is
 * actually in fullscreen. Escape / leaving fullscreen re-opens the gate instead of
 * dismissing it, because the request is "fullscreen everywhere, always".
 * Honest degradation (never a dead end): when the browser has no Fullscreen API
 * (iOS Safari, installed PWA that already owns the screen) or the user's gesture
 * was refused, the app continues and says so — a permanent overlay would be worse.
 */
(function () {
  'use strict';

  var root = document.documentElement;
  /* The start-choice decision dialog must own the screen while it is up.
   * If it is showing, wait until the user answers, then offer fullscreen — never stack the two. */
  var deferred = false;
  try { deferred = !!window.AOP_START_CHOICE_PENDING; } catch (error) {}

  function whenStartChoiceAnswered(callback) {
    if (typeof MutationObserver !== 'function' || !root) {
      var tries = 0;
      var poll = window.setInterval(function () {
        tries += 1;
        if (!window.AOP_START_CHOICE_PENDING || tries > 240) { window.clearInterval(poll); callback(); }
      }, 250);
      return;
    }
    var done = false;
    var finish = function () {
      if (done) return;
      done = true;
      try { observer.disconnect(); } catch (error) {}
      callback();
    };
    var observer = new MutationObserver(function () {
      if (!root.classList.contains('aop-start-choice-active')) finish();
    });
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    /* safety net: 60s without an answer → stop watching rather than pop up mid-session */
    window.setTimeout(function () { try { observer.disconnect(); } catch (error) {} }, 60000);
    if (!root.classList.contains('aop-start-choice-active')) finish();
  }

  if (deferred) {
    whenStartChoiceAnswered(function () { boot(); });
    return;
  }

  boot();
  function boot() {
    /* Scripts in <head> run before <body> exists — wait for it rather than render into <html>. */
    if (!document.body) { document.addEventListener('DOMContentLoaded', boot, { once: true }); return; }

    var nativeStandalone = false;
    try {
      nativeStandalone = window.matchMedia('(display-mode: fullscreen)').matches ||
        window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    } catch (error) {}

    var request = root.requestFullscreen || root.webkitRequestFullscreen;
    var canRequestFullscreen = typeof request === 'function';
    /* Installed app already owns the whole screen — nothing left to ask for. */
    if (nativeStandalone) return;

    var existing = document.getElementById('aop-fullscreen-gate');
    if (existing) return;

    var gate = document.createElement('div');
    gate.id = 'aop-fullscreen-gate';
    gate.dir = 'rtl';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    gate.setAttribute('aria-labelledby', 'aop-fullscreen-title');
    /* استایل‌ها از inline به assets/css/start-choice.css منتقل شدند (.aop-fs-gate / .aop-dialog) */
    gate.className = 'aop-fs-gate';
    gate.innerHTML = '<section class="aop-fs-card aop-dialog">' +
      '<div class="aop-fs-mark" aria-hidden="true">✦</div>' +
      '<h1 class="aop-fs-title" id="aop-fullscreen-title">-</h1>' +
      '<p class="aop-fs-copy">این پلتفرم در حالت تمام‌صفحه اجرا می‌شود. برای ادامه، تمام‌صفحه را فعال کن.</p>' +
      '<div class="aop-fs-actions">' +
      '<button id="aop-fullscreen-enter" type="button" class="aop-fs-btn">فعال‌کردن تمام‌صفحه و ادامه</button>' +
      '<button id="aop-fullscreen-skip" type="button" class="aop-fs-btn aop-fs-btn-quiet">ادامه بدون تمام‌صفحه</button>' +
      '</div>' +
      '<p id="aop-fullscreen-error" class="aop-fs-status" role="status" aria-live="polite"></p>' +
      '</section>';
    (document.body || root).appendChild(gate);

    var enterButton = gate.querySelector('#aop-fullscreen-enter');
    var skipButton = gate.querySelector('#aop-fullscreen-skip');
    var errorText = gate.querySelector('#aop-fullscreen-error');
    var pending = false;
    /* Only a browser that can not do fullscreen at all may skip the gate. */
    var unsupported = !canRequestFullscreen;
    /* after a failed request we keep the gate up but let the user proceed honestly */
    var acceptedFallback = false;
    /* Once the user has answered this gate once, it must never come back on its own.
       Re-arming on every fullscreen loss turned "mandatory" into an endless loop:
       a single mobile fullscreen drop (tab hidden, keyboard, rotation, a permission
       prompt) locked the app behind the gate for the rest of the session. The answer
       is remembered per tab session, so a fresh visit still sees the gate once. */
    var PASS_KEY = 'aop.fullscreen.passed.v1';
    function hasPassed() {
      try { return sessionStorage.getItem(PASS_KEY) === '1'; } catch (error) { return acceptedFallback; }
    }
    function rememberPassed() {
      acceptedFallback = true;
      try { sessionStorage.setItem(PASS_KEY, '1'); } catch (error) {}
    }
    if (hasPassed()) acceptedFallback = true;
    var voiceControlActive = false;
    var previousBodyState = null;

    function isFullscreen() {
      return !!(document.fullscreenElement || document.webkitFullscreenElement);
    }

    function lock(blocked) {
      if (!document.body) return;
      if (blocked) {
        if (!previousBodyState) previousBodyState = { overflow: document.body.style.overflow, inertChildren: [] };
        document.body.style.overflow = 'hidden';
        /* inert every top-level page element except the gate itself — the gate must stay clickable. */
        Array.prototype.forEach.call(document.body.children, function (el) {
          if (el === gate) return;
          if (!el.inert) {
            try { el.inert = true; previousBodyState.inertChildren.push(el); } catch (error) {}
          }
        });
      } else if (previousBodyState) {
        document.body.style.overflow = previousBodyState.overflow;
        previousBodyState.inertChildren.forEach(function (el) { try { el.inert = false; } catch (error) {} });
        previousBodyState = null;
      }
    }

    function hide() {
      gate.classList.remove('is-open');
      root.classList.remove('aop-fullscreen-required');
      lock(false);
    }

    function show() {
      gate.classList.add('is-open');
      root.classList.add('aop-fullscreen-required');
      lock(true);
      if (!gate.contains(document.activeElement)) {
        window.setTimeout(function () {
          if (gate.classList.contains('is-open')) enterButton.focus({ preventScroll: true });
        }, 0);
      }
    }

    function sync() {
      /* `acceptedFallback` is sticky by design: see rememberPassed(). */
      if (voiceControlActive || unsupported || acceptedFallback || isFullscreen()) { hide(); return; }
      show();
    }

    // Microphone permission can temporarily exit fullscreen.
    /* Note: voice-control.js stops the mic by itself when the tab hides and announces
       {active:false}. Treating that as "the user accepted no fullscreen" was the old
       behaviour and it is why the gate kept coming back — a stop that the user did not
       ask for must not re-arm the gate. Only an explicit pass (button / real fullscreen)
       is remembered, so a plain stop just hides the gate for that moment. */
    window.addEventListener('aop:voice-control', function (event) {
      var active = !!(event.detail && event.detail.active);
      voiceControlActive = active;
      sync();
    });

    /* Leaving fullscreen after the user already passed this gate does NOT re-ask.
       The gate only asks once per tab session (see rememberPassed); after that, leaving
       fullscreen just returns the user to normal browser chrome. */
    function requestFullscreen() {
      if (pending) return;
      if (isFullscreen()) { hide(); return; }
      pending = true;
      enterButton.disabled = true;
      errorText.textContent = '';
      var method = root.requestFullscreen || root.webkitRequestFullscreen;
      if (typeof method !== 'function') {
        pending = false;
        enterButton.disabled = false;
        unsupported = true;
        hide();
        return;
      }
      try {
        Promise.resolve(method.call(root, { navigationUI: 'hide' })).then(function () {
          pending = false;
          enterButton.disabled = false;
          if (isFullscreen()) hide();
          else {
            errorText.textContent = 'مرورگر تمام‌صفحه را فعال نکرد؛ مشکلی نیست، ادامه بده.';
            rememberPassed();
            window.setTimeout(hide, 1600);
          }
        }).catch(function () {
          pending = false;
          enterButton.disabled = false;
          /* A refused request (no user gesture, policy) must not trap the user in a dead overlay. */
          errorText.textContent = 'مرورگر درخواست را نپذیرفت؛ بدون تمام‌صفحه ادامه بده.';
          rememberPassed();
          window.setTimeout(hide, 1600);
        });
      } catch (error) {
        pending = false;
        enterButton.disabled = false;
        errorText.textContent = 'مرورگر درخواست را نپذیرفت؛ بدون تمام‌صفحه ادامه بده.';
        rememberPassed();
        window.setTimeout(hide, 1600);
      }
    }

    enterButton.addEventListener('click', requestFullscreen);

    /* The gate is a hard stop until one of the two visible choices is made.
       Without this second button a browser that keeps refusing / dropping fullscreen
       (in-app webviews, strict policies, iOS quirks) had no way out at all. */
    function continueWithoutFullscreen() {
      rememberPassed();
      hide();
    }
    skipButton.addEventListener('click', continueWithoutFullscreen);

    document.addEventListener('keydown', function (event) {
      if (!gate.classList.contains('is-open')) return;
      if (event.key === 'Escape') {
        /* Esc must not become an escape hatch: re-ask, never dismiss. */
        event.preventDefault();
        requestFullscreen();
      } else if (event.key === 'Tab') {
        /* keep focus inside the dialog but let the user reach the second choice */
        event.preventDefault();
        var toSkip = document.activeElement === enterButton;
        (toSkip ? skipButton : enterButton).focus({ preventScroll: true });
      } else if (event.key === 'Enter' || event.key === ' ') {
        /* honour whichever button has focus instead of always asking for fullscreen */
        event.preventDefault();
        if (document.activeElement === skipButton) continueWithoutFullscreen();
        else requestFullscreen();
      }
    }, true);

    var wasFullscreen = isFullscreen();
    function onFullscreenChange() {
      var nowFullscreen = isFullscreen();
      wasFullscreen = nowFullscreen;
      /* Entering fullscreen once is the user's answer — never ask again this session.
         (The old code reset the fallback here, so every later fullscreen drop re-armed
         the gate and the app could not be used.) */
      if (nowFullscreen) rememberPassed();
      sync();
    }
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    document.addEventListener('fullscreenerror', function () {
      pending = false;
      enterButton.disabled = false;
      errorText.textContent = 'مرورگر درخواست را نپذیرفت؛ بدون تمام‌صفحه ادامه بده.';
      rememberPassed();
      window.setTimeout(hide, 1600);
    });
    document.addEventListener('webkitfullscreenerror', function () {
      pending = false;
      enterButton.disabled = false;
      errorText.textContent = 'مرورگر درخواست را نپذیرفت؛ بدون تمام‌صفحه ادامه بده.';
      rememberPassed();
      window.setTimeout(hide, 1600);
    });
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pageshow', sync);
    window.addEventListener('resize', sync, { passive: true });
    window.addEventListener('orientationchange', sync, { passive: true });
    document.addEventListener('DOMContentLoaded', sync, { once: true });

    /* No silent fullscreen attempt: browsers reject it without a gesture, and that
       rejection used to flip `acceptedFallback` and drop the gate for the whole session —
       which is exactly the optional behaviour this gate must not have. The gate is a
       hard stop until the single visible button is pressed (or the API is missing). */
    sync();
  } /* end boot() */
})();
