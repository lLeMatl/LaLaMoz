"""Health-check و (فقط در توسعه) سرو فایل‌های فرانت‌اند."""
import mimetypes
import re
import secrets
from pathlib import Path

from django.conf import settings
from django.db import IntegrityError, connection, transaction
from django.http import FileResponse, Http404, HttpResponse, JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

SERVICE_VERSION = "1.0.0"

# شناسهٔ بازدیدکنندهٔ ناشناس — سهمیهٔ رایگان را از IP جدا می‌کند.
# چرا کوکی و نه IP: بیشتر کاربران ایرانی از فیلترشکن می‌آیند و یک IP خروجی
# بین صدها نفر مشترک است؛ با سهمیهٔ per-IP، سهمیهٔ بقیه، بازدیدکنندهٔ تازه را
# قفل می‌کرد. این کوکی نمی‌تواند هویت کاربر را افشا کند (۱۶ بایت تصادفی،
# بدون هیچ دادهٔ شخصی) و فقط «همین مرورگر» را از بقیه جدا می‌کند.
VISITOR_COOKIE = "aop_vid"
_VISITOR_COOKIE_RE = re.compile(r"^[a-f0-9]{32}$")


def ensure_visitor_cookie(request, response):
    """اگر مرورگر شناسهٔ بازدیدکننده ندارد، یکی بده (یک‌ساله، HttpOnly)."""
    if _VISITOR_COOKIE_RE.match(str(request.COOKIES.get(VISITOR_COOKIE, ""))):
        return response
    response.set_cookie(
        VISITOR_COOKIE,
        secrets.token_hex(16),
        max_age=60 * 60 * 24 * 365,
        httponly=True,
        samesite="Lax",
        secure=bool(getattr(settings, "SESSION_COOKIE_SECURE", False)),
        path="/",
    )
    return response


# فقط این مسیرها از ریشهٔ ریپو قابل سرو شدن‌اند؛ بک‌اند/اسکریپت‌ها/داک‌ها هرگز.
_FRONTEND_FILES = {
    "", "index.html", "aop-entry.html", "aop-appearance.html", "manifest.webmanifest", "robots.txt",
    "favicon.ico", "WATER.mp4", "S.opus",
}
_FRONTEND_PREFIXES = ("assets/", "game/")
_FRONTEND_PATTERNS = (re.compile(r"^VID_[A-Za-z0-9_]+\.mp4$"),)
_BLOCKED = re.compile(r"(^|/)\.|^backend/|^deploy/|^docs/|^scripts/|^\.git")


def _ai_key_health():
    """خلاصهٔ استخر کلید برای /health — بدون افشای مقدار کلید."""
    try:
        from apps.aiproxy.keys import pool
        from apps.aiproxy.views import _server_keys

        # همیشه همان تعریف واحد استخر (بدون تکرار منطق).
        keys = _server_keys()
        if not keys:
            return {"total": 0, "ready": 0, "items": []}
        snap = pool.snapshot(keys)
        # «نوبتِ بعدی» = کدام کلید در این لحظه اول صف است (چرخش پیوسته و مشترک بین workerها)
        try:
            snap["next_index"] = keys.index(pool.order(keys)[0])
        except Exception:  # noqa: BLE001
            snap["next_index"] = None
        return snap
    except Exception:  # noqa: BLE001  (health هرگز نباید ۵۰۰ بدهد)
        return {"total": 0, "ready": 0, "items": []}


def _ai_providers_health() -> list[dict]:
    """زنجیرهٔ ارائه‌دهندگان — فقط نام/نشانی/مدل/شمارش کلید؛ هرگز خود کلید."""
    try:
        from apps.aiproxy.views import _configured_providers

        return [provider.describe() for provider in _configured_providers()]
    except Exception:  # noqa: BLE001  (health هرگز نباید ۵۰۰ بدهد)
        return []


def _ai_model_chain() -> dict:
    """مدل ترجیحی زنجیره + مدل‌های پشتیبان (حداکثر ۶ مورد برای خوانایی)."""
    empty = {"preferred": "", "strict": False, "chain": [], "chain_total": 0, "providers": []}
    try:
        from apps.aiproxy.views import _configured_providers

        providers = _configured_providers()
        if not providers:
            return empty
        chain: list[str] = []
        for provider in providers:
            for model in provider.models:
                if model.lower() not in {item.lower() for item in chain}:
                    chain.append(model)
        return {
            "preferred": providers[0].primary_model,
            "strict": bool(getattr(settings, "AI_MODEL_STRICT", False)),
            "chain": chain[:6],
            "chain_total": len(chain),
            "providers": [provider.name for provider in providers],
        }
    except Exception:  # noqa: BLE001
        return empty


