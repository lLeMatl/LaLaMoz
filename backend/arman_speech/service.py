#!/usr/bin/env python3
"""سرویس گفتار آرمان — پروسهٔ مستقل محلی (STT + TTS).

چرا جدا از Django/Gunicorn (مأموریت بخش ۱۱):
- بارگذاری Whisper/Piper فقط یک‌بار، در حافظهٔ همین پروسه؛
- حداکثر یک پردازش سنگین STT هم‌زمان (semaphore) با صف و سقف اشغال؛
- Workerهای وب هرگز درگیر رمزگشایی صوت نمی‌شوند؛
- خرابی/کمبود حافظهٔ این پروسه فقط سرویس صوت را می‌خواباند، نه سایت را.

اجرا:
  .venv/bin/python service.py            # روی 127.0.0.1:8765
  ARMAN_SPEECH_PORT=8765 ARMAN_STT_MODEL_DIR=... ARMAN_TTS_VOICE=... python service.py

منابع (فقط localhost؛ بدون کلید و بدون اینترنت در زمان اجرا):
  GET  /info   → وضعیت موتورها
  POST /stt    → بایت صوت (wav/webm/ogg/mp4) → {"text": "..."}
  POST /tts    → {"text": "..."} → بایت WAV
"""
from __future__ import annotations

import argparse
import asyncio
import hmac
import io
import json
import logging
import os
import sys
import threading
from http.cookies import SimpleCookie
from urllib.parse import urlsplit
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("arman.speech")

HOST = os.environ.get("ARMAN_SPEECH_HOST", "127.0.0.1")
PORT = int(os.environ.get("ARMAN_SPEECH_PORT", "8765"))
MAX_AUDIO_BYTES = int(os.environ.get("ARMAN_MAX_AUDIO_BYTES", "2000000")) + 64_000
MAX_QUEUE = int(os.environ.get("ARMAN_SPEECH_MAX_QUEUE", "4"))

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_STT_DIR = os.path.join(BASE_DIR, ".cache", "models", "faster-whisper-small")
DEFAULT_GGML = os.path.join(BASE_DIR, ".cache", "models", "ggml-base.bin")

STT_MODEL_DIR = os.environ.get("ARMAN_STT_MODEL_DIR", DEFAULT_STT_DIR)
# Keep the previous multilingual Whisper small model as a safety net if the
# Persian fine-tune is missing or cannot fit within the speech service limit.
STT_FALLBACK_MODEL_DIR = os.environ.get(
    "ARMAN_STT_FALLBACK_MODEL_DIR",
    os.path.join(os.path.dirname(STT_MODEL_DIR), "faster-whisper-small"),
)
STT_GGML = os.environ.get("ARMAN_STT_GGML", DEFAULT_GGML)
TTS_VOICE = os.environ.get("ARMAN_TTS_VOICE", "")  # مسیر onnx صدای فارسی piper

_engine_lock = threading.Lock()
_stt = {"engine": None, "model": None, "model_name": None, "error": None, "fallback_reason": None}
_tts = {"engine": None, "voice": None, "error": None}
_tts_cache: dict[str, bytes] = {}
_tts_cache_lock = threading.Lock()
TTS_CACHE_MAX = 32

_stt_loading = threading.Event()
_stt_sem = threading.Semaphore(1)     # حداکثر ۱ STT هم‌زمان
_tts_sem = threading.Semaphore(1)
_stt_waiting = threading.Semaphore(MAX_QUEUE + 1)  # سقف صف


# ── STT ──────────────────────────────────────────────────────────────

