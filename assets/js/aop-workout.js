/*!
 * AOP Workout module (v2)
 * Flow: focus wizard -> AI consultation (gradual questions, proposal with reasons,
 * yes/no confirmation) -> program browser -> voice-guided session player.
 * Needs: window.React / window.ReactDOM and window.AOP (store, Ga, toast) from app.js,
 * window.lottie from lottie.min.js, and assets/data/workout-core.js (single shipped dataset).
 */
(function () {
  'use strict';

  if (!window.React || !window.ReactDOM) {
    console.error('[AOP Workout] React is not exposed by app.js; the workout module did not start.');
    return;
  }

  const { useState, useEffect, useRef, useReducer, useMemo } = React;
  const h = React.createElement;

  /* ---------------------------------------------------------------- helpers */
  const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
  const faNum = (v) => String(v).replace(/\d/g, (d) => FA_DIGITS[d]);
  const numFor = (v, lang) => (lang === 'en' ? String(v) : faNum(v));
  const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  /* Timer digits.
     The stuck-looking «۰:۰۸» in the user's screenshot is two separate problems:
       1. logical order. `faNum('0:08')` gives «۰:۰۸»; in an RTL context the
          bidi algorithm renders that run right-to-left, so the seconds land on
          the left of the zero — which reads to a Persian reader as a single
          digit «۸» in «۰:۸». The clock is a number, so it is explicitly LTR.
       2. font. The module asks for Eastern Arabic-Indic numerals (۰-۹), and some
          phone builds of Vazirmatn (or its fallback) have no glyphs for them, so
          each missing glyph becomes a .notdef blob. If the font cannot draw our
          digits, Arabic-Indic ones are used instead — always present. */
  const FA_DIGIT_CHARS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  function digitsRenderable() {
    if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.check !== 'function') return true;
    try {
      /* check with the feature settings the timer really uses: `ss01` is absent
         from every shipped Vazirmatn weight, and asking for it makes the check
         pass on fonts that cannot draw these digits in the first place */
      return document.fonts.check('16px Vazirmatn', FA_DIGIT_CHARS.join(''));
    } catch (e) {
      return true;
    }
  }
  const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
  /* Eastern-Arabic digits (۰–۹) are drawn from the same boxes but land at
     different baselines, so a row of them can read lower than the Latin digits
     beside it. When the font cannot draw them, swap in the Arabic-Indic forms
     instead of leaving holes. */
  const fmtDigits = (txt) => (digitsRenderable() ? String(txt) : String(txt).replace(/[۰-۹]/g, (d) => AR_DIGITS[FA_DIGIT_CHARS.indexOf(d)]));
  const fmtClock = (sec) => fmtDigits(faNum(clock(Math.max(0, Math.round(Number(sec) || 0)))));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  // Same "today" the app uses for its health records (local calendar date).
  const todayISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  const PART_KEYS = ['Full body', 'Upper body', 'Lower Body', 'Abs', 'Chest', 'Arms', 'Shoulders'];
  const PART_FA = {
    'Full body': 'تمام بدن',
    'Upper body': 'بالاتنه',
    'Lower Body': 'پایین‌تنه',
    Abs: 'شکم',
    Chest: 'سینه',
    Arms: 'بازو',
    Shoulders: 'شانه',
  };
  const LEVEL_FA = ['مبتدی', 'متوسط', 'پیشرفته'];
  const LEVEL_TONE = ['gold', 'blue', 'danger'];
  const PHASE_FA = { 0: 'اصلی', 1: 'گرم کردن', 2: 'سرد کردن' };

  const GOAL_OPTIONS = [
    { id: 'fat_loss', label: 'کاهش وزن', desc: 'کم کردن چربی بدن و سبک‌تر شدن' },
    { id: 'muscle_gain', label: 'افزایش عضله', desc: 'ساختن حجم و قدرت عضلانی' },
    { id: 'fitness', label: 'تناسب اندام', desc: 'انرژی بیشتر و آمادگی بهتر' },
    { id: 'maintain', label: 'حفظ وضعیت', desc: 'همین وضعیت فعلی را نگه داشتن' },
    { id: 'strength', label: 'قدرت', desc: 'قوی‌تر شدن برای کارهای سنگین' },
    { id: 'endurance', label: 'استقامت', desc: 'تحمل بیشتر و نفس‌های بهتر' },
  ];
  const LEVEL_OPTIONS = [
    { id: 'beginner', num: 1, label: 'مبتدی', desc: 'کمتر از ۳ ماه تمرین منظم' },
    { id: 'intermediate', num: 2, label: 'متوسط', desc: '۳ تا ۱۲ ماه تمرین منظم' },
    { id: 'advanced', num: 3, label: 'پیشرفته', desc: 'بیش از ۱ سال تمرین منظم' },
  ];
  const DAY_OPTIONS = [3, 4, 5, 6].map((n) => ({ id: n, label: `${faNum(n)} روز در هفته` }));
  const PART_OPTIONS = PART_KEYS.map((k) => ({ id: k, label: PART_FA[k] }));
  const LOCATION_OPTIONS = [
    { id: 'home', label: 'خانه', desc: 'بدون وسیله یا با حداقل تجهیزات' },
    { id: 'gym', label: 'باشگاه', desc: 'دسترسی به دستگاه‌ها و وزنه' },
    { id: 'both', label: 'هر دو', desc: 'بسته به شرایط همان روز' },
  ];
  const EQUIPMENT_OPTIONS = [
    { id: 'none', label: 'بدون تجهیزات' },
    { id: 'dumbbells', label: 'دمبل' },
    { id: 'bands', label: 'کش مقاومتی' },
    { id: 'pullup', label: 'میله بارفیکس' },
    { id: 'barbell', label: 'هالتر' },
    { id: 'machines', label: 'دستگاه باشگاه' },
  ];
  const MINUTE_OPTIONS = [20, 30, 45, 60].map((n) => ({ id: n, label: `${faNum(n)} دقیقه` }));
  const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

  // Gradual questions: goal -> level -> days -> body parts (shared by wizard and AI consultation).
  const QUESTION_STEPS = [
    { key: 'goal', title: 'هدف اصلی‌ت چیه؟', type: 'single', options: GOAL_OPTIONS },
    { key: 'level', title: 'سطح تجربه‌ی تمرینی‌ات چقدره؟', type: 'single', options: LEVEL_OPTIONS },
    { key: 'daysPerWeek', title: 'هفته‌ای چند روز وقت تمرین داری؟', type: 'single', options: DAY_OPTIONS },
    { key: 'focusAreas', title: 'کدوم بخش بدن رو تمرین بدیم؟', hint: 'چند انتخابی؛ حداقل یک بخش', type: 'multi', options: PART_OPTIONS },
  ];
  const EXTRA_STEPS = [
    { key: 'location', title: 'کجا تمرین می‌کنی؟', type: 'single', options: LOCATION_OPTIONS },
    { key: 'equipment', title: 'چه تجهیزاتی در دسترس داری؟', type: 'multi', options: EQUIPMENT_OPTIONS, optional: true },
    { key: 'minutes', title: 'برای هر جلسه چقدر وقت داری؟', type: 'single', options: MINUTE_OPTIONS },
    { key: 'limitations', title: 'محدودیت یا آسیبی داری؟', type: 'text', optional: true },
  ];

  const optLabel = (list, id) => {
    const found = list.find((o) => o.id === id);
    return found ? found.label : '';
  };
  /* Movement names are written in English everywhere they appear (the user asked
     for the names, not for this screen only): the card, the ready screen, the
     guide, the "next" hint, the program preview and the plan list all come from
     here, so one decision keeps them consistent.
     English names are Latin runs, so every one of them is wrapped in a `dir="ltr"`
     span: inside the RTL page a bare «INCLINE PUSH-UPS» would have its words
     reordered around the hyphen, and «HEEL TOUCH» would drift to the left edge.
     `exName()` returns a ready-to-render node; `displayName()` stays a string for
     label/aria attributes. */
  const nameText = (ex) => (ex && (ex.en || ex.fa)) || '—';
  const displayName = (ex) => nameText(ex);
  const exName = (ex, className) =>
    h('span', { className: ('aw-ex-en ' + (className || '')).trim(), dir: 'ltr', lang: 'en' }, nameText(ex));

  /* ------------------------------------------------------------ data + plans */
  const EMPTY_DATA = { exercises: {}, plans: {}, parts: PART_KEYS, part_images: {}, part_thumbs: {}, error: false };
  const DATA_TIMEOUT_MS = 20000;
  const LOTTIE_TIMEOUT_MS = 90000;
  let dataPromise = null;
  let dataLoading = false;
  let lottiePromise = null;
  // Public, bundled animation data only. Change this when the source map changes
  // (scripts/perf_shard_workout_lottie.mjs prints the new value).
  const LOTTIE_DATA_VERSION = '1b642afd49c532f6';
  const LOTTIE_SHARD_COUNT = 6;

  /* Persistent cache: one IndexedDB record PER SHARD, keyed by shard name.
     The old single record stored the whole 7.7 MB map at once. Per-shard records
     mean the first exercise only ever writes (and later reads) its own shard, so
     the cache both fills and loads faster and a partial download stays useful. */
  function lottieCache(mode, key, value) {
    return new Promise((resolve) => {
      let db = null, tx = null, settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        if (db) db.close();
        resolve(result);
      };
      const timer = setTimeout(() => {
        try { if (tx) tx.abort(); } catch (_) { /* already complete */ }
        finish(null);
      }, mode === 'read' ? 2000 : 5000);
      try {
        if (!window.indexedDB) { finish(null); return; }
        const scope = new URL('./assets/data/workout-lottie/', document.baseURI).pathname;
        const request = window.indexedDB.open('aop.animations.v2:' + scope, 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains('chunks')) request.result.createObjectStore('chunks');
        };
        request.onerror = request.onblocked = () => finish(null);
        request.onsuccess = () => {
          db = request.result;
          if (settled) { db.close(); return; }
          db.onversionchange = () => db.close();
          try {
            tx = db.transaction('chunks', mode === 'read' ? 'readonly' : 'readwrite');
            tx.onabort = tx.onerror = () => finish(null);
            const store = tx.objectStore('chunks');
            if (mode === 'read') {
              const get = store.get(key);
              get.onsuccess = () => {
                const record = get.result, data = record && record.data;
                finish(record && record.version === LOTTIE_DATA_VERSION && data && typeof data === 'object' && !Array.isArray(data) ? data : null);
              };
            } else {
              store.put({version: LOTTIE_DATA_VERSION, data: value}, key);
              tx.oncomplete = () => finish(true); // Commit confirmed, not just put success.
            }
          } catch (_) { finish(null); }
        };
      } catch (_) { finish(null); } // Private mode/quota/permissions: keep network fallback.
    });
  }


  // Rejects after `ms` so a stalled connection can never leave the UI hanging forever.
  function withTimeout(promise, ms, code) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(code || 'DATA_TIMEOUT')), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  function scriptChunk(src, globalName, onloadCheck) {
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.async = true;
      el.onload = () => (onloadCheck() ? resolve(onloadCheck()) : reject(new Error('EMPTY_CHUNK:' + globalName)));
      el.onerror = () => reject(new Error('SCRIPT_LOAD_FAILED:' + globalName));
      document.head.appendChild(el);
    });
  }

  function fetchChunk(src, pick) {
    return fetch(src).then((r) => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      /* text(), not json(): workout-core.js is a JS wrapper around JSON, so the
         payload has to be sliced out (extractWorkoutData) before JSON.parse. */
      return r.text().then((text) => pick(text));
    });
  }

  // Gives every plan a readable Persian title. Raw ids such as "7__4_beginner" are never shown.
  function decoratePlans(plans) {
    const keyOf = (p) => [p.part, p.level, p.days.length].join('|');
    const groups = {};
    Object.values(plans).forEach((p) => {
      const k = keyOf(p);
      groups[k] = groups[k] || [];
      groups[k].push(p.id);
    });
    Object.values(plans).forEach((p) => {
      const kind = p.days.length > 1 ? `${faNum(p.days.length)} روزه` : 'تک‌روزه';
      const siblings = groups[keyOf(p)];
      let title = `${PART_FA[p.part] || p.part} · ${kind} · ${LEVEL_FA[p.level - 1] || ''}`;
      if (siblings.length > 1) title += ` · نسخه ${faNum(siblings.indexOf(p.id) + 1)}`;
      p.title = title;
      p.name = title;
    });
    return plans;
  }

  // Works with no backend and even from file:// (script tag only, no fetch needed).
  // Critical path is the ~190 KB core (plans + exercises, ~28 KB gzip); part images
  // are real .webp files now, so the core no longer carries ~101 KB of base64 that
  // every dashboard visit had to parse. Animations are sharded (~1.1 MB each) and
  // fetched on demand; only the `.js` wrappers ship.
  /* Warm the ~300 KB core plan data ONLY when the workout route is entered.
     بند ۱۸ گزارش QA: قبلاً این preload موقع رندر شدن ماژول — یعنی تقریباً
     همهٔ صفحه‌ها — اجرا می‌شد و هشدار کنسول/شبکه می‌داد. حالا فقط با #/workout. */
  let coreWarmed = false;
  function warmWorkoutCore() {
    if (coreWarmed || window.AopWorkoutData) return;
    if (typeof document === 'undefined' || !document.head) return;
    coreWarmed = true;
    const pre = document.createElement('link');
    pre.rel = 'preload';
    pre.as = 'script';
    pre.href = './assets/data/workout-core.js?v=16';
    document.head.appendChild(pre);
  }
  /* Onboarding is done; the dashboard starts with a workout plan, and the shards
     holding the most-used exercises arrive in idle time instead of on the first
     screen tap. Same bytes, same URLs, same shards — only earlier. Never blocks
     anything, and it stops as soon as a real exercise needs the network.

     `ids` lets the caller pass the exercises its plan will actually show first
     (the entry page already knows the chosen plan); numbers mean "shard N". */
  function warmWorkoutAnimations(ids, timeout) {
    try {
      const list = (Array.isArray(ids) ? ids : [ids]).filter((id) => id !== undefined && id !== null && id !== '');
      if (!list.length) return;
      const deadline = timeout || LOTTIE_SHARD_TIMEOUT_MS;
      const direct = list.every((id) => typeof id === 'number');
      const ready = direct ? Promise.resolve() : ensureLottieIndex();
      ready.then(() => {
        if (warmAborted) return;
        const keys = [];
        for (const id of list) {
          const key = typeof id === 'number' ? id : shardOf(id);
          if (key >= 0 && key < LOTTIE_SHARD_COUNT && keys.indexOf(key) === -1) keys.push(key);
        }
        return warmWanted(keys, deadline);
      }).catch(() => {});
    } catch (_) { /* optional */ }
  }
  /* Serial and quiet: one shard at a time so the warm-up never competes with a
     real download; a failed or slow shard ends the run instead of piling up. */
  function warmWanted(keys, timeout) {
    let i = 0;
    const next = () => {
      if (i >= keys.length || warmAborted) return Promise.resolve();
      const key = keys[i++];
      if (lottieShards[key]) return next();
      return withTimeout(ensureShard(key), timeout, 'LOTTIE_WARM_TIMEOUT').then(next, () => {});
    };
    return next();
  }
  let warmAborted = false;
  function abortWarm() { warmAborted = true; }

  function workoutRouteActive() {
    try { return /^#\/?workout/.test(window.location.hash || ''); } catch (e) { return false; }
  }
  if (typeof window !== 'undefined') {
    if (workoutRouteActive()) warmWorkoutCore();
    window.addEventListener('hashchange', () => { if (workoutRouteActive()) warmWorkoutCore(); });
  }

  /* آخرین راه‌حل: اگر تزریق <script> ممکن نبود (مثلاً محدودیت CSP روی file://)،
     همان فایل .js به‌صورت متن واکشی و بخش JSON آن جدا می‌شود. */
  function extractWorkoutData(text) {
    const raw = String(text || '');
    const start = raw.indexOf('{');
    if (start < 0) throw new Error('WORKOUT_DATA_PARSE');
    return JSON.parse(raw.slice(start).replace(/;\s*$/, ''));
  }

  function loadRawData() {
    if (window.AopWorkoutData && window.AopWorkoutData.exercises) return Promise.resolve(window.AopWorkoutData);
    const chain = [
      () => scriptChunk('./assets/data/workout-core.js?v=16', 'AopWorkoutData', () => window.AopWorkoutData),
      () => fetchChunk('./assets/data/workout-core.js?v=16', extractWorkoutData),
    ];
    return chain.reduce((acc, attempt) => acc.catch(() => attempt()), Promise.reject());
  }

  // Lazily loads the animation chunk; shared promise, safe to call any number of times.
  // Resolves to the id -> lottie map, or null when the chunk can not be loaded at all
  // (the app stays fully usable; animations fall back to a placeholder).
  let lottieRuntime = null;

  // The ~236 KB player used to sit in the critical path of every dashboard visit even
  // though only the exercise guide opens it. It is fetched the moment an animation is
  // actually asked for; if it never lands the placeholder below stays and nothing breaks.
  function ensureLottieRuntime() {
    if (typeof window.lottie?.loadAnimation === 'function') return Promise.resolve();
    if (!lottieRuntime) {
      lottieRuntime = withTimeout(scriptChunk('./assets/js/lottie.min.js?v=16', 'lottie', () => window.lottie), DATA_TIMEOUT_MS, 'LOTTIE_PLAYER_TIMEOUT')
        .then(() => undefined)
        .catch((err) => {
          console.warn('[AOP Workout] animation player failed:', err);
          window.AopLottieFailed = true;
          lottieRuntime = null;
        });
    }
    return lottieRuntime;
  }

  /* ---------------------------------------------------- sharded animation data
     One 7.7 MB file used to hold all 133 animations, so showing a single exercise
     downloaded every animation (~857 KB gzip). The exact same JSON now lives in
     six balanced shards plus a ~1 KB index (id -> shard); only the shards holding
     animations that are actually about to be displayed are fetched. The animation
     itself is untouched: same frames, same speed, same SVG output. */
  const lottieShards = {};        // shard number -> {id: animation} (or a promise)
  /* Writes are fire-and-forget so playback never waits on the disk, but they are
     tracked: a page that navigates away right after the first exercise would
     otherwise drop the record and force the next visit to download it again. */
  const lottieWrites = new Set();
  function writeCache(key, value) {
    const pending = lottieCache('write', key, value).then(() => true, () => false);
    lottieWrites.add(pending);
    pending.then(() => lottieWrites.delete(pending));
    return pending;
  }
  function lottieCacheFlush() {
    return Promise.all(Array.from(lottieWrites)).then(() => true, () => true);
  }
  const lottieShardWait = {};     // shard number -> callbacks waiting for it
  const LOTTIE_SHARD_TIMEOUT_MS = 45000;   // one shard, not the 7.7 MB bundle
  let lottieIndexPromise = null;
  let lottieMap = null;           // id -> animation, grows lazily
  let lottieComplete = false;     // every shard has been loaded at least once
  /* window.AopWorkoutLottie stays the single public lookup table the renderer
     reads; it is the same object that grows as shards arrive. */
  function lottieStore() {
    if (!lottieMap) {
      lottieMap = Object.create(null);
      window.AopWorkoutLottie = lottieMap;
    }
    return lottieMap;
  }

  function ensureLottieIndex() {
    if (window.AopWorkoutLottieIndex) return Promise.resolve(window.AopWorkoutLottieIndex);
    if (!lottieIndexPromise) {
      lottieIndexPromise = lottieCache('read', 'index').then((cached) => {
        if (cached && Array.isArray(cached.entries)) {
          window.AopWorkoutLottieIndex = cached.entries;
          return cached.entries;
        }
        return scriptChunk('./assets/data/workout-lottie/index.js?v=' + LOTTIE_DATA_VERSION, 'AopWorkoutLottieIndex', () => window.AopWorkoutLottieIndex)
          .then((entries) => {
            void writeCache('index', {entries});
            return entries;
          });
      }).catch((err) => {
        console.warn('[AOP Workout] animation index failed:', err);
        lottieIndexPromise = null;
        return null;
      });
    }
    return lottieIndexPromise;
  }

  function shardOf(id) {
    const index = window.AopWorkoutLottieIndex;
    if (!Array.isArray(index)) return -1;
    const key = String(id);
    for (const pair of index) if (String(pair[0]) === key) return pair[1];
    return -1;
  }

  function ensureShard(n) {
    if (n < 0 || n >= LOTTIE_SHARD_COUNT) return Promise.resolve(null);
    const existing = lottieShards[n];
    if (existing) return Promise.resolve(existing);
    const name = 'shard-' + (n + 1);
    const load = lottieCache('read', name).then((cached) => {
      if (cached) return cached;
      return scriptChunk('./assets/data/workout-lottie/' + name + '.js?v=' + LOTTIE_DATA_VERSION, 'AopWorkoutLottieShard', () => window.AopWorkoutLottieShard)
        .then((payload) => {
          void writeCache(name, payload);
          return payload;
        });
    }).then((payload) => {
      lottieShards[n] = payload;
      const store = lottieStore();
      for (const k of Object.keys(payload)) store[k] = payload[k];
      return payload;
    }).catch((err) => {
      console.warn('[AOP Workout] animation shard failed:', name, err);
      delete lottieShards[n];
      return null;
    }).then((payload) => {
      /* Tell onboarding that this shard landed (see afterOnboardingSetup). */
      const waiters = lottieShardWait[n];
      if (waiters) {
        delete lottieShardWait[n];
        waiters.forEach((fn) => { try { fn(payload); } catch (_) { /* noop */ } });
      }
      return payload;
    });
    lottieShards[n] = load;
    return load;
  }

  /* Fetch just the shards needed for `ids` (used by the player and the guide). */
  function ensureAnimations(ids) {
    abortWarm();
    const list = Array.isArray(ids) ? ids.filter((id) => id !== undefined && id !== null && id !== '') : [];
    if (!list.length) return Promise.resolve(null);
    return ensureLottieIndex().then(() => {
      if (!Array.isArray(window.AopWorkoutLottieIndex)) return null;
      const store = lottieStore();
      const wanted = Array.from(new Set(list.map((id) => shardOf(id)).filter((n) => n >= 0)));
      if (!wanted.length) return store;
      return Promise.all(wanted.map((n) => ensureShard(n))).then(() => store);
    }).catch(() => null);
  }

  /* Backwards-compatible entry point: everything (used by explicit "load all"
     callers and by the regression tests). Resolves to null when nothing loads. */
  function ensureLottie() {
    /* "everything" means everything: a partial map from ensureAnimations() is not
       a reason to skip the remaining shards. */
    if (lottieMap && lottieComplete) return Promise.resolve(lottieMap);
    if (!lottiePromise) {
      const attempt = (async () => {
        const index = await ensureLottieIndex();
        if (!Array.isArray(index)) return null;
        const store = lottieStore();
        const shards = Array.from(new Set(index.map((pair) => pair[1])));
        await Promise.all(shards.map((n) => ensureShard(n)));
        lottieComplete = true;
        return store;
      })();
      lottiePromise = withTimeout(attempt, LOTTIE_TIMEOUT_MS, 'LOTTIE_TIMEOUT').catch((err) => {
        console.warn('[AOP Workout] animation data failed:', err);
        lottiePromise = null; // next animation mount retries
        return null;
      });
    }
    return lottiePromise;
  }

  /* The file is one JSON object inside a `window.AopWorkoutData=…;` wrapper. Fetching
     it as text and calling JSON.parse sends exactly the same bytes (28 KB gzip) but
     parses off the script-compilation path and never runs it as code, which keeps
     the first workout screen responsive while 172 KB of data is decoded. The
     <script> path stays as the fallback for file:// and fetch-hostile hosts. */
  function shapeData(raw) {
    return { ...EMPTY_DATA, ...raw, plans: decoratePlans(raw.plans || {}) };
  }
  /* One shared request per document: the idle warm-up, the dashboard card and the
     workout screen all join this promise instead of each starting a fetch. It is
     also published so the warm-up can wait for it instead of racing it, and the
     synchronously-parsed data is kept for the router (see app.js). */
  const CORE_URL = './assets/data/workout-core.js?v=16';
  const CORE_COPY_KEY = 'aop.workout-core.v1';
  const CORE_COPY_MAX = 400 * 1024;
  let coreFetchPromise = null;
  function publishCore(raw) {
    try {
      const text = JSON.stringify(raw);
      if (text.length <= CORE_COPY_MAX) window.localStorage.setItem(CORE_COPY_KEY, text);
    } catch (_) { /* private mode/quota: the HTTP cache still serves the file */ }
  }
  function finishCore(raw) {
    window.AopWorkoutData = raw;
    publishCore(raw);
    return shapeData(raw);
  }
  function startCoreFetch() {
    const shared = window.AopWorkoutCoreFetch;
    let request;
    /* If the idle warm-up already started this exact request, adopt it — the
       dataset must never be downloaded twice. Its promise resolves to the raw
       text; ours resolves to the decorated shape. */
    if (shared && typeof shared.then === 'function' && !shared.__aopOwnCore) {
      request = shared.then((payload) => {
        if (window.AopWorkoutData && window.AopWorkoutData.exercises) return shapeData(window.AopWorkoutData);
        const raw = typeof payload === 'string' ? extractWorkoutData(payload) : payload;
        if (!raw || !raw.exercises) throw new Error('EMPTY_WORKOUT_DATA');
        return finishCore(raw);
      });
    } else {
      request = withTimeout(fetchChunk(CORE_URL, extractWorkoutData), DATA_TIMEOUT_MS, 'DATA_TIMEOUT')
        .then(finishCore);
    }
    const pending = request.catch(() => {
      coreFetchPromise = null;   // a retry may try again; the script path is next
      return loadWorkoutData();
    });
    try { pending.__aopOwnCore = true; } catch (_) { /* frozen promise: harmless */ }
    coreFetchPromise = pending;
    /* hand our own promise to the idle warm-up so it waits instead of fetching again */
    try { window.AopWorkoutCoreFetch = pending; } catch (_) {}
    return pending;
  }
  function loadWorkoutDataImmediate() {
    if (window.AopWorkoutData && window.AopWorkoutData.exercises) return Promise.resolve(shapeData(window.AopWorkoutData));
    if (typeof fetch !== 'function') return loadWorkoutData();
    return coreFetchPromise || startCoreFetch();
  }

  /* The idle warm-up stores a parsed copy. Reading it is synchronous and local, so
     a cold dashboard shows the workout card on the first frame while the network
     request (if any) is still in flight. A bad/corrupt copy is ignored. */
  function readCoreCopy() {
    try {
      if (window.AopWorkoutData && window.AopWorkoutData.exercises) return window.AopWorkoutData;
      const copy = window.localStorage.getItem(CORE_COPY_KEY);
      if (!copy || copy.length > CORE_COPY_MAX) return null;
      const raw = JSON.parse(copy);
      if (!raw || !raw.exercises || !raw.plans) return null;
      window.AopWorkoutData = raw;
      return raw;
    } catch (_) { return null; }
  }
  function loadWorkoutData(forceRetry) {
    if (forceRetry && !dataLoading) dataPromise = null;
    if (!dataPromise) {
      dataLoading = true;
      dataPromise = withTimeout(loadRawData(), DATA_TIMEOUT_MS, 'DATA_TIMEOUT')
        .then((d) => ({ ...EMPTY_DATA, ...d, plans: decoratePlans(d.plans || {}) }))
        .catch((err) => {
          console.error('[AOP Workout] data load failed:', err);
          dataPromise = null;
          return { ...EMPTY_DATA, error: true, errorCode: (err && err.message) || 'DATA_ERROR' };
        }).finally(() => { dataLoading = false; });
    }
    return dataPromise;
  }

  /* -------------------------------------------------------------- store */
  const getStore = () => (window.AOP && window.AOP.store) || null;
  const getState = () => {
    const st = getStore();
    return st ? st.get() : {};
  };
  function updateStore(fn) {
    const st = getStore();
    if (st) st.update(fn);
  }
  function ensureWorkout(s) {
    s.settings = s.settings || {};
    s.settings.modules = s.settings.modules || {};
    s.workout = s.workout || {};
    const w = s.workout;
    if (w.consultationDone === undefined) w.consultationDone = false;
    if (w.currentPlan === undefined) w.currentPlan = null;
    if (!w.currentDay) w.currentDay = 0;
    if (!Array.isArray(w.history)) w.history = [];
    if (!w.level) w.level = 1;
    if (!w.xp) w.xp = 0;
    if (!w.streak) w.streak = 0;
    return w;
  }
  function updateWorkout(fn) {
    updateStore((s) => {
      fn(ensureWorkout(s), s);
    });
  }
  function activatePlan(plan) {
    updateWorkout((w) => {
      w.currentPlan = plan.id;
      w.currentDay = 0;
      w.planStartDate = todayISO();
    });
  }
  function notify(msg, tone) {
    const app = window.AOP && window.AOP.toast;
    if (typeof app === 'function') app(msg, tone === 'err' ? 'err' : tone === 'ok' ? 'ok' : 'info');
  }

  function useAopState() {
    const [state, setState] = useState(getState);
    useEffect(() => {
      const st = getStore();
      if (!st) return undefined;
      setState(st.get());
      return st.subscribe(() => setState(st.get()));
    }, []);
    return state;
  }

  function useWorkoutData() {
    /* Already parsed (idle warm-up or a previous section visit): render on the
       first frame instead of flashing a loader. */
    const [data, setData] = useState(() => {
      const raw = (window.AopWorkoutData && window.AopWorkoutData.plans) ? window.AopWorkoutData : readCoreCopy();
      return raw && raw.plans ? shapeData(raw) : null;
    });
    const [retryNonce, setRetryNonce] = useState(0);
    useEffect(() => {
      let alive = true;
      if (!data) setData(null);
      /* First load goes through fetch+JSON (a third of the bytes); a retry uses the
         script path, which also covers file:// and fetch-hostile hosts. */
      const load = retryNonce > 0 ? loadWorkoutData(true)
        : (data ? Promise.resolve(data) : loadWorkoutDataImmediate());
      load.then((d) => {
        if (alive) {
          setData(d);
          // Animation data is loaded by ExerciseAnimation only when displayed.
          // Browsing plans must not download the multi-megabyte animation map.
        }
      });
      return () => {
        alive = false;
      };
    }, [retryNonce]);
    return { data, retry: () => setRetryNonce((n) => n + 1) };
  }

  /* Platform icon set (same 24×24 stroke language as app.js icons). */
  const Ico = ({ d, size = 16, fill = null }) =>
    h(
      'svg',
      {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: fill || 'none',
        stroke: 'currentColor',
        'stroke-width': 1.8,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      d.map((p, i) => h('path', { key: i, d: p, fill: fill && i === 0 ? fill : undefined }))
    );
  const ICO = {
    book: ['M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5Z', 'M4 5.5v15'],
    /* open book at half scale: a filled page pair, so it still reads at 15–22px */
    bookOpen: ['M12 7.4C10.2 6 7.6 5.6 4.4 6v11.4c3.2-.4 5.8 0 7.6 1.4 1.8-1.4 4.4-1.8 7.6-1.4V6c-3.2-.4-5.8 0-7.6 1.4Z', 'M12 7.4v11.4'],
    back: ['M5 12h14', 'M13 6l6 6-6 6'],
    backL: ['M19 12H5', 'm11 6-6 6 6 6'],
    /* RTL navigation: «بعدی» goes left, «قبلی» goes right, matching the reading order */
    chevL: ['M15 5.5 8 12l7 6.5'],
    chevR: ['m9 5.5 7 6.5-7 6.5'],
    play: ['M8 5.5v13l11-6.5Z'],
    pause: ['M9 5v14', 'M15 5v14'],
    stop: ['M6.5 6.5h11v11h-11Z'],
    prev: ['M15 5.5 8 12l7 6.5'],
    next: ['m9 5.5 7 6.5-7 6.5'],
    spark: ['M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18.3l-1.8-5.7L4.5 10.8 10.2 9Z'],
    bot: ['M12 3v3', 'M5 8.5h14v10H5Z', 'M9 13h.01', 'M15 13h.01'],
    chat: ['M4.5 5h15v10h-9l-4.5 4v-4H4.5Z'],
    compass: ['M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Z', 'm14.8 9.2-1.6 4-4 1.6 1.6-4Z'],
    chart: ['M4 20V4', 'M4 20h16', 'M8 16v-4', 'M12.5 16V8', 'M17 16v-7'],
    check: ['m5 12.5 4.5 4.5L19 7'],
  };

  /* ------------------------------------------------------------- speech */
  const HAS_SPEECH =
    typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';

  // Removes markdown / LaTeX / links so the reader never says "hashtag" or "star".
  function cleanForSpeech(text) {
    return String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g, ' ')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/^\s{0,3}#{1,6}\s*/gm, '')
      .replace(/^\s*(?:[-*+•]|\d+\.)\s+/gm, '')
      .replace(/[*_~`>|#]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Splits long text into chunks that device voices and the Google fallback can read reliably.
  function splitForTts(text, max = 180) {
    const sentences = text.match(/[^.!?؟۔]+[.!?؟۔]*\s*/g) || [text];
    const chunks = [];
    let cur = '';
    const flush = () => {
      if (cur.trim()) chunks.push(cur.trim());
      cur = '';
    };
    sentences.forEach((raw) => {
      let s = raw;
      while (s.length > max) {
        const cut = s.lastIndexOf(' ', max);
        const at = cut > 40 ? cut : max;
        flush();
        chunks.push(s.slice(0, at).trim());
        s = s.slice(at);
      }
      if ((cur + s).length > max) flush();
      cur += s;
    });
    flush();
    return chunks.filter(Boolean);
  }

  class AopTTS {
    constructor() {
      this.rate = 1;
      this.muted = false;
      this.queue = [];
      this.busy = false;
      this.paused = false;
      this.gen = 0;
      this.current = null;
      this.voices = [];
      this.audioCtx = null;
      this.requestController = null;
      if (HAS_SPEECH) {
        const load = () => {
          try { this.voices = window.speechSynthesis.getVoices() || []; } catch (e) { this.voices = []; }
        };
        load();
        /* از روی هم ننوشتن handlerهای دیگر + چند بار خواندن فهرست صداها (iOS/Chrome دیر پر می‌کنند) */
        try {
          if (typeof window.speechSynthesis.addEventListener === 'function') {
            window.speechSynthesis.addEventListener('voiceschanged', load);
          } else {
            window.speechSynthesis.onvoiceschanged = load;
          }
        } catch (e) { window.speechSynthesis.onvoiceschanged = load; }
        load();
        window.setTimeout(load, 400);
        window.setTimeout(load, 1500);
      }
      /* سیاست‌های پخش مرورگر: تا کاربر یک لمس نکند، صدا قفل است — یک‌بار باز می‌کنیم */
      if (typeof window !== 'undefined' && window.addEventListener) {
        const unlockOnce = () => {
          try { this.unlock(); } catch (e) { /* ignore */ }
        };
        window.addEventListener('pointerdown', unlockOnce, { once: true, passive: true });
        window.addEventListener('keydown', unlockOnce, { once: true });
        window.addEventListener('touchstart', unlockOnce, { once: true, passive: true });
      }
    }

    voiceFor(lang) {
      const list = this.voices || [];
      const prefix = String(lang || 'fa').toLowerCase().split('-')[0];
      const byLang = list.find((v) => String(v.lang || '').toLowerCase().indexOf(prefix) === 0);
      if (byLang) return byLang;
      const names = {
        fa: 'persian|farsi|\\bfa\\b', en: 'english', fr: 'french',
        de: 'german', es: 'spanish', ar: 'arabic', ru: 'russian',
        tr: 'turkish', zh: 'chinese', ja: 'japanese', it: 'italian',
      };
      const pattern = names[prefix] || ('\\b' + prefix + '\\b');
      const byName = list.find((v) => new RegExp(pattern, 'i').test(String(v.name || v.voiceURI || '')));
      return byName || null;
    }

    canUseDevice(lang) {
      if (!HAS_SPEECH) return false;
      if (lang !== 'fa') return true;
      /* برای فارسی فقط وقتی صدای فارسی واقعاً در فهرست دستگاه است از موتور مرورگر استفاده کن. */
      try {
        const fresh = window.speechSynthesis.getVoices();
        if (fresh && fresh.length) this.voices = fresh;
      } catch (e) { /* local VPS TTS below is the reliable fallback */ }
      return !!this.voiceFor('fa');
    }

    /* Hard mute: no speech and no cloud fallback, but the caller's onStart still runs
       so the exercise animation keeps in step with the session. */
    say(text, opts = {}) {
      const clean = cleanForSpeech(text);
      if (!clean) {
        if (opts.onStart) opts.onStart();
        return;
      }
      /* `opts.segments` = [{text, lang}] → هر بازه با صدای زبان خودش خوانده
         می‌شود (جملهٔ فارسی + نام انگلیسی حرکت). */
      const segments = this.cleanSegments(opts.segments);
      this.queue.push({
        text: clean,
        lang: segments.length ? segments[0].lang : this.langCode(opts.lang),
        segments,
        onStart: opts.onStart || null,
        forceAudio: opts.forceAudio === true,
        started: false,
      });
      this.pump();
      return true;
    }

    langCode(value) {
      const code = String(value || 'fa').trim().toLowerCase().split('-')[0];
      return /^[a-z]{2}$/.test(code) ? code : 'fa';
    }

    cleanSegments(list) {
      if (!Array.isArray(list)) return [];
      return list
        .map((run) => ({ text: cleanForSpeech(run && run.text), lang: this.langCode(run && run.lang) }))
        .filter((run) => run.text);
    }

    async pump() {
      if (this.busy || this.paused) return;
      this.busy = true;
      const gen = this.gen;
      while (this.queue.length && gen === this.gen) {
        const item = this.queue.shift();
        const runs = item.segments && item.segments.length ? item.segments : [{ text: item.text, lang: item.lang }];
        for (let r = 0; r < runs.length && gen === this.gen; r += 1) {
          const chunks = splitForTts(runs[r].text);
          for (let i = 0; i < chunks.length && gen === this.gen; i += 1) {
            if (this.paused) await this.waitResume(gen);
            if (gen !== this.gen) break;
            // eslint-disable-next-line no-await-in-loop
            await this.speakChunk(chunks[i], item, gen, runs[r].lang);
          }
        }
      }
      if (gen === this.gen) this.busy = false;
    }

    waitResume(gen) {
      return new Promise((resolve) => {
        const tick = () => {
          if (!this.paused || gen !== this.gen) resolve();
          else setTimeout(tick, 150);
        };
        tick();
      });
    }

    async speakChunk(text, item, gen, runLang) {
      if (this.muted && !item.forceAudio) return false;
      let ok = false;
      /* زبان هر بازه جداگانه است؛ item.lang فقط زبان کل جمله را نگه می‌دارد. */
      const lang = runLang || item.lang;

      /* فارسی: اولویت اول Piper خودمیزبان LaLaMoz روی VPS است. */
      if (lang === 'fa') {
        ok = await this.speakServerLocal(text, item, gen);
      }

      /* اگر Piper در دسترس نبود، صدای همان زبان را از دستگاه بخواه. */
      if (!ok && gen === this.gen && this.canUseDevice(lang)) {
        ok = await this.speakDevice(text, item, gen, lang);
        /* برخی موتورهای گویا اولین utterance بعد از cancel را بی‌صدا می‌اندازند؛ یک‌بار دیگر */
        if (!ok && gen === this.gen && this._fastFail) {
          await new Promise((r) => setTimeout(r, 150));
          if (gen === this.gen) ok = await this.speakDevice(text, item, gen, lang);
        }
      }

      /* حریم خصوصی: متن گفتار به سرویس TTS ثالث فرستاده نمی‌شود؛ Piper محلی اولویت دارد. */
      if (!ok && gen === this.gen && !this.unavailableNotified) {
        this.unavailableNotified = true;
        try {
          if (typeof notify === 'function') notify(
            lang === 'fa'
              ? 'صدای فارسی دستگاه و موتور محلی در دسترس نبود؛ متن روی صفحه می‌ماند.'
              : 'Audio could not be played. Check the device voice or network.',
            'err'
          );
        } catch (e) { /* ignore */ }
      }
      return ok;
    }

    kick(item) {
      if (item.started) return;
      item.started = true;
      if (item.onStart) item.onStart();
    }

    speakDevice(text, item, gen, runLang) {
      return new Promise((resolve) => {
        const synth = window.speechSynthesis;
        const lang = runLang || item.lang;
        this._fastFail = false;
        /* فهرست صداها را همین حالا تازه کن — روی iOS/Chrome اولین getVoices خالی است */
        try {
          const fresh = synth.getVoices();
          if (fresh && fresh.length) this.voices = fresh;
        } catch (e) { /* ignore */ }
        const utter = new window.SpeechSynthesisUtterance(text);
        const voice = this.voiceFor(lang);
        const locales = {fa:'fa-IR',en:'en-US',fr:'fr-FR',de:'de-DE',es:'es-ES',ar:'ar-SA',ru:'ru-RU',tr:'tr-TR',zh:'zh-CN',ja:'ja-JP',it:'it-IT'};
        utter.lang = locales[lang] || lang;
        if (voice) utter.voice = voice;
        utter.rate = this.rate;
        utter.volume = 1;
        utter.pitch = 1;
        let guard = null;
        let settled = false;
        const finish = (ok) => {
          if (settled) return;
          settled = true;
          clearTimeout(guard);
          if (this.current && this.current.kind === 'device') this.current = null;
          resolve(ok);
        };
        utter.onstart = () => {
          clearTimeout(guard);
          this.kick(item);
          const armRun = () => {
            guard = setTimeout(() => {
              if (this.paused && !settled) { armRun(); return; } /* مکث کاربر ≠ خرابی */
              try { synth.cancel(); } catch (e) { /* ignore */ }
              finish(false);
            }, 6000 + (text.length * 300) / this.rate);
          };
          armRun();
        };
        utter.onend = () => finish(true);
        /* خطای قبل از شروع = شکست سریع → برای retry علامت می‌خورد */
        utter.onerror = () => {
          if (!settled) this._fastFail = true;
          finish(false);
        };
        this.current = {
          kind: 'device',
          cancel: () => {
            try { synth.cancel(); } catch (e) { /* ignore */ }
            finish(false);
          },
        };
        /* نگهبان پیش از شروع: اگر موتور هنوز pending/speaking است، تمدید می‌کنیم نه لغو */
        let extended = 0;
        const armPreStart = () => {
          guard = setTimeout(() => {
            let busy = false;
            try { busy = !!synth.speaking || !!synth.pending; } catch (e) { busy = false; }
            if (busy && !settled && extended < 2) { extended += 1; armPreStart(); return; }
            this._fastFail = true;
            try { synth.cancel(); } catch (e) { /* ignore */ }
            finish(false);
          }, 8000);
        };
        try { if (synth.paused) synth.resume(); } catch (e) { /* ignore */ }
        armPreStart();
        try {
          synth.speak(utter);
        } catch (e) {
          this._fastFail = true;
          finish(false);
        }
      });
    }

    async speakServerLocal(text, item, gen) {
      if (item.lang !== 'fa' || gen !== this.gen) return false;
      if (this.localTtsFailureUntil && Date.now() < this.localTtsFailureUntil) return false;

      const controller = new AbortController();
      this.requestController = controller;
      let csrf = '';
      try {
        const match = String(document.cookie || '').match(/(?:^|;\s*)csrftoken=([^;]+)/);
        if (match) csrf = decodeURIComponent(match[1]);
      } catch (e) { /* fetch the CSRF token below */ }

      try {
        if (!csrf) {
          const tokenResponse = await fetch('/api/v1/auth/csrf/', {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal,
          });
          if (!tokenResponse.ok) throw new Error('csrf_unavailable');
          const tokenData = await tokenResponse.json();
          csrf = tokenData && tokenData.csrf ? String(tokenData.csrf) : '';
        }
        if (!csrf || gen !== this.gen) throw new Error('csrf_unavailable');

        const response = await fetch('/api/v1/ai/speech/', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': csrf,
          },
          body: JSON.stringify({ text: String(text).slice(0, 1800) }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('local_tts_' + response.status);
        const blob = await response.blob();
        if (!blob || blob.size < 1000 || gen !== this.gen) throw new Error('local_tts_empty');
        /* Pass raw bytes directly so Web Audio does not need fetch('blob:...'),
           which connect-src 'self' blocks on mobile browsers and forces fallback
           to HTMLAudio autoplay restrictions. */
        const audioBytes = typeof blob.arrayBuffer === 'function'
          ? await blob.arrayBuffer().catch(() => null)
          : null;
        if (gen !== this.gen) return false;

        const url = URL.createObjectURL(blob);
        try {
          const played = await this.playUrl(url, item, audioBytes);
          if (played) this.localTtsFailureUntil = 0;
          else this.localTtsFailureUntil = Date.now() + 15000;
          return played;
        } finally {
          URL.revokeObjectURL(url);
        }
      } catch (e) {
        /* no secret or user text is logged; remote TTS fallback is disabled for privacy */
        if (gen === this.gen) this.localTtsFailureUntil = Date.now() + 15000;
        return false;
      } finally {
        if (this.requestController === controller) this.requestController = null;
      }
    }

    async playUrl(url, item, audioBytes) {
      /* Piper WAV should use the AudioContext unlocked by the voice-button tap.
         HTMLAudio.play() after an async network response is rejected by some mobile browsers. */
      const genAtStart = this.gen;
      const ctx = this.audioCtx;
      if (ctx && typeof ctx.decodeAudioData === 'function' && typeof ctx.createBufferSource === 'function') {
        try {
          if (ctx.state === 'suspended') await ctx.resume();
          let bytes = audioBytes;
          if (!bytes) {
            const response = await fetch(url);
            if (!response.ok) throw new Error('local_audio_fetch_failed');
            bytes = await response.arrayBuffer();
          }
          if (this.gen !== genAtStart) return false;
          const decoded = await ctx.decodeAudioData(bytes.slice(0));
          if (this.gen !== genAtStart) return false;
          return await new Promise((resolve) => {
            const source = ctx.createBufferSource();
            source.buffer = decoded;
            if (source.playbackRate) source.playbackRate.value = this.rate;
            source.connect(ctx.destination);
            let settled = false;
            const finish = (ok) => {
              if (settled) return;
              settled = true;
              if (this.current && this.current.source === source) this.current = null;
              resolve(ok);
            };
            source.onended = () => finish(true);
            this.current = {
              kind: 'webaudio',
              source,
              cancel: () => {
                try { source.stop(); } catch (e) { /* already stopped */ }
                finish(false);
              },
            };
            try {
              source.start(0);
              this.kick(item);
            } catch (e) {
              finish(false);
            }
          });
        } catch (e) {
          /* Older browsers: fall through to the HTMLAudio compatibility path. */
        }
      }
      return this.playAudioElement(url, item);
    }

    playAudioElement(url, item) {
      return new Promise((resolve) => {
        if (typeof Audio === 'undefined') {
          resolve(false);
          return;
        }
        const audio = new Audio(url);
        audio.preload = 'auto';
        audio.playbackRate = this.rate;
        const finish = (ok) => {
          if (this.current && this.current.audio === audio) this.current = null;
          resolve(ok);
        };
        audio.onplaying = () => this.kick(item);
        audio.onended = () => finish(true);
        audio.onerror = () => finish(false);
        this.current = {
          kind: 'audio',
          audio,
          cancel: () => {
            try { audio.pause(); } catch (e) { /* ignore */ }
            finish(false);
          },
        };
        const played = audio.play();
        if (played && typeof played.catch === 'function') played.catch(() => finish(false));
      });
    }

    pause() {
      this.paused = true;
      if (HAS_SPEECH) window.speechSynthesis.pause();
      if (this.current && this.current.kind === 'webaudio' && this.audioCtx) {
        this.audioCtx.suspend().catch(() => {});
      }
      if (this.current && this.current.audio) this.current.audio.pause();
    }

    resume() {
      this.paused = false;
      if (HAS_SPEECH) window.speechSynthesis.resume();
      if (this.current && this.current.kind === 'webaudio' && this.audioCtx) {
        this.audioCtx.resume().catch(() => {});
      }
      if (this.current && this.current.audio) {
        const played = this.current.audio.play();
        if (played && typeof played.catch === 'function') played.catch(() => {});
      }
      if (!this.busy) this.pump();
    }

    stop() {
      this.gen += 1;
      this.queue = [];
      if (this.requestController) {
        try { this.requestController.abort(); } catch (e) { /* already settled */ }
        this.requestController = null;
      }
      this.paused = false;
      this.busy = false;
      if (HAS_SPEECH) window.speechSynthesis.cancel();
      const cur = this.current;
      this.current = null;
      if (cur && cur.cancel) cur.cancel();
    }

    setRate(r) {
      this.rate = clamp(Number(r) || 1, 0.5, 2);
    }

    /* Mute means "stop talking right now and stay quiet", not "pause". */
    setMuted(on) {
      this.muted = !!on;
      if (this.muted) this.stop();
      return this.muted;
    }

    /* End-of-session bell: three rising notes, independent of the speech engine,
       so it is heard even when no Persian voice is installed on the device. */
    chime() {
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        if (!this.audioCtx) this.audioCtx = new Ctx();
        const ctx = this.audioCtx;
        if (ctx.state === 'suspended') ctx.resume();
        const now = ctx.currentTime;
        [660, 880, 1180].forEach((freq, i) => {
          const at = now + i * 0.22;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, at);
          gain.gain.setValueAtTime(0.0001, at);
          gain.gain.exponentialRampToValueAtTime(0.18, at + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(at);
          osc.stop(at + 0.55);
        });
      } catch (e) {
        /* audio not available */
      }
    }

    getStatus() {
      return { speaking: !!this.current, paused: this.paused, queued: this.queue.length, rate: this.rate };
    }

    beep(freq = 880, ms = 140) {
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        if (!this.audioCtx) this.audioCtx = new Ctx();
        if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();
        osc.frequency.value = freq;
        gain.gain.value = 0.12;
        osc.connect(gain);
        gain.connect(this.audioCtx.destination);
        osc.start();
        osc.stop(this.audioCtx.currentTime + ms / 1000);
      } catch (e) {
        /* audio not available */
      }
    }

    // Call from a user gesture (button click) so later beeps and speech are allowed.
    unlock() {
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx && !this.audioCtx) this.audioCtx = new Ctx();
        if (this.audioCtx && this.audioCtx.state === 'suspended') this.audioCtx.resume();
      } catch (e) {
        /* ignore */
      }
      try {
        if (HAS_SPEECH) {
          this.voices = window.speechSynthesis.getVoices() || [];
          if (window.speechSynthesis.paused) window.speechSynthesis.resume();
        }
      } catch (e) {
        /* ignore */
      }
    }
  }

  const tts = new AopTTS();
  window.AopTTS = tts;

  function vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (e) {
      /* not supported */
    }
  }

  /* ------------------------------------------------------- voice phrases */
  /* Coach voice: always Persian sentences, but the NAME of the movement is spoken
     in English (e.g. «شروع می‌کنیم. بخش اصلی. PLANK. ۳۰ ثانیه»). The user asked
     for the English names explicitly. Three consequences are handled here:
     1) a Latin name has no Persian pronunciation, so numbers and units inside a
        cue become Persian WORDS (‎«سی ثانیه»«) and the whole cue is split into
        runs (`coachRuns`) so the Latin run is pronounced by an English voice
        while the Persian run keeps the Persian voice (`tts.say(text, {segments})`);
     2) that split must not break the browser 44px/voice-start contract — the
        animation still starts on the first `onstart` of the chain;
     3) when the user picked the English coach (`ttsLang === 'en'`) the names do
        not need the extra English run and the old behaviour stays. */
  const VOICE = {
    fa: {
      start: 'شروع می‌کنیم',
      resume: 'ادامه بده',
      next: 'تمرین بعدی',
      praise: 'آفرین',
      rest: 'استراحت کن',
      finish: 'جلسه تمرین کامل شد، خسته نباشی',
      sec: (n) => `${numFor(n, 'fa')} ثانیه`,
      secWords: (n) => `${coachNumberWords(n)} ثانیه`,
      reps: (n) => `${numFor(n, 'fa')} تکرار`,
      repsWords: (n) => `${coachNumberWords(n)} تکرار`,
      test: 'این یک تست صدا است. صدای راهنما به درستی کار می‌کند؛ نام حرکت‌ها را انگلیسی می‌گوید.',
    },
    en: {
      start: "Let's start",
      resume: 'Continue',
      next: 'Next exercise',
      praise: 'Well done',
      rest: 'Rest',
      finish: 'Session complete. Great job',
      sec: (n) => `${n} seconds`,
      reps: (n) => `${n} reps`,
      test: 'This is a voice test. The coach voice is working.',
    },
  };
  const PHASE_VOICE = {
    fa: { 0: 'بخش اصلی', 1: 'گرم کردن', 2: 'سرد کردن' },
    en: { 0: 'Main set', 1: 'Warm-up', 2: 'Cool-down' },
  };

  /* ۰..۹۹۹ → واژهٔ فارسی، تا وقتی جمله با نام انگلیسی خوانده می‌شود «۳« به‌صورت
     «سه» گفته شود، نه «three». فراتر از سقف، رقم‌ها فارسی می‌مانند. */
  const COACH_ONES = ['صفر', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'];
  const COACH_TEENS = ['ده', 'یازده', 'دوازده', 'سیزده', 'چهارده', 'پانزده', 'شانزده', 'هفده', 'هجده', 'نوزده'];
  const COACH_TENS = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'];
  const COACH_HUNDREDS = ['', 'صد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد'];
  function coachNumberWords(n) {
    const value = Math.round(Number(n));
    if (!Number.isFinite(value) || value < 0 || value > 999) return numFor(n, 'fa');
    if (value < 10) return COACH_ONES[value];
    if (value < 20) return COACH_TEENS[value - 10];
    if (value < 100) {
      const tens = COACH_TENS[Math.floor(value / 10)];
      return value % 10 ? `${tens} و ${COACH_ONES[value % 10]}` : tens;
    }
    const hundreds = COACH_HUNDREDS[Math.floor(value / 100)];
    const rest = value % 100;
    if (!rest) return hundreds;
    return `${hundreds} و ${coachNumberWords(rest)}`;
  }

  /* نام حرکت همیشه انگلیسی (همان انتخابی که در UI نمایش داده می‌شود). */
  function exerciseVoiceName(ex) {
    if (!ex) return '';
    return String(ex.en || ex.fa || '');
  }

  /* `opts.voice` = همین متن برای خواندن ساخته می‌شود: در فارسی، عدد و واحد
     واژه‌ای می‌شوند («سی ثانیه») چون جمله با نام انگلیسی خوانده می‌شود و «۳۰»
     را نمی‌توان به فارسی خواند. متنِ نمایشی (بدون opts) دست‌نخورده می‌ماند. */
  function cueFor(kind, lang, info, opts) {
    const V = VOICE[lang] || VOICE.fa;
    const P = PHASE_VOICE[lang] || PHASE_VOICE.fa;
    const voiced = !!(opts && opts.voice) && lang !== 'en' && V.secWords;
    const sec = voiced ? V.secWords : V.sec;
    const reps = voiced ? V.repsWords : V.reps;
    const amount = info.isTime ? sec(info.count) : reps(info.count);
    if (kind === 'start') return `${V.start}. ${P[info.phase] || ''}. ${exerciseVoiceName(info.ex)}. ${amount}.`;
    if (kind === 'next') return `${V.next}. ${P[info.phase] || ''}. ${exerciseVoiceName(info.ex)}. ${amount}.`;
    if (kind === 'rest') return `${V.praise}. ${V.rest}. ${sec(info.rest)}.`;
    if (kind === 'finish') return `${V.finish}.`;
    if (kind === 'resume') return `${V.resume}.`;
    return '';
  }

  /* جمله را به بازه‌های لاتین/غیرلاتین می‌شکند تا هر بازه با صدای خودش خوانده شود. */
  function coachRuns(text) {
    const value = String(text || '');
    const runs = [];
    const pattern = /[A-Za-z][A-Za-z0-9'&/\-]*(?:\s+[A-Za-z0-9][A-Za-z0-9'&/\-]*)*/g;
    let last = 0;
    let match;
    while ((match = pattern.exec(value))) {
      if (match.index > last) {
        const before = value.slice(last, match.index);
        if (before.trim()) runs.push({ text: before, lang: 'fa' });
      }
      runs.push({ text: match[0], lang: 'en' });
      last = pattern.lastIndex;
    }
    if (last < value.length) {
      const tail = value.slice(last);
      if (tail.trim()) runs.push({ text: tail, lang: 'fa' });
    }
    return runs;
  }

  /* -------------------------------------------------------- UI primitives */
  /* `icon` is an explicit slot: it always lands in a fixed 16px box next to the label,
     so an SVG never drifts with the text baseline (that was the «📖» misalignment). */
  function Btn({ tone = 'ghost', className = '', icon = null, children, ...rest }) {
    const map = { primary: 'btn-primary', ghost: 'btn-ghost', danger: 'btn-danger', gold: 'btn-gold' };
    const cls = ['btn', map[tone] || 'btn-ghost', 'aw-touch', className].filter(Boolean).join(' ');
    const body = icon
      ? [h('span', { key: 'i', className: 'aw-btn-icon', 'aria-hidden': 'true' }, icon), children].filter((x) => x != null && x !== false)
      : children;
    return h('button', { type: 'button', className: cls, ...rest }, body);
  }
  function Chip({ active, onClick, disabled, children }) {
    return h(
      'button',
      { type: 'button', className: 'aw-chip' + (active ? ' is-active' : ''), onClick, disabled: !!disabled, 'aria-pressed': !!active },
      children
    );
  }
  function ChoiceCard({ active, label, desc, onClick }) {
    return h(
      'button',
      { type: 'button', className: 'aw-choice' + (active ? ' is-active' : ''), onClick, 'aria-pressed': !!active },
      h('span', { className: 'aw-choice-t' }, label),
      desc ? h('span', { className: 'aw-choice-d' }, desc) : null
    );
  }
  function Badge({ tone = 'cyan', className = '', children }) {
    return h('span', { className: ('aw-badge aw-badge-' + tone + ' ' + className).trim() }, children);
  }
  function Bar({ pct = 0, tone = 'cyan' }) {
    const v = clamp(Math.round(pct), 0, 100);
    return h(
      'div',
      { className: 'aw-bar aw-bar-' + tone, role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': v },
      h('span', { style: { '--p': v / 100 } })
    );
  }
  /* variant="strip": the number as the hero with a thin travel bar underneath. */
  function Ring({ pct = 0, label = '', variant = 'ring', children }) {
    const v = clamp(Math.round(pct), 0, 100);
    const r = 54;
    const c = 2 * Math.PI * r;
    if (variant === 'strip') {
      return h(
        'div',
        { className: 'aw-strip', role: 'progressbar', 'aria-label': label || undefined, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': v },
        h('div', { className: 'aw-strip-in' }, children),
        h('div', { className: 'aw-strip-track', 'aria-hidden': 'true' }, h('span', { style: { '--p': v / 100 } }))
      );
    }
    return h(
      'div',
      { className: 'aw-ring', role: 'progressbar', 'aria-label': label || undefined, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': v },
      h(
        'svg',
        { viewBox: '0 0 120 120', 'aria-hidden': 'true' },
        h('circle', { className: 'aw-ring-bg', cx: 60, cy: 60, r }),
        h('circle', { className: 'aw-ring-fg', cx: 60, cy: 60, r, strokeDasharray: c, strokeDashoffset: c * (1 - v / 100) })
      ),
      h('div', { className: 'aw-ring-in' }, children)
    );
  }
  function Stat({ value, label, tone }) {
    return h(
      'div',
      { className: 'aw-card aw-stat' },
      h('div', { className: 'aw-stat-v aw-text-' + tone }, value),
      h('div', { className: 'aw-sub' }, label)
    );
  }
  function Loader() {
    /* Skeleton Loading: the exercise grid this screen is about to draw, at the
       same geometry (filters + cards), instead of a lone spinner. The one live
       sentence stays, so assistive tech still hears what is happening. */
    const S = (typeof window !== 'undefined' && window.AOP && window.AOP.Skeleton) || null;
    if (S && S.html) {
      return h('div', {
        className: 'aw-skel-host',
        role: 'status',
        'aria-label': 'در حال بارگذاری داده‌های تمرین…',
        dangerouslySetInnerHTML: { __html: S.html('workout') },
      });
    }
    return h(
      'div',
      { className: 'aw-loader' },
      h('span', { className: 'aw-spinner', 'aria-hidden': 'true' }),
      'در حال بارگذاری داده‌های تمرین…'
    );
  }
  function Notice({ text, onBack, onRetry }) {
    return h(
      'div',
      { className: 'aw-card aw-stack aw-center' },
      h('p', { className: 'aw-sub' }, text),
      h(
        'div',
        { className: 'aw-row aw-center' },
        onRetry ? h(Btn, { tone: 'primary', onClick: onRetry }, 'تلاش دوباره') : null,
        onBack ? h(Btn, { tone: 'ghost', onClick: onBack }, 'بازگشت به تمرین') : null
      )
    );
  }

  /* ------------------------------------------------------- exercise animation */
  const animCache = new WeakMap();
  function rawLottieOf(ex) {
    if (!ex) return null;
    if (ex.lottie) return ex.lottie; // full data / legacy files
    const map = window.AopWorkoutLottie;
    if (map && ex.id != null) return map[ex.id] || null;
    return null;
  }
  function animationOf(ex) {
    const raw = rawLottieOf(ex);
    if (!raw) return null;
    if (typeof raw !== 'string') return raw;
    if (animCache.has(ex)) return animCache.get(ex);
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      parsed = null;
    }
    animCache.set(ex, parsed);
    return parsed;
  }

  function DumbbellPlaceholder() {
    return h(
      'div',
      { className: 'aw-ph', 'aria-hidden': 'true' },
      h(
        'svg',
        { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11' })
      )
    );
  }

  // The optimized files omit dash-property names. Lottie expressions require unique
  // names per stroke; restore them on a private copy without changing source data.
  function renderableAnimation(data) {
    const copy = JSON.parse(JSON.stringify(data));
    function visit(value) {
      if (!value || typeof value !== 'object') return;
      if ((value.ty === 'st' || value.ty === 'gs') && Array.isArray(value.d)) {
        const used = new Set();
        value.d.forEach((dash, i) => {
          let name = dash.nm || `dash_${i}`;
          while (used.has(name)) name += '_';
          dash.nm = name;
          used.add(name);
        });
      }
      Object.values(value).forEach(visit);
    }
    visit(copy);
    return copy;
  }

  // playKey: bump it to start the animation from frame 0 (used for the voice-synced start).
  // paused: show the first frame only (exercise guide). autoPlay: loop immediately (rest preview).
  function ExerciseAnimation({ exercise, playKey = 0, autoPlay = false, paused = false, className = '' }) {
    const hostRef = useRef(null);
    const instRef = useRef(null);
    const [lottieState, setLottieState] = useState('pending');
    const [retry, setRetry] = useState(0);
    const data = useMemo(
      () => (lottieState === 'ready' ? animationOf(exercise) : null),
      [exercise, lottieState]
    );
    const canRender = !!data && !!window.lottie && typeof window.lottie.loadAnimation === 'function';

    // The animation chunk may still be downloading when a screen mounts: wait for it, then render.
    useEffect(() => {
      let alive = true;
      setLottieState('pending');
      /* Only the shard holding this exercise is downloaded here (the old code
         pulled all 133 animations for the first exercise). */
      /* The exercise's own payload may be embedded in the data file; only ask the
         shards when it is not, so an embedded animation needs no download at all. */
      const hasInline = !!(exercise && exercise.lottie);
      Promise.all([ensureLottieRuntime(), hasInline ? null : ensureAnimations([exercise?.id])]).then(([, map]) => {
        if (alive) setLottieState((exercise?.lottie || map?.[exercise?.id]) && typeof window.lottie?.loadAnimation === 'function' ? 'ready' : 'failed');
      });
      return () => {
        alive = false;
      };
    }, [exercise, retry]);

    useEffect(() => {
      const host = hostRef.current;
      if (!host || !data || !window.lottie) return undefined;
      let reduceMotion = false;
      try {
        reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      } catch (e) {
        reduceMotion = false;
      }
      const inst = window.lottie.loadAnimation({
        container: host,
        renderer: 'svg',
        loop: !paused && !reduceMotion,
        autoplay: !paused && autoPlay && !reduceMotion,
        animationData: renderableAnimation(data),
        rendererSettings: { preserveAspectRatio: 'xMidYMid meet', progressiveLoad: false },
      });
      instRef.current = inst;
      if (paused) inst.goToAndStop(0, true);
      return () => {
        try {
          inst.destroy();
        } catch (e) {
          /* already destroyed */
        }
        if (instRef.current === inst) instRef.current = null;
      };
    }, [data, paused, autoPlay]);

    useEffect(() => {
      const inst = instRef.current;
      if (inst && !paused && playKey > 0) inst.goToAndPlay(0, true);
    }, [playKey, data, paused, autoPlay]);

    return h(
      'div',
      { className: ('aw-anim ' + className).trim() },
      canRender
        ? h('div', { ref: hostRef, className: 'aw-lottie' })
        : lottieState === 'pending'
          ? h('div', { className: 'aw-anim-loading', role: 'status', 'aria-label': 'در حال بارگذاری انیمیشن' }, h('span', { className: 'aw-spinner', 'aria-hidden': 'true' }))
          : h('div', { className: 'aw-anim-error', role: 'status' }, h(DumbbellPlaceholder, null), h('p', null, 'نمایش حرکت بارگذاری نشد.'), h('button', { type: 'button', className: 'aw-btn', onClick: () => setRetry(n => n + 1) }, 'تلاش دوباره'))
    );
  }

  function tipsOf(ex) {
    if (!ex) return { list: [], english: false };
    if (ex.tips_fa && ex.tips_fa.length) return { list: ex.tips_fa, english: false };
    return { list: ex.tips_en || [], english: true };
  }

  /* ------------------------------------------------------- session reducer */
  // Pure state machine: ready -> exercise <-> rest ... -> complete.
  // Every transition that should speak a cue bumps `seq` and sets `cue`.
  const SESSION_INIT = { phase: 'ready', idx: 0, left: 0, reps: 0, running: false, seq: 0, cue: null, animKey: 0, startedAt: 0 };

  function stepForward(st, steps) {
    const j = st.idx + 1;
    if (j >= steps.length) {
      return { ...st, phase: 'complete', running: false, left: 0, seq: st.seq + 1, cue: { type: 'finish', idx: st.idx } };
    }
    const nx = steps[j];
    return {
      ...st,
      idx: j,
      phase: 'exercise',
      left: nx.isTime ? nx.count : 0,
      reps: 0,
      running: true,
      seq: st.seq + 1,
      cue: { type: 'next', idx: j, anim: true },
    };
  }

  function stepComplete(st, steps) {
    const cur = steps[st.idx];
    if (!cur) return st;
    // No rest after the very last exercise: the session finishes right away.
    if (cur.rest > 0 && st.idx < steps.length - 1) {
      return {
        ...st,
        phase: 'rest',
        left: cur.rest,
        reps: 0,
        running: true,
        seq: st.seq + 1,
        cue: { type: 'rest', idx: st.idx, rest: cur.rest },
      };
    }
    return stepForward(st, steps);
  }

  function sessionReduce(st, action, steps) {
    const cur = steps[st.idx];
    switch (action.type) {
      case 'start': {
        if (!steps.length) return st;
        const first = steps[0];
        return {
          ...st,
          phase: 'exercise',
          idx: 0,
          left: first.isTime ? first.count : 0,
          reps: 0,
          running: true,
          seq: st.seq + 1,
          cue: { type: 'start', idx: 0, anim: true },
          startedAt: Date.now(),
        };
      }
      case 'tick': {
        if (!st.running || !cur || st.left <= 0) return st;
        const timed = st.phase === 'rest' || (st.phase === 'exercise' && cur.isTime);
        if (!timed) return st;
        if (st.left > 1) return { ...st, left: st.left - 1 };
        return st.phase === 'rest' ? stepForward({ ...st, left: 0 }, steps) : stepComplete({ ...st, left: 0 }, steps);
      }
      case 'done':
        return st.phase === 'exercise' ? stepComplete(st, steps) : st;
      /* «finish» is the honest early stop: it ends the session through the very
         same completion path as the last step, so XP/history behave identically. */
      case 'finish':
        return st.phase === 'exercise' || st.phase === 'rest'
          ? { ...st, phase: 'complete', running: false, left: 0, seq: st.seq + 1, cue: { type: 'finish', idx: st.idx } }
          : st;
      case 'skipRest':
        return st.phase === 'rest' ? stepForward(st, steps) : st;
      case 'rep':
        /* the set is one number now, so there is no per-rep tally to keep.
           The action stays accepted so nothing else has to change. */
        return st;
      case 'skipExercise':
        return st.phase === 'exercise' || st.phase === 'rest' ? stepForward(st, steps) : st;
      case 'prev': {
        if (st.idx <= 0 || !steps.length) return st;
        const j = st.idx - 1;
        const p = steps[j];
        return {
          ...st,
          idx: j,
          phase: 'exercise',
          left: p.isTime ? p.count : 0,
          reps: 0,
          running: true,
          seq: st.seq + 1,
          cue: { type: 'start', idx: j, anim: true },
        };
      }
      case 'pause':
        return st.running ? { ...st, running: false } : st;
      case 'resume':
        return !st.running && (st.phase === 'exercise' || st.phase === 'rest')
          ? { ...st, running: true, seq: st.seq + 1, cue: { type: 'resume', idx: st.idx } }
          : st;
      case 'animGo':
        return { ...st, animKey: st.animKey + 1 };
      default:
        return st;
    }
  }

  /* ------------------------------------------------------------ session UI */
  function AopSessionPlayer(props) {
    const { data, plan, dayIndex = 0, lang = 'fa', onExit, onDone, initialState } = props;
    const dayData = (plan && plan.days && plan.days[dayIndex]) || [];
    const steps = useMemo(
      () =>
        dayData.map((row) => ({
          exIdx: row[0],
          count: Number(row[1]) || 0,
          isTime: Number(row[2]) === 1,
          rest: Number(row[3]) || 0,
          phase: Number(row[4]) || 0,
          ex: data.exercises[row[0]] || null,
        })),
      [plan, dayIndex, data]
    );
    const [st, dispatch] = useReducer((s, a) => sessionReduce(s, a, steps), undefined, () => initialState || SESSION_INIT);
    const [showExit, setShowExit] = useState(false);
    const [showGuide, setShowGuide] = useState(false);
    const sessionRef = useRef(null);
    const [rate, setRateState] = useState(() => tts.rate);
    const [muted, setMuted] = useState(() => (getState().settings || {}).ttsEnabled === false);
    const finishedRef = useRef(false);

    const cur = steps[st.idx] || null;
    const next = steps[st.idx + 1] || null;
    const active = st.phase === 'exercise' || st.phase === 'rest';
    /* the finished screen is still a live screen: it must not sit inside a shell
       that can scroll or under a pause control that cannot act */
    const live = active || st.phase === 'complete';
    const timed = !!cur && (st.phase === 'rest' || (st.phase === 'exercise' && cur.isTime));
    const kcal = Math.round((plan.est_minutes || 30) * 8);

    // Countdown for timed exercises and rest periods. One tick is one second: the
    // reducer owns the number, so the interval must not outrun it.
    useEffect(() => {
      if (!st.running || !timed) return undefined;
      const id = setInterval(() => dispatch({ type: 'tick' }), 1000);
      return () => clearInterval(id);
    }, [st.running, timed, st.idx, st.phase]);

    // Short beeps in the last three seconds of a rest.
    useEffect(() => {
      if (st.running && st.phase === 'rest' && st.left > 0 && st.left <= 3) tts.beep();
    }, [st.left, st.running, st.phase]);

    // Both sheets are dismissible with Escape, keep focus inside themselves while
    // open, and hand focus back to whatever opened them. A dialog you can only
    // leave by hitting a 44px target is a dead end for keyboard and switch users.
    useEffect(() => {
      const root = sessionRef.current;
      if (!showGuide && !showExit) return undefined;
      const sheet = root && root.querySelector('.aw-sheet, .aw-modal');
      const opener = document.activeElement;
      const focusables = () =>
        sheet
          ? [...sheet.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
              (el) => !el.disabled && el.offsetParent !== null
            )
          : [];
      if (sheet) {
        /* focus the sheet (a tabIndex=-1 container), not its close button: a gold
           focus ring on «✕» was the first thing the eye landed on when it opened */
        sheet.focus({ preventScroll: true });
      }
      const onKey = (e) => {
        if (e.key === 'Escape' || e.key === 'Esc') {
          e.preventDefault();
          setShowGuide(false);
          setShowExit(false);
          return;
        }
        if (e.key !== 'Tab') return;
        const list = focusables();
        if (!list.length) return;
        const first = list[0];
        const last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      };
      document.addEventListener('keydown', onKey);
      return () => {
        document.removeEventListener('keydown', onKey);
        if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
      };
    }, [showGuide, showExit]);

    // Keep the screen on while a session is running.
    useEffect(() => {
      const wake = navigator.wakeLock;
      if (!active || !st.running || !wake || typeof wake.request !== 'function') return undefined;
      let lock = null;
      let cancelled = false;
      wake
        .request('screen')
        .then((l) => {
          if (cancelled) l.release();
          else lock = l;
        })
        .catch(() => {});
      return () => {
        cancelled = true;
        if (lock) lock.release().catch(() => {});
      };
    }, [active, st.running]);

    useEffect(() => () => tts.stop(), []);

    // The shell's bottom tab bar stays usable during a session (never trap the user in a
    // workout view) and keeps its labels at the 12px floor. The live session also has to
    // know the two boxes that frame it: the shell header (top) and the tab bar (bottom),
    // plus the padding the shell puts above the module. All three are measured, never
    // assumed — 320px phones, 2-line tab labels and safe-area insets all differ.
    useEffect(() => {
      const nav = document.querySelector('nav.fixed.bottom-0');
      const head = document.querySelector('header.sticky');
      const main = document.querySelector('#aop-main main');
      if (nav) nav.classList.add('aw-session-nav');
      const sync = () => {
        const el = sessionRef.current;
        if (!el) return;
        const navH = nav ? Math.round(nav.getBoundingClientRect().height) : 0;
        const headH = head ? Math.round(head.getBoundingClientRect().height) : 0;
        const cs = main ? getComputedStyle(main) : null;
        const padTop = cs ? Math.round(parseFloat(cs.paddingTop) || 0) : 0;
        const padBottom = cs ? Math.round(parseFloat(cs.paddingBottom) || 0) : 0;
        el.style.setProperty('--aw-nav-h', (navH || 58) + 'px');
        el.style.setProperty('--aw-head-h', (headH || 64) + 'px');
        el.style.setProperty('--aw-main-pad', Math.max(0, padTop - 10) + 'px');
        /* the shell reserves bottom padding for its fixed tab bar; while a live session
           owns the screen that padding would push the document 57px past the viewport */
        el.style.setProperty('--aw-main-pad-b', Math.max(0, padBottom) + 'px');
        /* Where the sheet must end: the top edge of the tab bar, or the viewport
           when there is no tab bar (desktop). Measured from the sheet's own top so
           the 10px the shell leaves above the module never pushes it under the bar. */
        const box = el.getBoundingClientRect();
        const navBox = nav ? nav.getBoundingClientRect() : null;
        const edge = navBox && navBox.height > 0 ? navBox.top : window.innerHeight - padBottom;
        const h = Math.round(edge - box.top - 4);
        /* short landscape screens are legitimately ~200px tall: the guard only
           rejects nonsense reads (a detached box), never a small screen */
        if (h >= 120) el.style.setProperty('--aw-h', h + 'px');
        else el.style.removeProperty('--aw-h');
      };
      sync();
      /* the box is measured again once the browser has settled: entering a live
         session changes the sheet's own margins, so a single read on mount would
         size it from the pre-session layout */
      const raf = requestAnimationFrame(sync);
      const late = setTimeout(sync, 260);
      const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null;
      if (ro && nav) ro.observe(nav);
      if (ro && head) ro.observe(head);
      window.addEventListener('resize', sync);
      return () => {
        cancelAnimationFrame(raf);
        clearTimeout(late);
        if (nav) nav.classList.remove('aw-session-nav');
        if (ro) ro.disconnect();
        window.removeEventListener('resize', sync);
      };
    }, [active]);

    // A live session is sized to the viewport (see the budget in workout.css), so the
    // page behind it must not scroll at all: the 4px the shell leaves under the footer
    // would otherwise let the header slide up under the app header. The inner
    // instruction area keeps its own scroll as a safety valve and is verified to have
    // nothing to scroll at every tested size.
    useEffect(() => {
      const root = document.documentElement;
      if (!live) {
        root.classList.remove('aw-session-live');
        return undefined;
      }
      root.classList.add('aw-session-live');
      return () => root.classList.remove('aw-session-live');
    }, [live]);

    /* Coach cue: Persian sentence, English movement name. `speech` is the readable
       version (Persian number words) and `segments` splits it so the Latin name is
       pronounced by an English voice; the animation still starts on the first
       `onstart` of the chain. */
    function speakCue(cue, anim) {
      const cfg = getState().settings || {};
      if (cfg.ttsEnabled === false || muted) {
        if (anim) dispatch({ type: 'animGo' });
        return;
      }
      const text = cue && typeof cue === 'object' ? cue.speech : cue;
      const segments = cue && typeof cue === 'object' ? coachRuns(text) : null;
      let kicked = false;
      let timer = null;
      const kick = () => {
        if (kicked) return;
        kicked = true;
        if (timer) clearTimeout(timer);
        if (anim) dispatch({ type: 'animGo' });
      };
      // The exercise animation starts when the voice starts (onstart); fallback after 1.8s.
      if (anim) timer = setTimeout(kick, 1800);
      tts.say(text, { lang, segments, onStart: anim ? kick : null });
    }

    function isoLocal(d) {
      const x = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
      return x.toISOString().slice(0, 10);
    }

    function finishSession() {
      if (finishedRef.current) return;
      finishedRef.current = true;
      vibrate([200, 100, 200, 100, 400]);
      const est = Math.max(1, Number(plan.est_minutes) || 15);
      const elapsedMs = (st && st.startedAt ? Date.now() - st.startedAt : Number.POSITIVE_INFINITY);
      const minSessionMs = Math.min(120000, Math.max(30000, est * 0.25 * 60000));
      const genuine = !Number.isFinite(elapsedMs) || elapsedMs >= minSessionMs;
      const before = (getState().workout || {}).level || 1;
      const today = todayISO();
      updateStore((s) => {
        const w = ensureWorkout(s);
        w.history.unshift({ plan: plan.id, day: dayIndex, date: today, duration: plan.est_minutes, kcal: genuine ? kcal : 0, completed: genuine, partial: !genuine });
        if (w.currentPlan === plan.id) w.currentDay = (dayIndex + 1) % plan.days.length;
        if (genuine) w.xp = (w.xp || 0) + 50;
        else w.xp = (w.xp || 0) + 10;
        /* streak: consecutive-day run ending today, computed from history (daily, not per session) */
        const days = new Set(w.history.map((h) => h && h.date).filter(Boolean));
        let run = 0;
        const d = new Date();
        for (;;) {
          const iso = isoLocal(d);
          if (days.has(iso)) { run += 1; d.setDate(d.getDate() - 1); } else break;
        }
        w.streak = run;
        w.level = Math.floor(w.xp / 500) + 1;
        if (genuine) {
          s.health = s.health || {};
          const day = s.health[today] || { date: today, water: 0, sleep: 0, meals: [], workouts: [] };
          day.workouts = day.workouts || [];
          day.workouts.push({ id: 'w_' + Date.now(), type: plan.title || plan.name, minutes: plan.est_minutes, kcal });
          s.health[today] = day;
        }
      });
      if (!genuine) {
        notify('جلسه خیلی زود تمام شد؛ فقط ۱۰ امتیاز ثبت شد و کالری ثبت نشده.', 'info');
        return;
      }
      const after = (getState().workout || {}).level || 1;
      if (after > before) notify(`سطح ${faNum(after)} رسیدی!`, 'ok');
    }

    // One effect per state transition: speak the cue and, when asked, start the animation.
    useEffect(() => {
      const c = st.cue;
      if (!c) return;
      if (c.type === 'finish') {
        tts.chime();
        speakCue(cueFor('finish', lang, {}), false);
        finishSession();
        return;
      }
      if (c.type === 'resume') {
        speakCue(cueFor('resume', lang, {}), false);
        return;
      }
      const s = steps[c.idx] || {};
      const info = { ex: s.ex, isTime: s.isTime, count: s.count, rest: s.rest, phase: s.phase };
      speakCue(cueFor(c.type, lang, info, { voice: true }), !!c.anim);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [st.seq]);

    function start() {
      tts.unlock();
      dispatch({ type: 'start' });
    }
    function confirmExit() {
      tts.stop();
      setShowExit(false);
      if (onExit) onExit();
    }
    /* End the session now, but keep it: goes through the normal finish path. */
    function finishEarly() {
      tts.stop();
      setShowExit(false);
      dispatch({ type: 'finish' });
    }
    function toggleMuted(next) {
      setMuted(next);
      tts.setMuted(next);
      updateStore((s) => {
        s.settings = s.settings || {};
        s.settings.ttsEnabled = !next;
      });
    }
    function setSpeed(r) {
      tts.setRate(r);
      setRateState(tts.rate);
      updateStore((s) => {
        s.settings = s.settings || {};
        s.settings.ttsRate = tts.rate;
      });
    }

    if (!steps.length) {
      return h(Notice, { text: 'این روز از برنامه هنوز حرکتی ندارد.', onBack: () => onExit && onExit() });
    }

    /* the session was stopped on purpose (not by running out of steps) */
    const doneEarly = st.phase === 'complete' && st.idx < steps.length - 1;
    let stepFraction = 0;
    if (cur) {
      if (st.phase === 'rest') stepFraction = cur.rest ? 1 - st.left / cur.rest : 0;
      else if (st.phase === 'exercise') {
        stepFraction = cur.isTime ? (cur.count ? 1 - st.left / cur.count : 0) : cur.count ? st.reps / cur.count : 0;
      }
    }
    /* honest overall progress: a finished session only reads 100% when the last
       step really was the last step (finishing early keeps its real fraction) */
    const overall = st.phase === 'complete' ? ((st.idx + 1) / steps.length) * 100 : ((st.idx + stepFraction) / steps.length) * 100;
    // Rest preview: the next movement appears when 35% of the rest is left.
    const showPreview = st.phase === 'rest' && !!next && !!cur && cur.rest > 0 && st.left <= Math.ceil(cur.rest * 0.35);

    /* Session header — the arrow now means one thing: open «نحوه‌ی اجرا» (it used to
       be the exit control and read as «back to the app», which it never was). The
       pause/resume control takes the arrow's old far corner, where a thumb already
       is, and the day/plan stays centred between them. Nothing here prints a
       status word: the control's icon is the state. */
    /* Pause/resume is on the LEFT (the arrow's old corner), back is on the RIGHT.
       Both corners are where a thumb already rests; the day/plan text stays
       centred between them. The arrow points left because it is a back arrow in
       an RTL layout, which is the direction people read it. */
    const header = h(
      'header',
      { className: 'aw-session-head' },
      active
        ? h(
            'button',
            {
              type: 'button',
              className: 'aw-round aw-round-pause' + (st.running ? '' : ' is-paused'),
              onClick: () => dispatch({ type: st.running ? 'pause' : 'resume' }),
              'aria-label': st.running ? 'مکث' : 'ادامه',
              title: st.running ? 'مکث' : 'ادامه',
            },
            h(Ico, { d: st.running ? ICO.pause : ICO.play, size: 19 })
          )
        : h('span', { className: 'aw-round-spacer', 'aria-hidden': 'true' }),
      h(
        'div',
        { className: 'aw-session-meta' },
        h('div', { className: 'aw-kicker' }, `روز ${faNum(dayIndex + 1)} از ${faNum(plan.days.length)}`),
        h('div', { className: 'aw-session-title' }, plan.title || plan.name)
      ),
      h(
        'button',
        /* nothing has been done yet (ready) or everything has (complete): the arrow
           just leaves. Mid-session it asks, because leaving would throw the set away. */
        st.phase === 'complete' || st.phase === 'ready'
          ? { type: 'button', className: 'aw-round aw-round-back', onClick: () => onDone && onDone(), 'aria-label': 'بازگشت به برنامه', title: 'بازگشت به برنامه' }
          : { type: 'button', className: 'aw-round aw-round-back', onClick: () => setShowExit(true), 'aria-label': 'بازگشت', title: 'بازگشت' },
        /* a left-pointing arrow on the left: the corner says «back», and it does go
           back (the exit sheet asks before anything is thrown away) */
        h(Ico, { d: ICO.backL, size: 20 })
      )
    );

    let body;
    if (st.phase === 'ready') {
      /* Shape-of-the-session: how much of the day is the main set. Counted from the
         step list the player actually runs, so the number matches what will happen. */
      const mainCount = steps.filter((s) => Number(s.phase) === 0).length;
      body = h(
        'section',
        { className: 'aw-card aw-stack aw-center aw-session-ready' },
        h('div', { className: 'aw-kicker' }, 'آماده‌ای؟'),
        h(
          'button',
          { type: 'button', className: 'aw-exname aw-exname-btn', onClick: () => setShowGuide(true), title: 'نحوه‌ی اجرا', 'aria-label': `${displayName(steps[0].ex)} — نحوه‌ی اجرا` },
          exName(steps[0].ex)
        ),
        h(ExerciseAnimation, { exercise: steps[0].ex, paused: true }),
        h(
          'div',
          { className: 'aw-facts' },
          h('div', { className: 'aw-fact' }, h('b', null, faNum(steps.length)), h('span', null, 'حرکت')),
          h('div', { className: 'aw-fact' }, h('b', null, faNum(plan.est_minutes || 0)), h('span', null, 'دقیقه')),
          mainCount
            ? h('div', { className: 'aw-fact' }, h('b', null, faNum(mainCount)), h('span', null, 'حرکت اصلی'))
            : null
        ),
        h('p', { className: 'aw-sub aw-ready-hint' }, 'هدفون را وصل کن؛ مربی صوتی هر حرکت را اعلام می‌کند.')
      );
    } else if (st.phase === 'complete') {
      body = h(
        'section',
        { className: 'aw-card aw-stack aw-center aw-done' },
        h('div', { className: 'aw-big' }, h(Ico, { d: ICO.spark, size: 30 })),
        h('h2', { className: 'aw-exname' }, doneEarly ? 'جلسه تمام شد' : 'جلسه کامل شد'),
        h(
          'p',
          { className: 'aw-sub' },
          doneEarly
            ? `این جلسه را اینجا تمام کردی؛ ${faNum(Math.min(st.idx + 1, steps.length))} حرکت از ${faNum(steps.length)} انجام شد و در تاریخچه ثبت شد.`
            : 'جلسه ثبت شد؛ تاریخچه و XP به‌روز شدند.'
        ),
        h(
          'div',
          { className: 'aw-facts' },
          h('div', { className: 'aw-fact' }, h('b', null, faNum(steps.length)), h('span', null, 'حرکت')),
          h('div', { className: 'aw-fact' }, h('b', null, faNum(plan.est_minutes || 0)), h('span', null, 'دقیقه')),
          h('div', { className: 'aw-fact' }, h('b', null, faNum(kcal)), h('span', null, 'کالری (تخمینی)'))
        )
      );
    } else if (st.phase === 'exercise') {
      /* Exercise view. The position chip («۳ / ۱۸») rides the work area so «where am I»
         is answered inside the card, not in a row that wraps on narrow screens. */
      /* Layout borrowed from the reference idea: art on top, then the movement name
         with its help affordance, then one very large number (time), then the
         transport row. AOP carries the colour, the type and the button shapes. */
      body = h(
        'section',
        { className: 'aw-card aw-work' },
        h(
          'div',
          { className: 'aw-work-visual' },
          h(ExerciseAnimation, { exercise: cur.ex, playKey: st.animKey }),
          h('span', { className: 'aw-pos' }, `${faNum(Math.min(st.idx + 1, steps.length))} از ${faNum(steps.length)}`),
          h(Badge, { tone: 'cyan', className: 'aw-phase' }, PHASE_FA[cur.phase] || '')
        ),
        h(
          'div',
          { className: 'aw-work-info' },
          h(
            'button',
            {
              type: 'button',
              className: 'aw-exname aw-exname-btn',
              onClick: () => setShowGuide(true),
              title: 'نحوه‌ی اجرا',
              'aria-label': `${displayName(cur.ex)} — نحوه‌ی اجرا`,
            },
            exName(cur.ex)
          ),
          h(
            'div',
            { className: 'aw-work-badges' },
            h(Badge, { tone: 'blue' }, cur.isTime ? 'زمان‌دار' : 'تکراری'),
            next ? h('span', { className: 'aw-next-hint' }, 'بعدی: ', h('b', null, exName(next.ex))) : null
          ),
          timed
            ? h(
                Ring,
                { variant: 'strip', pct: stepFraction * 100, label: `${displayName(cur.ex)} — ${faNum(clock(st.left))} مانده` },
                h('div', { className: 'aw-timer', dir: 'ltr' }, fmtClock(st.left)),
                h('span', { className: 'aw-timer-cap' }, 'تا پایان حرکت')
              )
            : h(
                'div',
                { className: 'aw-reps' },
                /* A rep set is done by repeating the movement: the number of
                   reps is what is left to do, not — as before — a «۰ از ۱۶»
                   progress pair that said "0 of 16" out loud before the first
                   one. One big number, one caption, one bar. */
                h('div', { className: 'aw-reps-v' }, h('b', null, fmtDigits(faNum(cur.count))), h('span', null, 'تکرار')),
                h('span', { className: 'aw-reps-cap' }, 'تا پایان حرکت')
              )
        )
      );
    } else {
      /* Rest view. The next movement is the only thing on screen, so it is shown as a
         full card (name + looped animation) instead of a shrinking inline preview. */
      body = h(
        'section',
        { className: 'aw-card aw-rest' },
        h(
          'div',
          { className: 'aw-rest-head' },
          h('div', { className: 'aw-rest-label' },
            h(Badge, { tone: 'gold' }, 'استراحت'),
            h('span', { className: 'aw-sub' }, `پیش از حرکت بعدی`)
          ),
          h('div', { className: 'aw-timer aw-timer-gold', dir: 'ltr' }, fmtClock(st.left))
        ),
        h(Bar, { pct: stepFraction * 100, tone: 'gold' }),
        next
          ? h(
              'div',
              { className: 'aw-rest-next' + (showPreview ? ' is-showing' : '') },
              h(
                'div',
                { className: 'aw-rest-next-copy' },
                h('div', { className: 'aw-kicker' }, 'حرکت بعدی'),
                h('div', { className: 'aw-title-sm' }, exName(next.ex)),
                h(
                  'div',
                  { className: 'aw-sub' },
                  next.isTime ? `${faNum(next.count)} ثانیه` : `${faNum(next.count)} تکرار`,
                  ' · ',
                  PHASE_FA[next.phase] || ''
                )
              ),
              h(ExerciseAnimation, { exercise: next.ex, autoPlay: true, className: 'aw-anim-sm' })
            )
          : h('p', { className: 'aw-sub aw-center' }, 'این آخرین حرکت جلسه است.')
      );
    }

    let controls;
    if (st.phase === 'ready') {
      controls = h(Btn, { tone: 'primary', className: 'aw-wide aw-lg', onClick: start, icon: h(Ico, { d: ICO.play }) }, 'شروع جلسه');
    } else if (active) {
      /* Transport: three named controls on one centred row — «قبلی» · «پایان جلسه» ·
         «بعدی» — then the movement's own action underneath. All four are words:
         no ✓, no ‹ ›, no box glyph. A chevron in a square says "some button";
         «بعدی» says which. In RTL the first control sits at the right, so
         previous is right and next is left, the way the row is read. */
      /* Words only. The primary action used to carry a ✓ (or a ‹ on rest), which
         made a text button look like a glyph button and pushed the label off the
         centre of its own row. The label is the whole content now. */
      const primaryLabel = st.phase === 'exercise' ? (cur.isTime ? 'تمام شد' : 'تکرار تمام') : 'رد کردن استراحت';
      controls = h(
        'div',
        { className: 'aw-dock' },
        h(
          'div',
          { className: 'aw-transport' },
          h(
            'button',
            {
              type: 'button',
              className: 'aw-tbtn aw-tbtn-named',
              disabled: st.idx === 0,
              onClick: () => dispatch({ type: 'prev' }),
              'aria-label': 'حرکت قبلی',
              title: 'حرکت قبلی',
            },
            h('span', { className: 'aw-tbtn-label' }, 'قبلی')
          ),
          /* ending early stays reachable from the middle of the row: a word, not
             an icon, so what it does is never a guess */
          h(
            'button',
            {
              type: 'button',
              className: 'aw-tbtn aw-tbtn-ghost aw-tbtn-named aw-tbtn-end',
              onClick: () => setShowExit(true),
              'aria-label': 'پایان جلسه',
              title: 'پایان جلسه',
            },
            h('span', { className: 'aw-tbtn-label' }, 'پایان جلسه')
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'aw-tbtn aw-tbtn-named',
              onClick: () => dispatch({ type: 'skipExercise' }),
              'aria-label': 'حرکت بعدی',
              title: 'حرکت بعدی',
            },
            h('span', { className: 'aw-tbtn-label' }, 'بعدی')
          ),
          /* the movement's primary action closes the row */
          h(
            'button',
            {
              type: 'button',
              className: 'aw-tbtn aw-tbtn-primary',
              onClick: () => dispatch({ type: st.phase === 'exercise' ? 'done' : 'skipRest' }),
              'aria-label': primaryLabel,
            },
            h('span', { className: 'aw-tbtn-label' }, primaryLabel)
          )
        )
      );
    } else {
      controls = h(
        'div',
        { className: 'aw-row' },
        h(Btn, { tone: 'primary', className: 'aw-grow', onClick: () => onDone && onDone(), icon: h(Ico, { d: ICO.spark }) }, 'بسیار عالی'),
        h(Btn, { tone: 'ghost', className: 'aw-grow', onClick: () => onExit && onExit() }, 'بازگشت')
      );
    }

    /* One guide sheet, one «نحوه‌ی اجرا»: the description and the tips used to be
       introduced twice, which read as two sections. Now the movement name is the
       sheet's title, the how-to runs once, and the tips follow as a plain list. */
    const guideTips = tipsOf(cur && cur.ex);
    const guideModal =
      showGuide &&
      cur &&
      h(
        'div',
        { className: 'aw-sheet-back', onClick: () => setShowGuide(false) },
        h(
          'div',
          { className: 'aw-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'aw-guide-title', tabIndex: -1, onClick: (e) => e.stopPropagation() },
          h(
            'div',
            { className: 'aw-sheet-head' },
            h('h3', { id: 'aw-guide-title', className: 'aw-sheet-title' }, exName(cur.ex)),
            h('button', { type: 'button', className: 'aw-sheet-close', onClick: () => setShowGuide(false), 'aria-label': 'بستن' }, '✕')
          ),
          h(
            'div',
            { className: 'aw-sheet-body' },
            h(ExerciseAnimation, { exercise: cur.ex, paused: true }),
            h('div', { className: 'aw-sheet-kicker' }, 'نحوه‌ی اجرا'),
            h('p', { className: 'aw-sheet-lead' }, (cur.ex && (cur.ex.desc_fa || cur.ex.desc_en)) || 'توضیح این حرکت هنوز اضافه نشده است.'),
            guideTips.list.length
              ? h(
                  'div',
                  null,
                  h('div', { className: 'aw-sheet-kicker' }, guideTips.english ? 'نکات (انگلیسی)' : 'نکات'),
                  h(
                    'ul',
                    { className: 'aw-sheet-tips' },
                    guideTips.list.map((t, i) => h('li', { key: i, dir: guideTips.english ? 'ltr' : undefined, lang: guideTips.english ? 'en' : undefined }, t))
                  )
                )
              : null
          )
        )
      );

    const exitModal =
      showExit &&
      h(
        'div',
        { className: 'aw-modal-back', onClick: () => setShowExit(false) },
        h(
          'div',
          { className: 'aw-modal frame', role: 'dialog', 'aria-modal': 'true', tabIndex: -1, onClick: (e) => e.stopPropagation() },
          h('h3', { className: 'aw-title-sm' }, 'خروج از جلسه؟'),
          h('p', { className: 'aw-sub' }, 'اگر الان خارج شوی، پیشرفت این حرکت ذخیره نمی‌شود.'),
          h(
            'div',
            { className: 'aw-stack' },
            st.phase !== 'complete'
              ? h(
                  Btn,
                  { tone: 'gold', className: 'aw-wide', onClick: finishEarly, icon: h(Ico, { d: ICO.spark }) },
                  'همین‌جا تمام کن و ثبت کن'
                )
              : null,
            h(
              'div',
              { className: 'aw-row aw-end-row' },
              h(Btn, { tone: 'ghost', className: 'aw-grow', onClick: () => setShowExit(false) }, 'ادامه تمرین'),
              h(Btn, { tone: 'danger', className: 'aw-grow', onClick: confirmExit }, 'خروج بدون ذخیره')
            )
          )
        )
      );

    /* Session rail: where you are in the day's plan, in words and in one bar.
       The bar itself was unlabelled — a progressbar without a name is noise to a screen reader. */
    const rail = h(
      'div',
      { className: 'aw-rail' },
      h(
        'div',
        { className: 'aw-rail-head' },
        h('span', { className: 'aw-rail-text' }, active || st.phase === 'complete' ? `حرکت ${faNum(Math.min(st.idx + 1, steps.length))} از ${faNum(steps.length)}` : `برنامهٔ امروز · ${faNum(steps.length)} حرکت`),
        h('span', { className: 'aw-rail-pct' }, `${faNum(Math.round(overall))}٪`)
      ),
      h(
        'div',
        { className: 'aw-rail-track', role: 'progressbar', 'aria-label': 'پیشرفت جلسه', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': clamp(Math.round(overall), 0, 100) },
        h('span', { style: { '--p': clamp(overall, 0, 100) / 100 } })
      )
    );

    /* live sessions scroll inside the instruction area only — the action dock stays put */
    const scroller = live ? h('div', { className: 'aw-session-scroll' }, body) : null;

    return h(
      'div',
      { ref: sessionRef, className: 'aw-session' + (st.phase === 'ready' ? ' is-ready' : '') + (live ? ' is-live' : '') + (st.phase === 'complete' ? ' is-complete' : '') },
      header,
      rail,
      scroller || body,
      controls,
      guideModal,
      exitModal
    );
  }

  /* ------------------------------------------------------ profile + AI helpers */
  function buildProfile(a) {
    const lvl = LEVEL_OPTIONS.find((o) => o.id === a.level) || LEVEL_OPTIONS[0];
    const goal = a.goal || 'fitness';
    return {
      goal,
      goalLabel: optLabel(GOAL_OPTIONS, goal),
      level: lvl.id,
      levelNum: lvl.num,
      daysPerWeek: Number(a.daysPerWeek) || 3,
      focusAreas: Array.isArray(a.focusAreas) ? a.focusAreas : [],
      location: a.location || 'home',
      equipment: Array.isArray(a.equipment) && a.equipment.length ? a.equipment : ['none'],
      minutes: Number(a.minutes) || 30,
      limitations: String(a.limitations || '').trim(),
      updatedAt: Date.now(),
    };
  }

  // Candidate plans for the AI: matching body parts first, then closest level.
  function pickCandidates(plans, profile) {
    const want = (profile && profile.focusAreas) || [];
    const lvl = (profile && profile.levelNum) || 1;
    let pool = Object.values(plans || {});
    if (want.length) {
      // Only the chosen body parts are offered when any plan matches them.
      const matched = pool.filter((p) => want.indexOf(p.part) >= 0);
      if (matched.length) pool = matched;
    }
    return pool
      .map((p) => ({ p, score: Math.abs(p.level - lvl) * 3 + (p.days.length > 1 ? 0 : 1) }))
      .sort((a, b) => a.score - b.score || (a.p.id < b.p.id ? -1 : 1))
      .slice(0, 6)
      .map((x) => x.p);
  }

  function localReason(profile, p) {
    const parts = (profile.focusAreas || []).map((k) => PART_FA[k] || k).join('، ') || 'کل بدن';
    const goal = optLabel(GOAL_OPTIONS, profile.goal) || 'هدفت';
    return `این برنامه روی ${PART_FA[p.part] || p.part} تمرکز دارد، سطح ${LEVEL_FA[p.level - 1] || ''} است و با بخش‌های انتخابی (${parts}) و هدف «${goal}» هم‌خوانی دارد.`;
  }

  function parseRecommendation(text) {
    const m = String(text || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      const obj = JSON.parse(m[0]);
      return obj && obj.planId ? obj : null;
    } catch (e) {
      return null;
    }
  }

  function buildProposalPrompt(profile, cands) {
    const list = cands.map((p) => ({
      id: p.id,
      title: p.title,
      part: PART_FA[p.part] || p.part,
      level: LEVEL_FA[p.level - 1] || '',
      days: p.days.length,
      minutes: p.est_minutes,
    }));
    return [
      'تو مشاور تمرینی - هستی. بر اساس پروفایل زیر، بهترین برنامه‌ی کاندید را انتخاب کن و دلیلش را به فارسی و در دو تا سه جمله بنویس.',
      'پروفایل: ' + JSON.stringify(profile),
      'کاندیدها: ' + JSON.stringify(list),
      'فقط یک شیء JSON برگردان، بدون متن اضافه و بدون کد فنس، به این شکل: {"planId":"<id>","reason":"<دلیل>"}',
    ].join('\n');
  }

  function buildChatPrompt(userText, w, data) {
    const plan = w.currentPlan && data.plans[w.currentPlan];
    return [
      'تو در بخش مشاوره‌ی تمرینی - هستی. پاسخ را کوتاه، روشن و کاربردی بنویس.',
      w.profile ? 'پروفایل تمرینی: ' + JSON.stringify(w.profile) : 'پروفایل تمرینی ثبت نشده است.',
      plan ? `برنامه‌ی فعال: ${plan.title} (روز ${faNum((w.currentDay || 0) + 1)})` : 'برنامه‌ی فعالی وجود ندارد.',
      'سؤال کاربر: ' + userText,
    ].join('\n');
  }

  // The AI pool (ahura/coarena) can hang for minutes when a host is unreachable or
  // the embedded keys are rejected. Never let the consultation wait on AI; fall back
  // to the local proposal after a hard timeout.
  const AI_BUDGET_MS = 12000;
  function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('AI_TIMEOUT')), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  async function askAI(prompt, history) {
    const app = window.AOP;
    if (!app || typeof app.Ga !== 'function') return { reply: '', error: 'AI_UNAVAILABLE' };
    try {
      const res = await withTimeout(app.Ga(prompt, history || []), AI_BUDGET_MS);
      return { reply: (res && res.reply) || '', error: (res && res.error) || '' };
    } catch (err) {
      const msg = String((err && err.message) || err);
      return { reply: '', error: msg === 'Error: AI_TIMEOUT' ? 'AI_TIMEOUT' : msg };
    }
  }

  function historyOf(msgs) {
    return msgs.slice(-8).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }));
  }

  function stepSample(plan, dayIdx, data) {
    const row = plan && plan.days && plan.days[dayIdx] && plan.days[dayIdx][0];
    if (!row) return null;
    return {
      ex: data.exercises[row[0]] || null,
      isTime: Number(row[2]) === 1,
      count: Number(row[1]) || 0,
      phase: Number(row[4]) || 0,
    };
  }

  /* --------------------------------------------------------- focus wizard */
  function FocusWizard({ go }) {
    const steps = useMemo(() => QUESTION_STEPS.concat(EXTRA_STEPS), []);
    const [index, setIndex] = useState(0);
    const [answers, setAnswers] = useState({ equipment: ['none'], limitations: '' });
    const advancingRef = useRef(false);
    const step = steps[index];
    const value = answers[step.key];
    const isLast = index === steps.length - 1;
    const hasValue = value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0);
    const canNext = step.type === 'text' || !!step.optional || hasValue;

    function choose(opt) {
      if (advancingRef.current) return;
      advancingRef.current = true;
      setAnswers((prev) => ({ ...prev, [step.key]: opt.id }));
      setTimeout(() => {
        advancingRef.current = false;
        setIndex((i) => Math.min(i + 1, steps.length - 1));
      }, 180);
    }

    function toggle(id) {
      const list = Array.isArray(value) ? value : [];
      let next;
      if (step.key === 'equipment') {
        const base = list.filter((x) => x !== 'none');
        if (id === 'none') next = ['none'];
        else next = base.indexOf(id) >= 0 ? base.filter((x) => x !== id) : base.concat(id);
        if (next.length === 0) next = ['none'];
      } else {
        next = list.indexOf(id) >= 0 ? list.filter((x) => x !== id) : list.concat(id);
      }
      setAnswers((prev) => ({ ...prev, [step.key]: next }));
    }

    function finish() {
      const profile = buildProfile(answers);
      updateWorkout((w) => {
        w.profile = profile;
        w.consultationDone = true;
      });
      window.AopWorkoutPending = { mode: 'propose' };
      go('consult');
    }

    return h(
      'section',
      { className: 'aw-stack' },
      h('div', { className: 'aw-kicker' }, `فوکوس تمرینی · مرحله ${faNum(index + 1)} از ${faNum(steps.length)}`),
      h(Bar, { pct: ((index + 1) / steps.length) * 100 }),
      h('h2', { className: 'aw-title-sm' }, step.title),
      step.hint ? h('p', { className: 'aw-sub' }, step.hint) : null,
      step.type === 'single'
        ? h(
            'div',
            { className: 'aw-grid-2' },
            step.options.map((o) =>
              h(ChoiceCard, { key: String(o.id), active: value === o.id, label: o.label, desc: o.desc, onClick: () => choose(o) })
            )
          )
        : null,
      step.type === 'multi'
        ? h(
            'div',
            { className: 'aw-chips' },
            step.options.map((o) =>
              h(
                Chip,
                { key: String(o.id), active: Array.isArray(value) && value.indexOf(o.id) >= 0, onClick: () => toggle(o.id) },
                o.label
              )
            )
          )
        : null,
      step.type === 'text'
        ? h('textarea', {
            className: 'inp aw-textarea',
            rows: 3,
            value: answers.limitations || '',
            placeholder: 'مثلاً: درد کمر، زانو یا شانه… (اختیاری)',
            onChange: (e) => setAnswers((prev) => ({ ...prev, limitations: e.target.value })),
          })
        : null,
      h(
        'div',
        { className: 'aw-row aw-between' },
        index > 0
          ? h(Btn, { tone: 'ghost', onClick: () => setIndex((i) => Math.max(0, i - 1)) }, 'بازگشت')
          : h(Btn, { tone: 'ghost', onClick: () => go('') }, 'انصراف'),
        step.type === 'single'
          ? null
          : isLast
            ? h(Btn, { tone: 'primary', onClick: finish }, 'تکمیل و پیشنهاد برنامه')
            : h(Btn, { tone: 'primary', disabled: !canNext, onClick: () => setIndex((i) => Math.min(steps.length - 1, i + 1)) }, 'ادامه')
      )
    );
  }

  /* ------------------------------------------------------- AI consultation */
  function Consultation({ data, go }) {
    const state = useAopState();
    const w = state.workout || {};
    const [seed] = useState(() => {
      const pending = window.AopWorkoutPending || null;
      window.AopWorkoutPending = null;
      return pending || {};
    });
    const [msgs, setMsgs] = useState([]);
    const [qIndex, setQIndex] = useState(0);
    const [stage, setStage] = useState('questions'); // questions | busy | review | chat
    const [multi, setMulti] = useState([]);
    const [draft, setDraft] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState(null);
    const answersRef = useRef({});
    const logRef = useRef(null);
    const startedRef = useRef(false);
    const q = QUESTION_STEPS[qIndex];

    function pushBot(text) {
      setMsgs((m) => m.concat({ role: 'bot', text }));
    }
    function pushUser(text) {
      setMsgs((m) => m.concat({ role: 'user', text }));
    }
    function pushAI(text) {
      setMsgs((m) => m.concat({ role: 'ai', text }));
    }

    async function propose(answers) {
      const profile = buildProfile(answers);
      setStage('busy');
      setBusy(true);
      setResult(null);
      updateWorkout((wk) => {
        wk.profile = profile;
        wk.consultationDone = true;
      });
      pushBot('ممنونم. دارم بهترین برنامه‌ی موجود رو برای تو پیدا می‌کنم…');
      const candidates = pickCandidates(data.plans, profile);
      if (!candidates.length) {
        pushBot('برنامه‌ای با این پروفایل پیدا نشد. می‌تونی از مرور برنامه‌ها انتخاب کنی.');
        setResult({ plan: null, reason: '', source: 'none', profile });
        setStage('review');
        setBusy(false);
        return;
      }
      let chosen = candidates[0];
      let reason = localReason(profile, chosen);
      let source = 'local';
      const res = await askAI(buildProposalPrompt(profile, candidates), []);
      const rec = parseRecommendation(res.reply);
      const picked = rec ? candidates.find((c) => c.id === String(rec.planId)) : null;
      if (picked) {
        chosen = picked;
        reason = String(rec.reason || '').trim() || reason;
        source = 'ai';
      } else if (res.error) {
        pushBot('هوش مصنوعی الان در دسترس نیست؛ بر اساس پروفایلت پیشنهاد می‌دهم.');
      }
      setResult({ plan: chosen, reason, source, profile });
      pushBot('پیشنهادم رو ببین. اگر قبول داری تأیید کن؛ اگر نه، برنامه‌های دیگه رو نشونت می‌دم.');
      setStage('review');
      setBusy(false);
    }

    function answer(step, value, label) {
      answersRef.current = { ...answersRef.current, [step.key]: value };
      pushUser(label);
      const nextIdx = qIndex + 1;
      if (nextIdx < QUESTION_STEPS.length) {
        setQIndex(nextIdx);
        pushBot(QUESTION_STEPS[nextIdx].title);
      } else {
        propose(answersRef.current);
      }
    }

    function toggleMulti(id) {
      setMulti((list) => (list.indexOf(id) >= 0 ? list.filter((x) => x !== id) : list.concat(id)));
    }

    function confirmMulti(step) {
      const labels = step.options
        .filter((o) => multi.indexOf(o.id) >= 0)
        .map((o) => o.label)
        .join('، ');
      const picked = multi.slice();
      setMulti([]);
      answer(step, picked, labels);
    }

    function confirmPlan() {
      if (!result || !result.plan) return;
      activatePlan(result.plan);
      notify(`برنامه «${result.plan.title}» فعال شد.`, 'ok');
      go('');
    }

    function rejectPlan() {
      const p = (result && result.profile) || w.profile || {};
      window.AopWorkoutFilter = { part: (p.focusAreas && p.focusAreas[0]) || 'all', level: p.levelNum || 0 };
      go('browse');
    }

    async function sendFree() {
      const text = draft.trim();
      if (!text || busy) return;
      const history = historyOf(msgs);
      setDraft('');
      pushUser(text);
      setBusy(true);
      const res = await askAI(buildChatPrompt(text, w, data), history);
      pushAI(res.reply || 'پاسخی دریافت نشد. دوباره امتحان کن.');
      setBusy(false);
    }

    useEffect(() => {
      if (startedRef.current) return;
      startedRef.current = true;
      if (seed.prompt) {
        setStage('chat');
        setBusy(true);
        pushUser(seed.label || 'برنامه‌ی امروزم را بررسی کن');
        askAI(seed.prompt, []).then((res) => {
          pushAI(res.reply || 'پاسخی دریافت نشد. دوباره امتحان کن.');
          setBusy(false);
        });
        return;
      }
      if (seed.mode === 'propose' && w.profile) {
        propose(w.profile);
        return;
      }
      pushBot('چند سؤال کوتاه می‌پرسم تا بهترین برنامه رو پیشنهاد بدم.');
      pushBot(QUESTION_STEPS[0].title);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
      const el = logRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }, [msgs.length, busy, stage]);

    const questionUI =
      stage === 'questions' && q
        ? q.type === 'single'
          ? h(
              'div',
              { className: 'aw-chips' },
              q.options.map((o) => h(Chip, { key: String(o.id), disabled: busy, onClick: () => answer(q, o.id, o.label) }, o.label))
            )
          : h(
              'div',
              { className: 'aw-stack' },
              h(
                'div',
                { className: 'aw-chips' },
                q.options.map((o) =>
                  h(Chip, { key: String(o.id), active: multi.indexOf(o.id) >= 0, onClick: () => toggleMulti(o.id) }, o.label)
                )
              ),
              h(Btn, { tone: 'primary', disabled: multi.length === 0, onClick: () => confirmMulti(q) }, 'ادامه')
            )
        : null;

    const reviewUI =
      stage === 'review' && result
        ? result.plan
          ? h(
              'section',
              { className: 'aw-card aw-stack' },
              h('div', { className: 'aw-kicker' }, result.source === 'ai' ? 'پیشنهاد هوش مصنوعی' : 'پیشنهاد بر اساس پروفایل'),
              h('h3', { className: 'aw-title-sm' }, result.plan.title),
              h('p', { className: 'aw-sub' }, result.reason),
              h(
                'div',
                { className: 'aw-row' },
                h(Badge, { tone: 'cyan' }, PART_FA[result.plan.part] || result.plan.part),
                h(Badge, { tone: LEVEL_TONE[result.plan.level - 1] || 'cyan' }, LEVEL_FA[result.plan.level - 1] || ''),
                h(Badge, { tone: 'gold' }, `${faNum(result.plan.days.length)} روز`),
                h(Badge, { tone: 'gold' }, `حدود ${faNum(result.plan.est_minutes)} دقیقه`)
              ),
              h('p', { className: 'aw-sub' }, 'این برنامه رو شروع کنم؟'),
              h(
                'div',
                { className: 'aw-row aw-end-row' },
                h(Btn, { tone: 'ghost', onClick: rejectPlan }, 'خیر، گزینه‌ی دیگه'),
                h(Btn, { tone: 'primary', onClick: confirmPlan }, 'بله، شروع کن')
              )
            )
          : h(
              'section',
              { className: 'aw-card aw-stack' },
              h('p', { className: 'aw-sub' }, 'برنامه‌ای برای این پروفایل پیدا نشد.'),
              h(Btn, { tone: 'primary', onClick: () => go('browse') }, 'مرور برنامه‌ها')
            )
        : null;

    return h(
      'section',
      { className: 'aw-stack' },
      h(
        'div',
        { className: 'aw-row aw-between' },
        h(
          'div',
          null,
          h('h2', { className: 'aw-title' }, 'مشاوره‌ی تمرینی'),
          h('p', { className: 'aw-sub' }, 'با چند پرسش کوتاه، برنامه‌ی مناسب را پیدا می‌کنیم.')
        ),
        h(Btn, { tone: 'ghost', onClick: () => go('') }, 'بازگشت')
      ),
      h(
        'div',
        { className: 'aw-chat-log', ref: logRef, 'aria-live': 'polite' },
        msgs.map((m, i) => h('div', { key: i, className: 'aw-msg aw-msg-' + m.role }, h('div', { className: 'aw-bubble' }, m.text))),
        busy ? h('div', { className: 'aw-msg aw-msg-bot' }, h('div', { className: 'aw-bubble aw-typing' }, '…')) : null
      ),
      stage === 'questions' && q && q.hint ? h('p', { className: 'aw-sub' }, q.hint) : null,
      questionUI,
      reviewUI,
      h(
        'div',
        { className: 'aw-chat-input' },
        h('input', {
          className: 'inp',
          type: 'text',
          value: draft,
          placeholder: 'هر سؤالی داری بپرس…',
          disabled: busy,
          'aria-label': 'پیام به مشاور',
          onChange: (e) => setDraft(e.target.value),
          onKeyDown: (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              sendFree();
            }
          },
        }),
        h(Btn, { tone: 'primary', disabled: busy || !draft.trim(), onClick: sendFree }, 'ارسال')
      )
    );
  }

  /* ---------------------------------------------------- program browser */
  function ProgramBrowser({ data, w, go }) {
    const [pref] = useState(() => {
      const f = window.AopWorkoutFilter || {};
      window.AopWorkoutFilter = null;
      return f;
    });
    const [part, setPart] = useState(pref.part || 'all');
    const [level, setLevel] = useState(pref.level ? String(pref.level) : 'all');
    const [query, setQuery] = useState('');
    const [openId, setOpenId] = useState(null);

    const plans = useMemo(
      () =>
        Object.values(data.plans).sort(
          (a, b) =>
            PART_KEYS.indexOf(a.part) - PART_KEYS.indexOf(b.part) ||
            a.level - b.level ||
            a.days.length - b.days.length ||
            (a.id < b.id ? -1 : 1)
        ),
      [data]
    );
    const q = query.trim();
    const list = plans.filter(
      (p) => (part === 'all' || p.part === part) && (level === 'all' || String(p.level) === level) && (!q || p.title.indexOf(q) >= 0)
    );

    function choose(p) {
      activatePlan(p);
      notify(`برنامه «${p.title}» فعال شد.`, 'ok');
      go('');
    }

    function programCard(p) {
      const isActive = w.currentPlan === p.id;
      const open = openId === p.id;
      const firstDay = p.days[0] || [];
      return h(
        'article',
        { key: p.id, className: 'aw-card aw-program' + (isActive ? ' is-active' : '') },
        h(
          'div',
          { className: 'aw-row' },
          h(Badge, { tone: 'cyan' }, PART_FA[p.part] || p.part),
          h(Badge, { tone: LEVEL_TONE[p.level - 1] || 'cyan' }, LEVEL_FA[p.level - 1] || ''),
          isActive ? h(Badge, { tone: 'gold' }, 'فعال') : null
        ),
        h('h3', { className: 'aw-title-sm' }, p.title),
        h(
          'div',
          { className: 'aw-stats' },
          `${faNum(p.days.length)} روز · حدود ${faNum(p.est_minutes)} دقیقه · ${faNum(Number(p.avg_ex_per_day || 0).toFixed(1))} حرکت در روز`
        ),
        open
          ? h(
              'ol',
              { className: 'aw-preview-list' },
              firstDay.map((row, i) =>
                h(
                  'li',
                  { key: i },
                  exName(data.exercises[row[0]]),
                  ` — ${Number(row[2]) === 1 ? faNum(row[1]) + ' ثانیه' : faNum(row[1]) + ' تکرار'}`
                )
              )
            )
          : null,
        h(
          'div',
          { className: 'aw-row aw-end-row' },
          h(Btn, { tone: 'ghost', onClick: () => setOpenId(open ? null : p.id) }, open ? 'بستن پیش‌نمایش' : 'پیش‌نمایش روز اول'),
          h(Btn, { tone: 'primary', disabled: isActive, onClick: () => choose(p) }, isActive ? 'فعال است' : 'انتخاب و فعال‌سازی'),
          isActive ? h(Btn, { tone: 'primary', onClick: () => go('session/' + encodeURIComponent(p.id)) }, 'شروع تمرین') : null
        )
      );
    }

    return h(
      'section',
      { className: 'aw-stack' },
      h(
        'div',
        { className: 'aw-row aw-between' },
        h(
          'div',
          null,
          h('h2', { className: 'aw-title' }, 'ورزش با وزن بدن'),
          h('p', { className: 'aw-sub' }, `${faNum(plans.length)} برنامه با وزن بدن · ${faNum(list.length)} مورد نمایش داده شد`)
        ),
        h(Btn, { tone: 'ghost', onClick: () => { window.location.hash='#/health'; } }, 'بازگشت به سلامت')
      ),
      h(
        'div',
        { className: 'aw-filters' },
        h(
          'select',
          { className: 'inp', value: part, 'aria-label': 'بخش بدن', onChange: (e) => setPart(e.target.value) },
          h('option', { value: 'all' }, 'همه‌ی بخش‌ها'),
          PART_KEYS.map((k) => h('option', { key: k, value: k }, PART_FA[k]))
        ),
        h(
          'select',
          { className: 'inp', value: level, 'aria-label': 'سطح', onChange: (e) => setLevel(e.target.value) },
          h('option', { value: 'all' }, 'همه‌ی سطوح'),
          LEVEL_FA.map((label, i) => h('option', { key: i, value: String(i + 1) }, label))
        ),
        h('input', {
          className: 'inp',
          type: 'search',
          value: query,
          placeholder: 'جستجوی برنامه…',
          'aria-label': 'جستجو',
          onChange: (e) => setQuery(e.target.value),
        })
      ),
      list.length === 0 ? h('p', { className: 'aw-sub aw-center' }, 'برنامه‌ای با این فیلتر پیدا نشد.') : null,
      h('div', { className: 'aw-grid-3' }, list.map((p) => programCard(p)))
    );
  }

  /* ------------------------------------------------------------ history */
  function HistoryView({ data, w, go }) {
    const items = Array.isArray(w.history) ? w.history : [];
    return h(
      'section',
      { className: 'aw-stack' },
      h(
        'div',
        { className: 'aw-row aw-between' },
        h('h2', { className: 'aw-title' }, 'تاریخچه‌ی تمرین'),
        h(Btn, { tone: 'ghost', onClick: () => go('') }, 'بازگشت')
      ),
      items.length === 0 ? h('p', { className: 'aw-sub' }, 'هنوز جلسه‌ای ثبت نشده است.') : null,
      items.map((it, i) =>
        h(
          'div',
          { key: i, className: 'aw-card aw-row aw-between' },
          h(
            'div',
            { className: 'aw-grow' },
            h('div', { className: 'aw-title-sm' }, (data.plans[it.plan] && data.plans[it.plan].title) || it.plan),
            h(
              'div',
              { className: 'aw-sub' },
              `${faNum(it.date)} · روز ${faNum((it.day || 0) + 1)} · ${faNum(it.duration || 0)} دقیقه · ${faNum(it.kcal || 0)} کالری (تخمینی)`
            )
          ),
          h(Badge, { tone: it.partial ? 'line' : 'gold' }, it.partial ? `+${faNum(10)} XP` : `+${faNum(50)} XP`)
        )
      )
    );
  }

  /* ------------------------------------------------------------ start */
  function ActionCard({ icon, title, desc, onClick }) {
    /* `icon` is a key of ICO, so every action card speaks the platform icon language. */
    const glyph = Array.isArray(icon) ? h(Ico, { d: icon, size: 20 }) : icon;
    return h(
      'button',
      { type: 'button', className: 'aw-card aw-action', onClick },
      h('span', { className: 'aw-action-icon', 'aria-hidden': 'true' }, glyph),
      h('span', { className: 'aw-title-sm' }, title),
      h('span', { className: 'aw-sub' }, desc)
    );
  }

  function StartScreen({ data, go }) {
    return h(
      'section',
      { className: 'aw-stack' },
      h(
        'div',
        { className: 'aw-hero' },
        h('div', { className: 'aw-kicker tech' }, 'WORKOUT'),
        h('h1', { className: 'aw-title' }, 'تمرین و تناسب اندام'),
        h('p', { className: 'aw-sub' }, 'برنامه‌های آماده بر پایهٔ وزن بدن هستند. برای شروع یکی از راه‌های زیر را انتخاب کن.')
      ),
      h(
        'div',
        { className: 'aw-grid-3' },
        h(ActionCard, {
          icon: ICO.compass,
          title: 'فوکوس تمرینی',
          desc: 'هدف، سطح، روزها و بخش‌های بدن را خودت انتخاب کن',
          onClick: () => go('focus'),
        }),
        h(ActionCard, {
          icon: ICO.bot,
          title: 'مشاوره با AI',
          desc: 'چند پرسش کوتاه و پیشنهاد برنامه همراه با دلیل',
          onClick: () => go('consult'),
        }),
        h(ActionCard, {
          icon: ICO.chart,
          title: 'مرور برنامه‌ها',
          desc: `همه‌ی ${faNum(Object.keys(data.plans).length)} برنامه، با فیلتر بخش و سطح`,
          onClick: () => go('browse'),
        })
      )
    );
  }

  /* --------------------------------------------------------- voice panel */
  function TTSPanel({ settings, sample }) {
    const [open, setOpen] = useState(false);
    const lang = settings.ttsLang === 'en' ? 'en' : 'fa';
    const enabled = settings.ttsEnabled !== false;
    const autoPlay = settings.ttsAutoPlay !== false;
    const rate = clamp(Number(settings.ttsRate) || 1, 0.5, 2);

    function patch(p) {
      updateStore((s) => {
        s.settings = s.settings || {};
        Object.assign(s.settings, p);
      });
    }
    function setRate(r) {
      tts.setRate(r);
      patch({ ttsRate: tts.rate });
    }
    function test() {
      tts.unlock();
      tts.say(VOICE[lang].test, { lang });
    }
    function simulate() {
      if (!sample) return;
      tts.unlock();
      const cue = cueFor('start', lang, sample, { voice: true });
      tts.say(cue, { lang, segments: coachRuns(cue) });
    }

    return h(
      'section',
      { className: 'aw-card aw-stack' },
      h(
        'div',
        { className: 'aw-row aw-between' },
        h('h3', { className: 'aw-title-sm' }, 'تنظیمات صدای راهنما'),
        h(Btn, { tone: 'ghost', 'aria-expanded': open, onClick: () => setOpen(!open) }, open ? 'بستن' : 'باز کردن')
      ),
      open
        ? h(
            'div',
            { className: 'aw-stack' },
            h(
              'label',
              { className: 'aw-switch' },
              h('input', { type: 'checkbox', checked: enabled, onChange: () => patch({ ttsEnabled: !enabled }) }),
              h('span', null, 'صدای راهنما فعال باشد')
            ),
            h(
              'label',
              { className: 'aw-switch' },
              h('input', { type: 'checkbox', checked: autoPlay, onChange: () => patch({ ttsAutoPlay: !autoPlay }) }),
              h('span', null, 'پاسخ‌های AI در چت خوانده شوند')
            ),
            h(
              'label',
              { className: 'aw-field' },
              h('span', null, 'زبان صدا'),
              h(
                'select',
                { className: 'inp', value: lang, onChange: (e) => patch({ ttsLang: e.target.value }) },
                h('option', { value: 'fa' }, 'فارسی'),
                h('option', { value: 'en' }, 'English')
              )
            ),
            h(
              'label',
              { className: 'aw-field' },
              h('span', null, `سرعت خواندن: ${faNum(rate)}×`),
              h('input', {
                type: 'range',
                className: 'aw-range',
                min: '0.75',
                max: '1.5',
                step: '0.25',
                value: rate,
                'aria-label': 'سرعت خواندن راهنما',
                onChange: (e) => setRate(Number(e.target.value)),
              })
            ),
            h(
              'div',
              { className: 'aw-row' },
              h(Btn, { tone: 'ghost', onClick: test }, tts.state === 'playing' ? 'توقف صدا' : 'شنیدن نمونه'),
              h(Btn, { tone: 'ghost', disabled: !sample, onClick: simulate }, 'شبیه‌سازی شروع جلسه')
            )
          )
        : null
    );
  }

  /* ------------------------------------------------------------ dashboard */
  function Dashboard({ data, state, go }) {
    const w = state.workout || {};
    const plan = data.plans[w.currentPlan];
    const day = clamp(w.currentDay || 0, 0, plan.days.length - 1);
    const today = todayISO();
    const history = Array.isArray(w.history) ? w.history : [];
    const doneToday = history.some((it) => it.date === today);
    const totalKcal = history.reduce((sum, it) => sum + (it.kcal || 0), 0);
    const playable = !!plan.days[day] && plan.days[day].length > 0;

    function analyzeToday() {
      window.AopWorkoutPending = {
        prompt: buildChatPrompt('برنامه‌ی امروزم را بررسی کن و اگر لازم است تغییری پیشنهاد بده.', w, data),
        label: 'برنامه‌ی امروزم را بررسی کن',
      };
      go('consult');
    }

    return h(
      'section',
      { className: 'aw-stack' },
      h(
        'div',
        { className: 'aw-row aw-between' },
        h(
          'div',
          null,
          h('h1', { className: 'aw-title' }, 'تمرین و تناسب اندام'),
          h('div', { className: 'aw-level-meta', 'aria-label': `سطح ${faNum(w.level || 1)}، ${faNum(w.xp || 0)} امتیاز تجربه، سری ${faNum(w.streak || 0)}` }, h('span', null, `سطح ${faNum(w.level || 1)}`), h('span', null, `${faNum(w.xp || 0)} امتیاز تجربه`), h('span', null, `سری ${faNum(w.streak || 0)}`))
        ),
        h(
          'div',
          { className: 'aw-row' },
          h(Btn, { tone: 'ghost', onClick: () => go('browse') }, 'برنامه‌ها'),
          h(Btn, { tone: 'ghost', onClick: () => go('history') }, 'تاریخچه')
        )
      ),
      h(
        'section',
        { className: 'aw-card aw-stack' },
        h(
          'div',
          { className: 'aw-row' },
          h(Badge, { tone: 'cyan' }, PART_FA[plan.part] || plan.part),
          h(Badge, { tone: LEVEL_TONE[plan.level - 1] || 'cyan' }, LEVEL_FA[plan.level - 1] || '')
        ),
        h('h2', { className: 'aw-title-sm' }, plan.title),
        h('p', { className: 'aw-sub' }, 'برنامهٔ تمرین با وزن بدن'),
        h(
          'p',
          { className: 'aw-sub' },
          `روز ${faNum(day + 1)} از ${faNum(plan.days.length)} · حدود ${faNum(plan.est_minutes)} دقیقه · ${
            doneToday ? 'امروز انجام شد' : 'امروز هنوز انجام نشده'
          }`
        ),
        h(
          'div',
          { className: 'aw-row' },
          h(
            Btn,
            { tone: 'primary', disabled: !playable, onClick: () => go('session/' + encodeURIComponent(plan.id)) },
            doneToday ? 'تمرین دوباره' : 'شروع جلسه'
          ),
          h(Btn, { tone: 'ghost', onClick: () => go('browse') }, 'تغییر برنامه')
        )
      ),
      h(
        'div',
        { className: 'aw-grid-4' },
        h(Stat, { value: faNum(history.length), label: 'جلسه‌ی کامل‌شده', tone: 'cyan' }),
        h(Stat, { value: faNum(w.xp || 0), label: 'XP تمرینی', tone: 'gold' }),
        h(Stat, { value: faNum(w.streak || 0), label: 'سری تمرین', tone: 'blue' }),
        h(Stat, { value: faNum(totalKcal), label: 'کالری (تخمینی)', tone: 'danger' })
      ),
      h(
        'section',
        { className: 'aw-card aw-stack' },
        h('h3', { className: 'aw-title-sm' }, 'اقدامات سریع'),
        h(
          'div',
          { className: 'aw-grid-2' },
          h(Btn, { tone: 'ghost', onClick: analyzeToday, icon: h(Ico, { d: ICO.bot }) }, 'تحلیل AI امروز'),
          h(Btn, { tone: 'ghost', onClick: () => go('consult'), icon: h(Ico, { d: ICO.chat }) }, 'مشاوره‌ی AI'),
          h(Btn, { tone: 'ghost', onClick: () => go('focus'), icon: h(Ico, { d: ICO.compass }) }, 'تنظیم فوکوس'),
          h(Btn, { tone: 'ghost', onClick: () => go('history'), icon: h(Ico, { d: ICO.chart }) }, 'آمار و پیشرفت')
        )
      ),
      h(TTSPanel, { settings: state.settings || {}, sample: stepSample(plan, day, data) }),
      history.length
        ? h(
            'section',
            { className: 'aw-card aw-stack' },
            h('h3', { className: 'aw-title-sm' }, 'تاریخچه‌ی اخیر'),
            history.slice(0, 5).map((it, i) =>
              h(
                'div',
                { key: i, className: 'aw-row aw-between' },
                h('span', { className: 'aw-sub' }, `${faNum(it.date)} · ${(data.plans[it.plan] && data.plans[it.plan].title) || it.plan}`),
                h(Badge, { tone: 'gold' }, `روز ${faNum((it.day || 0) + 1)}`)
              )
            )
          )
        : null
    );
  }

  /* ----------------------------------------------------------- app router */
  function AopWorkoutApp({ route, go }) {
    const state = useAopState();
    const { data, retry } = useWorkoutData();
    /* The day a session was STARTED on. Completing a session advances w.currentDay;
       re-deriving the player key from it remounted the player the moment the finish
       view appeared (measured: the completion screen never rendered). A ref keeps the
       start day stable for the life of the session without touching the store. */
    const sessionStartRef = useRef(null);
    const view = (route && route.view) || 'dashboard';
    /* #/workout#plan-card (or any aop:workout-focus request) jumps to an in-panel block. */
    const focus = (route && route.focus) || '';
    useEffect(() => {
      if (!focus) return undefined;
      const el = document.getElementById(focus);
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return undefined;
    }, [focus]);
    const w = state.workout || {};
    const settings = state.settings || {};
    const lang = settings.ttsLang === 'en' ? 'en' : 'fa';

    if (!data) return h(Loader, null);
    if (data.error) {
      const timedOut = data.errorCode === 'DATA_TIMEOUT';
      return h(Notice, {
        text: timedOut
          ? 'بارگذاری تمرین‌ها طول کشید. اینترنت رو بررسی کن و دوباره تلاش کن.'
          : 'تمرین‌ها بارگذاری نشدن. اینترنت رو بررسی کن و دوباره تلاش کن.',
        onRetry: retry,
        onBack: () => go(''),
      });
    }
    /* leaving the session ends its start-day memory, so re-entering re-reads the plan */
    if (view !== 'session') sessionStartRef.current = null;
    // Retired dashboard/AI/focus/history URLs all resolve to the program library.
    if (view !== 'session') return h(ProgramBrowser, { data, w, go });
    if (view === 'session') {
      const plan = data.plans[route.planId];
      if (!plan) return h(Notice, { text: 'این برنامه پیدا نشد.', onBack: () => go('') });
      if (!sessionStartRef.current || sessionStartRef.current.planId !== plan.id) {
        sessionStartRef.current = {
          planId: plan.id,
          day: w.currentPlan === plan.id ? clamp(w.currentDay || 0, 0, plan.days.length - 1) : 0,
        };
      }
      const dayIndex = sessionStartRef.current.day;
      return h(AopSessionPlayer, {
        key: plan.id + ':' + dayIndex,
        data,
        plan,
        dayIndex,
        lang,
        onExit: () => go(''),
        onDone: () => go(''),
      });
    }
    return h(ProgramBrowser, { data, w, go });
  }

  window.AopWorkoutApp = AopWorkoutApp;
  window.AopWorkoutDashboard = AopWorkoutApp; // alias kept for older integration code
  window.AopWorkout = {
    tts,
    VOICE,
    cueFor,
    coachRuns,
    coachNumberWords,
    exerciseVoiceName,
    cleanForSpeech,
    splitForTts,
    sessionReduce,
    SESSION_INIT,
    pickCandidates,
    parseRecommendation,
    buildProfile,
    decoratePlans,
    loadWorkoutData,
    warmWorkoutAnimations,
    lottieCacheFlush,
    PART_KEYS,
    PART_FA,
    LEVEL_FA,
    faNum,
    clock,
    views: { FocusWizard, Consultation, ProgramBrowser, HistoryView, StartScreen, Dashboard, AopSessionPlayer, AopWorkoutApp },
  };
  console.log('[AOP Workout] module ready');
})();
