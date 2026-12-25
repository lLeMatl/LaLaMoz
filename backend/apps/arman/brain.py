"""مغز آرمان — دروازهٔ هوش زبانی به Coarena.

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

from apps.aiproxy.keys import default_model_chain, has_next_model, is_key_failure, pool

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


def _configured_provider():
    """تنظیمات ارائه‌دهندهٔ OpenAI-compatible؛ هیچ مقداری از کلید لاگ نمی‌شود."""
    key = str(getattr(settings, "AI_API_KEY", "") or "").strip()
    base = _secure_ai_base(getattr(settings, "AI_BASE_URL", ""))
    model = str(getattr(settings, "AI_MODEL", "") or "").strip()
    scheme = str(getattr(settings, "AI_AUTH_SCHEME", "bearer") or "bearer").strip()
    if not (key and base and model):
        return None
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9._~-]{0,31}", scheme):
        logger.error("AI provider auth scheme is invalid; configured provider disabled")
        return None
    return key, base, model, scheme.capitalize()


def available() -> bool:
    if not getattr(settings, "ARMAN_ENABLED", True):
        return False
    if not getattr(settings, "AI_PROXY_ENABLED", False):
        return False
    legacy_available = bool(
        _keys() and _secure_ai_base(getattr(settings, "AI_UPSTREAM_BASE", ""))
    )
    return bool(_configured_provider() or legacy_available)


def _client() -> httpx.Client:
    client = getattr(_local, "client", None)
    if client is None:
        timeout = httpx.Timeout(float(getattr(settings, "ARMAN_LLM_TIMEOUT", 18)))
        client = httpx.Client(timeout=timeout, follow_redirects=False)
        _local.client = client
    return client


def _plan() -> list[tuple[str, str]]:
    """برنامهٔ تلاش: همهٔ کلیدها برای مدل اول، سپس مدل‌های پشتیبان.

    پاسخ 401/402/403/429 یا 5xx کلید را از دور فعلی خارج می‌کند؛ پاسخ 400/404/422
    مدل را عوض می‌کند. ترتیب گروه‌بندی‌شده برای همین تمایز ضروری است.
    """
    keys = pool.order(_keys())
    if not keys:
        return []

    preferred = str(getattr(settings, "AI_PREFERRED_MODEL", "") or "").strip()
    strict = bool(getattr(settings, "AI_MODEL_STRICT", False))
    fallbacks = getattr(settings, "AI_MODEL_FALLBACKS", []) or []
    if strict and preferred:
        chain = [preferred]
    elif fallbacks:
        chain = ([preferred] if preferred else []) + list(fallbacks)
    else:
        chain = default_model_chain(preferred)

    seen: set[str] = set()
    models: list[str] = []
    for model in chain:
        model = str(model or "").strip()
        if model and model.lower() not in seen:
            seen.add(model.lower())
            models.append(model)
    if not models:
        return []

    # سه مدل نخست برای حفظ زمان پاسخ؛ فهرست کامل مدل‌ها در پروکسی عمومی باقی می‌ماند.
    return [(key, model) for model in models[:3] for key in keys]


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

    # ترتیب قطعی: puta (AI_MODEL) همیشه اول؛ سپس AI_MODEL_FALLBACKS؛ بعد استخر Coarena.
    provider = _configured_provider()
    if provider:
        provider_key, provider_base, provider_model, auth_scheme = provider
        provider_models = [provider_model]
        provider_models.extend(getattr(settings, "AI_MODEL_FALLBACKS", []) or [])
        seen_models = set()
        provider_models = [
            str(model).strip() for model in provider_models
            if str(model or "").strip()
            and str(model).strip().lower() not in seen_models
            and not seen_models.add(str(model).strip().lower())
        ]
        provider_timeout = max(
            1.0, float(getattr(settings, "ARMAN_LLM_TIMEOUT", 18) or 18)
        )
        for candidate_model in provider_models:
            provider_started = time.monotonic()
            provider_lease = pool.reserve(
                provider_key,
                max_inflight=min(2, max(1, int(getattr(settings, "AI_KEY_MAX_CONCURRENT", 2) or 2))),
                lease_seconds=provider_timeout + 10.0,
            )
            if provider_lease is None:
                logger.warning("primary AI provider concurrency limit reached; trying configured fallback")
                break
            provider_body = {
                "model": candidate_model,
                "messages": [{"role": "system", "content": system}] + list(messages),
                "temperature": temperature,
                "max_tokens": int(getattr(settings, "ARMAN_LLM_MAX_TOKENS", 700) or 700),
            }
            try:
                try:
                    provider_resp = _client().post(
                        f"{provider_base}/chat/completions",
                        json=provider_body,
                        headers={
                            "Accept": "application/json",
                            "Authorization": f"{auth_scheme} {provider_key}",
                        },
                        timeout=provider_timeout,
                    )
                except httpx.HTTPError as exc:
                    logger.warning(
                        "primary AI provider transport error for model %s: %s",
                        candidate_model, type(exc).__name__,
                    )
                    pool.penalize(
                        provider_key, 504 if isinstance(exc, httpx.TimeoutException) else 502,
                        cooldown=int(getattr(settings, "AI_KEY_COOLDOWN", 60) or 60),
                        cap=int(getattr(settings, "AI_KEY_COOLDOWN_MAX", 1800) or 1800),
                    )
                    continue

                if provider_resp.status_code == 200:
                    try:
                        provider_data = provider_resp.json()
                        provider_content = provider_data["choices"][0]["message"]["content"]
                    except (ValueError, KeyError, IndexError, TypeError):
                        logger.warning(
                            "primary AI provider returned an invalid success payload for model %s",
                            candidate_model,
                        )
                    else:
                        if isinstance(provider_content, str) and provider_content.strip():
                            pool.reward(provider_key)
                            elapsed_ms = int((time.monotonic() - provider_started) * 1000)
                            logger.info(
                                "primary AI provider completed (model=%s, elapsed_ms=%s)",
                                candidate_model, elapsed_ms,
                            )
                            return provider_content
                else:
                    if provider_resp.status_code in (401, 402, 429):
                        pool.penalize(
                            provider_key, provider_resp.status_code,
                            cooldown=int(getattr(settings, "AI_KEY_COOLDOWN", 60) or 60),
                            cap=int(getattr(settings, "AI_KEY_COOLDOWN_MAX", 1800) or 1800),
                        )
                    logger.warning(
                        "primary AI provider returned status %s for model %s; trying next model/provider",
                        provider_resp.status_code, candidate_model,
                    )
            finally:
                pool.release(provider_lease)

    # اگر هیچ مسیر قدیمی‌ای تنظیم نشده باشد، فقط پس از تلاش provider اصلی سراغ مدل محلی برو.
    base = _secure_ai_base(getattr(settings, "AI_UPSTREAM_BASE", ""))
    if not (_keys() and base):
        return _finish_or_local(system, messages, temperature=temperature)

    url = f"{base}/chat/completions"
    body_tpl = {
        "messages": [{"role": "system", "content": system}] + list(messages),
        "temperature": temperature,
        "max_tokens": int(getattr(settings, "ARMAN_LLM_MAX_TOKENS", 700) or 700),
    }
    started = time.monotonic()
    total_timeout = max(1.0, float(getattr(settings, "ARMAN_LLM_TOTAL_TIMEOUT", 24) or 24))
    deadline = started + total_timeout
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
        key, model = plan[index]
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
                    headers={"Accept": "application/json", "Authorization": f"Bearer {key}"},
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