def _load_stt():
    with _engine_lock:
        if _stt["model"] is not None or _stt["error"]:
            return _stt
        # ۱) Preferred Persian Whisper-Base Q8 model: compact GGML, no torch stack.
        # whisper.cpp is tried first so the server uses the Persian specialist on
        # the 4 GB / 2 vCPU VPS; faster-whisper-small remains the safe fallback.
        if os.path.isfile(STT_GGML):
            try:
                from pywhispercpp.model import Model as CppModel

                logger.info("loading Persian whisper.cpp from %s", STT_GGML)
                t0 = time.time()
                threads = max(1, min(os.cpu_count() or 1, 2))
                model = CppModel(
                    STT_GGML,
                    n_threads=threads,
                    language="fa",
                    params_sampling_strategy=1,
                    beam_search={"beam_size": 5, "patience": -1.0},
                    initial_prompt=(
                        "رونویسی دقیق گفتار فارسی محاوره‌ای ایران. "
                        "نام‌ها: لالاموز، آرمان، سلامت، خوراک، ماموریت‌ها."
                    ),
                    print_progress=False,
                    print_realtime=False,
                )
                _stt.update(
                    engine="whisper.cpp",
                    model_name="whisper-base-persian-q8_0",
                    model=model,
                    error=None,
                    fallback_reason=None,
                )
                logger.info("Persian whisper.cpp ready in %.1fs (%d threads)", time.time() - t0, threads)
                return _stt
            except Exception as exc:  # noqa: BLE001 — fallback remains available
                _stt["fallback_reason"] = f"whisper.cpp: {type(exc).__name__}: {str(exc)[:240]}"
                _stt["error"] = _stt["fallback_reason"]
                logger.exception("Persian whisper.cpp load failed")
        # ۲) faster-whisper fallback candidates (local CTranslate2 models).
        candidates = list(dict.fromkeys((STT_MODEL_DIR, STT_FALLBACK_MODEL_DIR)))
        for model_dir in candidates:
            if not (os.path.isdir(model_dir) and os.path.exists(os.path.join(model_dir, "model.bin"))):
                continue
            try:
                from faster_whisper import WhisperModel

                logger.info("loading faster-whisper from %s", model_dir)
                t0 = time.time()
                _cpu_threads = max(2, min(os.cpu_count() or 2, 4))
                model = WhisperModel(
                    model_dir, device="cpu", compute_type="int8", cpu_threads=_cpu_threads
                )
                _stt.update(engine="faster-whisper", model_name=os.path.basename(model_dir))
                _stt["model"] = model
                _stt["error"] = None
                logger.info("faster-whisper ready in %.1fs", time.time() - t0)
                return _stt
            except Exception as exc:  # noqa: BLE001 — report honestly and try fallback
                _stt["error"] = f"faster-whisper: {type(exc).__name__}: {str(exc)[:300]}"
                logger.exception("faster-whisper load failed from %s", model_dir)
        if _stt["model"] is None and not _stt["error"]:
            _stt["error"] = "model_missing"
        return _stt


def _decode_audio_16k_mono(audio: bytes):
    """Decode browser audio to whisper.cpp's required float32 mono 16 kHz samples."""
    import av
    import numpy as np

    with av.open(io.BytesIO(audio)) as container:
        if not container.streams.audio:
            raise ValueError("audio_stream_missing")
        resampler = av.AudioResampler(format="fltp", layout="mono", rate=16000)
        frames = []
        for frame in container.decode(audio=0):
            frames.extend(resampler.resample(frame))
        frames.extend(resampler.resample(None))
    if not frames:
        raise ValueError("audio_empty")
    return np.concatenate([frame.to_ndarray().reshape(-1) for frame in frames]).astype(np.float32, copy=False)


def _clean_transcript(text: str) -> str:
    """Strip UTF-8 replacement chars emitted by split byte-level BPE tokens."""
    return " ".join(str(text or "").replace("\ufffd", "").split()).strip()


