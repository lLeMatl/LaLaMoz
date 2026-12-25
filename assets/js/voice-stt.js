/*
 * Local-first Persian speech capture.
 * Audio is buffered in-browser and, when the authenticated same-origin stream is
 * ready, sent incrementally over WSS to LaLaMoz's self-hosted Whisper service.
 * Completed segments fall back to the same-origin HTTPS transcription endpoint.
 * No Web Speech API, browser-vendor STT, external endpoint, persistence or logging.
 */
const ENDPOINT = '/api/v1/ai/transcribe/';
const CSRF_ENDPOINT = '/api/v1/auth/csrf/';
const MAX_AUDIO_BYTES = 1_500_000;
const MIN_SEGMENT_MS = 260;
const MAX_SEGMENT_MS = 12_000;
const SILENCE_MS = 520;
const VAD_FLOOR = 0.006;
const VAD_CEILING = 0.035;
const SAMPLE_MS = 40;
const MAX_QUEUED_SEGMENTS = 3;

function secureOrigin() {
  if (typeof window === 'undefined' || !window.location) return false;
  if (window.isSecureContext) return true;
  return ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
}

function cookieToken() {
  try {
    const match = String(document.cookie || '').match(/(?:^|;\s*)csrftoken=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  } catch (_) {
    return '';
  }
}

function preferredMime() {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
  for (const type of ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    try { if (MediaRecorder.isTypeSupported(type)) return type; } catch (_) {}
  }
  return '';
}

function fileExtension(mime) {
  if (/ogg/i.test(mime)) return 'ogg';
  if (/mp4/i.test(mime)) return 'mp4';
  if (/wav/i.test(mime)) return 'wav';
  return 'webm';
}

function sanitizeTranscript(text) {
  return String(text || '').replace(/\ufffd/g, '').replace(/\s+/g, ' ').trim().slice(0, 2000);
}

export function createLocalVoiceRecognizer({
  onTranscript = () => {},
  onStatus = () => {},
  onError = () => {},
  onActivity = () => {},
} = {}) {
  let stream = null;
  let audioContext = null;
  let analyser = null;
  let source = null;
  let sampleTimer = 0;
  let recorder = null;
  let recorderStartedAt = 0;
  let lastVoiceAt = 0;
  let noiseFloor = 0.0025;
  let busy = false;
  let segmentQueue = [];
  let processingQueue = false;
  let activeRequest = null;
  let started = false;
  let stopped = false;
  let generation = 0;
  let mimeType = '';
  let streamingSocket = null;
  let streamingReady = false;
  let streamingCommit = null;
  let streamingSeq = 0;

  function current(token) {
    return started && !stopped && token === generation;
  }

  function resetStreamingSegment(socket) {
    if (!socket || socket !== streamingSocket || !streamingReady || socket.readyState !== WebSocket.OPEN) return;
    try { socket.send(JSON.stringify({ action: 'reset' })); } catch (_) {}
  }

  function openStreamingSocket(token, csrf) {
    if (!current(token) || !csrf || typeof WebSocket === 'undefined' || !secureOrigin()) return;
    const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let socket;
    try { socket = new WebSocket(scheme + '//' + window.location.host + '/api/v1/ai/transcribe/ws'); }
    catch (_) { return; }
    streamingSocket = socket;
    socket.addEventListener('message', event => {
      if (!current(token) || socket !== streamingSocket) return;
      let message;
      try { message = JSON.parse(event.data); } catch (_) { return; }
      if (message.type === 'ready') streamingReady = true;
      if (message.type === 'partial' && sanitizeTranscript(message.text)) {
        onStatus('هوش مصنوعی در حال پردازش گفتار است…');
      }
      if (message.type === 'final' && streamingCommit) {
        if (streamingCommit.id && message.id != null && message.id !== streamingCommit.id) return;
        const commit = streamingCommit;
        streamingCommit = null;
        clearTimeout(commit.timer);
        commit.resolve(message.complete === true ? sanitizeTranscript(message.text) : '');
      }
    });
    const close = () => {
      if (socket !== streamingSocket) return;
      streamingReady = false;
      streamingSocket = null;
      if (streamingCommit) {
        const commit = streamingCommit;
        streamingCommit = null;
        clearTimeout(commit.timer);
        commit.resolve('');
      }
    };
    socket.addEventListener('close', close);
    socket.addEventListener('error', close);
    const authorize = () => {
      if (!current(token) || socket !== streamingSocket || socket.readyState !== WebSocket.OPEN) return;
      try { socket.send(JSON.stringify({ action: 'auth', csrf })); }
      catch (_) { try { socket.close(); } catch (__) {} }
    };
    if (socket.readyState === WebSocket.OPEN) authorize();
    else socket.addEventListener('open', authorize, { once: true });
  }

  function connectStreaming(token) {
    if (typeof WebSocket === 'undefined' || !secureOrigin()) return;
    // Ensure the csrftoken cookie exists before opening the WebSocket upgrade
    // handshake so the server receives the cookie alongside the auth message.
    const existingCsrf = cookieToken();
    if (existingCsrf) {
      openStreamingSocket(token, existingCsrf);
      return;
    }
    void getCsrf(false).then(() => {
      if (!current(token)) return;
      const csrf = cookieToken();
      if (csrf) openStreamingSocket(token, csrf);
    }).catch(() => {});
  }

  function commitStreamingSegment(targetSocket) {
    const socket = targetSocket || streamingSocket;
    if (!streamingReady || !socket || socket !== streamingSocket || socket.readyState !== WebSocket.OPEN || streamingCommit) {
      return Promise.resolve('');
    }
    const id = ++streamingSeq;
    return new Promise(resolve => {
      const timer = window.setTimeout(() => {
        if (streamingCommit && streamingCommit.resolve === resolve) streamingCommit = null;
        resolve('');
      }, 12_000);
      streamingCommit = { id, resolve, timer };
      try { socket.send(JSON.stringify({ action: 'commit', id })); }
      catch (_) {
        clearTimeout(timer);
        streamingCommit = null;
        resolve('');
      }
    });
  }

  async function getCsrf(forceRefresh = false, signal = undefined) {
    if (!forceRefresh) {
      const currentCookie = cookieToken();
      if (currentCookie) return currentCookie;
    }
    const response = await fetch(CSRF_ENDPOINT, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!response.ok) throw new Error('csrf_unavailable');
    const data = await response.json();
    const token = data && data.csrf ? String(data.csrf) : cookieToken();
    if (!token) throw new Error('csrf_unavailable');
    try {
      if (window.AOPApi && typeof window.AOPApi.setCsrf === 'function') window.AOPApi.setCsrf(token);
    } catch (_) {}
    return token;
  }

  async function upload(blob, token) {
    if (!secureOrigin()) throw new Error('https_required');
    if (!blob || blob.size < 128) return '';
    if (blob.size > MAX_AUDIO_BYTES) throw new Error('audio_too_large');

    const controller = new AbortController();
    activeRequest = controller;
    try {
      const csrf = await getCsrf(false, controller.signal);
      const form = new FormData();
      form.append('audio', blob, 'voice.' + fileExtension(blob.type || mimeType));

      const send = (tokenValue) => fetch(ENDPOINT, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'X-CSRFToken': tokenValue, Accept: 'application/json' },
        body: form,
        signal: controller.signal,
      });
      let response = await send(csrf);
      if (response.status === 403 && current(token)) {
        response = await send(await getCsrf(true, controller.signal));
      }
      if (!response.ok) {
        if (response.status === 422) throw new Error('empty_transcript');
        if (response.status === 429) throw new Error('speech_capacity');
        if (response.status === 413) throw new Error('audio_too_large');
        if (response.status === 503) throw new Error('local_stt_unavailable');
        if (response.status === 403) throw new Error('csrf_forbidden');
        throw new Error('local_stt_failed');
      }
      const data = await response.json();
      if (!data || typeof data.text !== 'string') throw new Error('bad_transcript');
      return sanitizeTranscript(data.text);
    } finally {
      if (activeRequest === controller) activeRequest = null;
    }
  }

  async function drainSegments() {
    if (processingQueue) return;
    const drainToken = generation;
    processingQueue = true;
    let lastOutcome = 'empty';
    while (segmentQueue.length) {
      const item = segmentQueue.shift();
      if (!current(item.token)) continue;
      busy = true;
      onStatus('هوش مصنوعی در حال پردازش گفتار است…');
      try {
        const streamed = item.streamed ? await commitStreamingSegment(item.socket) : '';
        if (!current(item.token)) continue;
        const transcript = sanitizeTranscript(streamed || await upload(item.blob, item.token));
        if (transcript && current(item.token)) {
          lastOutcome = 'transcript';
          onTranscript(transcript);
        } else {
          lastOutcome = 'empty';
        }
      } catch (error) {
        lastOutcome = 'error';
        if (current(item.token)) onError(error && error.message ? error.message : 'local_stt_failed');
      }
    }
    if (drainToken === generation) {
      processingQueue = false;
      busy = false;
      if (current(drainToken) && lastOutcome === 'empty') onStatus('در حال شنیدن فرمان فارسی…');
    }
  }

  function enqueueSegment(blob, token, streamed = false) {
    if (!current(token)) return;
    if (segmentQueue.length >= MAX_QUEUED_SEGMENTS) {
      if (streamed) resetStreamingSegment(streamingSocket);
      onError('speech_queue_full');
      return;
    }
    segmentQueue.push({ blob, token, streamed, socket: streamed ? streamingSocket : null });
    void drainSegments();
  }

  function beginSegment() {
    if (!stream || recorder || stopped || typeof MediaRecorder === 'undefined') return;
    let instance;
    try {
      instance = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (_) {
      onError('media_recorder_unavailable');
      return;
    }
    const chunks = [];
    const token = generation;
    const streamThisSegment = streamingReady && !processingQueue && !segmentQueue.length && !streamingCommit;
    const segmentSocket = streamThisSegment ? streamingSocket : null;
    recorder = instance;
    recorderStartedAt = Date.now();
    lastVoiceAt = recorderStartedAt;
    instance.addEventListener('dataavailable', event => {
      if (!event.data || !event.data.size) return;
      chunks.push(event.data);
      if (streamThisSegment && streamingReady && segmentSocket && segmentSocket === streamingSocket && segmentSocket.readyState === WebSocket.OPEN) {
        try { segmentSocket.send(event.data); } catch (_) {}
      }
    });
    instance.addEventListener('error', () => {
      if (recorder === instance) recorder = null;
      if (streamThisSegment) resetStreamingSegment(segmentSocket);
      if (current(token)) onError('media_recording_failed');
    });
    instance.addEventListener('stop', () => {
      if (recorder === instance) recorder = null;
      if (!current(token)) return;
      const blob = new Blob(chunks, { type: instance.mimeType || mimeType || 'audio/webm' });
      chunks.length = 0;
      if (Date.now() - recorderStartedAt < MIN_SEGMENT_MS || blob.size < 128) {
        if (streamThisSegment) resetStreamingSegment(segmentSocket);
        return;
      }
      enqueueSegment(blob, token, streamThisSegment);
    });
    try {
      instance.start(250);
    } catch (_) {
      recorder = null;
      onError('media_recording_failed');
    }
  }

  function finishSegment() {
    const instance = recorder;
    if (!instance || instance.state !== 'recording') return;
    try { instance.stop(); } catch (_) { recorder = null; }
  }

  function sample() {
    if (stopped || !analyser) return;
    const values = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(values);
    let sum = 0;
    for (let i = 0; i < values.length; i += 1) {
      const value = (values[i] - 128) / 128;
      sum += value * value;
    }
    const rms = Math.sqrt(sum / values.length);
    const now = Date.now();
    // Adapt the gate to a quiet room or a noisy fan instead of using one brittle
    // microphone-specific threshold. Start recording on the first voiced frame;
    // waiting for a long confirmation window used to clip the first syllable.
    const threshold = Math.min(VAD_CEILING, Math.max(VAD_FLOOR, noiseFloor * 2.8 + 0.003));
    const releaseThreshold = Math.max(threshold * 0.72, Math.min(threshold, noiseFloor * 1.35 + 0.001));

    if (rms >= threshold) {
      onActivity();
      lastVoiceAt = now;
      if (!recorder) beginSegment();
    } else {
      if (!recorder) noiseFloor = noiseFloor * 0.94 + rms * 0.06;
      const quietLongEnough = rms < releaseThreshold
        ? now - lastVoiceAt >= SILENCE_MS
        : now - lastVoiceAt >= SILENCE_MS * 2;
      if (recorder && quietLongEnough && now - recorderStartedAt >= MIN_SEGMENT_MS) {
        finishSegment();
      }
    }
    if (recorder && now - recorderStartedAt >= MAX_SEGMENT_MS) finishSegment();
  }

  async function start() {
    if (started && !stopped) return;
    if (!secureOrigin()) throw new Error('https_required');
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('microphone_unsupported');
    }
    if (typeof MediaRecorder === 'undefined') throw new Error('media_recorder_unavailable');
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('audio_context_unavailable');

    stopped = false;
    started = true;
    busy = false;
    processingQueue = false;
    segmentQueue = [];
    noiseFloor = 0.0025;
    generation += 1;
    const token = generation;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!current(token)) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      audioContext = new AudioContextClass();
      if (audioContext.state === 'suspended' && audioContext.resume) await audioContext.resume();
      source = audioContext.createMediaStreamSource(stream);
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      mimeType = preferredMime();
      connectStreaming(token);
      sampleTimer = window.setInterval(sample, SAMPLE_MS);
      onStatus('در حال شنیدن فرمان فارسی با تشخیص محلی…');
    } catch (error) {
      stop();
      if (error && error.name === 'NotAllowedError') throw new Error('microphone_denied');
      if (error && error.name === 'NotFoundError') throw new Error('microphone_not_found');
      throw error;
    }
  }

  function stop() {
    generation += 1;
    stopped = true;
    started = false;
    busy = false;
    processingQueue = false;
    segmentQueue = [];
    if (activeRequest) { try { activeRequest.abort(); } catch (_) {} }
    activeRequest = null;
    if (streamingCommit) {
      clearTimeout(streamingCommit.timer);
      streamingCommit.resolve('');
      streamingCommit = null;
    }
    if (streamingSocket) { try { streamingSocket.close(); } catch (_) {} }
    streamingSocket = null;
    streamingReady = false;
    clearInterval(sampleTimer);
    sampleTimer = 0;
    const activeRecorder = recorder;
    recorder = null;
    if (activeRecorder && activeRecorder.state === 'recording') {
      try { activeRecorder.stop(); } catch (_) {}
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        try { track.stop(); } catch (_) {}
      }
    }
    stream = null;
    try { source && source.disconnect(); } catch (_) {}
    source = null;
    analyser = null;
    if (audioContext && audioContext.close) {
      try { void audioContext.close(); } catch (_) {}
    }
    audioContext = null;
    lastVoiceAt = 0;
  }

  return Object.freeze({ start, stop });
}
