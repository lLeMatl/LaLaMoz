/* Shared keyboard and focus management for application dialogs. */
(function () {
  'use strict';

  var selector = '[role="dialog"]';
  var activeDialog = null;
  var returnFocusTo = null;
  var pendingTrigger = null;
  var syncQueued = false;

  function isVisible(element) {
    return !!(element && element.isConnected && element.getClientRects().length &&
      getComputedStyle(element).visibility !== 'hidden' && getComputedStyle(element).display !== 'none');
  }

  function topDialog() {
    var dialogs = Array.prototype.slice.call(document.querySelectorAll(selector));
    for (var i = dialogs.length - 1; i >= 0; i--) {
      if (isVisible(dialogs[i]) && (dialogs[i].getAttribute('aria-modal') === 'true' || dialogs[i].classList.contains('aop-drawer'))) return dialogs[i];
    }
    return null;
  }

  function focusables(dialog) {
    return Array.prototype.slice.call(dialog.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), summary'
    )).filter(function (element) {
      return isVisible(element) && element.getAttribute('aria-hidden') !== 'true' && !element.closest('[inert], [hidden]');
    });
  }

  function scheduleSync() {
    if (syncQueued) return;
    syncQueued = true;
    requestAnimationFrame(function () {
      syncQueued = false;
      var next = topDialog();
      if (next === activeDialog) return;
      if (!activeDialog && next) {
        var current = document.activeElement;
        returnFocusTo = current && current !== document.body && !next.contains(current) ? current :
          pendingTrigger && Date.now() - pendingTrigger.time < 2500 && pendingTrigger.element.isConnected ? pendingTrigger.element : null;
        pendingTrigger = null;
      }
      activeDialog = next;
      document.documentElement.classList.toggle('aop-dialog-open', !!next);
      if (next) {
        window.setTimeout(function () {
          if (topDialog() !== next || next.contains(document.activeElement)) return;
          var preferred = next.querySelector('[autofocus], .aop-menu-close, .aop-help-close, button[aria-label="بستن"]');
          var target = preferred && isVisible(preferred) ? preferred : focusables(next)[0];
          if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
        }, 0);
      } else if (returnFocusTo && returnFocusTo.isConnected && typeof returnFocusTo.focus === 'function') {
        var restore = returnFocusTo;
        returnFocusTo = null;
        window.setTimeout(function () { try { restore.focus({ preventScroll: true }); } catch (error) {} }, 0);
      }
    });
  }

  function closeDialog(dialog) {
    if (dialog.classList.contains('aop-start-choice')) return false;
    var closeButton = dialog.querySelector('.aop-help-close, .aop-menu-close, button[aria-label="بستن"], button[aria-label="بستن راهنما"]');
    if (closeButton) {
      closeButton.click();
      return true;
    }
    var layer = dialog.closest('.aop-help-layer, .aop-menu-layer, .aop-tour-layer, .fixed.inset-0');
    if (layer) {
      layer.click();
      return true;
    }
    return false;
  }

  document.addEventListener('click', function (event) {
    if (topDialog() || !event.target || !event.target.closest) return;
    var trigger = event.target.closest('button, a[href], [role="button"]');
    if (trigger) pendingTrigger = { element: trigger, time: Date.now() };
  }, true);

  document.addEventListener('keydown', function (event) {
    var dialog = topDialog();
    if (!dialog) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeDialog(dialog);
      return;
    }
    if (event.key !== 'Tab') return;
    var items = focusables(dialog);
    if (!items.length) {
      event.preventDefault();
      dialog.setAttribute('tabindex', '-1');
      dialog.focus({ preventScroll: true });
      return;
    }
    var first = items[0], last = items[items.length - 1];
    if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
      event.preventDefault(); first.focus();
    }
  }, true);

  var observer = new MutationObserver(scheduleSync);
  function start() {
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'aria-modal'] });
    scheduleSync();
  }
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