def stt_transcribe(audio: bytes, mime: str) -> str:
    stt = _load_stt()
    if stt["model"] is None:
        raise RuntimeError(stt.get("error") or "stt_unavailable")
    engine = stt["engine"]
    if engine == "faster-whisper":
        segments, _info = stt["model"].transcribe(
            io.BytesIO(audio),
            language="fa",
            # Keep the accuracy-tested Persian beam; avoid trading command accuracy for
            # an unmeasured decoder shortcut.
            beam_size=5,
            # Preserve short function words around commands and add modest edge padding to
            # handle clipped recorder boundaries without carrying silence into decoding.
            vad_parameters={
                "threshold": 0.35,
                "min_speech_duration_ms": 100,
                "min_silence_duration_ms": 250,
                "speech_pad_ms": 180,
            },
            # Keep confidence-based temperature fallback for hard or noisy utterances.
            temperature=(0.0, 0.2, 0.4),
            vad_filter=True,
            condition_on_previous_text=False,
            # Anchor decoding to this app's Persian command domain so common words/commands
            # are spelled the way the rest of the app expects them.
            initial_prompt=(
                "رونویسی دقیق گفتار فارسی محاوره‌ای ایران است؛ متن را بدون خلاصه‌سازی بنویس. "
                "نام‌های برنامه: لالاموز، سلامت، خوراک، ماموریت‌ها، مینی اکسل، جعبه جادویی، "
                "نقشه ذهنی، تنظیمات، آرمان. عبارت‌های رایج: برو به سلامت، ثبت خوراک، "
                "توقف شنیدن، شروع دیکته، پایان دیکته، تایید فرمان."
            ),
        )
        parts = [seg.text.strip() for seg in segments if seg.text and seg.text.strip()]
        return _clean_transcript(" ".join(parts))
    # whisper.cpp accepts float32 PCM; PyAV safely decodes WebM/Ogg/MP4 sent by browsers.
    result = stt["model"].transcribe(_decode_audio_16k_mono(audio))
    texts = []
    for seg in result:
        t = (getattr(seg, "text", "") or "").strip()
        if t:
            texts.append(t)
    return _clean_transcript(" ".join(texts))


# ── TTS ──────────────────────────────────────────────────────────────

def _find_piper_voice() -> str:
    if TTS_VOICE and os.path.exists(TTS_VOICE):
        return TTS_VOICE
    models_dir = os.path.join(BASE_DIR, ".cache", "models")
    if os.path.isdir(models_dir):
        for name in sorted(os.listdir(models_dir)):
            if name.endswith(".onnx") and ("fa_" in name or "persian" in name.lower()):
                return os.path.join(models_dir, name)
    return ""


def _load_piper():
    voice_path = _find_piper_voice()
    if not voice_path:
        return None
    from piper import PiperVoice

    cfg = voice_path + ".json" if os.path.exists(voice_path + ".json") else None
    return PiperVoice.load(voice_path, cfg)


# ثابت‌های speak_lib.h (همان ترتیب pyttsx3/nvda — نه حدس زده‌شده)
AUDIO_OUTPUT_PLAYBACK = 0
AUDIO_OUTPUT_RETRIEVAL = 1
AUDIO_OUTPUT_SYNCHRONOUS = 2
EE_OK = 0


def _espeak_synth_wav(text: str) -> bytes:
    """تولید WAV فارسی با espeak-ng (کتابخانهٔ باندل‌شدهٔ espeakng-loader) — جایگزین سبک CPU."""
    import ctypes
    from ctypes import CFUNCTYPE, POINTER, c_int, c_short, c_uint, c_void_p

    import espeakng_loader

    lib = ctypes.CDLL(str(espeakng_loader.get_library_path()))
    data_path = str(espeakng_loader.get_data_path())  # .../espeak-ng-data

    callback_buf = bytearray()

    class _Event(ctypes.Structure):
        _fields_ = [
            ("type", c_int),
            ("unique_identifier", c_uint),
            ("text_position", c_int),
            ("length", c_int),
            ("audio_position", c_int),
            ("sample", c_int),
            ("user_data", c_void_p),
            ("id_num", c_int),
            ("id_ptr", c_void_p),
        ]

    CALLBACK = CFUNCTYPE(c_int, POINTER(c_short), c_int, POINTER(_Event))

    def _cb(wav_ptr, numsamples, _events):
        if wav_ptr and numsamples > 0:
            callback_buf.extend(ctypes.string_at(wav_ptr, numsamples * 2))
        return EE_OK

    cb_ref = CALLBACK(_cb)  # نگه‌داشتن reference تا GC نشود

    lib.espeak_Initialize.restype = c_int
    lib.espeak_Initialize.argtypes = [c_int, c_int, ctypes.c_char_p, c_int]
    lib.espeak_SetSynthCallback.argtypes = [CALLBACK]
    lib.espeak_SetVoiceByName.argtypes = [ctypes.c_char_p]
    lib.espeak_SetVoiceByName.restype = c_int
    lib.espeak_Synth.argtypes = [
        c_void_p, ctypes.c_size_t, c_uint, c_int, c_uint, c_uint,
        POINTER(c_uint), c_void_p,
    ]
    lib.espeak_Synth.restype = c_int
    lib.espeak_Synchronize.restype = c_int
    lib.espeak_Terminate.argtypes = [c_int]

    rate = lib.espeak_Initialize(
        AUDIO_OUTPUT_RETRIEVAL,
        100,
        os.path.dirname(data_path).encode(),
        0,
    )
    if rate <= 0:
        raise RuntimeError(f"espeak_Initialize failed ({rate})")
    lib.espeak_SetSynthCallback(cb_ref)
    if lib.espeak_SetVoiceByName(b"fa") != EE_OK:
        lib.espeak_Terminate(1)
        raise RuntimeError("espeak voice fa missing")

    payload = text.encode("utf-8")
    unique = c_uint(0)
    rc = lib.espeak_Synth(payload, len(payload) + 1, 0, 0, 0, 0, None, None)
    if rc not in (EE_OK,):
        lib.espeak_Terminate(1)
        raise RuntimeError(f"espeak_Synth rc={rc}")
    lib.espeak_Synchronize()  # در حالت RETRIEVAL تا پایان پردازش صبر کن
    lib.espeak_Terminate(1)
    if not callback_buf:
        raise RuntimeError("espeak produced no audio")

    pcm = bytes(callback_buf)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(rate)
        wf.writeframes(pcm)
    return buf.getvalue()


