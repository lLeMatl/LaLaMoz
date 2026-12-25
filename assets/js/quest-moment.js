/* Mission-complete feedback: when a quest flips to done, answer with one short,
   skippable stamp instead of silence. It rides the existing public hook
   (`window.AopQuestReward.update`, already called by the app on every state
   change) so no store, key or route is touched. The milestone videos in
   quest-reward.js keep priority: this runs after them and stays out of the way
   when a video is on screen. */
(function () {
  'use strict';

  var XP = { easy: 25, medium: 60, hard: 120, legendary: 220 };
  var seen = null;
  var host = null;
  var timer = 0;
  var queue = [];
  var showing = false;

  function prefersReduced() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; }
  }

  function videoOnScreen() {
    return !!document.querySelector('video.aop-reward-video, .aop-reward-video:not([hidden])');
  }

  function region() {
    if (host && host.isConnected) return host;
    host = document.createElement('div');
    host.className = 'aop-moment-host';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    host.setAttribute('aria-atomic', 'true');
    document.body.appendChild(host);
    return host;
  }

  function show(item) {
    if (showing) { queue.push(item); return; }
    showing = true;
    var node = document.createElement('div');
    node.className = 'aop-moment';
    if (prefersReduced()) node.classList.add('is-static');

    var seal = document.createElement('span');
    seal.className = 'aop-moment-seal';
    seal.setAttribute('aria-hidden', 'true');
    seal.textContent = '✓';

    var body = document.createElement('div');
    body.className = 'aop-moment-body';
    var name = document.createElement('b');
    name.textContent = item.title;
    var meta = document.createElement('small');
    meta.textContent = item.xp ? 'تکمیل شد · ' + item.xp + ' XP' : 'تکمیل شد';
    body.appendChild(name);
    body.appendChild(meta);

    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'aop-moment-close';
    close.setAttribute('aria-label', 'بستن پیام تکمیل ماموریت');
    close.textContent = '×';
    close.addEventListener('click', done);

    node.appendChild(seal);
    node.appendChild(body);
    node.appendChild(close);
    region().appendChild(node);

    var ms = prefersReduced() ? 2600 : 4200;
    timer = window.setTimeout(done, ms);
    if (!prefersReduced()) requestAnimationFrame(function () { node.classList.add('is-in'); });
    else node.classList.add('is-in');

    function done() {
      window.clearTimeout(timer);
      node.classList.remove('is-in');
      var finish = function () {
        node.remove();
        showing = false;
        if (queue.length) show(queue.shift());
      };
      if (prefersReduced()) finish();
      else window.setTimeout(finish, 220);
    }
  }

  function scan(state) {
    var quests = (state && Array.isArray(state.quests)) ? state.quests : [];
    var now = {};
    var freshly = [];
    for (var i = 0; i < quests.length; i++) {
      var q = quests[i];
      if (!q || !q.id) continue;
      if (q.status !== 'done') continue;
      now[q.id] = true;
      if (seen && !seen[q.id]) {
        freshly.push({ title: String(q.title || 'ماموریت'), xp: XP[q.difficulty] || 0 });
      }
    }
    seen = now;
    if (!freshly.length || videoOnScreen()) return;
    for (var j = 0; j < freshly.length; j++) show(freshly[j]);
  }

  function attach() {
    if (attach.done) return;
    var reward = window.AopQuestReward;
    if (!reward || typeof reward.update !== 'function') return;
    attach.done = true;
    var original = reward.update.bind(reward);
    reward.update = function (state) {
      try { original(state); } catch (e) { /* never break the reward flow */ }
      try { scan(state); } catch (_) {}
    };
  }

  if (document.readyState === 'complete') attach();
  else window.addEventListener('load', attach, { once: true });

  window.AopQuestMoment = { attach: attach, reset: function () { seen = null; } };
})();
