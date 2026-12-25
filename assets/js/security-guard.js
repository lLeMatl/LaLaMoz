/*!
 * AOP — navigation & injection guard (first-party, no dependencies, no network).
 *
 * Purpose: keep browsing inside this site. Nothing here opens a window, tab,
 * advertisement, pop-under or external page; the guard only refuses actions that
 * try to. It is loaded blocking, before every other script, on index.html and
 * aop-entry.html, so it installs ahead of the app bundle.
 *
 * What it refuses
 *   - window.open() unless a real user gesture asked for a *same-origin* window
 *   - links/areas/forms that would navigate off-origin (javascript:, data:,
 *     vbscript:, mailto:, tel: and unknown schemes included)
 *   - injected <iframe>, <object>, <embed>, <applet>, <portal>
 *   - injected cross-origin <script> / <link> (stylesheet, preload, manifest…)
 *   - <meta http-equiv="refresh"> and <base href> injection
 *   - document.write()/writeln() after the guard is installed
 *   - service-worker registration outside this origin
 *   - ping/trackback attributes on links, `_blank` anchors without noopener
 *
 * What it deliberately does not change
 *   - hash routing (#/workout …), same-origin navigation, the onboarding redirect
 *     (aop-entry.html -> ./index.html) and the update reload (?_aop_release=…)
 *   - the Android “open in Chrome” intent link (same host, same-origin fallback)
 *   - generated downloads (blob:/data: with the download attribute)
 *   - audio/video/fetch to the endpoints the app already used; those are covered
 *     by the Content-Security-Policy, not by this guard
 *
 * Enforcement is intentionally fail-closed but never throws into the page: every
 * hook is wrapped, and a blocked action simply does not happen. Decisions are
 * logged (console + aop:security-block event + a bounded in-memory list) so a
 * QA run can prove what was refused.
 */