def _piper_synth_wav(voice, text: str) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        voice.synthesize_wav(text, wf)
    return buf.getvalue()


def tts_synthesize(text: str) -> tuple[bytes, str]:
    text = (text or "").strip()
    if not text:
        raise RuntimeError("empty_text")
    key = text[:4000]
    with _tts_cache_lock:
        hit = _tts_cache.get(key)
    if hit:
        return hit, (_tts.get("engine") or "cache")

    with _engine_lock:
        if _tts["engine"] is None and _tts["error"] is None:
            try:
                voice = _load_piper()
                if voice is not None:
                    _tts.update(engine="piper", voice=os.path.basename(_find_piper_voice()))
                    _tts["model"] = voice
                    logger.info("piper voice ready: %s", _tts["voice"])
                else:
                    _tts.update(engine="espeak-ng", voice="fa (bundled)")
                    _tts["model"] = None  # espeak بدون state؛ هر بار synth
                    logger.info("piper fa voice missing → espeak-ng fallback")
            except Exception as exc:  # noqa: BLE001
                _tts["error"] = f"piper: {type(exc).__name__}"
                logger.exception("piper load failed → espeak-ng fallback")
                _tts.update(engine="espeak-ng", voice="fa (bundled)", model=None)

    engine = _tts.get("engine")
    if engine == "piper":
        wav = _piper_synth_wav(_tts["model"], key)
    elif engine == "espeak-ng":
        wav = _espeak_synth_wav(key)
    else:
        raise RuntimeError(_tts.get("error") or "tts_unavailable")

    with _tts_cache_lock:
        if len(_tts_cache) >= TTS_CACHE_MAX:
            _tts_cache.clear()
        _tts_cache[key] = wav
    return wav, engine


# ── HTTP ─────────────────────────────────────────────────────────────

