#!/usr/bin/env python3
"""خودآزمایش مسیر کامل گفتار آرمان: متن فارسی → صدا (TTS) → متن (STT).

خروجی صادقانه است: هر دو متن (ورودی/خروجی) و موتورهای استفاده‌شده چاپ می‌شود.
اجرای محلی (بدون شبکه):
  .venv/bin/python selftest.py
"""
from __future__ import annotations

import sys
import time

import service


SENTENCE = "سلام آرمان، امروز کلی کار دارم. کمکم کن برنامه ام را مرتب کنم."


def main() -> int:
    print("== TTS ==")
    t0 = time.time()
    try:
        wav, tts_engine = service.tts_synthesize(SENTENCE)
    except Exception as exc:  # noqa: BLE001
        print(f"TTS FAIL: {type(exc).__name__}: {exc}")
        return 1
    print(f"engine={tts_engine} bytes={len(wav)} time={time.time()-t0:.2f}s")

    print("== STT ==")
    t0 = time.time()
    try:
        text = service.stt_transcribe(wav, "audio/wav")
    except Exception as exc:  # noqa: BLE001
        print(f"STT FAIL: {type(exc).__name__}: {exc}")
        return 1
    print(f"engine={service._stt.get('engine')} time={time.time()-t0:.2f}s")
    print(f"input : {SENTENCE}")
    print(f"output: {text}")

    if not text.strip():
        print("RESULT: FAIL (empty transcript)")
        return 1
    # معیار ساده: هم‌پوشانی واژگانی غیرصفر (تست موتور، نه معیار دقت تولیدی)
    in_words = set(SENTENCE.replace("،", " ").split())
    out_words = set(text.replace("،", " ").split())
    overlap = len(in_words & out_words)
    print(f"word_overlap={overlap}/{len(in_words)}")
    print("RESULT: PASS" if overlap >= 2 else "RESULT: WEAK (موتور کار می‌کند، دقت پایین)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
