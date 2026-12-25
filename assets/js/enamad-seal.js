/*!
 * LaLaMoz — progressive enhancement for the official eNamad trust seal.
 *
 * Rules:
 *   - Never alters href, src, referrerpolicy, target, or code on the official snippet.
 *   - Never adds rel="noreferrer" (trustseal.enamad.ir requires the origin Referer header).
 *   - Never substitutes a static/local copy of the eNamad logo image.
 *   - Only tracks load/error/timeout state so unreachable/VPN/local-preview sessions show
 *     a clean, honest Persian text fallback instead of a broken-image icon, and upgrades
 *     to the official dynamic image automatically whenever it finishes loading.
 */
(function (win) {
  'use strict';

  var doc = win && win.document;
  if (!doc) return;

  var MIN_DIM = 8; /* Reject 0x0 or 1x1 blank responses from unregistered hosts. */
  var FALLBACK_TIMEOUT_MS = 8000;
  var LINK_LABEL = 'نماد اعتماد الکترونیکی (اینماد) — استعلام در سامانه رسمی';

  function hasRealImage(img) {
    return !!img && img.complete && img.naturalWidth > MIN_DIM && img.naturalHeight > MIN_DIM;
  }

  function enhanceBox(box) {
    if (!box || box.getAttribute('data-enamad-wired') === '1') return;
    var anchor = box.querySelector('a');
    var img = anchor ? anchor.querySelector('img') : box.querySelector('img');
    if (!anchor || !img) return;
    box.setAttribute('data-enamad-wired', '1');

    if (!anchor.getAttribute('aria-label')) {
      anchor.setAttribute('aria-label', LINK_LABEL);
    }

    var timer = null;
    function clearTimer() {
      if (timer !== null) {
        win.clearTimeout(timer);
        timer = null;
      }
    }

    function setState(state) {
      box.setAttribute('data-enamad-state', state);
    }

    function onLoad() {
      clearTimer();
      setState(hasRealImage(img) ? 'ready' : 'fallback');
    }

    function onError() {
      clearTimer();
      setState('fallback');
    }

    if (img.complete) {
      onLoad();
      return;
    }

    setState('loading');
    img.addEventListener('load', onLoad);
    img.addEventListener('error', onError);
    timer = win.setTimeout(function () {
      timer = null;
      if (box.getAttribute('data-enamad-state') === 'loading') {
        setState(hasRealImage(img) ? 'ready' : 'fallback');
      }
    }, FALLBACK_TIMEOUT_MS);
  }

  function init() {
    var boxes = doc.querySelectorAll('.aop-enamad-box');
    for (var i = 0; i < boxes.length; i += 1) {
      enhanceBox(boxes[i]);
    }
  }

  win.AOPEnamad = { init: init, enhanceBox: enhanceBox, hasRealImage: hasRealImage };

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : this);