class Handler(BaseHTTPRequestHandler):
    server_version = "ArmanSpeech/1.0"

    def log_message(self, fmt, *args):  # بدون محتوای پیام/متن در لاگ
        logger.info("%s - %s", self.address_string(), fmt % args)

    def _json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _bytes(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self) -> bytes:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_AUDIO_BYTES:
            raise ValueError("bad_length")
        return self.rfile.read(length)

    def do_GET(self):  # noqa: N802
        if self.path.split("?")[0] != "/info":
            self._json(404, {"error": "not_found"})
            return
        stt = _stt  # بدون بارگذاری همزمان مدل: /info باید فوری جواب دهد
        with _engine_lock:
            tts_engine = _tts.get("engine")
            tts_voice = _tts.get("voice")
        self._json(
            200,
            {
                "available": True,
                "stt": {
                    "available": stt["model"] is not None,
                    "loading": stt["model"] is None and not stt.get("error") and _stt_loading.is_set(),
                    "engine": stt.get("engine"),
                    "model": stt.get("model_name"),
                    "error": stt.get("error"),
                    "fallback_reason": stt.get("fallback_reason"),
                },
                "tts": {
                    "available": tts_engine is not None or True,  # espeak همیشه در دسترس است
                    "engine": tts_engine,
                    "voice": tts_voice,
                    "error": _tts.get("error"),
                },
            },
        )

    def do_POST(self):  # noqa: N802
        path = self.path.split("?")[0]
        if path == "/stt":
            self._handle_stt()
        elif path == "/tts":
            self._handle_tts()
        else:
            self._json(404, {"error": "not_found"})

    def _handle_stt(self):
        if not _stt_sem.acquire(blocking=False):
            if not _stt_waiting.acquire(blocking=False):
                self._json(503, {"error": "busy"})
                return
            try:
                if not _stt_sem.acquire(timeout=30):
                    self._json(503, {"error": "busy"})
                    return
            finally:
                _stt_waiting.release()
        try:
            try:
                audio = self._body()
            except ValueError:
                self._json(400, {"error": "bad_length"})
                return
            mime = (self.headers.get("Content-Type") or "application/octet-stream").split(";")[0]
            t0 = time.time()
            try:
                text = stt_transcribe(audio, mime)
            except RuntimeError as exc:
                msg = str(exc)
                if "model_missing" in msg or "unavailable" in msg:
                    self._json(503, {"error": "stt_unavailable", "detail": msg})
                else:
                    self._json(502, {"error": "stt_failed", "detail": msg})
                return
            except Exception as exc:  # noqa: BLE001
                logger.exception("stt failed")
                self._json(502, {"error": "stt_failed", "detail": f"{type(exc).__name__}: {str(exc)[:300]}"})
                return
            logger.info("stt ok in %.2fs (%d bytes)", time.time() - t0, len(audio))
            self._json(200, {"text": text})
        finally:
            _stt_sem.release()

    def _handle_tts(self):
        if not _tts_sem.acquire(blocking=False):
            self._json(503, {"error": "busy"})
            return
        try:
            try:
                raw = self._body()
                data = json.loads(raw.decode("utf-8"))
                text = str(data.get("text") or "")
            except (ValueError, json.JSONDecodeError):
                self._json(400, {"error": "bad_json"})
                return
            try:
                wav, engine = tts_synthesize(text)
            except RuntimeError as exc:
                self._json(503, {"error": "tts_unavailable", "detail": str(exc)})
                return
            except Exception as exc:  # noqa: BLE001
                logger.exception("tts failed")
                self._json(502, {"error": "tts_failed", "detail": f"{type(exc).__name__}: {str(exc)[:300]}"})
                return
            self._bytes(200, wav, "audio/wav")
            logger.info("tts ok via %s (%d bytes)", engine, len(wav))
        finally:
            _tts_sem.release()


# ── جریان جزئی STT از طریق WebSocket (آزمایشی، پشت پرچم) ──
# فقط وقتی ARMAN_STT_WS=1 باشد و کتابخانهٔ websockets نصب شده باشد اجرا می‌شود؛
# در غیر این صورت سرویس دقیقاً مثل قبل (فقط HTTP) رفتار می‌کند و کلاینت نیز در
# صورت عدم اتصال به همان ترنسکریپت دسته‌ای (POST /stt) بازمی‌گردد. این مسیر برای
# نمایش متنِ زندهٔ جاری (partial) در حین صحبت است؛ همچنان از همان Whisper محلی
# استفاده می‌کند و صدا از سرور خارج نمی‌شود.
WS_HOST = os.environ.get("ARMAN_STT_WS_HOST", HOST)
# 8766 is reserved for deploy/systemd/aop-deploy-webhook.service.
WS_PORT = int(os.environ.get("ARMAN_STT_WS_PORT", "8767"))
_WS_ROLLING_SECONDS = 12.0
_WS_PARTIAL_EVERY = 0.7
_WS_BYTES_PER_SEC = 125000  # گنجایش ۱۲ ثانیه‌ای هم‌راستا با سقف ۱٫۵ مگابایت کلاینت
_ws_rate_lock = threading.Lock()
_ws_rate_buckets = {}
_ws_connection_slots = threading.BoundedSemaphore(8)


