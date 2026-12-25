/* LaLaMoz — موتور گفت‌وگوی صوتی پیوسته (Voice Converse)
 *
 * هدف: تجربه‌ای عین «حالت صوتی چت‌جی‌پی‌تی» با حفظ حریم (صوت فقط به سرور خودمیزبان
 * LaLaMoz می‌رود؛ هیچ سرویس ثالث یا API بلادرنگ فروشنده استفاده نمی‌شود).
 *
 * چرا این فایل جدا است: رفتارِ فرمان صوتیِ موجود (voice-control.js / voice-stt.js)
 * دست‌نخورده می‌ماند. اینجا یک «حالت گفت‌وگو»ی جدید اضافه می‌شود که روی همان
 * زیرساختِ محلی می‌چرخد ولی زنجیره را جریانی (streaming) می‌کند:
 *
 *   ۱) STT محلی (همان سرویس Whisper خودمیزبان): کلِ جمله پس از سکوت تشخیص داده
 *      می‌شود؛ (اختیاری، پشت پرچم) جریان جزئی (partial) هم از طریق WebSocket
 *      سرویس صدا دریافت می‌شود و در صورت عدم دسترسی به همان حالت دسته‌ای بازمی‌گردد.
 *   ۲) LLM جریانی: درخواست به /api/v1/ai/chat/completions با stream:true (همان
 *      جریان SSE که aiproxy عبور می‌دهد)؛ متن هم‌زمان با تولید خوانده می‌شود.
 *   ۳) TTS جمله‌به‌جمله با هم‌پوشانی: به‌محض تکمیل هر جمله، همان‌جا سنتز و پخش
 *      می‌شود؛ یعنی صدای آرمان هم‌زمان با تولید جواب پخش می‌شود (کلیدِ حس چت‌جی‌پی‌تی).
 *   ۴) قطع مکالمه (barge-in): در حین پخش، اگر کاربر دوباره صحبت کند، پخش قطع و
 *      جریان LLM لغو و بلافاصله گوش دادن به ورودی جدید آغاز می‌شود.
 *
 * هیچ وابستگی جدیدی ندارد (Vanilla ESM). با هر شکستی به حالت قبلی بازمی‌گردد.
 *
 * تست: scripts/test_voice_converse.mjs
 */
