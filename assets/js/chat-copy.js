(function () {
    /* Copy-to-clipboard for AI replies is a real footer button rendered by
       app.js inside .aop-bubble-foot, so nothing is injected over the message
       text any more. This script only highlights fenced code blocks.

       The highlighter is 118 KB (~40 KB gzip) and most visits never show a code
       block, so it is loaded on the first fenced block instead of on every page
       load. Colour output is identical: same file, same version, same call. */
    var HL_SRC = './assets/js/highlight.js?v=16';
    var hlLoading = false;
    var hlWaiters = [];

    function whenHighlighter(fn) {
      if (window.hljs && window.hljs.highlightElement) { fn(window.hljs); return; }
      hlWaiters.push(fn);
      if (hlLoading) return;
      hlLoading = true;
      var el = document.createElement('script');
      el.src = HL_SRC;
      el.async = true;
      el.fetchPriority = 'low';
      el.onload = el.onerror = function () {
        hlLoading = false;
        var list = hlWaiters;
        hlWaiters = [];
        for (var i = 0; i < list.length; i++) {
          try { list[i](window.hljs); } catch (e) {}
        }
      };
      (document.head || document.documentElement).appendChild(el);
    }

    function scan() {
      var pending = document.querySelectorAll('.aop-text pre code:not([data-hljs])');
      if (!pending.length) return;
      if (!(window.hljs && window.hljs.highlightElement)) {
        whenHighlighter(function (highlighter) {
          if (!highlighter || !highlighter.highlightElement) return;
          scan();
        });
        return;
      }
      var highlighter = window.hljs;
      for (var j = 0; j < pending.length; j++) {
        pending[j].setAttribute('data-hljs', '1');
        try { highlighter.highlightElement(pending[j]); } catch (e) {}
      }
    }
    function start() {
      var scheduled = false;
      var obs = new MutationObserver(function () {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(function () { scheduled = false; scan(); });
      });
      obs.observe(document.body, { childList: true, subtree: true, characterData: true });
      scan();
    }
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);
    window.addEventListener('load', scan, { once: true });
  })();
