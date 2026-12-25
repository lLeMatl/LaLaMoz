#!/usr/bin/env python3
"""Ahura/OpenAI-compatible chat client for the LaLaMoz dev-agents CLI.

Stdlib only — no new dependencies anywhere in the repo (AGENTS.md hard rule 3).
Every error path masks the resolved key before the message can reach
stdout/stderr (AGENTS.md hard rule 1: never print key material).

CLI exit codes produced from here: 3 config (no key) · 4 network · 5 upstream.
"""
from __future__ import annotations

import json
import os
import re
import socket
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

DEFAULT_BASE = "https://ahura.site/v1"
DEFAULT_MODEL = "puta"
# Runner uses the same primary provider credential as the production backend.
# AGENT_API_KEY remains a local, explicit override; Coarena stays a final legacy fallback.
KEY_VARS = ("AGENT_API_KEY", "AI_API_KEY", "AI_UPSTREAM_KEY", "COARENA_API_KEY")


class AgentError(RuntimeError):
    """خطای CLI با کد خروجی؛ پیام همیشه بدون کلید ساخته می‌شود."""

    def __init__(self, message: str, exit_code: int = 5):
        super().__init__(message)
        self.exit_code = exit_code


def repo_root() -> Path:
    # scripts/agents/client.py → parents[0]=agents, [1]=scripts, [2]=repo root
    return Path(__file__).resolve().parents[2]


def _parse_env_file(path: Path) -> None:
    """پرکردن متغیرهای محیطیِ خالی از فایل dotenv — بدون بازنویسی env واقعی.

    هیچ مقداری چاپ نمی‌شود (قانون سخت: کلید هرگز در لاگ/چت/diff نباید بیفتد).
    """
    try:
        raw = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return
    for line in raw.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        name, _, value = line.partition("=")
        name = name.strip()
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name):
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        if name not in os.environ:
            os.environ[name] = value


def load_env_files() -> list[Path]:
    """بارگذاری `.env` (ریشهٔ ریپو، backend/، scripts/agents/) + AGENT_ENV_FILE.

    با `AGENT_NO_ENV_FILES=1` کاملاً غیرفعال می‌شود (برای تست/ایزوله‌سازی).
    """
    if (os.environ.get("AGENT_NO_ENV_FILES") or "").strip():
        return []
    root = repo_root()
    candidates = [
        root / ".env",
        root / "backend" / ".env",
        Path(__file__).resolve().parent / ".env",
    ]
    extra = (os.environ.get("AGENT_ENV_FILE") or "").strip()
    if extra:
        candidates.append(Path(extra))
    loaded: list[Path] = []
    for path in candidates:
        if path.is_file():
            _parse_env_file(path)
            loaded.append(path)
    return loaded


def resolve_key() -> tuple[str, str]:
    """(کلید، نام متغیر) — مقدار هرگز چاپ نمی‌شود."""
    for name in KEY_VARS:
        value = (os.environ.get(name) or "").strip()
        if value:
            return value, name
    return "", ""


def _validate_base(base: str) -> None:
    """امنیت مقصدِ کلید: https الزامی، userinfo ممنوع، میزبانِ سفارشی opt-in.

    کلید در هدر Authorization به همین مقصد می‌رود:
    - http فقط برای loopback (تست محلی)
    - https فقط Ahura (اصلی) یا Coarena (پشتیبان legacy)، مگر opt-in صریح
    - `user:pass@host` در URL رد می‌شود تا در doctor/dry-run افشا نشود
    """
    parsed = urlparse(base)
    if parsed.username or parsed.password:
        raise AgentError(
            "base نباید userinfo (user:pass@) داشته باشد؛ آدرس را بدون "
            f"اعتبارنامه بگذارید: {parsed.scheme}://{parsed.hostname or ''}",
            exit_code=3,
        )
    host = (parsed.hostname or "").lower()
    loopback = host in ("127.0.0.1", "localhost", "::1")
    if parsed.scheme == "http":
        if loopback:
            return
        raise AgentError(
            f"base باید https باشد (http فقط برای loopback مجاز است): {base}",
            exit_code=3,
        )
    if parsed.scheme == "https":
        # فقط دامنه‌های دقیقِ providerهای شناخته‌شده؛ زیردامنه‌ها trusted نیستند.
        if loopback or host in ("ahura.site", "coarena.ai"):
            return
        opt_in = (os.environ.get("AGENT_ALLOW_CUSTOM_BASE") or "").strip().lower()
        if opt_in in ("1", "true", "yes"):
            return
        raise AgentError(
            f"مقصد https ناشناخته است (`{host}`)؛ فقط دامنهٔ دقیق ahura.site یا "
            "coarena.ai مجاز است (یا AGENT_ALLOW_CUSTOM_BASE=1 برای مقصد سفارشی).",
            exit_code=3,
        )
    raise AgentError(
        f"scheme نامعتبر در base: {base} (انتظار https)",
        exit_code=3,
    )


