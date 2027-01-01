#!/usr/bin/env python3
"""AI Gateway — تنها مسیر ایجنت‌ها به مدل‌های هوش مصنوعی.

قواعد سخت:
* کلید فقط از environment خوانده می‌شود؛ هرگز چاپ/ذخیره/به پرامپت فرستاده نمی‌شود.
* هر خطای خروجی از redaction رد می‌شود (کلید و توکن‌های شبیه کلید).
* چند Provider: زنجیرهٔ fallback با ترتیب مشخص؛ اگر همه شکست خوردند خطای صریح.
* Retry با exponential backoff، timeout قابل تنظیم، شمارش مصرف توکن، rate limit محلی.

Providerها یا OpenAI-compatible هستند (Authorization: Bearer) یا Anthropic-compatible
(x-api-key + anthropic-version). تشخیص از روی متغیرهای محیطی:

    <PREFIX>_API_KEY      اجباری برای فعال‌شدن provider
    <PREFIX>_BASE_URL     پیش‌فرض پروژه/Provider
    <PREFIX>_MODEL        مدل پیش‌فرض
    <PREFIX>_AUTH         "bearer" (پیش‌فرض) یا "anthropic"

پیشوندهای شناخته‌شده: AI_GATEWAY, CROWLLM, KITANI, INFERCOM, GEMINI, GROQ, OPENAI, ANTHROPIC, DEEPSEEK, OPENROUTER.
"""
from __future__ import annotations

import json
import math
import os
import random
import re
import socket
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any

# ---------------------------------------------------------------- secret hygiene

_SECRET_PATTERNS = [
    re.compile(r"\b(sk-[A-Za-z0-9_\-]{12,})"),
    re.compile(r"\b(ghp_[A-Za-z0-9]{20,})"),
    re.compile(r"\b(ghs_[A-Za-z0-9]{20,})"),
    re.compile(r"\b(xai-[A-Za-z0-9]{12,})"),
    re.compile(r"\b(AIza[0-9A-Za-z_\-]{20,})"),
]
_KNOWN_SECRET_VALUES: list[str] = []


def register_secret(value: str) -> None:
    """مقدار واقعی کلیدها را برای redaction ثبت می‌کند (هرگز خودش چاپ نمی‌شود)."""
    if value and len(value) >= 8 and value not in _KNOWN_SECRET_VALUES:
        _KNOWN_SECRET_VALUES.append(value)


def redact(text: str) -> str:
    if not isinstance(text, str):
        text = str(text)
    for value in _KNOWN_SECRET_VALUES:
        text = text.replace(value, "***REDACTED***")
    for pattern in _SECRET_PATTERNS:
        text = pattern.sub("***REDACTED***", text)
    return text


def secret_fingerprint(value: str) -> str:
    """اثر انگشت غیرقابل‌برگشت برای گزارش (sha256 کوتاه) — نه خود کلید."""
    import hashlib

    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:12]


# ---------------------------------------------------------------- providers

@dataclass
class Provider:
    name: str
    base_url: str
    model: str
    api_key: str = field(repr=False, default="")
    auth: str = "bearer"  # bearer | anthropic
    kind: str = "openai"  # openai | anthropic

    @property
    def ready(self) -> bool:
        return bool(self.api_key)

    @property
    def endpoint(self) -> str:
        base = self.base_url.rstrip("/")
        if self.kind == "anthropic":
            return base + "/messages" if not base.endswith("/messages") else base
        return base + "/chat/completions" if not base.endswith("/chat/completions") else base

    def describe(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "base_url": self.base_url,
            "model": self.model,
            "auth": self.auth,
            "kind": self.kind,
            "key_present": self.ready,
            "key_fingerprint": secret_fingerprint(self.api_key) if self.ready else "",
        }


