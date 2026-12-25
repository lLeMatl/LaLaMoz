/*!
 * AOP Workout integration (v2)
 * - adds "تمرین" to the sidebar (after "سلامت") and to the mobile menu grid
 * - routes: #/workout, #/workout/focus, #/workout/consult, #/workout/browse,
 *           #/workout/history, #/workout/session/:planId
 * - the module renders INSIDE the app shell (same header, same route model): the real
 *   view is asked for through the `aop:route` event and the React tree owns the layout,
 *   so the workout pages look and behave like every other page of the platform.
 */
(function () {
  'use strict';

  const ROUTE = '#/workout';
  const NAV_ATTR = 'data-aop-workout-nav';
  const ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/></svg>';

  let root = null;
  let mountEl = null;
  let syncQueued = false;
  let routeRetries = 0;
  let booted = false;
  let bootTries = 0;

  function safeDecode(s) {
    try {
      return decodeURIComponent(s);
    } catch (e) {
      return s;
    }
  }

  // Pure function: maps the current hash to a workout view (or null when the hash is not a workout route).
  // Any anchor inside the workout panel (#/workout#plan-card) is still a workout route: an in-page
  // jump must never tear the panel down, so the fragment is stripped before parsing and kept as `focus`.
  function parseRoute(hash) {
    let value = hash === undefined ? window.location.hash || '' : hash;
    /* In-shell mode: the shell route is simply #/workout (or "workout"), and the
       sub-view lives in window.AOP.workoutView, so deep links keep working. */
    if (isShellHosted() && (!value || value === '#/workout' || value === 'workout' || value === '#workout')) {
      const sub = (window.AOP && window.AOP.workoutView) || '';
      return sub ? parseWorkoutPath(sub, '') : { view: 'dashboard' };
    }
    if (value !== ROUTE && value.indexOf(ROUTE + '/') !== 0) return null;
    let focus = '';
    const hashAt = value.indexOf('#', 1);
    if (hashAt > 0) {
      focus = safeDecode(value.slice(hashAt + 1));
      value = value.slice(0, hashAt);
    }
    return parseWorkoutPath(value.slice(ROUTE.length), focus);
  }

  function parseWorkoutPath(rest, focus) {
    const parts = String(rest || '').replace(/^#?\/?/, '').split('/').filter(Boolean).map(safeDecode);
    const seg = parts[0];
    const route = seg === 'session' ? { view: 'session', planId: parts[1] || '' }
      : seg === 'focus' || seg === 'consult' || seg === 'browse' || seg === 'history' ? { view: seg }
      : { view: 'dashboard' };
    if (focus) route.focus = focus;
    return route;
  }

  const SHELL_ROUTE = 'workout';
  function shellRouter() {
    return window.AOP && typeof window.AOP.go === 'function' ? window.AOP.go : null;
  }

  // Opens the workout view inside the app shell (same header, same scroll model).
  function openWorkout(view) {
    const target = view ? '#/workout/' + String(view).replace(/^#?\/?workout\/?/, '') : ROUTE;
    const goShell = shellRouter();
    if (goShell && isShellHosted()) {
      if (view) window.AOP.workoutView = view;
      goShell(SHELL_ROUTE);
      document.dispatchEvent(new CustomEvent('aop:workout-sub'));
      return;
    }
    window.location.hash = target;
  }

  function goTo(path) {
    const goShell = shellRouter();
    if (goShell && isShellHosted()) {
      if (path) window.AOP.workoutView = String(path).replace(/^#?\/?/, '');
      goShell(SHELL_ROUTE);
      return;
    }
    window.location.hash = path ? ROUTE + '/' + path : ROUTE;
  }

  // Sidebar lookup: the original build exposed the sidebar as <aside class="w-[228px] ...">,
  // but hashed Tailwind classes change between builds, so match any plausible sidebar instead.
  function findAside() {
    const candidates = [
      'aside[class*="w-[228px]"]',
      'aside.aop-sidebar',
      'aside[class*="sidebar" i]',
      'aside[class*="side-nav" i]',
      'aside[role="navigation"]',
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    // Last resort: any <aside> that contains the «سلامت» nav button.
    const asides = document.querySelectorAll('aside');
    for (const aside of asides) {
      if (findHealthButton(aside)) return aside;
    }
    return null;
  }

  // The «سلامت» (Health) button is the documented anchor for inserting «تمرین».
  function findHealthButton(scope) {
    const buttons = (scope || document).querySelectorAll('button');
    for (const btn of buttons) {
      if (/سلامت|health/i.test(btn.textContent || '')) return btn;
    }
    return null;
  }

  // Mobile menu grid: match the class loosely in case the build hashes it.
  function findMenuGrid() {
    return (
      document.querySelector('nav.aop-menu-grid') ||
      document.querySelector('.aop-menu-grid') ||
      document.querySelector('[class~="aop-menu-grid"]')
    );
  }

  function unmountRoot() {
    if (root) {
      try {
        root.unmount();
      } catch (e) {
        /* already unmounted */
      }
      root = null;
    }
  }

  const EXIT_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 6l6 6-6 6"/></svg>';

  let panelEl = null;

  function ensureMount() {
    if (!mountEl || !mountEl.isConnected) {
      unmountRoot();
      mountEl = document.createElement('div');
      mountEl.id = 'aop-workout-mount';
      mountEl.className = 'aop-workout-mount';
      mountEl.style.display = 'none';
      // Exit affordance owned by the integration itself — it lives OUTSIDE both React roots,
      // so neither reconciliation cycle can remove or crash on it.
      const exitBtn = document.createElement('button');
      exitBtn.type = 'button';
      exitBtn.className = 'aop-workout-exit';
      exitBtn.setAttribute('aria-label', 'بازگشت به اپ');
      exitBtn.innerHTML = EXIT_ICON + '<span>بازگشت به اپ</span>';
      exitBtn.addEventListener('click', () => {
        window.location.hash = '';
      });
      mountEl.appendChild(exitBtn);
      // Stable React container: created once, never replaced from outside React.
      panelEl = document.createElement('div');
      panelEl.className = 'aop-workout-panel';
      mountEl.appendChild(panelEl);
      // Body-level sibling of #root: the workout module never enters the main app's
      // reconciled subtree, so a route change can not detach it mid-render.
      document.body.appendChild(mountEl);
    }
    return mountEl;
  }

  function getHideTarget() {
    // #aop-main wraps #root (skip-link target); hide the whole shell, not just the React root.
    return document.getElementById('aop-main') || document.getElementById('root');
  }

  // The workout route is a normal in-shell route: the React shell already knows about it
  // (it shows the workout view for the "workout" route), so this integration must NOT
  // hide the app, unmount #root or own a full-screen overlay any more.
  function isShellHosted() {
    return !!window.AOP_WORKOUT_IN_SHELL;
  }

  function showWorkout(route) {
    if (isShellHosted()) return true;
    const mount = ensureMount();
    if (!mount) return false;
    // Fallback for an old bundle without the in-shell workout route.
    if (!window.AopWorkoutApp || !window.React || !window.ReactDOM) return false;
    const rootEl = getHideTarget();
    if (rootEl) rootEl.style.display = 'none';
    document.body.classList.add('aop-workout-open');
    mount.style.display = 'flex';
    if (!root) root = window.ReactDOM.createRoot(panelEl);
    root.render(window.React.createElement(window.AopWorkoutApp, { route, go: goTo }));
    return true;
  }

  function hideWorkout() {
    unmountRoot();
    if (mountEl) mountEl.style.display = 'none';
    const rootEl = getHideTarget();
    if (rootEl) rootEl.style.display = '';
    document.body.classList.remove('aop-workout-open');
  }

  function updateNavActive(route) {
    document.querySelectorAll('[' + NAV_ATTR + ']').forEach((el) => {
      if (route) {
        el.classList.add('is-active');
        el.setAttribute('aria-current', 'page');
      } else {
        el.classList.remove('is-active');
        el.removeAttribute('aria-current');
      }
    });
  }

  function onRoute() {
    const route = parseRoute();
    updateNavActive(route);
    /* In-shell mode the shell renders the workout view itself; nothing to mount here. */
    if (isShellHosted()) return;
    if (!route) {
      hideWorkout();
      routeRetries = 0;
      return;
    }
    if (!showWorkout(route)) {
      if (routeRetries < 400) {
        routeRetries += 1;
        setTimeout(onRoute, 80);
        return;
      }
      // After ~32 s of retries the module is genuinely unavailable: say so instead of a blank area.
      const mount = ensureMount();
      if (mount) {
        unmountRoot();
        const rootEl = getHideTarget();
        if (rootEl) rootEl.style.display = 'none';
        document.body.classList.add('aop-workout-open');
        mount.style.display = 'flex';
        if (panelEl) panelEl.textContent = 'ماژول تمرین بارگذاری نشد. اتصال را بررسی کن و صفحه را دوباره بارگذاری کن.';
      }
      return;
    }
    routeRetries = 0;
    window.scrollTo(0, 0);
  }

  function ensureNavItems() {
    /* The shell already renders «تمرین» between سلامت and انبار, and the menu grid
       gets it from the same nav table — injecting DOM duplicates would render it twice. */
    if (isShellHosted()) return;
    const aside = findAside();
    if (aside && !aside.querySelector('[' + NAV_ATTR + '="side"]')) {
      const health = findHealthButton(aside);
      if (health) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'aop-side-nav-item';
        btn.setAttribute(NAV_ATTR, 'side');
        btn.innerHTML =
          '<span class="aop-side-nav-icon">' + ICON + '</span><span class="aop-side-nav-label">تمرین</span><span class="aop-side-nav-latin tech">WORKOUT</span>';
        btn.addEventListener('click', () => openWorkout());
        health.insertAdjacentElement('afterend', btn);
      }
    }
    const grid = findMenuGrid();
    if (grid && !grid.querySelector('[' + NAV_ATTR + '="menu"]')) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'aop-menu-item';
      item.setAttribute(NAV_ATTR, 'menu');
      item.setAttribute('aria-label', 'رفتن به تمرین');
      item.innerHTML =
        '<span class="aop-menu-icon" aria-hidden="true">' + ICON + '</span>' +
        '<span class="aop-menu-copy"><b>تمرین</b><small class="tech">WORKOUT</small></span>' +
        '<span class="aop-menu-arrow" aria-hidden="true">←</span>';
      item.addEventListener('click', () => {
        openWorkout();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      grid.appendChild(item);
    }
    updateNavActive(parseRoute());
  }

  // Re-inject nav items whenever React re-renders the sidebar or the mobile menu.
  function queueSync() {
    if (syncQueued) return;
    syncQueued = true;
    requestAnimationFrame(() => {
      syncQueued = false;
      ensureNavItems();
    });
  }

  function observe() {
    const target = document.getElementById('root') || document.body;
    new MutationObserver(queueSync).observe(target, { childList: true, subtree: true });
  }

  // Makes sure the voice and workout settings exist (the store is the single source of truth).
  function initStore() {
    const store = window.AOP && window.AOP.store;
    if (!store) return;
    const s0 = store.get();
    const missing =
      !s0.workout ||
      !s0.settings ||
      !(s0.settings.modules && s0.settings.modules.workout) ||
      s0.settings.ttsEnabled === undefined ||
      s0.settings.ttsRate === undefined ||
      s0.settings.ttsAutoPlay === undefined ||
      s0.settings.ttsLang === undefined;
    if (missing) {
      store.update((s) => {
        s.settings = s.settings || {};
        s.settings.modules = s.settings.modules || {};
        s.settings.modules.workout = true;
        if (s.settings.ttsEnabled === undefined) s.settings.ttsEnabled = true;
        if (s.settings.ttsRate === undefined) s.settings.ttsRate = 1;
        if (s.settings.ttsAutoPlay === undefined) s.settings.ttsAutoPlay = true;
        if (s.settings.ttsLang === undefined) s.settings.ttsLang = 'fa';
        if (!s.workout) {
          s.workout = {
            profile: null,
            consultationDone: false,
            currentPlan: null,
            currentDay: 0,
            history: [],
            level: 1,
            xp: 0,
            streak: 0,
            planStartDate: null,
          };
        }
      });
    }
    if (window.AopTTS) window.AopTTS.setRate((store.get().settings || {}).ttsRate || 1);
  }

  function boot() {
    if (booted) return;
    if (!window.AOP || !window.AOP.store || !document.getElementById('root')) {
      // app.js is a ~530 KB bundle: on Slow 4G it can take 15–30 s, so poll for up to ~60 s.
      if (bootTries < 1200) {
        bootTries += 1;
        setTimeout(boot, 50);
      } else {
        console.warn('[AOP Workout] AOP app was not ready; workout integration skipped.');
      }
      return;
    }
    booted = true;
    initStore();
    observe();
    ensureNavItems();
    if (!isShellHosted()) onRoute();
  }

  window.AopWorkoutIntegration = { parseRoute, goTo };

  // Route listener must exist even before boot finishes, so a hash arriving while
  // app.js is still evaluating is never lost.
  window.addEventListener('hashchange', onRoute);

  // In-app links (e.g. the «برنامهٔ تمرینی» card on the health page) ask for a
  // workout view by hash; route through the real integration instead of relying
  // on a bare location.hash change, so it works even when the hash is unchanged.
  document.addEventListener('aop:workout-open', function (e) {
    const hash = (e && e.detail && e.detail.hash) || ROUTE;
    const parsed = parseRoute(hash);
    if (!parsed) return;
    try {
      if (window.location.hash === hash) onRoute();
    } catch (_) {}
  });

  // Anchor jumps inside the workout panel never change the hash; the panel scrolls the
  // requested block into view itself (see aop-workout.js focus effect).
  document.addEventListener('aop:workout-focus', function (e) {
    const id = (e && e.detail && e.detail.id) || '';
    if (!id) return;
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });


  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
