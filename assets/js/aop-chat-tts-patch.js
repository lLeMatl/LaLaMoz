/*!
 * AOP chat voice patch (v2)
 * - speaks each new AI reply of the main chat (app.js emits "aop:ai-reply")
 * - respects the store settings ttsEnabled / ttsAutoPlay
 * - language comes from the shared Persian-first policy (assets/js/reply-lang.js):
 *   Persian by default, another language only on the user's explicit request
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
      const p = String(lang || 'fa').toLowerCase().split('-')[0];
      const names = {fa:'persian|farsi',en:'english',fr:'french',de:'german',es:'spanish',ar:'arabic',ru:'russian',tr:'turkish',zh:'chinese',ja:'japanese',it:'italian'};
      return (
        voices.find((v) => String(v.lang || '').toLowerCase().indexOf(p) === 0) ||
        voices.find((v) => new RegExp(names[p] || p, 'i').test(String(v.name || ''))) ||
        null
      );
    };
    return {
      rate: 1,
      say(text, opts = {}) {
        if (!has || !text) return;
        try {
          const u = new window.SpeechSynthesisUtterance(String(text));
          const rawLang = String(opts.lang || 'fa').trim().toLowerCase();
          const lang = /^[a-z]{2}(?:-[a-z]{2})?$/.test(rawLang) ? rawLang.split('-')[0] : 'fa';
          const locales = {fa:'fa-IR',en:'en-US',fr:'fr-FR',de:'de-DE',es:'es-ES',ar:'ar-SA',ru:'ru-RU',tr:'tr-TR',zh:'zh-CN',ja:'ja-JP',it:'it-IT'};
          u.lang = locales[lang] || rawLang;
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

    /* قانون زبان: پیش‌فرض فارسی؛ فقط درخواست صریح کاربر زبان پاسخ را عوض می‌کند.
       زبانِ واقعیِ متن هم بررسی می‌شود تا پاسخ انگلیسی‌مانده با صدای فارسی خوانده نشود. */
    const langOf = (text, requested) => {
      const api = window.AopReplyLang || window.AopLang;
      const want = api && typeof api.normalize === 'function' ? api.normalize(requested) : 'fa';
      if (want !== 'fa') return want;
      if (api && typeof api.languageOf === 'function') {
        const actual = api.normalize(api.languageOf(text));
        if (actual !== 'fa') return actual;
      }
      return 'fa';
    };

    /* app.js و پل آرمان هر دو ممکن است همان پاسخ را منتشر کنند؛ یک بار پخش شود */
    let lastReply = '';
    let lastReplyAt = 0;
    window.addEventListener('aop:ai-reply', (event) => {
      const text = event.detail && event.detail.text;
      const settings = cfg();
      if (!text || settings.ttsEnabled === false || settings.ttsAutoPlay === false) return;
      const now = Date.now();
      if (text === lastReply && now - lastReplyAt < 4000) return;
      lastReply = text;
      lastReplyAt = now;
      const requested = String(event.detail && event.detail.lang || 'fa').trim().toLowerCase();
      const lang = /^[a-z]{2}(?:-[a-z]{2})?$/.test(requested) ? requested.split('-')[0] : 'fa';
      // پاسخ فارسی پیش‌فرض است؛ زبان دیگر فقط از درخواست صریح همراه همان پاسخ می‌آید.
      setTimeout(() => tts.say(text, { lang: langOf(text, lang) }), 300);
    });

    window.AOP = window.AOP || {};
    window.AOP.TTS = {
      speak: (text, lang) => tts.say(text, { lang: langOf(text, lang) }),
      /* Only voice-control invokes this after the user has explicitly turned on the mic. */
      speakVoiceReply: (text, lang) => {
        // Voice conversation replies are immediate and must not queue behind stale chat audio.
        tts.stop();
        return tts.say(text, { lang: langOf(text, lang), forceAudio: true });
      },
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