def _ws_rate_allowed(ip: str) -> bool:
    now = time.monotonic()
    with _ws_rate_lock:
        bucket = _ws_rate_buckets.get(ip)
        if not bucket or now - bucket[0] >= 60:
            if ip not in _ws_rate_buckets and len(_ws_rate_buckets) >= 1000:
                _ws_rate_buckets.pop(next(iter(_ws_rate_buckets)), None)
            _ws_rate_buckets[ip] = (now, 1)
            if len(_ws_rate_buckets) > 900:
                for key, value in list(_ws_rate_buckets.items()):
                    if now - value[0] >= 120:
                        _ws_rate_buckets.pop(key, None)
            return True
        if bucket[1] >= 20:
            return False
        _ws_rate_buckets[ip] = (bucket[0], bucket[1] + 1)
        return True


def _ws_emit(state, msg):
    try:
        asyncio.run_coroutine_threadsafe(state["conn"].send(json.dumps(msg)), state["loop"])
    except Exception:  # noqa: BLE001 — اتصال بسته‌شده یا حلقه متوقف
        pass


def _ws_partial_loop(state):
    """هر چند دهم ثانیه یک‌بار پنجرهٔ لغزان را رونویسی می‌کند و فرضیهٔ زنده می‌فرستد."""
    import time as _time
    last = 0.0
    last_epoch = -1
    last_len = 0
    while state["running"]:
        _time.sleep(0.15)
        now = _time.time()
        if now - last < _WS_PARTIAL_EVERY:
            continue
        with state["lock"]:
            if not state["running"] or state["committing"] or state["overflowed"]:
                continue
            buf_len = len(state["buffer"])
            epoch = state["epoch"]
            if buf_len < 4096 or (epoch == last_epoch and buf_len == last_len):
                continue
            snapshot = bytes(state["buffer"])
        # اجازه نده با درخواست‌های دسته‌ای تداخل کند؛ اگر مشغول بود، این دور را رد کن
        if not _stt_sem.acquire(blocking=False):
            continue
        try:
            last = now
            last_epoch = epoch
            last_len = len(snapshot)
            text = stt_transcribe(snapshot, "audio/webm")
        except Exception:  # noqa: BLE001
            continue
        finally:
            _stt_sem.release()
        if text:
            with state["lock"]:
                if not state["running"] or state["epoch"] != epoch:
                    continue
                state["last_partial"] = text
            _ws_emit(state, {"type": "partial", "text": text})


def _ws_headers(conn):
    headers = getattr(conn, "request_headers", None)
    if headers is not None:
        return headers
    request = getattr(conn, "request", None)
    return getattr(request, "headers", None) or {}


def _ws_auth_valid(conn, token: str) -> bool:
    """Require same-origin plus the browser's CSRF cookie's unmasked secret."""
    headers = _ws_headers(conn)
    origin = str(headers.get("Origin") or "")
    host = str(headers.get("X-Forwarded-Host") or headers.get("Host") or "").split(",", 1)[0].strip()
    scheme = str(headers.get("X-Forwarded-Proto") or "http").split(",", 1)[0].strip().lower()
    try:
        parsed = urlsplit(origin)
        if parsed.scheme.lower() != scheme or parsed.netloc.lower() != host.lower():
            return False
        cookie = SimpleCookie()
        cookie.load(str(headers.get("Cookie") or ""))
        expected = cookie.get("csrftoken")
        return bool(expected and token and hmac.compare_digest(expected.value, token))
    except (TypeError, ValueError):
        return False


