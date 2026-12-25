"""کلاینت سرویس گفتار آرمان (STT/TTS) — فقط localhost، بدون SSRF.

سرویس گفتار یک پروسهٔ جداگانه است (`backend/arman_speech/service.py`) تا:
- پردازش سنگین Whisper/Piper از Workerهای Gunicorn جدا بماند؛
- مدل‌ها فقط یک‌بار بارگذاری شوند؛
- حداکثر یک STT هم‌زمان اجرا شود (صف + سقف اشغال).

اگر سرویس بالا نباشد، وضعیت «در دسترس نیست» گزارش می‌شود — هیچ شبیه‌سازی‌ای در کار نیست.
"""
from __future__ import annotations

import logging
from urllib.parse import urlparse

import httpx
from django.conf import settings

logger = logging.getLogger(__name__)


class SpeechUnavailable(Exception):
    """سرویس صدا در دسترس نیست."""


class SpeechBusy(Exception):
    """صف پر است — درخواست بعداً تکرار شود."""


class SpeechError(Exception):
    """سرویس گفتار خطا داد."""


def _base_url() -> str:
    url = str(getattr(settings, "ARMAN_SPEECH_URL", "http://127.0.0.1:8765") or "")
    parsed = urlparse(url)
    if parsed.scheme != "http" or parsed.hostname not in ("127.0.0.1", "localhost"):
        # محافظت در برابر پیکربندی اشتباه/دستکاری: فقط حلقهٔ محلی.
        raise SpeechUnavailable("bad_speech_url")
    return url.rstrip("/")


def speech_info(timeout: float = 1.2) -> dict:
    try:
        resp = httpx.get(f"{_base_url()}/info", timeout=timeout)
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, dict):
                return data
    except (httpx.HTTPError, ValueError, SpeechUnavailable):
        pass
    return {"available": False, "stt": {"available": False}, "tts": {"available": False}}


def transcribe(audio: bytes, mime: str, *, timeout: float | None = None) -> str:
    if not audio:
        raise SpeechError("empty_audio")
    try:
        resp = httpx.post(
            f"{_base_url()}/stt",
            content=audio,
            headers={"Content-Type": mime or "application/octet-stream"},
            timeout=timeout or float(getattr(settings, "ARMAN_STT_TIMEOUT", 45)),
        )
    except httpx.HTTPError as exc:
        raise SpeechUnavailable("stt_unavailable") from exc
    if resp.status_code == 503:
        raise SpeechBusy("busy")
    if resp.status_code != 200:
        logger.warning("speech stt status=%s", resp.status_code)
        raise SpeechError("stt_failed")
    try:
        data = resp.json()
        text = (data or {}).get("text")
    except ValueError as exc:
        raise SpeechError("stt_bad_response") from exc
    if not isinstance(text, str):
        raise SpeechError("stt_bad_response")
    return text.strip()


def synthesize(text: str, *, timeout: float | None = None) -> bytes:
    text = (text or "").strip()
    if not text:
        raise SpeechError("empty_text")
    try:
        resp = httpx.post(
            f"{_base_url()}/tts",
            json={"text": text[:4000]},
            timeout=timeout or float(getattr(settings, "ARMAN_TTS_TIMEOUT", 30)),
        )
    except httpx.HTTPError as exc:
        raise SpeechUnavailable("tts_unavailable") from exc
    if resp.status_code == 503:
        raise SpeechBusy("busy")
    if resp.status_code != 200:
        logger.warning("speech tts status=%s", resp.status_code)
        raise SpeechError("tts_failed")
    if not resp.content.startswith(b"RIFF"):
        raise SpeechError("tts_bad_response")
    return resp.content
