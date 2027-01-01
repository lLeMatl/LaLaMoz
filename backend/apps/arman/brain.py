"""مغز آرمان — دروازهٔ هوش زبانی به زنجیرهٔ ارائه‌دهندگان.

کلیدها فقط سمت سرور می‌مانند. خروجی مدل دادهٔ غیرقابل‌اعتماد است و پیش از
استفاده در ابزارها اعتبارسنجی می‌شود. خطای یک کلید نباید کل استخر را از کار
بیندازد؛ خطای مربوط به مدل هم باید به مدل پشتیبان برسد.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from urllib.parse import urlsplit

import httpx
from django.conf import settings

from apps.aiproxy import providers as ai_providers
from apps.aiproxy.keys import has_next_model, is_key_failure, pool
from apps.aiproxy.providers import Provider

logger = logging.getLogger(__name__)

def _secure_ai_base(value: str) -> str:
    """مقصد AI راه‌دور باید HTTPS باشد؛ HTTP فقط برای loopback محلی مجاز است."""
    raw = str(value or "").strip().rstrip("/")
    if not raw:
        return ""
    try:
        parsed = urlsplit(raw)
        if not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
            return ""
        if parsed.scheme.lower() == "https":
            return raw
        if parsed.scheme.lower() == "http" and parsed.hostname.lower() in {"127.0.0.1", "localhost", "::1"}:
            return raw
    except ValueError:
        return ""
    return ""


_local = threading.local()


class BrainUnavailable(Exception):
    """مغز در دسترس نیست؛ بدون ساختن پاسخ جعلی."""


def _keys() -> list[str]:
    """کلیدهای تنظیم‌شده را با حفظ ترتیب و بدون تکرار برمی‌گرداند."""
    configured = getattr(settings, "AI_UPSTREAM_KEYS", []) or []
    if isinstance(configured, str):
        configured = configured.replace("\n", ",").split(",")
    keys = [str(key).strip() for key in configured if str(key).strip()]
    single = str(getattr(settings, "AI_UPSTREAM_KEY", "") or "").strip()
    if single:
        keys.append(single)
    return list(dict.fromkeys(key for key in keys if len(key) >= 8))


def _providers() -> list[Provider]:
    """زنجیرهٔ مؤثر ارائه‌دهندگان — دقیقاً همان منبعی که پروکسی می‌خواند.

    هیچ مقداری از کلید لاگ/برگردانده نمی‌شود.
    """
    return ai_providers.effective_providers(
        lambda name, default="": getattr(settings, name, default)
    )


def available() -> bool:
    if not getattr(settings, "ARMAN_ENABLED", True):
        return False
    if not getattr(settings, "AI_PROXY_ENABLED", False):
        return False
    return bool(_providers())


def _client() -> httpx.Client:
    client = getattr(_local, "client", None)
    if client is None:
        timeout = httpx.Timeout(float(getattr(settings, "ARMAN_LLM_TIMEOUT", 18)))
        client = httpx.Client(timeout=timeout, follow_redirects=False)
        _local.client = client
    return client


def _plan() -> list[tuple[str, str, str, str]]:
    """(کلید، مدل، نشانی، scheme) برای همهٔ ارائه‌دهندگان، به ترتیب اولویت.

    پاسخ 401/402/403/429 یا 5xx کلید را از دور فعلی خارج می‌کند؛ پاسخ 400/404/405/422
    مدل را عوض می‌کند. ترتیب گروه‌بندی‌شده (همهٔ کلیدها برای مدل نخست، بعد مدل بعدی)
    برای همین تمایز ضروری است.
    """
    routes: list[tuple[str, str, str, str]] = []
    strict = bool(getattr(settings, "AI_MODEL_STRICT", False))
    for provider in _providers():
        ordered = pool.order(list(provider.keys))
        if not ordered:
            continue
        models = list(provider.models)
        if strict:
            models = models[:1]
        # سه مدل نخست برای حفظ زمان پاسخ؛ فهرست کامل مدل‌ها در پروکسی عمومی باقی است.
        models = models[:3]
        url = f"{provider.base_url}/chat/completions"
        for model in models:
            for key in ordered:
                routes.append((key, model, url, provider.auth_scheme))
    return routes


def _next_same_model(plan: list[tuple[str, str]], index: int) -> int | None:
    model = plan[index][1]
    for pos in range(index + 1, len(plan)):
        if plan[pos][1] != model:
            return None
        return pos
    return None


def _next_model(plan: list[tuple[str, str]], index: int) -> int | None:
    model = plan[index][1]
    for pos in range(index + 1, len(plan)):
        if plan[pos][1] != model:
            return pos
    return None


def _attempt_limit(plan: list[tuple[str, str]]) -> int:
    configured = int(getattr(settings, "ARMAN_LLM_MAX_ATTEMPTS", 0) or 0)
    if configured > 0:
        return configured
    if not plan:
        return 0
    first_model = plan[0][1]
    key_count = sum(1 for _key, model in plan if model == first_model)
    # پیش‌فرض چت: حداکثر چهار تلاش؛ ترتیب استخر در درخواست بعدی می‌چرخد تا
    # کلیدهای بعدی هم در پیام‌های بعدی فرصت آزموده‌شدن داشته باشند.
    return min(max(key_count, 1), 4)


def complete(system: str, messages: list[dict], *, temperature: float = 0.35) -> str:
    """درخواست همگام به بالادست؛ متن پاسخ معتبر را برمی‌گرداند."""
    if not available():
        raise BrainUnavailable("brain_unavailable")

    body_tpl = {
        "messages": [{"role": "system", "content": system}] + list(messages),
        "temperature": temperature,
        "max_tokens": int(getattr(settings, "ARMAN_LLM_MAX_TOKENS", 700) or 700),
    }
    started = time.monotonic()
    total_timeout = max(1.0, float(getattr(settings, "ARMAN_LLM_TOTAL_TIMEOUT", 24) or 24))
    deadline = started + total_timeout
    # زنجیرهٔ کامل ارائه‌دهندگان، به ترتیب اولویت (uncensored-strong در رأس).
    plan = _plan()
    limit = _attempt_limit(plan)
    if not plan or limit <= 0:
        raise BrainUnavailable("brain_unavailable")

    client = _client()
    index = 0
    attempts = 0
    last_status = 0
    while index < len(plan) and attempts < limit:
        remaining = deadline - time.monotonic()
        if remaining <= 0.05:
            break
        key, model, url, scheme = plan[index]
        request_timeout = min(
            float(getattr(settings, "ARMAN_LLM_TIMEOUT", 18) or 18),
            remaining,
        )
        lease_token = pool.reserve(
            key,
            max_inflight=min(2, max(1, int(getattr(settings, "AI_KEY_MAX_CONCURRENT", 2) or 2))),
            lease_seconds=request_timeout + 10.0,
        )
        if lease_token is None:
            # کلید در دو درخواست دیگر مشغول است یا هماهنگ‌کنندهٔ DB در دسترس نیست.
            # بدون رزرو، هرگز درخواست را به بالادست نفرست.
            next_index = _next_same_model(plan, index)
            if next_index is None:
                next_index = _next_model(plan, index)
            if next_index is None:
                break
            index = next_index
            continue

        attempts += 1
        try:
            try:
                resp = client.post(
                    url,
                    json=dict(body_tpl, model=model),
                    headers={"Accept": "application/json", "Authorization": f"{scheme} {key}"},
                    timeout=request_timeout,
                )
            except httpx.HTTPError as exc:
                last_status = 504 if isinstance(exc, httpx.TimeoutException) else 502
                logger.warning("arman brain transport error: %s", type(exc).__name__)
                pool.penalize(
                    key,
                    last_status,
                    cooldown=int(getattr(settings, "AI_KEY_COOLDOWN", 60) or 60),
                    cap=int(getattr(settings, "AI_KEY_COOLDOWN_MAX", 1800) or 1800),
                )
                next_index = _next_same_model(plan, index)
                if next_index is None:
                    break
                index = next_index
                continue
        finally:
            # حتی در timeout/exception نیز جایگاه کلید آزاد می‌شود.
            pool.release(lease_token)

        last_status = resp.status_code
        if resp.status_code == 200:
            try:
                data = resp.json()
                content = data["choices"][0]["message"]["content"]
            except (ValueError, KeyError, IndexError, TypeError):
                logger.warning("arman brain returned an invalid success payload")
                next_index = _next_same_model(plan, index)
                if next_index is None:
                    next_index = _next_model(plan, index)
                if next_index is None:
                    break
                index = next_index
                continue
            if isinstance(content, str) and content.strip():
                pool.reward(key)
                elapsed_ms = int((time.monotonic() - started) * 1000)
                logger.info(
                    "arman brain completed (model=%s, attempts=%s, elapsed_ms=%s)",
                    model, attempts, elapsed_ms,
                )
                return content
            logger.warning("arman brain returned an empty success payload")
            next_index = _next_same_model(plan, index)
            if next_index is None:
                next_index = _next_model(plan, index)
            if next_index is None:
                break
            index = next_index
            continue

        if has_next_model(resp.status_code):
            next_index = _next_model(plan, index)
            if next_index is None:
                break
            index = next_index
            continue

        if is_key_failure(resp.status_code):
            pool.penalize(
                key,
                resp.status_code,
                cooldown=int(getattr(settings, "AI_KEY_COOLDOWN", 60) or 60),
                cap=int(getattr(settings, "AI_KEY_COOLDOWN_MAX", 1800) or 1800),
            )
            next_index = _next_same_model(plan, index)
            if next_index is None:
                break
            index = next_index
            continue

        logger.warning("arman brain unexpected status %s", resp.status_code)
        break

    elapsed_ms = int((time.monotonic() - started) * 1000)
    logger.warning(
        "arman brain exhausted plan (last=%s, attempts=%s, elapsed_ms=%s)",
        last_status, attempts, elapsed_ms,
    )
    raise BrainUnavailable("brain_unavailable")


def extract_json(text: str) -> dict:
    """استخراج اولین شیء JSON معتبر از خروجی مدل (با/بدون کد فنس)."""
    if not isinstance(text, str):
        raise ValueError("empty")
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.split("```", 2)[1] if cleaned.count("```") >= 2 else cleaned
        if cleaned.startswith("json"):
            cleaned = cleaned[4:]
    start = cleaned.find("{")
    if start < 0:
        raise ValueError("no json")
    depth = 0
    in_str = False
    esc = False
    for i in range(start, len(cleaned)):
        ch = cleaned[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                parsed = json.loads(cleaned[start : i + 1])
                if not isinstance(parsed, dict):
                    raise ValueError("not object")
                return parsed
    raise ValueError("unbalanced")
