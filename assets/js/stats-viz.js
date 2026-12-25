/* Personal analytics for #/stats: a 14-day sparkline and a 12-week activity
   heatmap, built only from data the app already stores (`aop.state.v1`).
   No fabricated numbers: when a series is empty the card says so in words.
   Read-only by design — this module never writes to the store. */
(function () {
  'use strict';

  var DAY = 86400000;
  var XP = { easy: 25, medium: 60, hard: 120, legendary: 220 };
  var root = null;

  function readState() {
    try {
      var raw = localStorage.getItem('aop.state.v1');
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }

  function dayKey(d) {
    var t = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return t.toISOString().slice(0, 10);
  }

  /* Daily buckets for the last `n` days, counting real completions. */
  function series(state, n) {
    var byDay = {};
    var quests = (state && Array.isArray(state.quests)) ? state.quests : [];
    for (var i = 0; i < quests.length; i++) {
      var q = quests[i];
      if (!q || q.status !== 'done') continue;
      var when = Number(q.doneAt) || 0;
      if (!when) continue;
      var k = dayKey(new Date(when));
      byDay[k] = (byDay[k] || 0) + 1;
    }
    var out = [];
    var now = Date.now();
    for (var d = n - 1; d >= 0; d--) {
      var key = dayKey(new Date(now - d * DAY));
      out.push({ key: key, count: byDay[key] || 0 });
    }
    return out;
  }

  function sparkline(points) {
    var w = 100, h = 28, max = 0;
    for (var i = 0; i < points.length; i++) if (points[i].count > max) max = points[i].count;
    if (!max) return null;
    var step = points.length > 1 ? w / (points.length - 1) : w;
    var d = '';
    for (var j = 0; j < points.length; j++) {
      var x = (j * step).toFixed(2);
      var y = (h - (points[j].count / max) * (h - 4) - 2).toFixed(2);
      d += (j ? 'L' : 'M') + x + ' ' + y;
    }
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('class', 'aop-spark');
    svg.setAttribute('role', 'img');
    var total = points.reduce(function (a, p) { return a + p.count; }, 0);
    svg.setAttribute('aria-label', 'روند ۱۴ روز گذشته: ' + total + ' ماموریت انجام‌شده');
    var area = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    area.setAttribute('d', d + ' L' + w + ' ' + h + ' L0 ' + h + ' Z');
    area.setAttribute('class', 'aop-spark-area');
    var line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    line.setAttribute('d', d);
    line.setAttribute('class', 'aop-spark-line');
    svg.appendChild(area);
    svg.appendChild(line);
    return svg;
  }

  function heatmap(days) {
    var grid = document.createElement('div');
    grid.className = 'aop-heat';
    grid.setAttribute('role', 'img');
    var total = 0;
    for (var i = 0; i < days.length; i++) {
      total += days[i].count;
      var cell = document.createElement('span');
      cell.className = 'aop-heat-cell';
      var level = days[i].count === 0 ? 0 : (days[i].count >= 4 ? 4 : days[i].count);
      cell.setAttribute('data-level', String(level));
      cell.title = days[i].key + ' — ' + days[i].count + ' ماموریت';
      cell.setAttribute('aria-hidden', 'true');
      grid.appendChild(cell);
    }
    grid.setAttribute('aria-label', 'نقشهٔ فعالیت ۱۲ هفته: ' + total + ' ماموریت انجام‌شده');
    return grid;
  }

  function build(state) {
    var card = document.createElement('section');
    card.className = 'frame aop-viz';
    card.setAttribute('aria-labelledby', 'aop-viz-title');

    var head = document.createElement('header');
    head.className = 'aop-viz-head';
    var title = document.createElement('h2');
    title.id = 'aop-viz-title';
    title.textContent = 'تحلیل شخصی';
    var latin = document.createElement('span');
    latin.className = 'tech';
    latin.textContent = 'ANALYTICS';
    head.appendChild(title);
    head.appendChild(latin);
    card.appendChild(head);

    var last14 = series(state, 14);
    var total14 = last14.reduce(function (a, p) { return a + p.count; }, 0);

    var row = document.createElement('div');
    row.className = 'aop-viz-row';
    var label = document.createElement('span');
    label.className = 'aop-viz-label';
    label.textContent = '۱۴ روز اخیر';
    var value = document.createElement('b');
    value.className = 'aop-viz-value num';
    value.textContent = total14 ? total14 + ' ماموریت' : 'هنوز داده‌ای نیست';
    row.appendChild(label);
    row.appendChild(value);
    card.appendChild(row);

    if (total14) {
      var spark = sparkline(last14);
      if (spark) card.appendChild(spark);
    }

    var weeks = 12, heatDays = weeks * 7;
    var hm = heatmap(series(state, heatDays));
    card.appendChild(hm);

    var legend = document.createElement('p');
    legend.className = 'aop-viz-legend';
    legend.textContent = '۱۲ هفته · از راست (قدیمی‌تر) به چپ (امروز) — تیرگی = تعداد ماموریت';
    card.appendChild(legend);

    return card;
  }

  function mainHost() {
    return document.getElementById('aop-main') || document.getElementById('aop-main-content');
  }

  function route() {
    return (location.hash || '').replace(/^#\/?/, '');
  }

  /* The آمار tab of the combined inventory route also shows analytics. */
  function statsVisible() {
    var r = route();
    if (r === 'stats') return true;
    if (r !== 'inventory') return false;
    var tab = document.querySelector('[role=tablist] [aria-selected="true"]');
    return !!tab && tab.textContent.indexOf('آمار') !== -1;
  }

  function mount() {
    var host = mainHost();
    if (!host) return;
    var existing = document.querySelectorAll('.aop-viz');
    for (var i = 0; i < existing.length; i++) existing[i].remove();
    if (!statsVisible()) return;
    if (!host.querySelector('.frame')) return;
    var fresh = build(readState());
    /* Top of the analytics tab: right under the tabs, above the KPI tiles. */
    var tabs = host.querySelector('[role=tablist]');
    if (tabs && tabs.parentNode) {
      tabs.parentNode.insertBefore(fresh, tabs.nextSibling);
      return;
    }
    var first = host.querySelector('.frame');
    if (first && first.parentNode) first.parentNode.insertBefore(fresh, first);
    else host.appendChild(fresh);
  }

  var scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      try { mount(); } catch (_) { /* analytics is optional */ }
    });
  }

  function start() {
    root = mainHost();
    if (!root) return;
    new MutationObserver(schedule).observe(root, { childList: true, subtree: true });
    window.addEventListener('hashchange', schedule);
    window.addEventListener('storage', function (e) {
      if (e.key === 'aop.state.v1') schedule();
    });
    schedule();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  window.AopStatsViz = { refresh: schedule, series: series };
})();
