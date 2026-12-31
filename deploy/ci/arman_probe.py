#!/usr/bin/env python3
"""Parse the ARMAN probe's fixed scalar schema without echoing raw input."""
from __future__ import annotations

import re
import sys

FIELDS = [
    ("info_http", r"[0-9]{3}", "000"),
    ("tts_http", r"[0-9]{3}", "000"),
    ("tts_bytes", r"[0-9]+", "0"),
    ("stt_http", r"(?:skipped|[0-9]{3})", "skipped"),
    ("stt_bytes", r"[0-9]+", "0"),
    ("models_dir", r"(?:present|missing)", "missing"),
    ("stt_model_bytes", r"(?:[0-9]+|unknown)", "unknown"),
    ("persian_ggml", r"(?:present|missing)", "missing"),
    ("speech_unit", r"(?:active|inactive|failed|unknown)", "unknown"),
    ("free_ram_mb", r"(?:[0-9]+|unknown)", "unknown"),
    ("speech_recent_error_lines", r"(?:[0-9]+|unknown)", "unknown"),
    ("fa_voices_count", r"[0-9]+", "0"),
    ("packages_bytes", r"(?:[0-9]+|unknown)", "unknown"),
]


def parse(lines) -> str:
    allowed = {key: pattern for key, pattern, _default in FIELDS}
    values = {}
    for line in lines:
        key, sep, value = line.rstrip("\n").partition("=")
        if sep and key in allowed and re.fullmatch(allowed[key], value):
            values[key] = value
    return " ".join(
        f"{key}={values.get(key, default)}" for key, _pattern, default in FIELDS
    )


if __name__ == "__main__":
    print(parse(sys.stdin))
