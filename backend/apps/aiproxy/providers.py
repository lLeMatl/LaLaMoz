"""زنجیرهٔ ارائه‌دهندگان هوش مصنوعی — منبع واحد حقیقت برای پروکسی و مغز آرمان.

جایگزینِ Ahura (`puta`) و Coarena: به‌جای یک ارائه‌دهندهٔ ثابت، چند
ارائه‌دهندهٔ OpenAI-compatible مستقل، هرکدام با کلیدها و مدل‌های خودش.
اولویت طبق خواستهٔ صاحب محصول:

    uncensored-strong  (CrowLLM Nemotron 3 Ultra 550B-A55B uncensored:free)
      → uncensored-free   (CrowLLM particle / Kitani qwen4)
      → uncensored-backup (AI Horde heretic/abliterated)
      → smart-free        (Infercom / Gemini / Groq)
      → free-censored      (بدون کلید؛ فعلاً در زنجیره نیست)

قواعد:
  - فقط ارائه‌دهنده‌ای وارد زنجیره می‌شود که نشانی امن (HTTPS یا loopback)،
    کلید و مدل داشته باشد؛ بقیه بی‌صدا کنار می‌مانند.
  - هیچ کلیدی در لاگ، پاسخ یا `/health` برگردانده نمی‌شود؛ فقط شمارش و نام.
  - `AI_PROVIDER_CHAIN` اگر ست شود کل زنجیره را دستی تعیین می‌کند
    (بن-amd `name|base_url|KEY_ENV_VAR|model1,model2|scheme`؛ کلید از همان
    متغیر محیطی خوانده می‌شود تا سرّ هرگز در فایل/آرگومان نرود).
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from urllib.parse import urlsplit

# همان الگوی سرآیند Authorization که در پروکسی استفاده می‌شود.
AUTH_SCHEME_RE = re.compile(r"[A-Za-z][A-Za-z0-9._~-]{0,31}")
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}

# نام ستون‌ها برای `AI_PROVIDER_CHAIN`
CHAIN_FIELDS = 5


def secure_base(value) -> str:
    """فقط HTTPS برای مقصدهای راه‌دور؛ HTTP فقط برای loopback توسعه/آزمون."""
    raw = str(value or "").strip().rstrip("/")
    if not raw:
        return ""
    try:
        parsed = urlsplit(raw)
        if (
            not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
        ):
            return ""
        scheme = parsed.scheme.lower()
        if scheme == "https":
            return raw
        if scheme == "http" and parsed.hostname.lower() in LOOPBACK_HOSTS:
            return raw
    except ValueError:
        return ""
    return ""


def split_csv(raw) -> list[str]:
    """`a,b` یا `a\nb` → فهرست تمیز و بدون تکرار (ترتیب حفظ می‌شود)."""
    parts = str(raw or "").replace("\n", ",").split(",")
    out: list[str] = []
    for part in parts:
        item = part.strip()
        if item and item not in out:
            out.append(item)
    return out


@dataclass(frozen=True)
class Provider:
    """یک ارائه‌دهندهٔ OpenAI-compatible با یک یا چند کلید و چند مدل پشتیبان."""

    name: str
    base_url: str
    keys: tuple[str, ...]
    models: tuple[str, ...]
    auth_scheme: str = "Bearer"
    # True یعنی مدل خواستهٔ کلاینت هم اول امتحان شود (رفتار استخر قدیمی).
    respect_client_model: bool = False

    @property
    def primary_model(self) -> str:
        return self.models[0] if self.models else ""

    def describe(self) -> dict:
        """برای `/health` — بدون هیچ کلیدی."""
        return {
            "name": self.name,
            "base_url": self.base_url,
            "models": list(self.models),
            "key_count": len(self.keys),
            "auth_scheme": self.auth_scheme,
        }


def _make_provider(get, name, base_var, key_vars, models_var, default_base,
                   default_models, scheme_var="", scheme_default="bearer",
                   respect_client_model=False):
    """از روی چند متغیر محیطی یک Provider می‌سازد؛ ناقص باشد None."""
    base = secure_base(get(base_var, default=default_base))
    if not base:
        return None
    keys: list[str] = []
    for var in key_vars:
        for key in split_csv(get(var, default="")):
            if len(key) >= 8 and key not in keys:
                keys.append(key)
    if not keys:
        return None
    models = split_csv(get(models_var, default=",".join(default_models)))
    if not models:
        return None
    scheme = "bearer"
    if scheme_var:
        raw_scheme = str(get(scheme_var, default=scheme_default) or "").strip()
        if raw_scheme and AUTH_SCHEME_RE.fullmatch(raw_scheme):
            scheme = raw_scheme.capitalize()
    return Provider(
        name=name,
        base_url=base,
        keys=tuple(keys),
        models=tuple(models),
        auth_scheme=scheme,
        respect_client_model=respect_client_model,
    )


# زنجیرهٔ پیش‌فرض — ترتیب = اولویت. فقط کلید واقعاً ست‌شده وارد می‌شود.
DEFAULT_CHAIN = (
    {
        "name": "gateway",
        "base_var": "AI_GATEWAY_BASE_URL",
        "key_vars": ("AI_GATEWAY_API_KEY",),
        "models_var": "AI_GATEWAY_MODELS",
        "default_base": "http://127.0.0.1:4000/v1",
        "default_models": (
            "uncensored-strong",
            "uncensored-free",
            "uncensored-backup",
            "smart-free",
            "free-censored",
        ),
    },
    {
        "name": "crowllm",
        "base_var": "CROWLLM_BASE_URL",
        "key_vars": ("CROWLLM_API_KEYS", "CROWLLM_API_KEY", "CROWLLM_API_KEY_2",
                     "CROWLLM_API_KEY_3", "CROWLLM_API_KEY_4"),
        "models_var": "CROWLLM_MODELS",
        "default_base": "https://crowllm.com/v1",
        "default_models": (
            "nemotron-3-ultra-550b-a55b-uncensored:free",
            "particle-1-uncensored:free",
            "nemotron-3.5-lightning-30b-a3b-uncensored:free",
        ),
    },
    {
        "name": "kitani",
        "base_var": "KITANI_BASE_URL",
        "key_vars": ("KITANI_API_KEY",),
        "models_var": "KITANI_MODELS",
        "default_base": "https://api.kitani.ai/v1",
        "default_models": (
            "qwen/qwen4-35b-a3b-uncensored",
            "qwen/qwen3.8-27b-uncensored",
            "qwen/qwen4-35b-a3b-abliterated",
        ),
    },
    {
        "name": "infercom",
        "base_var": "INFERCOM_BASE_URL",
        "key_vars": ("INFERCOM_API_KEY",),
        "models_var": "INFERCOM_MODELS",
        "default_base": "https://api.infercom.ai/v1",
        "default_models": ("gpt-oss-120b",),
    },
    {
        "name": "gemini",
        "base_var": "GEMINI_BASE_URL",
        "key_vars": ("GEMINI_API_KEY",),
        "models_var": "GEMINI_MODELS",
        "default_base": "https://generativelanguage.googleapis.com/v1beta/openai",
        "default_models": ("gemini-3.5-flash-lite",),
    },
    {
        "name": "groq",
        "base_var": "GROQ_BASE_URL",
        "key_vars": ("GROQ_API_KEY",),
        "models_var": "GROQ_MODELS",
        "default_base": "https://api.groq.com/openai/v1",
        "default_models": ("openai/gpt-oss-20b",),
    },
    {
        "name": "aihorde",
        "base_var": "AIHORDE_BASE_URL",
        "key_vars": ("AIHORDE_API_KEY",),
        "models_var": "AIHORDE_MODELS",
        "default_base": "https://oai.aihorde.net/v1",
        "default_models": (
            "koboldcpp/Qwen3.5-35B-A3B-heretic-v2",
            "koboldcpp/G4-MeroMero-26B-A4B-it-uncensored-heretic",
            "koboldcpp/Gemma-4-E4B-it-Ultra-Uncensored-Heretic",
        ),
    },
)


def build_default_providers(get) -> list[Provider]:
    """زنجیرهٔ پیش‌فرض را از متغیرهای محیطی می‌سازد (ناقص‌ها کنار می‌مانند)."""
    out: list[Provider] = []
    for spec in DEFAULT_CHAIN:
        provider = _make_provider(
            get,
            spec["name"],
            spec["base_var"],
            spec["key_vars"],
            spec["models_var"],
            spec["default_base"],
            spec["default_models"],
        )
        if provider is not None:
            out.append(provider)
    return out


def parse_chain(get, raw: str) -> list[Provider]:
    """`AI_PROVIDER_CHAIN` را می‌خواند: `name|base|KEY_ENV|models|scheme;...`.

    کلید هرگز در خود رشته نیست؛ نام متغیر محیطی آمده و اینجا مقدارش خوانده
    می‌شود. این‌طور سرّها فقط در محیط/سکرت می‌مانند.
    """
    out: list[Provider] = []
    for chunk in str(raw or "").split(";"):
        chunk = chunk.strip()
        if not chunk:
            continue
        parts = [p.strip() for p in chunk.split("|")]
        if len(parts) != CHAIN_FIELDS:
            continue
        name, base, key_var, models, scheme = parts
        if not name:
            continue
        provider = _make_provider(
            get,
            name,
            "__chain_base__",
            (key_var,),
            "__chain_models__",
            base,
            split_csv(models),
            scheme_var="",
            scheme_default=scheme or "bearer",
        )
        if provider is not None:
            out.append(provider)
    return out


def _legacy_keys(get) -> tuple[str, ...]:
    """کلیدهای استخر قدیمی (`AI_UPSTREAM_KEYS`/`_FILE` + `AI_UPSTREAM_KEY`)."""
    configured = get("AI_UPSTREAM_KEYS", default=[]) or []
    if isinstance(configured, str):
        configured = configured.replace("\n", ",").split(",")
    keys = [str(key).strip() for key in configured if str(key).strip()]
    single = str(get("AI_UPSTREAM_KEY", default="") or "").strip()
    if single and not single.startswith("__"):
        keys.append(single)
    return tuple(dict.fromkeys(key for key in keys if len(key) >= 8))


def effective_providers(get) -> list[Provider]:
    """زنجیرهٔ مؤثر ارائه‌دهندگان، به ترتیب اولویت — منبع واحد حقیقت.

    `get(name, default=...)` باید مقدار تنظیمات را برگرداند (در Django معمولاً
    `getattr(settings, name, default)`). این‌طور هم پروکسی و هم مغز آرمان و هم
    `/health` دقیقاً همان زنجیره را می‌بینند.

    ترتیب:
      1) `AI_PROVIDERS` — زنجیرهٔ پیش‌فرض/دستی (gateway, crowllm, kitani, ...).
      2) `primary` — سازگاری با `AI_API_KEY`/`AI_BASE_URL`/`AI_MODEL`.
      3) `legacy` — سازگاری با `AI_UPSTREAM_BASE` + `AI_UPSTREAM_KEYS`.
    """
    out: list[Provider] = [p for p in (get("AI_PROVIDERS", default=[]) or []) if p]

    key = str(get("AI_API_KEY", default="") or "").strip()
    base = secure_base(get("AI_BASE_URL", default=""))
    model = str(get("AI_MODEL", default="") or "").strip()
    if key and base and model:
        scheme = str(get("AI_AUTH_SCHEME", default="bearer") or "bearer").strip()
        if AUTH_SCHEME_RE.fullmatch(scheme):
            models = [model] + [
                str(m).strip()
                for m in (get("AI_MODEL_FALLBACKS", default=[]) or [])
                if str(m or "").strip()
            ]
            out.insert(0, Provider(
                name="primary",
                base_url=base,
                keys=(key,),
                models=tuple(dict.fromkeys(m for m in models if m)),
                auth_scheme=scheme.capitalize(),
            ))

    legacy_base = secure_base(get("AI_UPSTREAM_BASE", default=""))
    legacy_keys = _legacy_keys(get)
    if legacy_base and legacy_keys:
        models = []
        for item in [get("AI_PREFERRED_MODEL", default="")] + list(
            get("AI_MODEL_FALLBACKS", default=[]) or []
        ):
            name = str(item or "").strip()
            if name and name.lower() not in {m.lower() for m in models}:
                models.append(name)
        if models:
            out.append(Provider(
                name="legacy",
                base_url=legacy_base,
                keys=legacy_keys,
                models=tuple(models),
                respect_client_model=True,
            ))
    return out


def load(get, explicit: str = "") -> list[Provider]:
    """نقطهٔ ورود تنظیمات: زنجیرهٔ دستی اگر ست شده، وگرنه زنجیرهٔ پیش‌فرض."""
    if str(explicit or "").strip():
        chain = parse_chain(get, explicit)
        if chain:
            return chain
    return build_default_providers(get)