(function (win) {
  'use strict';

  if (!win || win.AOPSecurity) return;

  var MAX_LOG = 40;

  /* ---------------------------------------------------------------- policy */

  var POLICY = {
    version: 1,
    /* New windows/tabs allowed without further review: none. No feature of the
       site opens a second browsing context, so this list stays empty. Adding an
       origin here is a security decision documented in
       docs/reports/security-hardening.md. */
    popupOrigins: [],
    /* Cross-origin script origins allowed to execute: none. Every script is
       first-party and shipped from this repository (see the CSP meta tag). */
    scriptOrigins: [],
    /* Cross-origin document/frame origins: none. */
    frameOrigins: [],
    /* استثنای باریکِ «پخش زنده» در QUICK ACCESS: فقط iframe هم‌مبدأ با کلاسِ
       نشانه‌گذاری‌شده و مسیر ثابتِ بازیِ ساخته‌شدهٔ همین مخزن. هر iframe دیگری
       (بدون کلاس، مسیر دیگر، مبدأ دیگر) همچنان حذف می‌شود. */
    framePaths: ['./game/index.html'],
    liveFrameClass: 'aop-qa-live-frame',
    /* استثنای باریکِ نماد اعتماد الکترونیکی (اینماد): فقط کلیک مستقیم کاربر روی
       لینک رسمی شناسنامهٔ همین دامنه مجاز است (window.open و form action همچنان
       مسدودند). rel=noreferrer به این لینک اضافه نمی‌شود تا هدر Referer (با دامنهٔ
       مبدأ از طریق referrerpolicy="origin") برای احراز در trustseal.enamad.ir برسد. */
    trustedExternalLinks: [
      'https://trustseal.enamad.ir/?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY'
    ],
    /* Links carried by the Android browser guidance (intent://Host/path#Intent;…)
       are only accepted for this host, with a same-origin fallback URL. */
    intentSchemes: ['http:', 'https:'],
    /* Upper bound of remembered refusals; keeps memory flat on long sessions. */
    maxLog: MAX_LOG
  };

  var blocked = [];

  /* ---------------------------------------------------------------- helpers */

  function originOfUrl(url) {
    if (!url) return '';
    try {
      if (url.origin && url.origin !== 'null') return url.origin;
      return url.protocol + '//' + url.host;
    } catch (e) {
      return '';
    }
  }

  function selfOrigin() {
    try {
      if (win.location && win.location.origin) return win.location.origin;
      return win.location.protocol + '//' + win.location.host;
    } catch (e) {
      return '';
    }
  }

  function toUrl(raw, base) {
    if (raw === null || raw === undefined) return null;
    var text = String(raw).trim();
    if (!text) return null;
    var fallbackBase = base;
    if (!fallbackBase) {
      try {
        fallbackBase = (win.document && win.document.baseURI) || (win.location && win.location.href) || undefined;
      } catch (e) {
        fallbackBase = undefined;
      }
    }
    try {
      return new URL(text, fallbackBase);
    } catch (e) {
      return null;
    }
  }

  function isHttp(url) {
    return !!url && (url.protocol === 'http:' || url.protocol === 'https:');
  }

  function isSameOrigin(url) {
    var self = selfOrigin();
    return !!self && originOfUrl(url) === self;
  }

  function allow(target, reason) {
    return { allow: true, reason: reason || 'allowed', target: target || '' };
  }

  function deny(reason, target) {
    return { allow: false, reason: reason || 'blocked', target: target || '' };
  }

  /* javascript:… written with tabs/newlines/entities is still javascript:. */
  function schemeOf(text) {
    var compact = String(text).replace(/[\u0000-\u0020\u00a0]+/g, '').toLowerCase();
    var idx = compact.indexOf(':');
    return idx < 0 ? '' : compact.slice(0, idx + 1);
  }

  /* intent://host/path#Intent;scheme=https;package=…;S.browser_fallback_url=…;end
     Accepted only when the intent targets this host and the fallback URL stays
     on this origin. Anything else would hand navigation to another app. */
  function classifyIntent(raw) {
    var text = String(raw);
    var url = toUrl(text);
    if (!url) return deny('intent-unparsable', text);
    var host = '';
    try {
      host = url.host || '';
    } catch (e) {
      host = '';
    }
    var selfHost = '';
    try {
      selfHost = win.location.host || '';
    } catch (e) {
      selfHost = '';
    }
    if (!selfHost || host !== selfHost) return deny('intent-off-origin', text);
    var fragment = text.slice(text.indexOf('#') + 1).split(';');
    var scheme = '';
    var fallback = '';
    for (var i = 0; i < fragment.length; i += 1) {
      var part = fragment[i];
      if (part.indexOf('scheme=') === 0) scheme = part.slice(7);
      else if (part.indexOf('S.browser_fallback_url=') === 0) fallback = part.slice(23);
    }
    if (scheme && POLICY.intentSchemes.indexOf(scheme.toLowerCase() + ':') < 0) {
      return deny('intent-scheme', text);
    }
    if (fallback) {
      var decoded = '';
      try {
        decoded = decodeURIComponent(fallback);
      } catch (e) {
        return deny('intent-fallback-unparsable', text);
      }
      var fb = toUrl(decoded);
      if (!fb || !isSameOrigin(fb)) return deny('intent-fallback-off-origin', text);
    }
    return allow(text, 'intent-same-origin');
  }

  /* ------------------------------------------------------- policy decisions */

  /* Is this exact URL on the pinned external-link allowlist (e.g. eNamad seal)? */
  function isTrustedExternalLink(url) {
    if (!url || !isHttp(url)) return false;
    return POLICY.trustedExternalLinks.indexOf(url.href) >= 0;
  }

  function isTrustedOriginReferrerAnchor(anchor) {
    if (!anchor) return false;
    var policy = (anchor.getAttribute('referrerpolicy') || '').trim().toLowerCase();
    if (policy !== 'origin') return false;
    return isTrustedExternalLink(toUrl(anchor.getAttribute('href')));
  }

  /* Is this URL allowed as a top-level navigation started by this document? */
  function classifyNavigation(raw, opts) {
    opts = opts || {};
    if (raw === null || raw === undefined) return deny('missing-href');
    var text = String(raw).trim();
    if (!text) return deny('empty-href');
    if (text.charAt(0) === '#') return allow(text, 'same-document');
    var scheme = schemeOf(text);
    if (scheme === 'javascript:' || scheme === 'vbscript:') return deny('script-url', text);
    if (scheme === 'data:') {
      return opts.download ? allow(text, 'download') : deny('data-url-navigation', text);
    }
    var url = toUrl(text);
    if (!url) return deny('invalid-url', text);
    if (url.protocol === 'blob:') {
      return opts.download ? allow(url.href, 'download') : deny('blob-navigation', url.href);
    }
    if (url.protocol === 'intent:') return classifyIntent(text);
    if (!isHttp(url)) return deny('scheme-not-allowed', url.protocol || text);
    if (isSameOrigin(url)) return allow(url.href, 'same-origin');
    if (opts.link && isTrustedExternalLink(url)) return allow(url.href, 'trusted-external-link');
    return deny('external-navigation', url.href);
  }

  /* May this code open a new browsing context right now? */
  function classifyPopup(raw, opts) {
    opts = opts || {};
    if (raw === null || raw === undefined || String(raw).trim() === '') return deny('blank-window');
    var res = classifyNavigation(raw, {});
    if (!res.allow) return deny(res.reason, res.target);
    if (!opts.trustedGesture) return deny('no-user-gesture', res.target);
    var origin = originOfUrl(toUrl(res.target));
    if (origin && origin === selfOrigin()) return allow(res.target, 'same-origin-popup');
    if (origin && POLICY.popupOrigins.indexOf(origin) >= 0) return allow(res.target, 'allowlisted-popup');
    return deny('popup-origin-not-allowed', res.target);
  }

  /* May this (script|style|frame|object|embed|manifest|preload) resource load? */
  function classifyResource(raw, kind, opts) {
    opts = opts || {};
    kind = String(kind || 'resource').toLowerCase();
    if (raw === null || raw === undefined) return deny('missing-src');
    var text = String(raw).trim();
    if (!text) return deny('empty-src');
    if (kind === 'frame' || kind === 'object' || kind === 'embed') {
      var frameOrigin = originOfUrl(toUrl(text, opts.base));
      if (frameOrigin && POLICY.frameOrigins.indexOf(frameOrigin) >= 0) {
        return allow(text, 'allowlisted-frame');
      }
      return deny('embedded-content', text);
    }
    var url = toUrl(text, opts.base);
    if (!url) return deny('invalid-src', text);
    if (url.protocol === 'blob:') {
      return (kind === 'manifest' || kind === 'download') ? allow(url.href, 'generated') : deny('blob-resource', kind);
    }
    if (url.protocol === 'data:') {
      return (kind === 'image' || kind === 'font' || kind === 'style-inline') ? allow(text, 'inline-data') : deny('data-resource', kind);
    }
    if (!isHttp(url)) return deny('scheme-not-allowed', url.protocol || text);
    if (isSameOrigin(url)) return allow(url.href, 'same-origin');
    if (kind === 'script' && POLICY.scriptOrigins.indexOf(originOfUrl(url)) >= 0) {
      return allow(url.href, 'allowlisted-script');
    }
    return deny('cross-origin-' + kind, url.href);
  }

  /* ----------------------------------------------------------- instrumentation */

  var listeners = [];

  function note(kind, detail) {
    var entry = { at: Date.now(), kind: String(kind), detail: String(detail === undefined ? '' : detail).slice(0, 300) };
    blocked.push(entry);
    if (blocked.length > MAX_LOG) blocked.shift();
    try {
      if (win.console && typeof win.console.warn === 'function') {
        win.console.warn('[AOP security] blocked ' + entry.kind + ': ' + entry.detail);
      }
    } catch (e) { /* console unavailable */ }
    try {
      var doc = win.document;
      if (doc && typeof doc.dispatchEvent === 'function' && typeof win.CustomEvent === 'function') {
        doc.dispatchEvent(new win.CustomEvent('aop:security-block', { detail: entry }));
      }
    } catch (e) { /* no DOM / no CustomEvent */ }
    for (var i = 0; i < listeners.length; i += 1) {
      try {
        listeners[i](entry);
      } catch (e) { /* a listener must never break enforcement */ }
    }
  }

  /* ------------------------------------------------------------- public API */

  var api = {
    version: 1,
    policy: POLICY,
    blocked: blocked,
    native: {},
    classifyNavigation: classifyNavigation,
    classifyPopup: classifyPopup,
    classifyResource: classifyResource,
    originOf: function (raw) {
      return originOfUrl(toUrl(raw));
    },
    report: function () {
      return {
        version: 1,
        blocked: blocked.slice(),
        policy: {
          popupOrigins: POLICY.popupOrigins.slice(),
          scriptOrigins: POLICY.scriptOrigins.slice(),
          frameOrigins: POLICY.frameOrigins.slice(),
          trustedExternalLinks: POLICY.trustedExternalLinks.slice()
        }
      };
    },
    onBlock: function (fn) {
      if (typeof fn === 'function') listeners.push(fn);
    }
  };

  win.AOPSecurity = api;

  /* Without a DOM (unit tests, workers) only the pure classifiers are exposed. */
  var doc = win.document;
  if (!doc || typeof doc.addEventListener !== 'function') return;

  /* --------------------------------------------------------------- install */

  var lastGesture = 0;
  var GESTURE_WINDOW_MS = 1500;

  function markGesture() {
    lastGesture = Date.now();
  }

  function hasGesture() {
    return lastGesture > 0 && (Date.now() - lastGesture) < GESTURE_WINDOW_MS;
  }

  ['pointerdown', 'mousedown', 'touchstart', 'keydown', 'click'].forEach(function (type) {
    try {
      doc.addEventListener(type, markGesture, true);
    } catch (e) { /* old browser */ }
  });

  function removeNode(node, kind, detail) {
    note(kind, detail);
    try {
      if (node && node.parentNode) node.parentNode.removeChild(node);
      else if (node && node.remove) node.remove();
    } catch (e) { /* already detached */ }
  }

  /* ------------------------------------------------------------ window.open */

  if (typeof win.open === 'function') {
    api.native.open = win.open;
    var guardedOpen = function (url, target, features) {
      var res = classifyPopup(url, { trustedGesture: hasGesture() });
      if (!res.allow) {
        note('popup', res.reason + (res.target ? ' ' + res.target : ''));
        return null;
      }
      try {
        return api.native.open.call(win, res.target, target, features);
      } catch (e) {
        return null;
      }
    };
    try {
      Object.defineProperty(win, 'open', { value: guardedOpen, writable: true, configurable: true });
    } catch (e) {
      try { win.open = guardedOpen; } catch (e2) { /* frozen window */ }
    }
  }

  /* ------------------------------------------------------- document.write */

  ['write', 'writeln'].forEach(function (name) {
    if (typeof doc[name] !== 'function') return;
    api.native[name] = doc[name];
    var guarded = function () {
      note('document-write', name);
      return undefined;
    };
    try {
      Object.defineProperty(doc, name, { value: guarded, writable: true, configurable: true });
    } catch (e) { /* non-configurable in this engine */ }
  });

  /* ------------------------------------------------------- service worker */

  try {
    var sw = win.navigator && win.navigator.serviceWorker;
    if (sw && typeof sw.register === 'function') {
      api.native.serviceWorkerRegister = sw.register;
      var guardedRegister = function (scriptURL) {
        var res = classifyResource(scriptURL, 'script');
        if (!res.allow) {
          note('service-worker', res.reason + ' ' + (res.target || scriptURL));
          var err = win.DOMException ? new win.DOMException('Blocked by AOP security policy', 'SecurityError')
            : new Error('Blocked by AOP security policy');
          return Promise.reject(err);
        }
        return api.native.serviceWorkerRegister.apply(sw, arguments);
      };
      Object.defineProperty(sw, 'register', { value: guardedRegister, writable: true, configurable: true });
    }
  } catch (e) { /* no service worker support */ }

  /* ------------------------------------------------------- click & form guard */

  function closestAnchor(node) {
    while (node && node.nodeType === 1) {
      var tag = node.tagName ? node.tagName.toLowerCase() : '';
      if ((tag === 'a' || tag === 'area') && node.hasAttribute('href')) return node;
      node = node.parentNode;
    }
    return null;
  }

  function hardenAnchor(anchor) {
    try {
      if (anchor.hasAttribute('ping')) anchor.removeAttribute('ping');
      var target = (anchor.getAttribute('target') || '').toLowerCase();
      if (target === '_blank') {
        var rel = (anchor.getAttribute('rel') || '').toLowerCase();
        var tokens = rel ? rel.split(/\s+/).filter(Boolean) : [];
        if (tokens.indexOf('noopener') < 0) tokens.push('noopener');
        /* Do NOT append noreferrer on the pinned eNamad anchor: rel=noreferrer
           overrides referrerpolicy="origin" and hides the origin Referer header
           that trustseal.enamad.ir checks before showing the certificate. */
        if (!isTrustedOriginReferrerAnchor(anchor)) {
          if (tokens.indexOf('noreferrer') < 0) tokens.push('noreferrer');
        }
        anchor.setAttribute('rel', tokens.join(' '));
      }
    } catch (e) { /* detached node */ }
  }

  function guardNavigationEvent(ev) {
    if (!ev || ev.defaultPrevented) return;
    var anchor = closestAnchor(ev.target);
    if (!anchor) return;
    hardenAnchor(anchor);
    var res = classifyNavigation(anchor.getAttribute('href'), {
      download: anchor.hasAttribute('download'),
      link: true
    });
    if (res.allow) return;
    try {
      ev.preventDefault();
    } catch (e) { /* passive listener */ }
    note('navigation', res.reason + (res.target ? ' ' + res.target : ''));
  }

  try {
    doc.addEventListener('click', guardNavigationEvent, true);
    doc.addEventListener('auxclick', guardNavigationEvent, true);
  } catch (e) { /* no event support */ }

  try {
    doc.addEventListener('submit', function (ev) {
      var form = ev.target;
      if (!form || !form.tagName || form.tagName.toLowerCase() !== 'form') return;
      var action = form.getAttribute('action');
      if (!action) return; /* stays on this document */
      var res = classifyNavigation(action, {});
      if (!res.allow) {
        ev.preventDefault();
        note('form', res.reason + ' ' + res.target);
      }
    }, true);
  } catch (e) { /* no event support */ }

  /* ------------------------------------------------ runtime injection guard */

  var DANGER_SELECTOR = 'iframe,frame,frameset,object,embed,applet,portal,' +
    'script[src],link[href],base[href],meta[http-equiv],a[href],area[href],form[action],' +
    '[formaction],[ping]';

  function linkKind(el) {
    var rel = (el.getAttribute('rel') || '').toLowerCase();
    if (rel.indexOf('manifest') >= 0) return 'manifest';
    if (rel.indexOf('stylesheet') >= 0) return 'style';
    if (rel.indexOf('modulepreload') >= 0) return 'script';
    if (rel.indexOf('preload') >= 0) {
      var as = (el.getAttribute('as') || '').toLowerCase();
      if (as === 'script') return 'script';
      if (as === 'style') return 'style';
      if (as === 'font') return 'font';
      if (as === 'image') return 'image';
      return 'preload';
    }
    if (rel.indexOf('prefetch') >= 0 || rel.indexOf('preconnect') >= 0 || rel.indexOf('dns-prefetch') >= 0) return 'preload';
    if (rel.indexOf('icon') >= 0) return 'image';
    return '';
  }

  /* فقط iframeِ پخش زندهٔ QUICK ACCESS: کلاس نشانه + مسیر ثابت بازی (هم‌مبدأ).
     data-src (قبل از روشن‌شدن) هم پذیرفته می‌شود چون src هنوز ست نشده است. */
  function isLiveGameFrame(el) {
    try {
      var cls = el.getAttribute('class') || '';
      if (cls.indexOf(POLICY.liveFrameClass) < 0) return false;
      var src = el.getAttribute('src') || el.getAttribute('data-src') || '';
      for (var i = 0; i < POLICY.framePaths.length; i += 1) {
        var p = POLICY.framePaths[i];
        if (src === p || src.indexOf(p + '?') === 0 || src.indexOf(p + '#') === 0) return true;
      }
      return false;
    } catch (e) {
      return false;
    }
  }

  function checkElement(el) {
    if (!el || el.nodeType !== 1) return;
    var tag = (el.tagName || '').toLowerCase();

    if (tag === 'iframe' || tag === 'frame' || tag === 'frameset' || tag === 'object' ||
        tag === 'embed' || tag === 'applet' || tag === 'portal') {
      if (tag === 'iframe' && isLiveGameFrame(el)) return; // پخش زندهٔ بازی (هم‌مبدأ، مسیر ثابت)
      removeNode(el, 'embedded-content', tag + ' ' + (el.getAttribute('src') || el.getAttribute('data') || '(inline)'));
      return;
    }

    if (tag === 'meta') {
      var equiv = (el.getAttribute('http-equiv') || '').toLowerCase();
      if (equiv === 'refresh') removeNode(el, 'meta-refresh', el.getAttribute('content') || '');
      return;
    }

    if (tag === 'base') {
      removeNode(el, 'base-element', el.getAttribute('href') || '');
      return;
    }

    if (tag === 'script') {
      var src = el.getAttribute('src');
      if (!src) return; /* inline code is governed by the CSP hash list */
      var sres = classifyResource(src, 'script');
      if (!sres.allow) removeNode(el, 'script-injection', sres.reason + ' ' + (sres.target || src));
      return;
    }

    if (tag === 'link') {
      var href = el.getAttribute('href');
      if (!href) return;
      var kind = linkKind(el);
      if (!kind) return; /* canonical/alternate/… load nothing */
      var lres = classifyResource(href, kind);
      if (!lres.allow) removeNode(el, 'link-injection', kind + ' ' + lres.reason + ' ' + (lres.target || href));
      return;
    }

    if (tag === 'a' || tag === 'area') {
      hardenAnchor(el);
      return;
    }

    if (tag === 'form') {
      try {
        if (el.hasAttribute('formtarget') && /_blank/i.test(el.getAttribute('formtarget'))) {
          el.removeAttribute('formtarget');
        }
        var action = el.getAttribute('action');
        if (action && !classifyNavigation(action, {}).allow) {
          el.removeAttribute('action');
          note('form', 'removed off-origin action ' + action);
        }
      } catch (e) { /* detached */ }
      return;
    }

    if (el.hasAttribute && el.hasAttribute('formaction')) {
      try {
        var fa = el.getAttribute('formaction');
        if (fa && !classifyNavigation(fa, {}).allow) el.removeAttribute('formaction');
      } catch (e) { /* detached */ }
    }
    if (el.hasAttribute && el.hasAttribute('ping')) {
      try { el.removeAttribute('ping'); } catch (e) { /* detached */ }
    }
  }

  function inspect(root) {
    if (!root || root.nodeType !== 1) return;
    checkElement(root);
    if (!root.childElementCount) return; /* leaves are the common case */
    try {
      var found = root.querySelectorAll(DANGER_SELECTOR);
      for (var i = 0; i < found.length; i += 1) {
        if (found[i] && found[i].isConnected !== false) checkElement(found[i]);
      }
    } catch (e) { /* selector unsupported */ }
  }

  /* Ancestor insertion in the same batch already scans the whole subtree, so a
     child added together with its parent does not need a second scan. Keeps the
     cost linear on large React renders without weakening the check. */
  function coveredByNewAncestor(node, lookup) {
    var parent = node.parentNode;
    var depth = 0;
    while (parent && parent.nodeType === 1 && depth < 64) {
      if (lookup(parent)) return true;
      parent = parent.parentNode;
      depth += 1;
    }
    return false;
  }

  function startObserver() {
    if (typeof win.MutationObserver !== 'function') return;
    try {
      var observer = new win.MutationObserver(function (records) {
        var added = [];
        for (var r = 0; r < records.length; r += 1) {
          var nodes = records[r].addedNodes;
          for (var i = 0; i < nodes.length; i += 1) {
            if (nodes[i] && nodes[i].nodeType === 1) added.push(nodes[i]);
          }
        }
        if (added.length < 2) {
          if (added.length === 1) inspect(added[0]);
          return;
        }
        var inBatch;
        if (typeof win.Set === 'function') {
          var seen = new win.Set(added);
          inBatch = function (el) { return seen.has(el); };
        } else {
          inBatch = function (el) { return added.indexOf(el) >= 0; };
        }
        for (var n = 0; n < added.length; n += 1) {
          if (!added[n].isConnected) continue;
          if (coveredByNewAncestor(added[n], inBatch)) continue;
          inspect(added[n]);
        }
      });
      observer.observe(doc.documentElement, { childList: true, subtree: true });
      api.observer = observer;
    } catch (e) { /* no observer support: CSP remains */ }
  }

  function sweep() {
    try {
      if (doc.documentElement) inspect(doc.documentElement);
    } catch (e) { /* nothing to sweep yet */ }
  }

  sweep();
  startObserver();

  if (doc.readyState === 'loading') {
    try {
      doc.addEventListener('DOMContentLoaded', sweep, { once: true });
    } catch (e) {
      try { doc.addEventListener('DOMContentLoaded', sweep, false); } catch (e2) { /* ignore */ }
    }
  }
})(typeof window !== 'undefined' ? window : this);
