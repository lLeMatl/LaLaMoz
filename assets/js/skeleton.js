/* Skeleton Loading — shared runtime helpers.
   ---------------------------------------------------------------------------
   The first paint is covered by the static skeleton inside #root (index.html).
   This file owns the rest, in one place, with no storage and no state:

     1) Deep links. A visit to #/quests, #/stats, #/workout … paints the skeleton
        of *that* screen instead of the home shape, so the first frames already
        match the page the user asked for.
     2) AOP.Skeleton.mark(el)      — a region that is waiting for data; adds the
                                     shimmer, and only once the wait is
                                     perceivable (>120ms), so a fast answer
                                     never flashes.
     3) AOP.Skeleton.release(el)    — the data arrived; the real content shows.
     4) AOP.Skeleton.template(name) — static markup for the route-level skeletons
                                     that lazy chunks render (magic box, workout).

   Nothing here reads or writes localStorage/sessionStorage, touches app state,
   or moves focus. Geometry comes from measured renders (390×844 / 1280×800).
   ------------------------------------------------------------------------- */
(function () {
  'use strict';

  var REDUCED = false;
  try { REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}

  var SHOW_AFTER_MS = 120;
  var pending = Object.create(null);

  function sk(cls, style) {
    var el = document.createElement('span');
    el.className = 'aop-sk' + (cls ? ' ' + cls : '');
    if (style) el.setAttribute('style', style);
    return el;
  }

  function card(children, className) {
    var el = document.createElement('div');
    el.className = 'aop-skel-card' + (className ? ' ' + className : '');
    (children || []).forEach(function (c) { el.appendChild(c); });
    return el;
  }

  function row() {
    var r = document.createElement('div');
    r.className = 'aop-skel-row';
    var copy = document.createElement('span');
    copy.className = 'aop-skel-row-copy';
    copy.appendChild(sk('aop-sk--line is-80'));
    copy.appendChild(sk('aop-sk--line is-40'));
    r.appendChild(sk('aop-sk--circle'));
    r.appendChild(copy);
    return r;
  }

  function pageHead() {
    var head = document.createElement('div');
    head.className = 'aop-skel-page-head';
    head.appendChild(sk('aop-sk--line is-40'));
    head.appendChild(sk('aop-sk--title'));
    head.appendChild(sk('aop-sk--line is-60'));
    return card([head]);
  }

  function filters() {
    var bar = document.createElement('div');
    bar.className = 'aop-skel-filters';
    for (var i = 0; i < 4; i++) bar.appendChild(sk('aop-sk--chip'));
    return bar;
  }

  function cardGrid(count, extraClass) {
    var grid = document.createElement('div');
    grid.className = 'aop-route-skeleton-grid' + (extraClass ? ' ' + extraClass : '');
    for (var i = 0; i < count; i++) {
      grid.appendChild(card([
        sk('aop-sk--line is-40'),
        sk('aop-sk--line is-80'),
        sk('aop-sk--line is-60')
      ]));
    }
    return grid;
  }

  /* One shape per screen family, matched to the measured layout:
       page  — title + filters + a card grid (quests, goals, health, settings, …)
       stats — the bar chart followed by the stat tiles
       board — a heading card over a board of cards (magic box)
       workout — the filter bar + exercise cards + the data note */
  var TEMPLATES = {
    page: function () {
      var wrap = document.createElement('div');
      wrap.className = 'aop-route-skeleton';
      wrap.appendChild(pageHead());
      wrap.appendChild(filters());
      wrap.appendChild(cardGrid(4));
      return wrap;
    },
    list: function () {
      var wrap = document.createElement('div');
      wrap.className = 'aop-route-skeleton';
      wrap.appendChild(pageHead());
      var listCard = card([sk('aop-sk--line is-40')]);
      var list = document.createElement('div');
      list.className = 'aop-skel-list';
      list.appendChild(row());
      list.appendChild(row());
      list.appendChild(row());
      listCard.appendChild(list);
      wrap.appendChild(listCard);
      return wrap;
    },
    stats: function () {
      var wrap = document.createElement('div');
      wrap.className = 'aop-route-skeleton';
      var bars = document.createElement('div');
      bars.className = 'aop-week-skeleton-bars';
      [46, 72, 58, 88, 64, 96, 74].forEach(function (h) {
        bars.appendChild(sk('', 'height:' + h + '%'));
      });
      wrap.appendChild(bars);
      var grid = document.createElement('div');
      grid.className = 'aop-skel-stat-grid';
      for (var i = 0; i < 4; i++) {
        grid.appendChild(card([sk('aop-sk--line is-60'), sk('aop-sk--line is-40')], 'aop-skel-stat'));
      }
      wrap.appendChild(grid);
      var tone = document.createElement('div');
      tone.className = 'aop-skel-columns';
      tone.appendChild(card([sk('aop-sk--line is-40'), sk('aop-sk--chart')]));
      tone.appendChild(card([sk('aop-sk--line is-40'), sk('aop-sk--line is-80'), sk('aop-sk--line is-60')]));
      wrap.appendChild(tone);
      return wrap;
    },
    workout: function () {
      var wrap = document.createElement('div');
      wrap.className = 'aw-skeleton';
      var bar = document.createElement('div');
      bar.className = 'aw-skeleton-filters';
      for (var i = 0; i < 5; i++) bar.appendChild(sk('aop-sk--chip'));
      wrap.appendChild(bar);
      var grid = document.createElement('div');
      grid.className = 'aw-skeleton-grid';
      for (var j = 0; j < 6; j++) {
        var c = document.createElement('div');
        c.className = 'aw-skeleton-card';
        c.appendChild(sk('aop-sk--thumb'));
        c.appendChild(sk('aop-sk--line is-80'));
        c.appendChild(sk('aop-sk--line is-40'));
        grid.appendChild(c);
      }
      wrap.appendChild(grid);
      var note = document.createElement('div');
      note.className = 'aw-skeleton-note';
      note.appendChild(sk('aop-sk--circle', 'width:16px;height:16px'));
      var label = document.createElement('span');
      label.textContent = 'در حال بارگذاری داده‌های تمرین…';
      note.appendChild(label);
      wrap.appendChild(note);
      return wrap;
    },
    magicbox: function () {
      var wrap = document.createElement('div');
      wrap.className = 'aop-route-skeleton';
      wrap.appendChild(card([sk('aop-sk--line is-40'), sk('aop-sk--title'), sk('aop-sk--line is-80')]));
      var grid = document.createElement('div');
      grid.className = 'aop-route-skeleton-grid';
      for (var i = 0; i < 3; i++) {
        grid.appendChild(card([sk('aop-sk--thumb', 'height:82px'), sk('aop-sk--line is-80')]));
      }
      wrap.appendChild(grid);
      return wrap;
    }
  };

  /* Which screen family a route paints. Routes that are not listed fall back to
     the generic page shape (`page`). */
  var ROUTE_SHAPE = {
    home: 'home',
    quests: 'page',
    goals: 'page',
    health: 'page',
    stats: 'stats',
    workout: 'workout',
    mind: 'list',
    skills: 'list',
    shop: 'page',
    settings: 'page',
    player: 'page',
    ai: 'list',
    magicbox: 'magicbox'
  };

  function shapeOf(hash) {
    var name = String(hash || '').replace(/^#\/?/, '').split('/')[0];
    return ROUTE_SHAPE[name] || 'home';
  }

  function template(name) {
    var make = TEMPLATES[name] || TEMPLATES.page;
    var wrap = document.createElement('div');
    wrap.className = 'aop-skel';
    wrap.setAttribute('aria-hidden', 'true');
    var inner = document.createElement('div');
    inner.className = 'aop-skel-wrap';
    inner.appendChild(make());
    wrap.appendChild(inner);
    return wrap;
  }

  /* The same markup as a string, for the places that render through the app's
     own (minified) React: a component cannot take a DOM node as a child, but it
     can take static markup. The string is built from the templates above, never
     from user or server data, so nothing is interpolated into it. */
  function html(name) {
    return template(name).outerHTML;
  }

  /* ── region marking ────────────────────────────────────────────────────── */
  function mark(el, note) {
    if (!el || el.nodeType !== 1) return el;
    if (el.getAttribute('aria-busy') === 'true') return el;
    var id = 'sk' + (++mark.seq);
    var entry = (pending[id] = { el: el, timer: null, note: note || '' });
    el.setAttribute('aria-busy', 'true');
    entry.timer = setTimeout(function () {
      if (pending[id] !== entry) return;
      entry.timer = null;
      el.dataset.aopSkelState = 'loading';
      el.classList.add('is-skeleton');
      if (entry.note) el.setAttribute('aria-label', entry.note);
    }, SHOW_AFTER_MS);
    return el;
  }
  mark.seq = 0;

  function release(el) {
    if (!el || el.nodeType !== 1) return el;
    var keys = Object.keys(pending);
    for (var i = 0; i < keys.length; i++) {
      var entry = pending[keys[i]];
      if (entry.el !== el) continue;
      if (entry.timer) clearTimeout(entry.timer);
      delete pending[keys[i]];
    }
    if (el.dataset.aopSkelState === 'loading') el.removeAttribute('data-aop-skel-state');
    el.classList.remove('is-skeleton');
    el.removeAttribute('aria-busy');
    el.removeAttribute('aria-label');
    return el;
  }

  /* Replace the pre-paint home shape with the shape of a deep-linked screen, so
     the skeleton is already the page that was asked for. */
  function fitDeepLink() {
    var shape = shapeOf(location.hash);
    if (shape === 'home') return;
    var host = document.getElementById('aop-skeleton');
    if (!host) return;
    var wrap = host.querySelector('.aop-skel-wrap');
    if (!wrap) return;
    var make = TEMPLATES[shape] || TEMPLATES.page;
    var fresh = document.createElement('div');
    fresh.appendChild(make());
    wrap.replaceChildren.apply(wrap, Array.prototype.slice.call(fresh.children));
    host.setAttribute('data-shape', shape);
  }

  function boot() {
    fitDeepLink();
    /* Data-bound regions announce their own wait: one event, no polling and no
       coupling to app internals. */
    window.addEventListener('aop:skeleton-mark', function (e) {
      if (e && e.detail && e.detail.el) mark(e.detail.el, e.detail.note);
    });
    window.addEventListener('aop:skeleton-release', function (e) {
      if (e && e.detail && e.detail.el) release(e.detail.el);
    });
    window.AOP = window.AOP || {};
    window.AOP.Skeleton = {
      mark: mark, release: release, template: template, html: html, shapeOf: shapeOf,
      reducedMotion: function () { return REDUCED; },
      _internals: { SHOW_AFTER_MS: SHOW_AFTER_MS, templates: TEMPLATES, shapes: ROUTE_SHAPE }
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