#: (env prefix, base url default, model default, kind)
PROVIDER_SPECS = [
    # هم‌نام با زنجیرهٔ واحد backend/apps/aiproxy/providers.py (DEFAULT_CHAIN) و سیکرت AI_ENV_FILE
    ("AI_GATEWAY", "http://127.0.0.1:4000/v1", "uncensored-strong", "openai"),
    ("CROWLLM", "https://crowllm.com/v1", "nemotron-3-ultra-550b-a55b-uncensored:free", "openai"),
    ("KITANI", "https://api.kitani.ai/v1", "qwen/qwen4-35b-a3b-uncensored", "openai"),
    ("INFERCOM", "https://api.infercom.ai/v1", "gpt-oss-120b", "openai"),
    ("GEMINI", "https://generativelanguage.googleapis.com/v1beta/openai", "gemini-3.5-flash-lite", "openai"),
    ("GROQ", "https://api.groq.com/openai/v1", "openai/gpt-oss-20b", "openai"),
    ("OPENROUTER", "https://openrouter.ai/api/v1", "", "openai"),
    ("DEEPSEEK", "https://api.deepseek.com/v1", "deepseek-chat", "openai"),
    ("OPENAI", "https://api.openai.com/v1", "", "openai"),
    ("ANTHROPIC", "https://api.anthropic.com/v1", "claude-sonnet-4-5", "anthropic"),
]

#: نام‌های جایگزین کلیدی که پروژه از قبل استفاده می‌کند (بدون حدس‌زدن نام تازه)
KEY_ALIASES = {
    # پیشوند AI_GATEWAY همان نامی است که فیلتر AI_ENV_FILE از GATEWAY_API_KEY می‌سازد.
    "AI_GATEWAY": ["GATEWAY_API_KEY"],
}


def _first_env(names: list[str]) -> tuple[str, str]:
    for name in names:
        value = (os.environ.get(name) or "").strip()
        if not value:
            continue
        # pool با کاما: فقط اولین کلید غیرخالی (مثل workflow پروژه)
        value = value.split(",")[0].strip()
        if value:
            return value, name
    return "", ""


def discover_providers() -> list[Provider]:
    providers: list[Provider] = []
    for prefix, base_default, model_default, kind in PROVIDER_SPECS:
        names = KEY_ALIASES.get(prefix, []) + [f"{prefix}_API_KEY"]
        key, _src = _first_env(names)
        base_override = os.environ.get(f"{prefix}_BASE_URL")
        model_override = os.environ.get(f"{prefix}_MODEL")
        base = (base_override or base_default).strip()
        model = (model_override or model_default).strip()
        auth = (os.environ.get(f"{prefix}_AUTH") or ("anthropic" if kind == "anthropic" else "bearer")).strip()
        provider = Provider(name=prefix, base_url=base, model=model, api_key=key, auth=auth, kind=kind)
        if provider.ready:
            register_secret(key)
            providers.append(provider)
    # اولویت: ترتیب PROVIDER_SPECS (gateway اول، سپس CrowLLM، Kitani، Infercom، Gemini، Groq).
    return providers


# ---------------------------------------------------------------- errors

class GatewayError(RuntimeError):
    def __init__(self, message: str, kind: str = "upstream", retryable: bool = False, status: int = 0):
        super().__init__(redact(message))
        self.kind = kind
        self.retryable = retryable
        self.status = status


# ---------------------------------------------------------------- rate limiting

class RateLimiter:
    """توکن‌باکت ساده per-minute برای هر ایجنت (محلی، بدون وابستگی)."""

    def __init__(self, per_minute: int = 12):
        self.per_minute = max(1, per_minute)
        self._hits: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def acquire(self, key: str, timeout_s: float = 30.0) -> None:
        deadline = time.time() + timeout_s
        while True:
            with self._lock:
                now = time.time()
                bucket = [t for t in self._hits.get(key, []) if now - t < 60.0]
                if len(bucket) < self.per_minute:
                    bucket.append(now)
                    self._hits[key] = bucket
                    return
                wait = 60.0 - (now - bucket[0]) + 0.05
            if time.time() + wait > deadline:
                raise GatewayError(f"rate limit محلی برای {key} پر است", kind="rate_limit", retryable=True)
            time.sleep(min(wait, 2.0))