async def _ws_handler(conn):
    try:
        auth_message = await asyncio.wait_for(conn.recv(), timeout=5)
        auth = json.loads(auth_message) if isinstance(auth_message, str) else {}
        if not isinstance(auth, dict) or auth.get("action") != "auth" or not _ws_auth_valid(conn, str(auth.get("csrf") or "")):
            await conn.close(code=1008, reason="same-origin CSRF check failed")
            return
    except Exception:  # noqa: BLE001 — malformed or missing first-message auth
        try:
            await conn.close(code=1008, reason="WebSocket authentication required")
        except Exception:
            pass
        return
    ip = str(_ws_headers(conn).get("X-Real-IP") or "unknown").split(",", 1)[0].strip()
    if not _ws_rate_allowed(ip) or not _ws_connection_slots.acquire(blocking=False):
        await conn.close(code=1013, reason="speech capacity reached")
        return
    loop = asyncio.get_running_loop()
    state = {
        "buffer": bytearray(),
        "running": True,
        "conn": conn,
        "loop": loop,
        "last_partial": "",
        "overflowed": False,
        "committing": False,
        "epoch": 0,
        "lock": threading.Lock(),
    }
    threading.Thread(target=_ws_partial_loop, args=(state,), daemon=True).start()
    cap = int(_WS_ROLLING_SECONDS * _WS_BYTES_PER_SEC)

    def _decode_commit(audio: bytes) -> str:
        # Wait briefly for an in-flight partial decode rather than skipping commit.
        if not _stt_sem.acquire(timeout=8.0):
            return ""
        try:
            return stt_transcribe(audio, "audio/webm")
        except Exception:  # noqa: BLE001
            return ""
        finally:
            _stt_sem.release()

    try:
        await conn.send(json.dumps({"type": "ready"}))
        async for message in conn:
            if isinstance(message, (bytes, bytearray)):
                with state["lock"]:
                    # Preserve the container header at byte 0; front-trimming breaks decoding.
                    if not state["overflowed"]:
                        if len(state["buffer"]) + len(message) <= cap:
                            state["buffer"].extend(message)
                        else:
                            state["overflowed"] = True
            elif isinstance(message, str):
                try:
                    cmd = json.loads(message)
                except Exception:
                    continue
                if not isinstance(cmd, dict):
                    continue
                action = cmd.get("action")
                if action == "reset":
                    with state["lock"]:
                        state["buffer"].clear()
                        state["last_partial"] = ""
                        state["overflowed"] = False
                        state["epoch"] += 1
                elif action == "commit":
                    req_id = cmd.get("id")
                    with state["lock"]:
                        audio = bytes(state["buffer"])
                        overflowed = state["overflowed"]
                        fallback_partial = "" if overflowed else state["last_partial"]
                        state["buffer"].clear()
                        state["last_partial"] = ""
                        state["overflowed"] = False
                        state["epoch"] += 1
                        state["committing"] = True
                    text = ""
                    started_at = time.monotonic()
                    try:
                        # Match client/HTTP minimum (128 bytes) so short 1-word Opus commands decode over WS.
                        if not overflowed and len(audio) >= 128:
                            text = await loop.run_in_executor(None, _decode_commit, audio)
                    finally:
                        with state["lock"]:
                            state["committing"] = False
                    logger.info("streaming stt final in %.2fs (%d bytes)", time.monotonic() - started_at, len(audio))
                    payload = {"type": "final", "text": text or fallback_partial, "complete": bool(text)}
                    if isinstance(req_id, (int, str)):
                        payload["id"] = req_id
                    try:
                        await conn.send(json.dumps(payload))
                    except Exception:  # noqa: BLE001 — connection already closed
                        break
    finally:
        with state["lock"]:
            state["running"] = False
            state["epoch"] += 1
        _ws_connection_slots.release()


def start_ws_server():
    if str(os.environ.get("ARMAN_STT_WS", "")).strip() not in ("1", "true", "yes"):
        return False
    try:
        import websockets  # noqa: F401
    except Exception as exc:  # noqa: BLE001
        logger.warning("ARMAN_STT_WS فعال بود ولی کتابخانهٔ websockets یافت نشد: %s", exc)
        return False

    def run():
        try:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
            serve = websockets.serve(_ws_handler, WS_HOST, WS_PORT)
            loop.run_until_complete(serve)
            logger.info("arman streaming STT (ws) on ws://%s:%s", WS_HOST, WS_PORT)
            loop.run_forever()
        except Exception as exc:  # noqa: BLE001
            logger.warning("streaming STT ws start failed: %s", exc)

    threading.Thread(target=run, daemon=True).start()
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description="ARMAN speech service")
    parser.add_argument("--host", default=HOST)
    parser.add_argument("--port", type=int, default=PORT)
    args = parser.parse_args()
    def _preload():
        _stt_loading.set()
        try:
            _load_stt()
        finally:
            _stt_loading.clear()

    threading.Thread(target=_preload, daemon=True).start()
    start_ws_server()  # پشت پرچم ARMAN_STT_WS؛ وقتی خاموش باشد بی‌اثر است
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True
    logger.info("arman speech service on http://%s:%s", args.host, args.port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        logger.info("shutting down")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
