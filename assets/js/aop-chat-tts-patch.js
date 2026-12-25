/*!
 * AOP chat voice patch (v2)
 * - speaks each new AI reply of the main chat (app.js emits "aop:ai-reply")
 * - respects the store settings ttsEnabled / ttsAutoPlay / ttsLang
 * - exposes window.AOP.TTS for other modules
 */
(function () {
  'use strict';

  let started = false;
  let tries = 0;

  /* پشتیبان: اگر ماژول تمرین بارگذاری نشد، صدای چت نباید بمیرد.
     فقط از speechSynthesis استفاده می‌کند و هیچ وابستگی به aop-workout.js ندارد. */
  function makeFallbackTTS() {
    const has =
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof window.SpeechSynthesisUtterance === 'function';
    let voices = [];
    const refresh = () => {
      try { voices = window.speechSynthesis.getVoices() || []; } catch (e) { voices = []; }
    };
    if (has) {
      refresh();
      try {
        window.speechSynthesis.addEventListener('voiceschanged', refresh);
      } catch (e) { window.speechSynthesis.onvoiceschanged = refresh; }
      window.setTimeout(refresh, 500);
    }
    const pick = (lang) => {
      const p = lang === 'en' ? 'en' : 'fa';
      return (
        voices.find((v) => String(v.lang || '').toLowerCase().indexOf(p) === 0) ||
        voices.find((v) => new RegExp(lang === 'en' ? 'english' : 'persian|farsi', 'i').test(String(v.name || ''))) ||
        null
      );
    };
    return {
      rate: 1,
      say(text, opts = {}) {
        if (!has || !text) return;
        try {
          const u = new window.SpeechSynthesisUtterance(String(text));
          const lang = opts.lang === 'en' ? 'en' : 'fa';
          u.lang = lang === 'en' ? 'en-US' : 'fa-IR';
          const v = pick(lang);
          if (v) u.voice = v;
          u.rate = this.rate;
          u.onstart = () => { if (opts.onStart) opts.onStart(); };
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(u);
        } catch (e) { /* ignore */ }
      },
      pause() { try { if (has) window.speechSynthesis.pause(); } catch (e) {} },
      resume() { try { if (has) window.speechSynthesis.resume(); } catch (e) {} },
      stop() { try { if (has) window.speechSynthesis.cancel(); } catch (e) {} },
      setRate(r) { this.rate = Math.min(2, Math.max(0.5, Number(r) || 1)); },
      getStatus() { return { speaking: has ? !!window.speechSynthesis.speaking : false, paused: false, queued: 0, rate: this.rate, fallback: true }; },
      unlock() { try { refresh(); } catch (e) {} },
    };
  }

  function init() {
    if (started) return;
    const store = window.AOP && window.AOP.store;
    if (!store) {
      if (tries < 200) {
        tries += 1;
        setTimeout(init, 50);
      }
      return;
    }
    /* ۶ ثانیه صبر برای ماژول تمرین؛ بعد از آن پشتیبان داخلی فعال می‌شود */
    const tts = window.AopTTS || (tries >= 120 ? makeFallbackTTS() : null);
    if (!tts) {
      if (tries < 200) {
        tries += 1;
        setTimeout(init, 50);
      }
      return;
    }
    started = true;

    /* باز کردن قفل پخش مرورگر با اولین لمس/کلید کاربر (سیاست autoplay در iOS و Chrome) */
    try {
      const unlockOnce = () => { try { if (tts.unlock) tts.unlock(); } catch (e) { /* ignore */ } };
      window.addEventListener('pointerdown', unlockOnce, { once: true, passive: true });
      window.addEventListener('touchstart', unlockOnce, { once: true, passive: true });
      window.addEventListener('keydown', unlockOnce, { once: true });
    } catch (e) { /* ignore */ }

    const cfg = () => store.get().settings || {};
    const patch = (p) =>
      store.update((s) => {
        s.settings = s.settings || {};
        Object.assign(s.settings, p);
      });

    window.addEventListener('aop:ai-reply', (event) => {
      const text = event.detail && event.detail.text;
      const settings = cfg();
      if (!text || settings.ttsEnabled === false || settings.ttsAutoPlay === false) return;
      const lang = settings.ttsLang === 'en' ? 'en' : 'fa';
      // Small delay so the chat bubble is rendered before the voice starts.
      setTimeout(() => tts.say(text, { lang }), 300);
    });

    window.AOP = window.AOP || {};
    window.AOP.TTS = {
      speak: (text, lang) => tts.say(text, { lang: lang === 'en' ? 'en' : 'fa' }),
      pause: () => tts.pause(),
      resume: () => tts.resume(),
      stop: () => tts.stop(),
      setRate: (r) => {
        tts.setRate(r);
        patch({ ttsRate: tts.rate });
      },
      getStatus: () => tts.getStatus(),
      isEnabled: () => cfg().ttsEnabled !== false,
      toggle: (enabled) => patch({ ttsEnabled: !!enabled }),
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
