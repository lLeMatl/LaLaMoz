"""Health-check و (فقط در توسعه) سرو فایل‌های فرانت‌اند."""
import mimetypes
import re
from pathlib import Path

from django.conf import settings
from django.db import connection
from django.http import FileResponse, Http404, HttpResponse, JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

SERVICE_VERSION = "1.0.0"

# فقط این مسیرها از ریشهٔ ریپو قابل سرو شدن‌اند؛ بک‌اند/اسکریپت‌ها/داک‌ها هرگز.
_FRONTEND_FILES = {
    "", "index.html", "aop-entry.html", "manifest.webmanifest", "robots.txt",
    "favicon.ico",
}
_FRONTEND_PREFIXES = ("assets/",)
_FRONTEND_PATTERNS = (re.compile(r"^VID_[A-Za-z0-9_]+\.mp4$"),)
_BLOCKED = re.compile(r"(^|/)\.|^backend/|^deploy/|^docs/|^scripts/|^\.git")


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
    payload = {
        "status": "ok" if db_ok else "degraded",
        "db": db_ok,
        "version": SERVICE_VERSION,
        "auth": "required",
        "ai_proxy": bool(settings.AI_PROXY_ENABLED and settings.AI_UPSTREAM_KEY),
    }
    return JsonResponse(payload, status=200 if db_ok else 503)


@require_GET
def serve_frontend(request, path: str = ""):
    if not settings.SERVE_FRONTEND:
        raise Http404()
    path = path.lstrip("/")
    if path in ("", "index.html"):
        path = "index.html"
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
