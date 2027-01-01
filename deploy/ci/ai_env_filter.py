#!/usr/bin/env python3
"""فیلتر سیکرت واحد `AI_ENV_FILE` به خطوط امن برای `write-env.sh --stdin`.

ورودی: متغیر محیطی `AI_ENV_FILE` (محتوای کامل سیکرت GitHub؛ هرگز آرگومان خط فرمان نیست).
خروجی: فقط KEY=VALUE برای نام‌های مجاز روی stdout.

قوانین:
- فقط متغیرهایی که `backend/apps/aiproxy/providers.py` می‌خواند نوشته می‌شوند.
- `GATEWAY_*` به `AI_GATEWAY_*` نگاشت می‌شود (نام داخلی کد).
- نام‌های بازنشسته (Ahura / Coarena / استخر قدیمی) خالی نوشته می‌شوند تا هر مقدار
  قدیمی روی VPS پاک شود؛ خالی‌بودن یعنی «پیکربندی نشده».
- هر چیز دیگر (ده‌ها سرویس بدون کلید، STT/TTS، ...) دور ریخته می‌شود.
- گزارش فقط شمارش بر حسب نام است؛ هرگز مقدار.
"""

from __future__ import annotations

import os
import re
import sys

KEY_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\Z")

# نام‌هایی که کد واقعاً می‌خواند (بر اساس DEFAULT_CHAIN در providers.py)
ALLOWED = {
    "AI_GATEWAY_BASE_URL", "AI_GATEWAY_API_KEY",
    "CROWLLM_BASE_URL", "CROWLLM_API_KEY", "CROWLLM_API_KEY_2",
    "CROWLLM_API_KEY_3", "CROWLLM_API_KEY_4",
    "KITANI_BASE_URL", "KITANI_API_KEY",
    "INFERCOM_BASE_URL", "INFERCOM_API_KEY",
    "GEMINI_API_KEY",
    "GROQ_BASE_URL", "GROQ_API_KEY",
    "AIHORDE_BASE_URL", "AIHORDE_API_KEY",
}

# نام‌های ورودی که به نام داخلی تبدیل می‌شوند
RENAME = {
    "GATEWAY_BASE_URL": "AI_GATEWAY_BASE_URL",
    "GATEWAY_API_KEY": "AI_GATEWAY_API_KEY",
}

# نام‌های بازنشسته: همیشه خالی نوشته می‌شوند تا مقدار قدیمی روی VPS نماند
RETIRED = (
    "AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "AI_AUTH_SCHEME",
    "AI_UPSTREAM_BASE", "AI_UPSTREAM_KEY", "AI_UPSTREAM_KEYS",
    "AI_UPSTREAM_KEYS_FILE", "AI_PREFERRED_MODEL", "AI_MODEL_FALLBACKS",
)


def parse(text: str) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export "):].lstrip()
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if not KEY_RE.fullmatch(key) or "\x00" in value:
            continue
        if "\r" in value or "\n" in value:
            continue
        values[RENAME.get(key, key)] = value
    return values


def main() -> int:
    raw = os.environ.get("AI_ENV_FILE", "")
    if not raw.strip():
        print("::notice title=ai::سیکرت AI_ENV_FILE خالی است؛ سرور دست‌نخورده می‌ماند", file=sys.stderr)
        return 3

    values = parse(raw)
    out: dict[str, str] = {}
    for key in sorted(ALLOWED):
        value = values.get(key, "").strip()
        if value:
            out[key] = value
    # Ahura/Coarena و استخرهای قدیمی: خالی می‌مانند (پاک‌سازی روی VPS)
    for key in RETIRED:
        out[key] = ""

    provider_keys = sum(
        1 for k, v in out.items()
        if v and k.endswith(("_API_KEY", "_API_KEY_2", "_API_KEY_3", "_API_KEY_4"))
        and k not in {"AI_API_KEY", "AI_UPSTREAM_KEY", "AI_UPSTREAM_KEYS"}
    )
    if provider_keys == 0:
        print("::error title=ai::هیچ کلید معتبری در AI_ENV_FILE پیدا نشد؛ سرور دست‌نخورده ماند", file=sys.stderr)
        return 4

    # تنظیمات غیرمحرمانه از vars (فقط عدد/0-1)، برای سازگاری با دیپلوی قبلی
    for name in ("AI_PROXY_ENABLED", "AI_MODEL_STRICT"):
        flag = os.environ.get(name, "").strip()
        if flag in {"0", "1"}:
            out[name] = flag
    for name in ("AI_RATE_LIMIT_PER_MINUTE", "AI_RATE_LIMIT_PER_DAY", "AI_GLOBAL_MINUTE_LIMIT",
                 "AI_GLOBAL_DAILY_LIMIT", "AI_DUPLICATE_WINDOW"):
        digits = re.sub(r"[^0-9]", "", os.environ.get(name, ""))
        if digits:
            out[name] = digits

    names = sorted(k for k, v in out.items() if v)
    print(f"::notice title=ai::{provider_keys} کلید ارائه‌دهنده؛ نام‌ها: {', '.join(names)}", file=sys.stderr)
    for key in sorted(out):
        sys.stdout.write(f"{key}={out[key]}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
