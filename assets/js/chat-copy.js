(function () {
    /* Copy-to-clipboard for AI replies is a real footer button rendered by
       app.js inside .aop-bubble-foot, so nothing is injected over the message
       text any more. This script only highlights fenced code blocks. */
    function scan() {
      var highlighter = window.hljs;
      if (!highlighter || !highlighter.highlightElement) return;
      var codes = document.querySelectorAll('.aop-text pre code:not([data-hljs])');
      for (var j = 0; j < codes.length; j++) {
        codes[j].setAttribute('data-hljs', '1');
        try { highlighter.highlightElement(codes[j]); } catch (e) {}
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