# ---------------------------------------------------------------- gateway

@dataclass
class ChatResult:
    text: str
    provider: str
    model: str
    usage: dict[str, int]
    attempts: int
    elapsed_ms: int
    finish_reason: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {
            "text": self.text,
            "provider": self.provider,
            "model": self.model,
            "usage": self.usage,
            "attempts": self.attempts,
            "elapsed_ms": self.elapsed_ms,
            "finish_reason": self.finish_reason,
        }


def _usage_from(payload: dict[str, Any]) -> dict[str, int]:
    usage = payload.get("usage") or {}
    prompt = int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
    completion = int(usage.get("completion_tokens") or usage.get("output_tokens") or 0)
    return {"prompt_tokens": prompt, "completion_tokens": completion, "total_tokens": prompt + completion}


class AIGateway:
    def __init__(self, providers: list[Provider] | None = None, log_path: str | None = None,
                 per_minute: int = 12):
        self.providers = providers if providers is not None else discover_providers()
        self.log_path = log_path
        self.limiter = RateLimiter(per_minute)
        self._lock = threading.Lock()
        self.usage: dict[str, dict[str, int]] = {}
        self._seq = 0

    # -- introspection -------------------------------------------------
    @property
    def ready(self) -> bool:
        if any(p.ready for p in self.providers):
            return True
        return self._verifier() is not None

    def describe(self) -> list[dict[str, Any]]:
        return [p.describe() for p in self.providers]

    def usage_report(self) -> dict[str, dict[str, int]]:
        with self._lock:
            return json.loads(json.dumps(self.usage))

    # -- logging -------------------------------------------------------
    def _log(self, record: dict[str, Any]) -> None:
        if not self.log_path:
            return
        try:
            os.makedirs(os.path.dirname(self.log_path), exist_ok=True)
            with self._lock, open(self.log_path, "a", encoding="utf-8") as handle:
                handle.write(redact(json.dumps(record, ensure_ascii=False)) + "\n")
        except OSError:
            pass

    def _track(self, agent: str, provider: str, usage: dict[str, int], elapsed_ms: int) -> None:
        with self._lock:
            bucket = self.usage.setdefault(agent, {"prompt_tokens": 0, "completion_tokens": 0,
                                                   "total_tokens": 0, "calls": 0, "ms": 0})
            for key in ("prompt_tokens", "completion_tokens", "total_tokens"):
                bucket[key] += int(usage.get(key, 0))
            bucket["calls"] += 1
            bucket["ms"] += elapsed_ms

    # -- request building ---------------------------------------------
    @staticmethod
    def _build(provider: Provider, messages: list[dict[str, str]], model: str | None,
               temperature: float, max_tokens: int, stream: bool) -> tuple[str, dict[str, str], bytes]:
        chosen = (model or provider.model or "").strip()
        if not chosen:
            raise GatewayError(f"مدل برای provider {provider.name} تعیین نشده است", kind="config")
        if provider.kind == "anthropic":
            system_parts = [m["content"] for m in messages if m.get("role") == "system"]
            turns = [m for m in messages if m.get("role") != "system"]
            body = {
                "model": chosen,
                "max_tokens": max_tokens,
                "temperature": temperature,
                "messages": turns,
            }
            if system_parts:
                body["system"] = "\n\n".join(system_parts)
            headers = {
                "content-type": "application/json",
                "x-api-key": provider.api_key,
                "anthropic-version": (os.environ.get("ANTHROPIC_VERSION") or "2023-06-01"),
            }
        else:
            body = {
                "model": chosen,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": max_tokens,
            }
            if stream:
                body["stream"] = False  # gateway فعلاً کامل می‌گیرد؛ استریم به لایهٔ چت سپرده شده
            headers = {
                "content-type": "application/json",
                "authorization": f"Bearer {provider.api_key}",
            }
        return provider.endpoint, headers, json.dumps(body).encode("utf-8")

    @staticmethod
    def _parse(provider: Provider, payload: dict[str, Any]) -> tuple[str, str]:
        if provider.kind == "anthropic":
            parts = payload.get("content") or []
            text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
            return text, str(payload.get("stop_reason") or "")
        choices = payload.get("choices") or []
        if not choices:
            raise GatewayError(f"پاسخ بدون choices از {provider.name}", kind="upstream", retryable=True)
        message = choices[0].get("message") or {}
        text = message.get("content") or ""
        if isinstance(text, list):  # بعضی providerها content را آرایه می‌دهند
            text = "".join(p.get("text", "") for p in text if isinstance(p, dict))
        return str(text), str(choices[0].get("finish_reason") or "")

    # -- verifier bridge (GitHub Actions brain) ------------------------
    def _verifier(self):
        """اگر هیچ provider مستقیمی نیست، مسیر مجاز workflow پروژه بررسی می‌شود."""
        try:
            from ai_gateway import verifier  # noqa: PLC0415

            config = verifier.load_config()
            if not config.get("enabled"):
                return None
            state = verifier.available()
            if not state.get("authenticated"):
                return None
            return verifier
        except Exception:  # noqa: BLE001
            return None

    def _complete_via_verifier(self, agent: str, messages: list[dict[str, str]], verifier,
                               verifier_task: str | None = None,
                               include_files: list[str] | None = None) -> ChatResult:
        if verifier_task:
            task_text = verifier_task[:5800]
        else:
            system = "\n\n".join(m["content"] for m in messages if m.get("role") == "system")
            user = "\n\n".join(m["content"] for m in messages if m.get("role") != "system")
            task_text = (system[:3000] + "\n\n---\n\n" + user)[:10000]
        started = time.time()
        outcome = verifier.run_agent(agent, task_text, include=include_files)
        elapsed = int((time.time() - started) * 1000)
        if not outcome.get("ok"):
            kind = str(outcome.get("kind") or "upstream")
            raise GatewayError("verifier: " + str(outcome.get("error"))[:300], kind=kind,
                               retryable=kind in ("upstream", "busy"))
        output = outcome.get("output") or ""
        if not output.strip():
            raise GatewayError("verifier: خروجی خالی از GitHub Actions", kind="upstream", retryable=True)
        usage = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
        self._track(agent, "VERIFIER", usage, elapsed)
        self._log({"ts": int(time.time()), "agent": agent, "provider": "VERIFIER",
                   "model": outcome.get("role", ""), "run_id": outcome.get("run_id"),
                   "elapsed_ms": elapsed, "ok": True})
        return ChatResult(text=output, provider="VERIFIER(github-actions)",
                          model=str(outcome.get("role", "")), usage=usage, attempts=1,
                          elapsed_ms=elapsed, finish_reason="completed")

    # -- main entry ----------------------------------------------------
    def complete(self, agent: str, messages: list[dict[str, str]], *, model: str | None = None,
                 temperature: float = 0.2, max_tokens: int = 4096, timeout_s: float = 120,
                 max_retries: int = 2, providers: list[str] | None = None,
                 verifier_task: str | None = None,
                 include_files: list[str] | None = None) -> ChatResult:
        if not self.providers:
            bridge = self._verifier()
            if bridge is not None:
                return self._complete_via_verifier(agent, messages, bridge, verifier_task, include_files)
            raise GatewayError(
                "هیچ provider فعالی نیست: هیچ‌کدام از متغیرهای *_API_KEY در محیط ست نشده‌اند",
                kind="config",
            )
        order = self.providers
        if providers:
            wanted = [name.upper() for name in providers]
            order = [p for p in self.providers if p.name in wanted] or self.providers

        last_error: GatewayError | None = None
        attempts = 0
        started = time.time()
        for provider in order:
            if not provider.ready:
                continue
            for retry in range(max_retries + 1):
                attempts += 1
                try:
                    self.limiter.acquire(agent, timeout_s=timeout_s)
                    result = self._attempt(provider, messages, model, temperature, max_tokens, timeout_s)
                    elapsed = int((time.time() - started) * 1000)
                    self._track(agent, provider.name, result["usage"], elapsed)
                    self._log({
                        "ts": int(time.time()), "agent": agent, "provider": provider.name,
                        "model": result["model"], "usage": result["usage"], "attempts": attempts,
                        "elapsed_ms": elapsed, "ok": True,
                    })
                    return ChatResult(text=result["text"], provider=provider.name,
                                      model=result["model"], usage=result["usage"],
                                      attempts=attempts, elapsed_ms=elapsed,
                                      finish_reason=result["finish_reason"])
                except GatewayError as exc:
                    last_error = exc
                    self._log({
                        "ts": int(time.time()), "agent": agent, "provider": provider.name,
                        "kind": exc.kind, "status": exc.status, "attempt": retry,
                        "retryable": exc.retryable, "message": str(exc)[:400], "ok": False,
                    })
                    if exc.kind == "auth":  # کلید این provider بد است → provider بعدی
                        break
                    if not exc.retryable or retry >= max_retries:
                        break
                    backoff = min(30.0, (2 ** retry) * 1.5) + random.uniform(0, 0.7)
                    time.sleep(backoff)
        raise last_error or GatewayError("همهٔ providerها شکست خوردند", kind="upstream")

    def _attempt(self, provider: Provider, messages, model, temperature, max_tokens, timeout_s) -> dict[str, Any]:
        url, headers, body = self._build(provider, messages, model, temperature, max_tokens, False)
        request = urllib.request.Request(url, data=body, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=timeout_s) as response:
                raw = response.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                detail = exc.read().decode("utf-8", errors="replace")[:500]
            except Exception:  # noqa: BLE001
                pass
            if exc.code in (401, 403):
                raise GatewayError(f"{provider.name}: احراز هویت رد شد ({exc.code}) {detail[:200]}",
                                   kind="auth", status=exc.code)
            if exc.code == 429:
                raise GatewayError(f"{provider.name}: محدودیت نرخ ({exc.code})", kind="rate_limit",
                                   retryable=True, status=429)
            if exc.code >= 500:
                raise GatewayError(f"{provider.name}: خطای بالادست ({exc.code}) {detail[:200]}",
                                   kind="upstream", retryable=True, status=exc.code)
            raise GatewayError(f"{provider.name}: خطای درخواست ({exc.code}) {detail[:300]}",
                               kind="request", status=exc.code)
        except (socket.timeout, TimeoutError):
            raise GatewayError(f"{provider.name}: timeout پس از {timeout_s}s", kind="timeout", retryable=True)
        except urllib.error.URLError as exc:
            raise GatewayError(f"{provider.name}: شبکه در دسترس نیست ({redact(str(exc.reason))[:120]})",
                               kind="network", retryable=True)
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            raise GatewayError(f"{provider.name}: پاسخ JSON نامعتبر {redact(raw)[:200]}", kind="upstream")
        text, finish = self._parse(provider, payload)
        if not text.strip() and finish not in ("tool_use", "tool_calls"):
            raise GatewayError(f"{provider.name}: پاسخ خالی", kind="upstream", retryable=True)
        return {
            "text": text,
            "model": str(payload.get("model") or model or provider.model),
            "usage": _usage_from(payload),
            "finish_reason": finish,
        }

    # -- cheap real connectivity test ---------------------------------
    def probe(self, agent: str = "doctor", timeout_s: float = 30, max_tokens: int = 24) -> dict[str, Any]:
        """یک درخواست واقعی و کم‌هزینه؛ خروجی هیچ‌وقت کلید ندارد."""
        try:
            result = self.complete(
                agent,
                [{"role": "system", "content": "Reply with exactly: PONG"},
                 {"role": "user", "content": "ping"}],
                temperature=0, max_tokens=max_tokens, timeout_s=timeout_s, max_retries=0,
            )
            return {"ok": True, **result.as_dict(), "text": result.text.strip()[:80]}
        except GatewayError as exc:
            return {"ok": False, "kind": exc.kind, "status": exc.status, "error": str(exc)}
