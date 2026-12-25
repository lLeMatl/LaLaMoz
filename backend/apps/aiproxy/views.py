"""پروکسی同源 هوش مصنوعی — کلید سرویس فقط سمت سرور می‌ماند.

فقط دو مسیر مجاز است (جلوگیری از SSRF): chat/completions و models.
اگر کاربر کلید شخصی خودش را فرستاده باشد همان فوروارد می‌شود؛
وگرنه کلید سرور (env) اضافه می‌شود. پاسخ جریانی (SSE) نیز عبور داده می‌شود.
"""
import json
import logging

import httpx
from django.conf import settings
from django.http import HttpResponse, JsonResponse, StreamingHttpResponse
from django.views.decorators.csrf import csrf_exempt
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import IsAuthenticated
from apps.accounts.views import _FixedScopeThrottle

logger = logging.getLogger(__name__)


class AiThrottle(_FixedScopeThrottle):
    scope = "ai"


def _disabled_response():
    return JsonResponse(
        {"detail": "پروکسی هوش مصنوعی روی سرور فعال نیست.", "code": "ai_proxy_disabled"},
        status=503,
    )


def _auth_headers(request):
    headers = {"Accept": "application/json"}
    client_auth = request.headers.get("Authorization", "")
    if client_auth.startswith("Bearer ") and 8 < len(client_auth) < 500:
        headers["Authorization"] = client_auth  # کلید شخصی خود کاربر
    elif settings.AI_UPSTREAM_KEY:
        headers["Authorization"] = f"Bearer {settings.AI_UPSTREAM_KEY}"
    return headers


def _proxy(request, path: str, method: str):
    if not settings.AI_PROXY_ENABLED:
        return _disabled_response()
    base = settings.AI_UPSTREAM_BASE.rstrip("/")
    url = f"{base}/{path}"
    headers = _auth_headers(request)
    body = None
    if method == "POST":
        body = request.body
        if len(body) > settings.AI_PROXY_MAX_BODY:
            return JsonResponse(
                {"detail": "بدنهٔ درخواست بیش از حد بزرگ است.", "code": "body_too_large"},
                status=413,
            )
        try:
            parsed = json.loads(body)
            if not isinstance(parsed, dict):
                raise ValueError()
        except (ValueError, UnicodeDecodeError):
            return JsonResponse(
                {"detail": "بدنهٔ درخواست JSON معتبر نیست.", "code": "bad_json"}, status=400
            )
        headers["Content-Type"] = "application/json"
    timeout = httpx.Timeout(settings.AI_PROXY_TIMEOUT, connect=15.0)
    client = httpx.Client(timeout=timeout, follow_redirects=False)
    try:
        req = client.build_request(method, url, content=body, headers=headers)
        upstream = client.send(req, stream=True)
    except httpx.TimeoutException:
        client.close()
        return JsonResponse({"detail": "سرویس هوش مصنوعی پاسخ نداد؛ دوباره تلاش کن.", "code": "ai_timeout"}, status=504)
    except httpx.HTTPError:
        client.close()
        logger.warning("AI upstream connection error", exc_info=True)
        return JsonResponse({"detail": "اتصال به سرویس هوش مصنوعی برقرار نشد.", "code": "ai_upstream_error"}, status=502)

    ctype = upstream.headers.get("content-type", "application/json")
    if "text/event-stream" in ctype:
        def stream():
            try:
                yield from upstream.iter_bytes(chunk_size=4096)
            finally:
                upstream.close()
                client.close()
        resp = StreamingHttpResponse(stream(), status=upstream.status_code, content_type=ctype)
        resp["Cache-Control"] = "no-cache"
        resp["X-Accel-Buffering"] = "no"  # Nginx بافر نکند
        return resp
    try:
        content = upstream.read()
    finally:
        upstream.close()
        client.close()
    return HttpResponse(content, status=upstream.status_code, content_type=ctype)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([AiThrottle])
def chat_completions(request):
    return _proxy(request, "chat/completions", "POST")


@api_view(["GET"])
@permission_classes([IsAuthenticated])
@throttle_classes([AiThrottle])
def models(request):
    return _proxy(request, "models", "GET")