def resolve_base(explicit: str | None = None) -> str:
    base = (
        explicit
        or os.environ.get("AGENT_API_BASE")
        or os.environ.get("AI_BASE_URL")
        or DEFAULT_BASE
    ).rstrip("/")
    _validate_base(base)
    return base


def resolve_model(explicit: str | None = None) -> str:
    return (
        explicit
        or os.environ.get("AGENT_MODEL")
        or os.environ.get("AI_MODEL")
        or DEFAULT_MODEL
    ).strip()


class ChatClient:
    """کلاینت chat/completions با ماسک‌کلید، تلاش مجدد و پیام‌های فارسی."""

    def __init__(self, base_url=None, api_key=None, model=None, timeout=120.0, retries=2):
        self.base_url = resolve_base(base_url)
        if api_key is None:
            load_env_files()
            api_key, _source = resolve_key()
        self.api_key = (api_key or "").strip()
        self.model = resolve_model(model)
        self.timeout = float(timeout)
        self.retries = max(0, int(retries))

    # ------------------------------------------------------------------
    # ماسک‌کلید
    # ------------------------------------------------------------------
    def mask(self, text: str) -> str:
        """حذف کلید از هر رشته‌ای که قرار است به انسان برسد."""
        if not text:
            return text
        if self.api_key:
            text = text.replace(self.api_key, "***")
        return re.sub(r"(?i)(bearer\s+)[^\s\"']+", r"\1***", text)

    def require_key(self) -> None:
        if not self.api_key:
            raise AgentError(
                "کلید API پیدا نشد. `AI_API_KEY` یا `AGENT_API_KEY` را در GitHub "
                "Secrets/محیط قرار دهید؛ `AI_UPSTREAM_KEY` و `COARENA_API_KEY` فقط "
                "پشتیبان legacy هستند. فایل `.env` محلی هم gitignored است؛ "
                "مقدار کلید را هرگز در چت، لاگ یا diff چاپ نکنید.",
                exit_code=3,
            )

    # ------------------------------------------------------------------
    # HTTP
    # ------------------------------------------------------------------
    def _build_request(self, path: str, payload: dict | None) -> urllib.request.Request:
        headers = {
            "User-Agent": "LaLaMoz-dev-agents/1.0",
            "Accept": "application/json",
        }
        if self.api_key:
            headers["Authorization"] = "Bearer " + self.api_key
        data = None
        if payload is not None:
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        return urllib.request.Request(
            self.base_url + path,
            data=data,
            headers=headers,
            method="POST" if payload is not None else "GET",
        )

    def chat(self, system: str, user: str, temperature: float = 0.3,
             max_tokens: int = 4096) -> str:
        """یک مکالمهٔ تک‌-نوبتی (system + user) → متن پاسخ."""
        self.require_key()
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": False,
        }
        last_error: AgentError | None = None
        for attempt in range(self.retries + 1):
            try:
                with urllib.request.urlopen(
                    self._build_request("/chat/completions", payload),
                    timeout=self.timeout,
                ) as resp:
                    body = resp.read().decode("utf-8", "replace")
                data = json.loads(body)
                try:
                    content = data["choices"][0]["message"].get("content") or ""
                except (KeyError, IndexError, TypeError):
                    raise AgentError("ساختار پاسخ مدل نامعتبر است (choices[0].message).", 5)
                if not content.strip():
                    raise AgentError("مدل پاسخ خالی برگرداند.", 5)
                return content
            except urllib.error.HTTPError as exc:
                try:
                    err_body = exc.read().decode("utf-8", "replace")
                except Exception:  # noqa: BLE001 — body خواندنی نبود
                    err_body = ""
                err_body = self.mask(err_body)
                if exc.code in (429, 500, 502, 503, 504) and attempt < self.retries:
                    last_error = AgentError(
                        f"خطای موقت HTTP {exc.code}: {err_body[:300]}", 5
                    )
                    time.sleep(1.5 * (attempt + 1))
                    continue
                if exc.code in (401, 403):
                    raise AgentError(
                        f"کلید API رد شد (HTTP {exc.code}). کلید یا endpoint را "
                        f"بررسی کنید. جزئیات: {err_body[:200]}",
                        5,
                    )
                if exc.code == 402:
                    raise AgentError(
                        f"اعتبار حساب ارائه‌دهنده کافی نیست (HTTP 402). جزئیات: {err_body[:200]}",
                        5,
                    )
                if exc.code in (400, 404, 422) and re.search(r"model", err_body, re.I):
                    raise AgentError(
                        f"مدل در دسترس نیست (`{self.model}`)؛ با `--model` یا "
                        f"AGENT_MODEL مدل دیگری بگذارید. جزئیات: {err_body[:300]}",
                        5,
                    )
                raise AgentError(f"خطای API (HTTP {exc.code}): {err_body[:400]}", 5)
            except json.JSONDecodeError:
                raise AgentError("پاسخِ upstream غیرJSON بود.", 5)
            except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as exc:
                # دیوار شبکهٔ سندباکس هم همین‌جا می‌افتد (SSL_ERROR_SYSCALL → URLError).
                detail = self.mask(str(exc))
                if attempt < self.retries:
                    last_error = AgentError(f"اتصال ناموفق: {detail}", 4)
                    time.sleep(1.0 * (attempt + 1))
                    continue
                host = self.base_url.split("/")[2] if "//" in self.base_url else self.base_url
                raise AgentError(
                    f"اتصال به `{host}` برقرار نشد ({detail}). "
                    "احتمالاً شبکهٔ این محیط فقط میزبان‌های مجاز (github/npm/pypi) را "
                    "آزاد می‌گذارد؛ اجرای واقعی باید بیرون از این سندباکس انجام شود "
                    "(`run.py doctor` صادقانه گزارش می‌دهد).",
                    4,
                )
        raise last_error or AgentError("خطای ناشناخته در حلقهٔ تلاش مجدد.", 5)

    def list_models(self) -> list[str]:
        """GET /models — برای doctor. خطای شبکه → exit 4؛ خطای HTTP → exit 5."""
        try:
            with urllib.request.urlopen(
                self._build_request("/models", None), timeout=8.0
            ) as resp:
                data = json.loads(resp.read().decode("utf-8", "replace"))
        except urllib.error.HTTPError as exc:
            # پاسخ HTTP یعنی شبکه سالم است؛ مشکل auth/endpoint است.
            raise AgentError(f"HTTP {exc.code} روی /models", 5)
        except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as exc:
            raise AgentError(self.mask(str(exc)), 4)
        except json.JSONDecodeError:
            raise AgentError("پاسخ /models غیرJSON بود.", 5)
        items = data if isinstance(data, list) else (
            data.get("data") or data.get("models") or []
        )
        ids: list[str] = []
        for item in items:
            if isinstance(item, str):
                ids.append(item)
            elif isinstance(item, dict):
                value = item.get("id") or item.get("name") or item.get("model") or ""
                if value:
                    ids.append(str(value))
        return [i for i in ids if i]