def get_onboarding_epoch() -> str:
    """شناسهٔ یکتای دورهٔ فعلی آنبوردینگ (تغییر آن یعنی یک‌بار شروع دوباره سمت مرورگر)."""
    env_epoch = str(getattr(settings, "ONBOARDING_EPOCH", "") or "").strip()
    db_epoch = ""
    try:
        from .models import SiteState

        row = SiteState.objects.filter(pk=1).values_list("onboarding_epoch", flat=True).first()
        if not str(row or "").strip():
            token = secrets.token_hex(12)
            try:
                with transaction.atomic():
                    obj, created = SiteState.objects.get_or_create(
                        pk=1, defaults={"onboarding_epoch": token}
                    )
                    if not created and not str(obj.onboarding_epoch or "").strip():
                        updated = SiteState.objects.filter(pk=1, onboarding_epoch="").update(
                            onboarding_epoch=token
                        )
                        row = (
                            token
                            if updated
                            else SiteState.objects.filter(pk=1)
                            .values_list("onboarding_epoch", flat=True)
                            .first()
                        )
                    else:
                        row = obj.onboarding_epoch
            except IntegrityError:
                row = SiteState.objects.filter(pk=1).values_list("onboarding_epoch", flat=True).first()
        db_epoch = str(row or "").strip()
    except Exception:  # noqa: BLE001  (health هرگز نباید ۵۰۰ بدهد)
        db_epoch = ""
    # اگر خواندن ردیف دیتابیس شکست خورد، هرگز فقط env_epoch را برنگردان؛
    # وگرنه قالب «<db>:v2» موقتاً به «v2» تغییر می‌کند و مرورگرهای سالم را پاک می‌کند.
    if not db_epoch:
        return ""
    if env_epoch:
        return f"{db_epoch}:{env_epoch}"
    return db_epoch


@never_cache
@require_GET
def health(request):
    db_ok = True
    try:
        with connection.cursor() as cur:
            cur.execute("SELECT 1")
            cur.fetchone()
    except Exception:  # noqa: BLE001
        db_ok = False
    provider_chain = _ai_providers_health()
    first_provider = provider_chain[0] if provider_chain else {}
    payload = {
        "status": "ok" if db_ok else "degraded",
        "db": db_ok,
        "version": SERVICE_VERSION,
        "auth": "required",
        "ai_proxy": bool(settings.AI_PROXY_ENABLED and provider_chain),
        # تعداد کلیدهای استخر و چندتا «گرم» هستند (فقط عدد و ۴ کاراکتر آخر، هرگز کلید کامل)
        "ai_keys": _ai_key_health(),
        # زنجیرهٔ ارائه‌دهندگان (نام، نشانی، مدل‌ها، شمارش کلید — بدون افشای کلید)
        "ai_providers": provider_chain,
        "ai_provider": {
            "configured": bool(first_provider),
            "name": first_provider.get("name", ""),
            "base_url": first_provider.get("base_url", ""),
            "model": (first_provider.get("models") or [""])[0],
            "auth_scheme": first_provider.get("auth_scheme", ""),
        },
        # زنجیرهٔ مدل‌هایی که به‌ترتیب امتحان می‌شوند (برای بازبینی و پشتیبانی)
        "ai_models": _ai_model_chain(),
        # دروازهٔ ورود روی این مقدار تصمیم می‌گیرد (تب «ساخت حساب» وقتی بسته است پنهان شود)
        "registration": bool(getattr(settings, "ALLOW_SIGNUP", True)),
        # برای بازبینی سریع: curl /api/v1/health/ → session_days باید 3650 باشد اگر «ابد» فعال است
        "session_days": round(int(getattr(settings, "SESSION_COOKIE_AGE", 0)) / 86400),
        # شناسهٔ دورهٔ فعلی آنبوردینگ (عمومی و بدون PII؛ تغییرش مرورگر را یک بار به آنبوردینگ می‌برد)
        "onboarding_epoch": get_onboarding_epoch() if db_ok else "",
    }
    # /health/ اولین درخواستِ هر بازدید است؛ همان‌جا شناسهٔ بازدیدکننده را
    # می‌نشانیم تا سهمیهٔ AI/صدا از «IP مشترک» جدا شود.
    return ensure_visitor_cookie(
        request, JsonResponse(payload, status=200 if db_ok else 503)
    )


@require_GET
def serve_frontend(request, path: str = ""):
    if not settings.SERVE_FRONTEND:
        raise Http404()
    path = path.lstrip("/")
    if path in ("", "index.html"):
        path = "index.html"
    elif path == "game/":
        # The standalone game manifest uses /game/ as start_url; resolve it to
        # the shipped entry document just like the site root does.
        path = "game/index.html"
    allowed = (
        path in _FRONTEND_FILES
        or path.startswith(_FRONTEND_PREFIXES)
        or any(p.match(path) for p in _FRONTEND_PATTERNS)
    )
    if not allowed or _BLOCKED.search(path):
        raise Http404()
    root = Path(settings.FRONTEND_ROOT).resolve()
    target = (root / path).resolve()
    if not str(target).startswith(str(root) + "/") and target != root:
        raise Http404()
    if not target.is_file():
        raise Http404()
    ctype, _ = mimetypes.guess_type(str(target))
    ctype = ctype or "application/octet-stream"
    if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "application/manifest+json"):
        ctype += "; charset=utf-8"
    if target.stat().st_size > 2_000_000:
        resp = FileResponse(target.open("rb"), content_type=ctype)
    else:
        resp = HttpResponse(target.read_bytes(), content_type=ctype)
    if path.endswith(".html"):
        resp["Cache-Control"] = "no-cache"
    else:
        resp["Cache-Control"] = "public, max-age=3600"
    resp["X-Content-Type-Options"] = "nosniff"
    return resp