(function (root) {
  'use strict';
  if (root.AOPVoiceConverse) return;

  /* ── تنظیمات پایه (قابل بازنویسی از بیرون) ── */
  var CONFIG = Object.assign(
    {
      sttUrl: '/api/v1/ai/transcribe/',
      chatUrl: '/api/v1/ai/chat/completions',
      ttsUrl: '/api/v1/ai/speech/',
      model: 'gemini-3-8-flash',
      maxHistory: 12,
      // VAD (تشخیص فعالیت صوتی) — بازآفرینی از voice-stt.js
      vadFloor: 0.006,
      vadCeiling: 0.035,
      silenceMs: 450,
      minSegmentMs: 250,
      maxSegmentMs: 12000,
      sampleMs: 40,
      // جریان جزئی STT از طریق WebSocket سرویس صدا (آزمایشی، پیش‌فرض خاموش)
      streamingStt: false,
      streamWsPath: '/api/v1/ai/transcribe/ws',
      // عبارات توقف گفت‌وگو (فقط روی متن نهایی تشخیص‌داده‌شده)
      stopPhrases: ['توقف شنیدن', 'بس کن', 'پایان گفتگو', 'قطع کن', 'stop listening'],
    },
    (root.AOPVoiceConverseConfig && typeof root.AOPVoiceConverseConfig === 'object')
      ? root.AOPVoiceConverseConfig
      : {}
  );

  /* ── ابزارهای کوچک ── */
  function csrfToken() {
    try {
      var m = String(document.cookie || '').match(/(?:^|;\s*)csrftoken=([^;]+)/);
      return m ? decodeURIComponent(m[1]) : '';
    } catch (_) {
      return '';
    }
  }

  function preferredMime() {
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
    var types = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];
    for (var i = 0; i < types.length; i++) {
      try { if (MediaRecorder.isTypeSupported(types[i])) return types[i]; } catch (_) {}
    }
    return '';
  }

  function fileExt(mime) {
    if (/ogg/i.test(mime)) return 'ogg';
    if (/mp4/i.test(mime)) return 'mp4';
    if (/wav/i.test(mime)) return 'wav';
    return 'webm';
  }

  function isBoundary(ch) {
    return ch === '.' || ch === '!' || ch === '?' ||
      ch === '؟' || ch === '؛' || ch === '…' || ch === '\n' || ch === '۔' || ch === '٭';
  }

  /* تقسیم متن به جملات؛ از `spokenEnd` به بعد را بررسی می‌کند تا جمله‌های تکراری
   * تولید نشوند. خروجی: لیست جمله‌های تکمیل‌شده برای سنتز. */
  function collectSentences(buffer, spokenEnd) {
    var out = [];
    while (true) {
      var boundary = -1;
      for (var k = spokenEnd; k < buffer.length; k++) {
        if (isBoundary(buffer[k])) { boundary = k; break; }
      }
      if (boundary < 0) break;
      var sentence = buffer.slice(spokenEnd, boundary + 1).trim();
      if (sentence.length > 1) out.push(sentence);
      spokenEnd = boundary + 1;
      if (boundary === buffer.length - 1) break;
    }
    return { sentences: out, spokenEnd: spokenEnd };
  }

  function hasStopPhrase(text) {
    var s = String(text || '').toLowerCase();
    for (var i = 0; i < CONFIG.stopPhrases.length; i++) {
      if (s.indexOf(String(CONFIG.stopPhrases[i]).toLowerCase()) >= 0) return true;
    }
    return false;
  }

  /* پرامپت سیستمی گفت‌وگو (فارسی، کوتاه، طبیعی). اگر ai-fast-chat حاضر باشد
   * از پرامپت یکسان استفاده می‌کنیم تا رفتار چت متنی و صوتی یکی باشد. */
  function systemPrompt() {
    if (root.AOPFastChat && typeof root.AOPFastChat.chatSystemPrompt === 'function') {
      try { return root.AOPFastChat.chatSystemPrompt(); } catch (_) {}
    }
    return 'تو دستیار فارسی‌زبان و صمیمیِ «لالاموز» هستی. پاسخ را همیشه به فارسی معیار، ' +
      'روان و نسبتاً کوتاه بنویس (معمولاً ۱ تا ۴ جمله)، مثل دوستی که گوش می‌دهد و همراهی می‌کند.';
  }

  function replyLang() {
    var api = root.AopReplyLang || root.AopLang;
    if (api && typeof api.forReply === 'function') {
      try { return api.normalize(api.forReply('')); } catch (_) {}
    }
    return 'fa';
  }

  /* ── ساخت موتور ── */
  function createVoiceConverse(opts) {
    opts = opts || {};
    var listeners = {};
    function emit(type, detail) {
      var arr = listeners[type] || [];
      for (var i = 0; i < arr.length; i++) {
        try { arr[i](detail); } catch (_) {}
      }
    }

    var engine = {
      active: false,
      state: 'idle', // idle | listening | recording | thinking | speaking
      /* اینترفیس‌های قابل تزریق (برای تست از بیرون mock می‌شوند) */
      deps: {
        stt: opts.stt || defaultStt,
        chat: opts.chat || defaultChat,
        tts: opts.tts || defaultTts,
        now: opts.now || function () {
          return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        },
      },
      _stream: null,
      _audioCtx: null,
      _analyser: null,
      _source: null,
      _recorder: null,
      _recChunks: null,
      _recStartedAt: 0,
      _recToken: 0,
      _vadTimer: 0,
      _noiseFloor: CONFIG.vadFloor,
      _history: [],
      _answerBuffer: '',
      _spokenEnd: 0,
      _ttsQueue: [],
      _ttsPlaying: false,
      _currentSource: null,
      _llmAbort: null,
      _interrupted: false,
      _partialText: '',
      _ws: null,
      _wsReady: false,
      _busy: false,
    };

    /* ── رویدادها ── */
    engine.on = function (type, cb) {
      (listeners[type] = listeners[type] || []).push(cb);
      return engine;
    };

    /* ── STT پیش‌فرض: همان سرویس محلی (POST فایل صوت) ── */
    function defaultStt(blob) {
      return new Promise(function (resolve, reject) {
        if (!blob || blob.size < 128) return reject(new Error('audio_too_small'));
        var form = new FormData();
        form.append('audio', blob, 'voice.' + fileExt(blob.type || ''));
        var ctrl = new AbortController();
        fetch(CONFIG.sttUrl, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'X-CSRFToken': csrfToken(), Accept: 'application/json' },
          body: form,
          signal: ctrl.signal,
        })
          .then(function (r) {
            if (!r.ok) return reject(new Error('stt_http_' + r.status));
            return r.json();
          })
          .then(function (data) {
            var t = data && typeof data.text === 'string' ? data.text.trim() : '';
            if (!t) return reject(new Error('stt_empty'));
            resolve(t);
          })
          .catch(reject);
      });
    }

    /* ── TTS پیش‌فرض: همان سرویس محلی (POST متن → WAV) ── */
    function defaultTts(text) {
      return fetch(CONFIG.ttsUrl, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': csrfToken(),
          Accept: 'audio/wav',
        },
        body: JSON.stringify({ text: String(text).slice(0, 1800) }),
      }).then(function (r) {
        if (!r.ok) throw new Error('tts_http_' + r.status);
        return r.arrayBuffer();
      });
    }

    /* ── چت جریانی پیش‌فرض: SSE از /chat/completions ── */
    function defaultChat(messages, hooks) {
      var ctrl = hooks && hooks.signal ? hooks.signal : new AbortController();
      if (hooks) hooks._setAbort && hooks._setAbort(ctrl);
      var body = JSON.stringify({ model: CONFIG.model, stream: true, messages: messages });
      return fetch(CONFIG.chatUrl, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': csrfToken(),
          Accept: 'text/event-stream',
        },
        body: body,
        signal: ctrl.signal,
      }).then(function (res) {
        if (!res.ok) {
          return res.text().then(function (txt) {
            throw new Error('chat_http_' + res.status + ' ' + txt.slice(0, 200));
          });
        }
        var ctype = (res.headers && (res.headers.get('content-type') || '')) || '';
        if (ctype.indexOf('text/event-stream') < 0) {
          return res.text().then(function (txt) {
            try {
              var d = JSON.parse(txt);
              var m = d && d.choices && d.choices[0] && d.choices[0].message;
              if (m && m.content) hooks.onDelta(m.content);
            } catch (_) {}
          });
        }
        var reader = res.body.getReader();
        var dec = new TextDecoder('utf-8');
        var buf = '';
        function onLine(line) {
          line = line.trim();
          if (line.indexOf('data:') !== 0) return;
          var data = line.slice(5).trim();
          if (!data || data === '[DONE]') return;
          try {
            var obj = JSON.parse(data);
            var ch = obj && obj.choices && obj.choices[0];
            if (ch && ch.delta && typeof ch.delta.content === 'string' && ch.delta.content) {
              hooks.onDelta(ch.delta.content);
            }
          } catch (_) {}
        }
        function pump() {
          return reader.read().then(function (chunk) {
            if (chunk.done) {
              if (buf) onLine(buf);
              return;
            }
            buf += dec.decode(chunk.value, { stream: true });
            var lines = buf.split('\n');
            buf = lines.pop() || '';
            for (var i = 0; i < lines.length; i++) onLine(lines[i]);
            return pump();
          });
        }
        return pump();
      });
    }

    /* ── شروع ── */
    engine.start = function () {
      if (engine.active) return Promise.resolve();
      if (!root.isSecureContext) { emit('error', { code: 'https_required' }); return Promise.reject(new Error('https_required')); }
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        emit('error', { code: 'microphone_unsupported' }); return Promise.reject(new Error('microphone_unsupported'));
      }
      engine.active = true;
      emit('state', { state: 'starting' });
      return navigator.mediaDevices
        .getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .then(function (stream) {
          engine._stream = stream;
          var AC = root.AudioContext || root.webkitAudioContext;
          if (!AC) throw new Error('audio_context_unavailable');
          engine._audioCtx = new AC();
          if (engine._audioCtx.state === 'suspended' && engine._audioCtx.resume) {
            engine._audioCtx.resume();
          }
          engine._source = engine._audioCtx.createMediaStreamSource(stream);
          engine._analyser = engine._audioCtx.createAnalyser();
          engine._analyser.fftSize = 1024;
          engine._source.connect(engine._analyser);
          engine._recToken += 1;
          engine._noiseFloor = CONFIG.vadFloor;
          engine._history = [];
          engine._answerBuffer = '';
          engine._spokenEnd = 0;
          setState('listening');
          engine._vadTimer = root.setInterval(vadLoop, CONFIG.sampleMs);
          maybeOpenStreamingStt();
          emit('start');
        })
        .catch(function (err) {
          engine.active = false;
          emit('error', { code: err && err.name === 'NotAllowedError' ? 'microphone_denied' : (err && err.message) || 'microphone_error' });
          return Promise.reject(err);
        });
    };

    /* ── توقف ── */
    engine.stop = function () {
      if (!engine.active) return;
      engine.active = false;
      if (engine._vadTimer) { root.clearInterval(engine._vadTimer); engine._vadTimer = 0; }
      if (engine._llmAbort) { try { engine._llmAbort.abort(); } catch (_) {} engine._llmAbort = null; }
      stopRecording();
      stopPlayback();
      if (engine._ws) { try { engine._ws.close(); } catch (_) {} engine._ws = null; engine._wsReady = false; }
      if (engine._stream) {
        engine._stream.getTracks().forEach(function (t) { try { t.stop(); } catch (_) {} });
        engine._stream = null;
      }
      if (engine._source) { try { engine._source.disconnect(); } catch (_) {} engine._source = null; }
      if (engine._audioCtx && engine._audioCtx.close) { try { engine._audioCtx.close(); } catch (_) {} engine._audioCtx = null; }
      engine._analyser = null;
      engine._ttsQueue = [];
      engine._ttsPlaying = false;
      setState('idle');
      emit('stop');
    };

    function setState(s) {
      engine.state = s;
      emit('state', { state: s });
    }

    /* ── حلقهٔ VAD ── */
    function vadLoop() {
      if (!engine.active || !engine._analyser) return;
      var values = new Uint8Array(engine._analyser.fftSize);
      engine._analyser.getByteTimeDomainData(values);
      var sum = 0;
      for (var i = 0; i < values.length; i++) {
        var v = (values[i] - 128) / 128;
        sum += v * v;
      }
      var rms = Math.sqrt(sum / values.length);
      var now = engine.deps.now();
      var threshold = Math.min(CONFIG.vadCeiling, Math.max(CONFIG.vadFloor, engine._noiseFloor * 2.8 + 0.003));

      if (engine.state === 'listening') {
        if (rms >= threshold) {
          engine._noiseFloor = engine._noiseFloor * 0.94 + rms * 0.06;
          beginRecording();
        } else {
          engine._noiseFloor = engine._noiseFloor * 0.94 + rms * 0.06;
        }
      } else if (engine.state === 'recording') {
        if (rms < threshold) {
          if (now - engine._recStartedAt >= CONFIG.minSegmentMs) {
            // سکوتِ کوتاه — منتظر ماندن تا silenceMs تثبیت شود
            if (!engine._silenceAt) engine._silenceAt = now;
            else if (now - engine._silenceAt >= CONFIG.silenceMs) finishRecording();
          }
        } else {
          engine._silenceAt = 0;
          if (now - engine._recStartedAt >= CONFIG.maxSegmentMs) finishRecording();
        }
      } else if (engine.state === 'speaking' || engine.state === 'thinking') {
        // قطع مکالمه: اگر کاربر در حین جواب صحبت کند
        if (rms >= threshold * 1.15 && now - (engine._lastPlayEnd || 0) > 250) {
          bargeIn();
        }
      }
    }

    /* ── ضبط ورودی کاربر ── */
    function beginRecording() {
      if (engine._recorder || !engine._stream) return;
      var token = engine._recToken;
      var mime = preferredMime();
      var MR = root.MediaRecorder;
      if (typeof MR === 'undefined') { emit('error', { code: 'media_recorder_unavailable' }); return; }
      var rec;
      try { rec = mime ? new MR(engine._stream, { mimeType: mime }) : new MR(engine._stream); }
      catch (_) { emit('error', { code: 'media_recorder_unavailable' }); return; }
      var chunks = [];
      engine._recChunks = chunks;
      engine._recorder = rec;
      engine._recStartedAt = engine.deps.now();
      engine._silenceAt = 0;
      rec.addEventListener('dataavailable', function (e) { if (e.data && e.data.size) chunks.push(e.data); });
      rec.addEventListener('error', function () { if (engine._recorder === rec) engine._recorder = null; });
      rec.addEventListener('stop', function () {
        if (engine._recorder === rec) engine._recorder = null;
        if (!engine.active || token !== engine._recToken) return;
        var blob = new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' });
        chunks.length = 0;
        if (blob.size < 256) return;
        onUtterance(blob, token);
      });
      try { rec.start(); setState('recording'); emit('user-start'); }
      catch (_) { engine._recorder = null; emit('error', { code: 'media_recording_failed' }); }
    }

    function stopRecording() {
      var r = engine._recorder;
      engine._recorder = null;
      if (r && r.state === 'recording') { try { r.stop(); } catch (_) {} }
    }

    function finishRecording() {
      stopRecording();
    }

    /* ── پس از پایان یک جمله: تشخیص (STT) ── */
    function onUtterance(blob, token) {
      if (!engine.active || token !== engine._recToken) return;
      if (engine.state !== 'recording') return;
      setState('thinking');
      emit('user-end');
      engine.deps.stt(blob).then(function (text) {
        if (!engine.active || token !== engine._recToken) return;
        if (hasStopPhrase(text)) { emit('status', { message: 'توقف گفت‌وگو.' }); engine.stop(); return; }
        emit('transcript', { text: text });
        runTurn(text);
      }).catch(function (err) {
        if (!engine.active) return;
        setState('listening');
        emit('status', { message: 'تشخیص گفتار ناموفق بود؛ دوباره بگو.', error: err && err.message });
      });
    }

    /* ── اجرای یک نوبت گفت‌وگو: ارسال به LLM + پخش جریانی ── */
    function runTurn(userText) {
      engine._history.push({ role: 'user', content: userText });
      trimHistory();
      var messages = [{ role: 'system', content: systemPrompt() }].concat(engine._history.slice());
      engine._answerBuffer = '';
      engine._spokenEnd = 0;
      engine._interrupted = false;
      setState('speaking');

      var hooks = {
        signal: null,
        _setAbort: function (c) { engine._llmAbort = c; },
        onDelta: function (piece) {
          if (engine._interrupted) return;
          engine._answerBuffer += piece;
          emit('delta', { text: engine._answerBuffer });
          pumpSentences();
        },
      };

      engine.deps.chat(messages, hooks)
        .then(function () {
          if (engine._interrupted || !engine.active) return;
          // تخلیهٔ باقی‌مانده (آخرین جملهٔ ناتمام)
          var rest = engine._answerBuffer.slice(engine._spokenEnd).trim();
          if (rest.length) enqueueTts(rest);
          pushAssistant();
          // وقتی صف پخش خالی شد → بازگشت به گوش‌دادن
          waitForPlaybackThenListen();
        })
        .catch(function (err) {
          if (engine._interrupted) return;
          if (!engine.active) return;
          setState('listening');
          emit('status', { message: 'پاسخ دریافت نشد؛ دوباره بگو.', error: err && err.message });
        });
    }

    function pushAssistant() {
      var t = engine._answerBuffer.trim();
      if (t) engine._history.push({ role: 'assistant', content: t });
      trimHistory();
    }

    function trimHistory() {
      var max = CONFIG.maxHistory;
      while (engine._history.length > max) engine._history.shift();
    }

    /* تقسیم جریانی و سنتز جمله‌به‌جمله */
    function pumpSentences() {
      var r = collectSentences(engine._answerBuffer, engine._spokenEnd);
      engine._spokenEnd = r.spokenEnd;
      for (var i = 0; i < r.sentences.length; i++) enqueueTts(r.sentences[i]);
    }

    function enqueueTts(text) {
      engine._ttsQueue.push(text);
      playNext();
    }

    function playNext() {
      if (engine._ttsPlaying) return;
      var text = engine._ttsQueue.shift();
      if (!text) {
        engine._lastQueueEmptyAt = engine.deps.now();
        return;
      }
      engine._ttsPlaying = true;
      emit('speak', { text: text });
      engine.deps.tts(text)
        .then(function (buf) { return decodeAndPlay(buf); })
        .then(function () {
          engine._ttsPlaying = false;
          engine._lastPlayEnd = engine.deps.now();
          playNext();
        })
        .catch(function () {
          engine._ttsPlaying = false;
          playNext();
        });
    }

    function decodeAndPlay(buf) {
      return new Promise(function (resolve, reject) {
        if (!engine._audioCtx) return reject(new Error('no_audio_ctx'));
        try {
          engine._audioCtx.decodeAudioData(buf.slice(0), function (audioBuf) {
            try {
              var src = engine._audioCtx.createBufferSource();
              src.buffer = audioBuf;
              src.connect(engine._audioCtx.destination);
              engine._currentSource = src;
              src.onended = function () { if (engine._currentSource === src) engine._currentSource = null; resolve(); };
              src.start(0);
            } catch (e) { reject(e); }
          }, function (e) { reject(e || new Error('decode_failed')); });
        } catch (e) { reject(e); }
      });
    }

    function stopPlayback() {
      if (engine._currentSource) {
        try { engine._currentSource.stop(0); } catch (_) {}
        engine._currentSource = null;
      }
      engine._ttsPlaying = false;
      engine._ttsQueue = [];
    }

    function waitForPlaybackThenListen() {
      if (!engine.active) return;
      if (engine._ttsQueue.length === 0 && !engine._ttsPlaying) {
        setState('listening');
        return;
      }
      root.setTimeout(waitForPlaybackThenListen, 120);
    }

    /* ── قطع مکالمه (barge-in) ── */
    function bargeIn() {
      if (engine._interrupted) return;
      engine._interrupted = true;
      emit('barge-in');
      if (engine._llmAbort) { try { engine._llmAbort.abort(); } catch (_) {} engine._llmAbort = null; }
      stopRecording();
      stopPlayback();
      engine._answerBuffer = '';
      engine._spokenEnd = 0;
      // بلافاصله به حالت ضبط برو (کاربر همین‌حالا دارد صحبت می‌کند)
      engine._recToken += 1; // لغو هر ضبطِ در انتظار
      engine._recToken += 1;
      if (engine._stream) beginRecording();
      if (engine.state !== 'recording') setState('listening');
    }

    /* ── جریان جزئی STT (آزمایشی، پشت پرچم؛ در صورت خطا بی‌اثر) ── */
    function maybeOpenStreamingStt() {
      if (!CONFIG.streamingStt) return;
      try {
        if (typeof root.WebSocket !== 'function') return;
        var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        var url = proto + '//' + location.host + CONFIG.streamWsPath;
        var ws = new root.WebSocket(url);
        engine._ws = ws;
        ws.onopen = function () { /* منتظر پیام آمادگی از سرور */ };
        ws.onmessage = function (ev) {
          try {
            var msg = JSON.parse(ev.data);
            if (msg.type === 'ready') { engine._wsReady = true; engine._wsMode = true; return; }
            if (msg.type === 'partial' && typeof msg.text === 'string') {
              engine._partialText = msg.text;
              emit('partial', { text: msg.text });
            } else if (msg.type === 'final' && typeof msg.text === 'string') {
              // پیش‌نمایش زنده پایان یافت؛ متن نهایی همچنان از مسیر دسته‌ایِ اثبات‌شده می‌آید
              engine._partialText = '';
              emit('partial', { text: '' });
            }
          } catch (_) {}
        };
        ws.onerror = function () { engine._wsReady = false; };
        ws.onclose = function () { engine._wsReady = false; };
      } catch (_) { engine._ws = null; }
    }

    /* سطح تست (بی‌اثر در تولید؛ فقط برای scripts/test_voice_converse.mjs) */
    engine._test = {
      onUtterance: onUtterance,
      runTurn: runTurn,
      bargeIn: bargeIn,
      pumpSentences: pumpSentences,
      collectSentences: collectSentences,
      setState: setState,
      state: function () { return engine.state; },
      queue: function () { return engine._ttsQueue.slice(); },
      history: function () { return engine._history.slice(); },
      answerBuffer: function () { return engine._answerBuffer; },
      lastPlayEnd: function () { return engine._lastPlayEnd; },
    };

    return engine;
  }

  /* ── تزریق دکمهٔ «گفت‌وگوی صوتی» در پنل صوتی + نوار وضعیت ── */
  function installUI() {
    if (typeof document === 'undefined' || !document.body) return;
    var engine = createVoiceConverse();
    root.AOPVoiceConverse = Object.assign(engine, { create: createVoiceConverse });

    var style = document.createElement('style');
    style.textContent =
      '.aop-vc-btn{min-height:36px;padding:6px 14px;font-size:12.5px;line-height:1.5;border-radius:999px;' +
      'border:1px solid var(--cyan,#22d3ee);background:var(--panel,#0b1220);color:var(--cyan,#22d3ee);cursor:pointer}' +
      '.aop-vc-btn[data-on="1"]{background:var(--cyan,#22d3ee);color:#04121a;font-weight:600}' +
      '.aop-vc-status{position:fixed;z-index:60;left:0;right:0;width:min(100% - 20px,560px);margin:0 auto;' +
      'bottom:calc(96px + env(safe-area-inset-bottom));padding:10px 14px;border:1px solid var(--cyan,#22d3ee);' +
      'border-radius:12px;background:rgba(8,16,26,.96);direction:rtl;max-height:42vh;overflow:auto;' +
      'box-shadow:0 8px 30px rgba(0,0,0,.4)}' +
      '.aop-vc-status[hidden]{display:none}' +
      '.aop-vc-head{font-size:10.5px;letter-spacing:.06em;color:var(--cyan,#22d3ee);margin-bottom:6px}' +
      '.aop-vc-you{font-size:14px;color:#cfe8ff;margin:2px 0 6px;white-space:pre-wrap;overflow-wrap:anywhere}' +
      '.aop-vc-you b{color:#9fe9ff;font-weight:600}' +
      '.aop-vc-arm{font-size:14.5px;line-height:2;color:#e6f1ff;white-space:pre-wrap;overflow-wrap:anywhere}' +
      '.aop-vc-arm b{color:#ffd98a;font-weight:600}' +
      '.aop-vc-live{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--cyan,#22d3ee);' +
      'margin-left:6px;vertical-align:middle;animation:aopVcPulse 1s infinite}' +
      '@keyframes aopVcPulse{0%{opacity:.3}50%{opacity:1}100%{opacity:.3}}';
    document.head.appendChild(style);

    var statusEl = document.createElement('div');
    statusEl.className = 'aop-vc-status';
    statusEl.setAttribute('dir', 'rtl');
    statusEl.hidden = true;
    var head = document.createElement('div');
    head.className = 'aop-vc-head';
    head.innerHTML = 'گفت‌وگوی صوتی · LaLaMoz <span class="aop-vc-live" id="aopVcLive" hidden></span>';
    var youEl = document.createElement('div');
    youEl.className = 'aop-vc-you';
    var armEl = document.createElement('div');
    armEl.className = 'aop-vc-arm';
    statusEl.appendChild(head);
    statusEl.appendChild(youEl);
    statusEl.appendChild(armEl);

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'aop-vc-btn';
    btn.textContent = 'گفت‌وگوی صوتی';
    btn.setAttribute('aria-label', 'شروع گفت‌وگوی صوتی پیوسته با آرمان');

    function paintButton() {
      btn.setAttribute('data-on', engine.active ? '1' : '0');
      btn.textContent = engine.active ? 'توقف گفت‌وگو' : 'گفت‌وگوی صوتی';
    }

    btn.addEventListener('click', function () {
      if (engine.active) { engine.stop(); return; }
      // توقف فرمان صوتیِ هم‌زمان تا دو میکروفون تداخل نکنند
      try { root.dispatchEvent(new CustomEvent('aop:voice-stop')); } catch (_) {}
      engine.start().catch(function () {});
    });

    engine.on('start', function () { statusEl.hidden = false; paintButton(); youEl.textContent = ''; armEl.textContent = ''; });
    engine.on('stop', function () { statusEl.hidden = true; paintButton(); });
    engine.on('transcript', function (d) {
      youEl.innerHTML = '<b>تو:</b> ' + escapeHtml(d.text);
      armEl.textContent = '';
    });
    engine.on('partial', function (d) {
      if (d && d.text) {
        youEl.innerHTML = '<b>تو:</b> <span style="opacity:.6">' + escapeHtml(d.text) + '…</span>';
      }
    });
    engine.on('delta', function (d) { armEl.textContent = d.text; document.getElementById('aopVcLive').hidden = false; });
    engine.on('speak', function () { document.getElementById('aopVcLive').hidden = true; });
    engine.on('state', function (d) {
      head.lastChild && (head.lastChild.hidden = d.state !== 'speaking');
    });
    engine.on('status', function (d) { if (d && d.message) armEl.textContent = d.message; });
    engine.on('error', function (d) {
      if (d && d.code === 'microphone_denied') {
        armEl.textContent = 'دسترسی میکروفون رد شد؛ از تنظیمات مرورگر اجازه بده.';
      }
    });

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    /* تزریق دکمه در نوار دکمه‌های پنل صوتی (مثل ai-fast-chat) */
    function ensure() {
      var actions = document.querySelector('.vc-actions');
      if (!actions) return;
      if (btn.parentNode !== actions) actions.appendChild(btn);
    }
    try {
      var obs = new MutationObserver(function () {
        var a = document.querySelector('.vc-actions');
        if (a && (btn.parentNode !== a)) ensure();
      });
      obs.observe(document.body, { childList: true, subtree: true });
    } catch (_) {}
    ensure();
    paintButton();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installUI);
    else installUI();
  }

  // در محیط تست (بدون DOM) فقط سازنده را صادر می‌کنیم
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createVoiceConverse: createVoiceConverse, collectSentences: collectSentences, isBoundary: isBoundary, hasStopPhrase: hasStopPhrase };
  }
  root.AOPVoiceConverse = root.AOPVoiceConverse || { create: createVoiceConverse };
})(typeof window !== 'undefined' ? window : globalThis);
