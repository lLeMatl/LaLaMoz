"""پروکسی同源 هوش مصنوعی — کلید سرویس فقط سمت سرور می‌ماند.

فقط دو مسیر مجاز است (جلوگیری از SSRF): chat/completions و models.
اگر کاربر کلید شخصی خودش را فرستاده باشد همان فوروارد می‌شود؛
وگرنه کلید سرور (env) اضافه می‌شود. پاسخ جریانی (SSE) نیز عبور داده می‌شود.
"""
import json
import logging
import re
import threading
import time
from urllib.parse import urlsplit

import httpx
from django.conf import settings
from django.http import HttpResponse, JsonResponse, StreamingHttpResponse
from django.middleware.csrf import CsrfViewMiddleware
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import ParseError
from rest_framework.permissions import AllowAny
from . import cache as ai_cache
from . import ratelimit
from apps.core.fa_policy import PERSIAN_LANGUAGE_POLICY, with_persian_policy
from .keys import KEY_FAILURE_STATUSES, has_next_model, is_key_failure, pool

logger = logging.getLogger(__name__)


def _secure_ai_base(value: str) -> str:
    """فقط HTTPS برای مقصدهای راه‌دور؛ HTTP فقط برای loopback توسعه/آزمون."""
    raw = str(value or "").strip().rstrip("/")
    if not raw:
        return ""
    try:
        parsed = urlsplit(raw)
        if not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
            return ""
        scheme = parsed.scheme.lower()
        if scheme == "https":
            return raw
        if scheme == "http" and parsed.hostname.lower() in {"127.0.0.1", "localhost", "::1"}:
            return raw
    except ValueError:
        return ""
    return ""


def _public_speech_csrf_rejection(request):
    """DRF api_view is csrf_exempt by design; explicitly protect anonymous speech POSTs."""
    django_request = getattr(request, "_request", request)
    middleware = CsrfViewMiddleware(lambda inner_request: None)
    middleware.process_request(django_request)
    rejection = middleware.process_view(django_request, lambda inner_request: None, (), {})
    if rejection is not None:
        return JsonResponse(
            {"detail": "توکن CSRF نامعتبر یا غایب است.", "code": "csrf_failed"},
            status=403,
        )
    return None


def _enforce_persian_language_policy(payload: dict) -> None:
    """قانون فارسی را در لایهٔ سرور روی همهٔ مدل‌ها و fallbackها تحمیل کن."""
    messages = payload.get("messages")
    if not isinstance(messages, list):
        messages = []
        payload["messages"] = messages
    for index in range(len(messages) - 1, -1, -1):
        message = messages[index]
        if isinstance(message, dict) and message.get("role") == "system":
            content = message.get("content")
            if isinstance(content, str):
                message["content"] = with_persian_policy(content)
                return
            break
    messages.insert(0, {"role": "system", "content": PERSIAN_LANGUAGE_POLICY})


# چند مدلِ اول زنجیره در یک درخواست امتحان شود (پیش‌فرض بودجه: کلیدها × این عدد).
_DEFAULT_MODEL_TRIES = 2

# ── کلاینت ماندگار httpx (اتصال TCP/TLS دوباره استفاده می‌شود) ──
# ساخت Client تازه در هر درخواست یعنی handshake تازه در هر پیام؛ با کلاینت
# ماندگارِ هر thread، اتصال گرم می‌ماند و زمان انتظار اول (TTFT) خیلی کمتر
# می‌شود. thread-local تا هیچ اتصالی بین threadها شریک نشود.
_local = threading.local()


def _client_for(timeout: httpx.Timeout) -> httpx.Client:
    clients = getattr(_local, "clients", None)
    if clients is None:
        clients = {}
        _local.clients = clients
    key = f"{timeout.connect}/{timeout.read}/{timeout.write}/{timeout.pool}"
    client = clients.get(key)
    if client is None:
        client = httpx.Client(
            timeout=timeout,
            follow_redirects=False,
            limits=httpx.Limits(max_keepalive_connections=20, max_connections=50),
        )
        clients[key] = client
    return client


def _is_chat(payload) -> bool:
    """گفت‌وگوی آزاد = بدون ابزار. این مسیر باید سریع بمیرد/سریع جواب بگیرد."""
    return isinstance(payload, dict) and not payload.get("tools")


def _disabled_response():
    return JsonResponse(
        {"detail": "پروکسی هوش مصنوعی روی سرور فعال نیست.", "code": "ai_proxy_disabled"},
        status=503,
    )


def _client_key(request):
    """کلید شخصی کاربر (اگر فرستاده باشد) — همیشه بر استخر سرور مقدم است."""
    header = request.headers.get("Authorization", "")
    if header.startswith("Bearer ") and 8 < len(header) < 500:
        return header[len("Bearer "):].strip()
    return ""


def _server_keys():
    """کلیدهای سرور — منبع واحد حقیقت برای پروکسی و /health.

    استخر (`AI_UPSTREAM_KEYS`/`_FILE`) در settings ساخته می‌شود و تک‌کلید قدیمی
    (`AI_UPSTREAM_KEY`) هم همان‌جا و با حذف تکرار به آن اضافه می‌شود؛ اینجا فقط خوانده
    می‌شود تا هیچ‌وقت کلید تکراری/ناشناخته به استخر اضافه نشود.
    """
    return [k for k in (getattr(settings, "AI_UPSTREAM_KEYS", []) or []) if k]


def _auth_headers_with(key):
    headers = {"Accept": "application/json"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    return headers


def _configured_server_provider():
    """ارائه‌دهندهٔ اختصاصی OpenAI-compatible؛ مستقل از استخر Coarena."""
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


def _configured_provider_models(primary):
    """مدل اصلی همیشه اول؛ سپس فقط مدل‌های پشتیبانِ صریحاً پیکربندی‌شده."""
    configured = [primary] + list(getattr(settings, "AI_MODEL_FALLBACKS", []) or [])
    result = []
    seen = set()
    for item in configured:
        model = str(item or "").strip()
        if model and model.lower() not in seen:
            seen.add(model.lower())
            result.append(model)
    return result


def _model_candidates(payload):
    """زنجیرهٔ مدل برای تلاش‌ها.

    - مدل خواستهٔ کلاینت اول (اگر فرستاده باشد).
    - سپس `AI_MODEL_FALLBACKS` اگر دستی ست شده باشد؛ وگرنه زنجیرهٔ پیش‌فرض فهرست رسمی
      Coarena از فایل `keys.py` (۳۳ مدل، خانواده‌های مختلف).
    - `AI_MODEL_STRICT=1` یعنی مدل کلاینت را هرگز عوض نکن (فقط همان مدل).
    """
    from .keys import default_model_chain

    wanted = ""
    if isinstance(payload, dict):
        raw = payload.get("model")
        if isinstance(raw, str) and raw.strip():
            wanted = raw.strip()

    if getattr(settings, "AI_MODEL_STRICT", False):
        return [wanted] if wanted else []

    preferred = getattr(settings, "AI_PREFERRED_MODEL", "") or ""
    explicit = list(getattr(settings, "AI_MODEL_FALLBACKS", []) or [])

    models = []
    if wanted:
        models.append(wanted)
    if explicit:
        models += explicit                       # زنجیرهٔ دستی کاربر
        if preferred and preferred.lower() not in {m.lower() for m in models}:
            models.append(preferred)
    else:
        models += default_model_chain(preferred)  # زنجیرهٔ کامل رسمی

    seen, out = set(), []
    for m in models:
        if m and m.lower() not in seen:
            seen.add(m.lower())
            out.append(m)
    return out


def _cap_chain(chain, keys_len):
    """سقف تلاش برای «مدل ذخیره».

    صاحب محصول خواسته کل زنجیرهٔ ۳۲ مدلی امتحان شود، پس پیش‌فرض ۰ = بدون سقف.
    اگر کسی خواست پاسخ سریع‌تر بمیرد، `AI_MAX_MODEL_TRIES=3` بگذارد.
    """
    limit = int(getattr(settings, "AI_MAX_MODEL_TRIES", 0) or 0)
    return chain[:limit] if limit > 0 else chain


def _with_model(body: bytes, model: str) -> bytes:
    try:
        parsed = json.loads(body)
    except (ValueError, UnicodeDecodeError):
        return body
    if not isinstance(parsed, dict):
        return body
    parsed["model"] = model
    return json.dumps(parsed, ensure_ascii=False).encode()


def _send_once(client, method, url, body, headers):
    """یک تلاش به بالادست. پاسخ کامل (نه جریانی) برمی‌گرداند تا بتوان روی کد خطا تصمیم گرفت."""
    req = client.build_request(method, url, content=body, headers=headers)
    upstream = client.send(req, stream=True)
    try:
        # برای SSE باید جریان زنده بماند؛ فوراً body را نمی‌خوانیم.
        if "text/event-stream" in upstream.headers.get("content-type", ""):
            return upstream, None
        return upstream, upstream.read()
    except Exception:
        upstream.close()
        raise


def _attempt_plan(payload, keys, client_key):
    """(کلید، مدل) به ترتیب: اول همهٔ کلیدها با مدل ترجیحی، بعد مدل بعدی.

    منطق: اگر کلید ۱ سهمیه‌اش تمام شده، *همان مدل* باید با کلید ۲ امتحان شود؛ مدل عوض
    کردن زودتر فقط کیفیت را پایین می‌آورد.

    استثنا (کلید خود کاربر): failsafeِ کلیدی معنا ندارد، ولی *زنجیرهٔ مدل* باید طی
    شود — چون مدل را رابط کاربری انتخاب کرده (پیش‌فرض gemini-3-8-flash)، نه خودش، و
    403 بالادست برای یک مدلِ غیرمجاز نباید کل چت را با پیام گمراه‌کنندهٔ «کلید نامعتبر»
    بکشد. بودجه پیش‌فرض: ۴ مدل (قابل تنظیم با AI_MAX_ATTEMPTS).
    """
    models = _model_candidates(payload) if payload else []
    if not models:
        models = [None]                  # مدل خواستهٔ کلاینت دست‌نخورده می‌ماند
    if client_key:
        cap = int(getattr(settings, "AI_MAX_ATTEMPTS", 0) or 4)
        return [(client_key, m) for m in models[: max(cap, 1)]]
    ordered = pool.order(keys)
    models = _cap_chain(models, len(ordered))
    plan = [(key, model) for model in models for key in ordered]
    # بودجهٔ تلاش پیش‌فرض = «یک دور کامل کلیدها × ۲ مدل»، نه کل زنجیره.
    # با ۹ کلید و ۳۳ مدل، بودجهٔ قبلی (طول کامل plan) در بدترین حالت ۲۹۷ درخواست
    # به بالادست می‌زد؛ با timeout ۱۲۰ ثانیه‌ای سقف نظری یک پیام کاربر ~۱۰ ساعت بود.
    explicit = int(getattr(settings, "AI_MAX_ATTEMPTS", 0) or 0)
    limit = explicit or (len(ordered) * _DEFAULT_MODEL_TRIES)
    # گفت‌وگوی آزاد (بدون ابزار) نباید زنجیرهٔ کامل را بچرخد: حداکثر یک دور کامل
    # کلیدها (با حداقل ۴ تلاش برای fallback مدل) کافی است تا کاربر سریع جواب بگیرد
    # یا خطای صادقانه ببیند، نه دقیقه‌ها صبر کند. سقف صریح اپراتور همیشه می‌برد.
    if _is_chat(payload) and not explicit:
        limit = min(limit, max(len(ordered), int(getattr(settings, "AI_CHAT_MAX_ATTEMPTS", 4) or 4)))
    return plan[: max(limit, 1)]


def _send_headers(key: str, model, body: bytes):
    """سرآیند و بدنهٔ یک تلاش — مشترک بین مسیر عادی و مسیر موازی."""
    headers = _auth_headers_with(key)
    send_body = body
    headers["Content-Type"] = "application/json"
    if model:
        send_body = _with_model(body, model)
    return headers, send_body


def _key_label(key: str) -> str:
    return f"key…{key[-4:]}" if key else "no-key"


def _parallel_chat_race(client, method, url, body, keys, models, *, hedge_after_ms):
    """مسابقهٔ موازی چند کلید برای **گفت‌وگوی آزاد** (اولین پاسخ برنده است).

    چرا: در حالت صف، اگر کلید اول ۴۲۹ بدهد یا کند باشد، کاربر تا پایان مهلتِ
    همان کلید منتظر می‌ماند و بعد کلید بعدی امتحان می‌شود. با hedging، «کلید بعدی»
    فقط با چند صد میلی‌ثانیه تأخیر شروع می‌شود و هرکدام اول جواب داد همان به
    کاربر می‌رود.

    ایمنی:
      - فقط برای چت بدون ابزار؛ مسیر ابزار صف می‌ماند (tool_call تکراری نسازد).
      - حداکثر `AI_PARALLEL_KEYS` (پیش‌فرض ۲) درخواست هم‌زمان.
      - برنده = اولین 2xx؛ بازنده‌ها بسته و **جریمه نمی‌شوند**.
      - کلید خطادار/کند مثل مسیر عادی سرد می‌شود.

    خروجی: (outcome یا None, نتایج، خطاها) — خطاها = [(status, content, ctype, label)]
    """
    from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

    def attempt(key, model):
        lease_token = pool.reserve(
            key,
            max_inflight=min(2, max(1, int(getattr(settings, "AI_KEY_MAX_CONCURRENT", 2) or 2))),
            lease_seconds=min(float(getattr(settings, "AI_PROXY_TIMEOUT", 30) or 30), float(getattr(settings, "AI_CHAT_TIMEOUT", 30) or 30)) + 10.0,
        )
        if lease_token is None:
            # ThreadPoolExecutor workerها connection محلی Django دارند؛ آن را
            # پیش از خروج ببند تا test DB و worker pool اتصال یتیم نگه ندارند.
            from django.db import connections
            connections.close_all()
            return {"key": key, "model": model, "busy": True}
        try:
            headers, send_body = _send_headers(key, model, body)
            try:
                response, content = _send_once(client, method, url, send_body, headers)
                # پاسخ کامل خوانده شده است؛ فقط SSE تا بسته‌شدن جریان رزرو را نگه می‌دارد.
                if content is not None:
                    pool.release(lease_token)
                    lease_token = None
                return {"key": key, "model": model, "response": response,
                        "content": content, "status": response.status_code,
                        "lease_token": lease_token}
            except httpx.TimeoutException:
                pool.release(lease_token)
                return {"key": key, "model": model, "timeout": True}
            except httpx.HTTPError:
                pool.release(lease_token)
                return {"key": key, "model": model, "connect": True}
        finally:
            # هر worker اتصال دیتابیس خودش را پس از اتمام رزرو آزاد می‌کند.
            from django.db import connections
            connections.close_all()

    queue = [(k, m) for m in models for k in keys]
    if not queue:
        return None, []

    window = max(1, int(getattr(settings, "AI_PARALLEL_KEYS", 2) or 2))
    hedge = max(0.0, float(hedge_after_ms)) / 1000.0
    results, errors = [], []

    # ⚠️ عمداً بدون `with`: خروج از `with` در ThreadPoolExecutor منتظر **پایان همهٔ**
    # تسک‌ها می‌ماند (shutdown(wait=True)) و برندهٔ سریع تا اتمام کلیدِ کند معطل
    # می‌شد — همان چیزی که مسابقه باید حذف کند. پس خودمان مدیریت می‌کنیم و در
    # پایان (بعد از برگشت برنده یا اتمام صف) صریحاً shutdown(wait=False) می‌زنیم.
    if True:
        pool_exec = ThreadPoolExecutor(max_workers=window, thread_name_prefix="ai-race")

        def launch():
            key, model = queue.pop(0)
            future = pool_exec.submit(attempt, key, model)
            pending[future] = (key, model)

        pending = {}
        launch()                                   # همیشه با یک کلید شروع می‌کنیم
        last_launch = time.monotonic()

        while pending:
            # کلید بعدی فقط اگر مدتی گذشته و ظرفیت داریم (hedging)
            if queue and len(pending) < window:
                wait_for = max(0.0, hedge - (time.monotonic() - last_launch))
            else:
                wait_for = None
            done, _ = wait(list(pending), timeout=wait_for, return_when=FIRST_COMPLETED)

            if not done:
                if queue and len(pending) < window:
                    launch()
                    last_launch = time.monotonic()
                continue

            for future in done:
                key, model = pending.pop(future)
                try:
                    outcome = future.result()
                except Exception:  # noqa: BLE001
                    outcome = {"key": key, "model": model, "connect": True}
                results.append(outcome)
                label = _key_label(key)

                if outcome.get("busy"):
                    continue
                if outcome.get("timeout"):
                    if key:
                        pool.penalize(key, 504, cooldown=settings.AI_KEY_COOLDOWN,
                                      cap=settings.AI_KEY_COOLDOWN_MAX)
                    continue
                if outcome.get("connect"):
                    if key:
                        pool.penalize(key, 502, cooldown=settings.AI_KEY_COOLDOWN,
                                      cap=settings.AI_KEY_COOLDOWN_MAX)
                    continue

                status = outcome["status"]
                if 200 <= status < 300:
                    if key:
                        pool.reward(key)
                    for other in pending:          # بازنده‌ها بسته می‌شوند
                        other.cancel()
                    pool_exec.shutdown(wait=False)
                    return outcome, results, errors

                if key and status in KEY_FAILURE_STATUSES:
                    pool.penalize(key, status, cooldown=settings.AI_KEY_COOLDOWN,
                                  cap=settings.AI_KEY_COOLDOWN_MAX)
                elif key:
                    pool.reward(key)
                response = outcome.get("response")
                if response is not None:
                    content = outcome.get("content")
                    if content is None:
                        try:
                            content = response.read()
                        except Exception:  # noqa: BLE001
                            content = b""
                    errors.append((status, content,
                                   response.headers.get("content-type", "application/json"),
                                   label))
                    try:
                        response.close()
                    except Exception:  # noqa: BLE001
                        pass
                    pool.release(outcome.get("lease_token"))

            if queue and len(pending) < window:
                launch()
                last_launch = time.monotonic()

    pool_exec.shutdown(wait=False)
    return None, results, errors


def _proxy(request, path: str, method: str):
    if not settings.AI_PROXY_ENABLED:
        return _disabled_response()

    # ── لایهٔ اول: سقف per-IP (دقیقه لغزان + روز) — قبل از هر پردازشی ──
    denied = ratelimit.check_ip(request)
    if denied:
        return denied

    raw_legacy_base = str(getattr(settings, "AI_UPSTREAM_BASE", "") or "").strip()
    base = _secure_ai_base(raw_legacy_base)
    url = f"{base}/{path}" if base else ""
    body = None
    payload = None
    cache_token = ""      # توکن کش (فقط درخواست‌هایی که cache_key دارند)
    cache_label = ""      # برچسب کوتاه برای ردیف کش (بدون دادهٔ حساس)
    if method == "POST":
        # اندازهٔ اعلام‌شده قبل از هر پردازشی؛ بعد از پارس، بایت واقعی دوباره سنجیده می‌شود.
        try:
            declared = int(request.META.get("CONTENT_LENGTH") or 0)
        except (TypeError, ValueError):
            declared = 0
        if declared > settings.AI_PROXY_MAX_BODY:
            return JsonResponse(
                {"detail": "بدنهٔ درخواست بیش از حد بزرگ است.", "code": "body_too_large"},
                status=413,
            )
        if "json" not in (request.content_type or ""):
            return JsonResponse(
                {"detail": "ساختار JSON معتبر نیست.", "code": "bad_json"}, status=400
            )
        # پارس با DRF (کش‌شده): برخلاف request.body، بعد از خواندنِ stream توسط
        # بررسی CSRF هم سالم کار می‌کند (وگرنه در production هر POST ناشناس 500 می‌شد).
        try:
            payload = request.data
        except ParseError:
            return JsonResponse(
                {"detail": "ساختار JSON معتبر نیست.", "code": "bad_json"}, status=400
            )
        if not isinstance(payload, dict):
            return JsonResponse(
                {"detail": "ساختار JSON معتبر نیست.", "code": "bad_json"}, status=400
            )
        messages = payload.get("messages")
        if messages is not None and not isinstance(messages, list):
            return JsonResponse(
                {"detail": "فیلد messages باید لیستی از پیام‌ها باشد.", "code": "bad_payload"},
                status=400,
            )
        if path == "chat/completions":
            _enforce_persian_language_policy(payload)
        body = json.dumps(payload, ensure_ascii=False).encode("utf8")
        if len(body) > settings.AI_PROXY_MAX_BODY:
            return JsonResponse(
                {"detail": "بدنهٔ درخواست بیش از حد بزرگ است.", "code": "body_too_large"},
                status=413,
            )
        # ── کش پاسخ (لایهٔ «دفعات بعد از دادهٔ ذخیره‌شده») ──
        # cache_key فقط سمت کلاینت (مثلاً بازی) می‌آید؛ به بالادست فرستاده نمی‌شود.
        # توکن شامل بدنه هم هست ⇒ تغییر پیام‌ها = کلید جدید (پاسخ هیچ‌وقت کهنه نمی‌شود).
        raw_ck = payload.pop("cache_key", None)
        if isinstance(raw_ck, str) and raw_ck.strip() and not payload.get("stream"):
            cache_label = raw_ck.strip()[:80]
            body = json.dumps(payload, ensure_ascii=False).encode("utf8")
            if len(body) > settings.AI_PROXY_MAX_BODY:
                return JsonResponse(
                    {"detail": "بدنهٔ درخواست بیش از حد بزرگ است.", "code": "body_too_large"},
                    status=413,
                )
            cache_token = ai_cache.make_token(cache_label, path, body)

    keys = _server_keys() if base else []
    client_key = _client_key(request)
    if client_key and not base:
        return JsonResponse(
            {"detail": "نشانی امن HTTPS برای اتصال به ارائه‌دهنده تنظیم نشده است.", "code": "ai_insecure_upstream"},
            status=503,
        )
    # ── لایهٔ دوم: سقف سراسری سرور — فقط وقتی کلید سرور مصرف می‌شود ──
    denied = ratelimit.check_global(uses_server_key=not client_key)
    if denied:
        return denied
    server_provider = _configured_server_provider()
    if raw_legacy_base and not base and not server_provider:
        return JsonResponse(
            {"detail": "اتصال AI فقط با HTTPS مجاز است؛ نشانی HTTP ناامن است.", "code": "ai_insecure_upstream"},
            status=503,
        )
    if not client_key and not keys and not server_provider and method == "POST":
        return JsonResponse(
            {"detail": "هیچ کلید بالادستی روی سرور تنظیم نشده است.", "code": "ai_no_keys"},
            status=503,
        )
    if not keys and not server_provider and method == "GET":
        return JsonResponse(
            {"detail": "هیچ کلید بالادستی روی سرور تنظیم نشده است.", "code": "ai_no_keys"},
            status=503,
        )

    # ── لایهٔ کش: پاسخ ذخیره‌شده — قبل از بررسی «درخواست تکراری» تا درخواستِ
    # یکسانِ پیاپی (مثلاً retry بازی) به‌جای 429 همان پاسخ تازه را بگیرد ──
    if cache_token:
        cached_payload = ai_cache.get(cache_token)
        if cached_payload is not None:
            resp = HttpResponse(cached_payload, status=200, content_type="application/json")
            resp["X-AI-Cache"] = "HIT"
            return resp

    # ── لایهٔ سوم: درخواست تکراری (هش IP+بدنه، پنجرهٔ کوتاه) ──
    # عمداً بعد از همهٔ ردشدن‌های قطعی (پارس/پیام/سهمیه/کلید) گذاشته می‌شود:
    # نشان تکرار فقط باید پاسخ‌هایی را پوشش دهد که واقعاً به بالادست رفته‌اند؛
    # وگرنه شکستِ همان درخواست، تلاش مجددِ مشروعِ فرانت را 429 می‌کرد.
    denied = ratelimit.check_duplicate(request, body)
    if denied:
        return denied

    # گفت‌وگوی آزاد مهلت کوتاه‌تری دارد تا اگر بالادست کند بود، سریع به کلید
    # بعدی برویم؛ مسیر ابزار (تولید بلند) مهلت کامل را نگه می‌دارد.
    if method == "POST" and _is_chat(payload):
        total = min(float(settings.AI_PROXY_TIMEOUT),
                    float(getattr(settings, "AI_CHAT_TIMEOUT", 30.0) or 30.0))
    else:
        total = float(settings.AI_PROXY_TIMEOUT)
    timeout = httpx.Timeout(total, connect=15.0)
    plan = _attempt_plan(payload, keys, client_key) if method == "POST" else [(k, None) for k in pool.order(keys)]
    started_at = time.monotonic()

    # ترتیب قطعی: puta (AI_MODEL) همیشه اول؛ سپس AI_MODEL_FALLBACKS؛ بعد استخر Coarena.
    # مدل ارسالی مرورگر اجازهٔ جلو زدن از مدل اصلی را ندارد.
    primary_error = None
    if server_provider and not client_key:
        provider_key, provider_base, provider_model, auth_scheme = server_provider
        provider_url = f"{provider_base}/{path}"
        provider_headers = {
            "Accept": "application/json",
            "Authorization": f"{auth_scheme} {provider_key}",
        }
        provider_models = _configured_provider_models(provider_model) if method == "POST" and path == "chat/completions" else [provider_model]
        for candidate_model in provider_models:
            provider_body = body
            if method == "POST":
                provider_headers["Content-Type"] = "application/json"
                if path == "chat/completions":
                    provider_body = _with_model(body, candidate_model)

            provider_lease = pool.reserve(
                provider_key,
                max_inflight=min(2, max(1, int(getattr(settings, "AI_KEY_MAX_CONCURRENT", 2) or 2))),
                lease_seconds=total + 10.0,
            )
            if provider_lease is None:
                primary_error = ("response", 503, b'{"detail":"AI provider is busy","code":"ai_provider_busy"}',
                                 "application/json")
                logger.warning("primary AI provider concurrency limit reached")
                break

            provider_client = _client_for(timeout)
            try:
                provider_upstream, provider_content = _send_once(
                    provider_client, method, provider_url, provider_body, provider_headers
                )
            except httpx.TimeoutException:
                pool.release(provider_lease)
                pool.penalize(provider_key, 504, cooldown=settings.AI_KEY_COOLDOWN,
                              cap=settings.AI_KEY_COOLDOWN_MAX)
                primary_error = ("timeout",)
                logger.warning("primary AI provider timed out on model %s", candidate_model)
                continue
            except httpx.HTTPError:
                pool.release(provider_lease)
                pool.penalize(provider_key, 502, cooldown=settings.AI_KEY_COOLDOWN,
                              cap=settings.AI_KEY_COOLDOWN_MAX)
                primary_error = ("connect",)
                logger.warning("primary AI provider connection failed on model %s", candidate_model)
                continue

            provider_status = provider_upstream.status_code
            provider_ctype = provider_upstream.headers.get("content-type", "application/json")
            if provider_content is None and 200 <= provider_status < 300:
                pool.reward(provider_key)
                def stream_primary_provider():
                    try:
                        for chunk in provider_upstream.iter_bytes(chunk_size=4096):
                            if not pool.renew(provider_lease, lease_seconds=total + 10.0):
                                raise RuntimeError("AI provider concurrency lease was lost")
                            yield chunk
                    finally:
                        provider_upstream.close()
                        pool.release(provider_lease)

                response = StreamingHttpResponse(
                    stream_primary_provider(), status=provider_status, content_type=provider_ctype
                )
                response["Cache-Control"] = "no-cache"
                response["X-Accel-Buffering"] = "no"
                response["X-AI-Provider"] = "configured"
                if path == "chat/completions":
                    response["X-AI-Model"] = candidate_model
                return response

            pool.release(provider_lease)
            if 200 <= provider_status < 300:
                pool.reward(provider_key)
                provider_upstream.close()
                response = HttpResponse(provider_content, status=provider_status,
                                         content_type=provider_ctype)
                response["X-AI-Provider"] = "configured"
                if path == "chat/completions":
                    response["X-AI-Model"] = candidate_model
                response["X-AI-Time-Ms"] = str(int((time.monotonic() - started_at) * 1000))
                if cache_token and provider_content and ai_cache.store(
                    cache_token, provider_content, label=cache_label
                ):
                    response["X-AI-Cache"] = "STORE"
                return response

            provider_error_body = (
                provider_content if provider_content is not None else provider_upstream.read()
            )
            provider_upstream.close()
            if is_key_failure(provider_status):
                pool.penalize(provider_key, provider_status,
                              cooldown=settings.AI_KEY_COOLDOWN,
                              cap=settings.AI_KEY_COOLDOWN_MAX)
            primary_error = ("response", provider_status, provider_error_body, provider_ctype)
            logger.warning(
                "primary AI provider returned status %s for model %s; trying next model/provider",
                provider_status, candidate_model,
            )

    # اگر استخر قدیمی تنظیم نشده، خطای provider اصلی را شفاف برگردان؛ درخواست بی‌صدا گم نشود.
    if not client_key and not keys and primary_error:
        if primary_error[0] == "response":
            _kind, status, error_body, error_type = primary_error
            return HttpResponse(error_body, status=status, content_type=error_type)
        if primary_error[0] == "timeout":
            return JsonResponse({"detail": "سرویس هوش مصنوعی پاسخ نداد؛ دوباره تلاش کن.",
                                 "code": "ai_timeout"}, status=504)
        if primary_error[0] == "connect":
            return JsonResponse({"detail": "اتصال به سرویس هوش مصنوعی برقرار نشد.",
                                 "code": "ai_upstream_error"}, status=502)
        return JsonResponse({"detail": "سرویس هوش مصنوعی موقتاً مشغول است.",
                             "code": "ai_provider_busy"}, status=503)

    # اگر provider اصلی زمان مصرف کرده، فقط زمان باقی‌مانده به مسیر پشتیبان داده شود.
    remaining_timeout = max(0.1, total - (time.monotonic() - started_at))
    timeout = httpx.Timeout(remaining_timeout, connect=min(15.0, remaining_timeout))
    # ── مسیر سریع چت: مسابقهٔ موازی کلیدها (به‌جای صف) ──
    # فقط برای POST چت بدون ابزار و وقتی اپراتور خاموش نکرده باشد.
    race_enabled = (method == "POST" and not client_key and _is_chat(payload)
                    and int(getattr(settings, "AI_PARALLEL_KEYS", 2) or 0) > 1)
    if race_enabled:
        race_keys = []
        for key, _model in plan:
            if key and key not in race_keys:
                race_keys.append(key)
        race_models = []
        for _key, model in plan:
            if model and model not in race_models:
                race_models.append(model)
        if not race_models:
            race_models = [None]
        # ترتیب کلیدهای مسابقه دقیقاً از برنامهٔ `_attempt_plan` می‌آید (کلید گرم
        # اول). `order()` دوباره صدا زده نمی‌شود تا پایهٔ چرخش جابه‌جا نشود.
        if race_keys and race_keys[0] != plan[0][0]:
            first = plan[0][0]
            race_keys = [first] + [k for k in race_keys if k != first]
        # بودجهٔ تلاش همان بودجهٔ `_attempt_plan` است: مسابقه نباید از سقفِ
        # تعیین‌شده (تعداد کلید × مدل‌های بادجت‌شده) بیشتر به بالادست بزند.
        budget = max(1, len(plan))
        race_models = race_models[: max(1, budget // max(1, len(race_keys)))]
        if len(race_keys) > 1:
            winner, race_results, race_errors = _parallel_chat_race(
                _client_for(timeout), method, url, body, race_keys, race_models,
                hedge_after_ms=getattr(settings, "AI_HEDGE_AFTER_MS", 700),
            )
            if winner is not None:
                upstream = winner["response"]
                content = winner.get("content")
                ctype = upstream.headers.get("content-type", "application/json")
                key = winner.get("key") or ""
                model = winner.get("model")
                if content is None:  # SSE از این مسیر عبور نمی‌کند (stream=True پیام ابزار دارد)
                    lease_token = winner.get("lease_token")
                    def stream_race():
                        try:
                            for chunk in upstream.iter_bytes(chunk_size=4096):
                                if lease_token and not pool.renew(
                                    lease_token,
                                    lease_seconds=min(
                                        float(getattr(settings, "AI_PROXY_TIMEOUT", 30) or 30),
                                        float(getattr(settings, "AI_CHAT_TIMEOUT", 30) or 30),
                                    ) + 10.0,
                                ):
                                    raise RuntimeError("AI key concurrency lease was lost")
                                yield chunk
                        finally:
                            upstream.close()
                            pool.release(lease_token)
                    resp = StreamingHttpResponse(stream_race(), status=upstream.status_code,
                                                 content_type=ctype)
                    resp["Cache-Control"] = "no-cache"
                    resp["X-Accel-Buffering"] = "no"
                    return resp
                upstream.close()
                resp = HttpResponse(content, status=upstream.status_code, content_type=ctype)
                resp["X-AI-Key"] = ("key-" + key[-4:]) if key else "no-key"
                resp["X-AI-Attempts"] = str(len(race_results))
                resp["X-AI-Mode"] = "race"
                resp["X-AI-Time-Ms"] = str(int((time.monotonic() - started_at) * 1000))
                if model:
                    resp["X-AI-Model"] = model
                if cache_token and content and ai_cache.store(cache_token, content, label=cache_label):
                    resp["X-AI-Cache"] = "STORE"
                return resp
            # مسابقه موفق نشد: پاسخ‌ها همان‌طور که مسیر صف می‌ساخت برگردانده می‌شوند
            # (خطای همهٔ کلیدها → 503 قابل‌اقدام؛ خطای یک کلید → همان پاسخ بالادست).
            ratelimit.clear_duplicate(request, body)
            tried = [{"key": _key_label(r.get("key", "")), "model": r.get("model"),
                      "status": r.get("status")} for r in race_results]
            logger.warning("AI proxy: race failed for every key: %s", tried)
            if race_errors:
                status, err_body, err_ctype, _label = race_errors[-1]
                if is_key_failure(status) and len(keys) > 1 and len(race_keys) >= len(keys):
                    return JsonResponse(
                        {"detail": "همهٔ کلیدهای هوش مصنوعی در حال استراحت‌اند؛ چند لحظه بعد دوباره تلاش کن.",
                         "code": "ai_all_keys_failed", "attempts": len(tried)},
                        status=503,
                    )
                resp = HttpResponse(err_body, status=status, content_type=err_ctype)
                resp["X-AI-Attempts"] = str(len(tried))
                resp["X-AI-Mode"] = "race"
                return resp
            if any(r.get("timeout") for r in race_results):
                return JsonResponse({"detail": "سرویس هوش مصنوعی پاسخ نداد؛ دوباره تلاش کن.",
                                     "code": "ai_timeout"}, status=504)
            if any(r.get("connect") for r in race_results):
                return JsonResponse({"detail": "اتصال به سرویس هوش مصنوعی برقرار نشد.",
                                     "code": "ai_upstream_error"}, status=502)
            return JsonResponse(
                {"detail": "هیچ‌کدام از کلیدهای هوش مصنوعی پاسخ ندادند؛ چند لحظه بعد دوباره تلاش کن.",
                 "code": "ai_all_keys_failed"},
                status=503,
            )
    # کلاینت ماندگار: اتصال گرم می‌ماند و handshake در هر پیام تکرار نمی‌شود.
    # بستن آن در finally ممنوع است (اتصال برای درخواست بعدی لازم است).
    client = _client_for(timeout)
    tried: list[dict] = []
    last_response = None
    last_kind = ""      # "timeout" | "connect" | ""
    try:
        for key, model in plan:
            if (not client_key and tried and key not in pool.available(keys)
                    and pool.available(keys)):
                continue      # این کلید تازه سرد شد؛ با کلید گرم ادامه بده
            headers = _auth_headers_with(key)
            send_body = body
            if method == "POST":
                headers["Content-Type"] = "application/json"
                if model:
                    send_body = _with_model(body, model)
            label = f"key…{key[-4:]}" if key else "no-key"
            lease_token = None
            if key and not client_key:
                lease_token = pool.reserve(
                    key,
                    max_inflight=min(2, max(1, int(getattr(settings, "AI_KEY_MAX_CONCURRENT", 2) or 2))),
                    lease_seconds=total + 10.0,
                )
                if lease_token is None:
                    tried.append({"key": label, "model": model, "busy": True})
                    continue
            try:
                upstream, content = _send_once(client, method, url, send_body, headers)
            except httpx.TimeoutException:
                pool.release(lease_token)
                last_kind = "timeout"
                tried.append({"key": label, "model": model, "status": 504})
                if key and not client_key:
                    pool.penalize(key, 504, cooldown=settings.AI_KEY_COOLDOWN,
                                  cap=settings.AI_KEY_COOLDOWN_MAX)
                continue
            except httpx.HTTPError:
                pool.release(lease_token)
                logger.warning("AI upstream connection error", exc_info=True)
                last_kind = "connect"
                tried.append({"key": label, "code": "connect"})
                if key and not client_key:
                    pool.penalize(key, 502, cooldown=settings.AI_KEY_COOLDOWN,
                                  cap=settings.AI_KEY_COOLDOWN_MAX)
                continue

            # پاسخ‌های غیرجریانی همین‌جا کامل خوانده شده‌اند؛ رزرو آزاد شود.
            if content is not None:
                pool.release(lease_token)
                lease_token = None
            status = upstream.status_code

            # ── پاسخ موفق: کلید گرم می‌شود و پاسخ (جریانی یا کامل) به کاربر می‌رود ──
            if 200 <= status < 300:
                if key and not client_key:
                    pool.reward(key)
                ctype = upstream.headers.get("content-type", "application/json")
                if content is None:  # SSE
                    def stream():
                        try:
                            for chunk in upstream.iter_bytes(chunk_size=4096):
                                if lease_token and not pool.renew(
                                    lease_token, lease_seconds=total + 10.0
                                ):
                                    raise RuntimeError("AI key concurrency lease was lost")
                                yield chunk
                        finally:
                            upstream.close()
                            pool.release(lease_token)
                    resp = StreamingHttpResponse(stream(), status=status, content_type=ctype)
                    resp["Cache-Control"] = "no-cache"
                    resp["X-Accel-Buffering"] = "no"
                    return resp
                upstream.close()
                resp = HttpResponse(content, status=status, content_type=ctype)
                resp["X-AI-Key"] = ("key-" + key[-4:]) if key else "no-key"
                resp["X-AI-Attempts"] = str(len(tried) + 1)
                resp["X-AI-Time-Ms"] = str(int((time.monotonic() - started_at) * 1000))
                if model:
                    resp["X-AI-Model"] = model
                # ── ذخیره در کش برای دفعات بعد (فقط پاسخ کامل و کوچک) ──
                if cache_token and content and ai_cache.store(cache_token, content, label=cache_label):
                    resp["X-AI-Cache"] = "STORE"
                return resp

            # ── خطا: تصمیم بگیر تلاش بعدی؟ ──
            try:
                error_body = content if content is not None else upstream.read()
            finally:
                upstream.close()
                pool.release(lease_token)
            last_response = (status, error_body, upstream.headers.get("content-type", "application/json"))
            tried.append({"key": label, "model": model, "status": status})
            if client_key:
                # کلید کاربر: فقط خطاهای «مدل» (400/403/404/422) به مدل بعدیِ زنجیره
                # می‌روند؛ 401/402/429/5xx یعنی خودِ کلید یا سرویس → همان پاسخ مستقیم.
                if status in (400, 403, 404, 422):
                    continue
                break
            if is_key_failure(status):
                pool.penalize(key, status, cooldown=settings.AI_KEY_COOLDOWN,
                              cap=settings.AI_KEY_COOLDOWN_MAX)
                continue                                # کلید بعدی (همان مدل)
            if has_next_model(status):
                continue                                # همان کلید، مدل بعدی
            break                                       # خطای دیگر (مثلاً ۴۱۳/۵۰۰ بدنه): بازگردان
    finally:
        # کلاینت ماندگار است و عمداً بسته نمی‌شود؛ اتصال برای درخواست بعدی می‌ماند.
        pass

    if last_response is None:
        # نشان تکرار پاک می‌شود: هیچ پاسخ موفقی نگرفتیم، تلاش مجدد همان بدنه مجاز است.
        ratelimit.clear_duplicate(request, body)
        logger.warning("AI proxy: every key/model attempt failed: %s", tried)
        if last_kind == "timeout":
            return JsonResponse({"detail": "سرویس هوش مصنوعی پاسخ نداد؛ دوباره تلاش کن.",
                                 "code": "ai_timeout"}, status=504)
        if last_kind == "connect":
            return JsonResponse({"detail": "اتصال به سرویس هوش مصنوعی برقرار نشد.",
                                 "code": "ai_upstream_error"}, status=502)
        return JsonResponse(
            {"detail": "هیچ‌کدام از کلیدهای هوش مصنوعی پاسخ ندادند؛ چند لحظه بعد دوباره تلاش کن.",
             "code": "ai_all_keys_failed"},
            status=503,
        )
    status, error_body, ctype = last_response
    logger.info("AI proxy final error: %s", tried)
    # پاسخ بالادست خطا بود → نشان تکرار را نگه نداریم تا retry سمت فرانت کار کند.
    ratelimit.clear_duplicate(request, body)
    # فقط وقتی «همهٔ کلیدها» واقعاً امتحان شده‌اند این پیام را می‌دهیم؛ با یک کلید،
    # پاسخ بالادست (۴۲۹/۴۰۱) دست‌نخورده برمی‌گردد تا رفتار قبلی حفظ شود.
    if (not client_key and is_key_failure(status) and len(keys) > 1
            and len({t.get("key") for t in tried}) >= len(keys)):
        # همهٔ کلیدهای استخر جواب ندادند: پیام قابل‌اقدام، نه ۴۲۹ خام از یک کلید
        return JsonResponse(
            {"detail": "همهٔ کلیدهای هوش مصنوعی در حال استراحت‌اند؛ چند لحظه بعد دوباره تلاش کن.",
             "code": "ai_all_keys_failed", "attempts": len(tried)},
            status=503,
        )
    resp = HttpResponse(error_body, status=status, content_type=ctype)
    resp["X-AI-Attempts"] = str(len(tried))
    return resp


# بازدیدکنندهٔ بدون نشست می‌تواند استفاده کند؛ حفاظت = CSRF اجباری
# (CsrfSessionAuthentication روی درخواست‌های ناامن) + سهمیه‌های سمت سرور.
@api_view(["POST"])
@permission_classes([AllowAny])
def web_search(request):
    """جست‌وجوی واقعی وب برای هستهٔ AI (مسیر جایگزین فرانت).

    از همان سرویس مشترک core استفاده می‌کند؛ اگر هیچ سرویسی در دسترس نبود 503
    صادقانه برمی‌گردد، نه نتیجهٔ ساختگی. میزبان‌های ثابت، ضد SSRF.
    """
    from apps.core import websearch

    data = request.data if hasattr(request, "data") else {}
    query = data.get("query") if isinstance(data, dict) else None
    limit = data.get("limit") if isinstance(data, dict) else None
    if not isinstance(query, str) or not query.strip():
        return JsonResponse(
            {"detail": "عبارت جست‌وجو خالی است.", "code": "empty_query"}, status=400
        )
    if len(query) > 200:
        return JsonResponse(
            {"detail": "عبارت جست‌وجو خیلی طولانی است.", "code": "query_too_long"}, status=400
        )
    try:
        out = websearch.search_web(query, limit if isinstance(limit, int) else 5)
    except websearch.WebSearchUnavailable as exc:
        return JsonResponse(
            {"detail": str(exc), "code": "web_search_unavailable"}, status=503
        )
    return JsonResponse(out)


@api_view(["POST"])
@permission_classes([AllowAny])
def chat_completions(request):
    return _proxy(request, "chat/completions", "POST")


@api_view(["GET"])
@permission_classes([AllowAny])
def models(request):
    return _proxy(request, "models", "GET")

@api_view(["POST"])
@permission_classes([AllowAny])
def speech_synthesis(request):
    csrf_response = _public_speech_csrf_rejection(request)
    if csrf_response is not None:
        return csrf_response

    """تبدیل متن به گفتار با موتور محلی فارسی روی VPS؛ بدون کلید یا سرویس ابری."""
    text = request.data.get("text") if hasattr(request.data, "get") else None
    if not isinstance(text, str) or not text.strip():
        return JsonResponse(
            {"detail": "متن برای تبدیل به صدا خالی است.", "code": "empty_text"},
            status=400,
        )
    text = text.strip()
    if len(text) > 1800:
        return JsonResponse(
            {"detail": "متن برای تبدیل به صدا بیش از حد طولانی است.", "code": "text_too_long"},
            status=413,
        )

    denied = ratelimit.check_tts_ip(request)
    if denied:
        return denied

    # این کلاینت فقط به 127.0.0.1:8765 وصل می‌شود؛ هیچ TTS ابری فراخوانی نمی‌شود.
    from apps.arman import speech

    try:
        wav = speech.synthesize(text)
    except speech.SpeechBusy:
        return JsonResponse(
            {"detail": "موتور صدای محلی مشغول است؛ چند لحظه بعد دوباره تلاش کن.", "code": "speech_busy"},
            status=429,
        )
    except speech.SpeechUnavailable:
        return JsonResponse(
            {"detail": "موتور صدای محلی روی VPS در دسترس نیست.", "code": "local_tts_unavailable"},
            status=503,
        )
    except speech.SpeechError:
        return JsonResponse(
            {"detail": "ساخت صدای محلی ناموفق بود.", "code": "local_tts_failed"},
            status=502,
        )

    response = HttpResponse(wav, content_type="audio/wav")
    response["Cache-Control"] = "private, no-store"
    response["X-TTS-Mode"] = "local-vps"
    return response


@api_view(["POST"])
@permission_classes([AllowAny])
def speech_transcription(request):
    csrf_response = _public_speech_csrf_rejection(request)
    if csrf_response is not None:
        return csrf_response

    """تشخیص گفتار فارسی با Whisper خودمیزبان؛ فایل فقط به سرویس localhost می‌رسد."""
    upload = request.FILES.get("audio")
    if upload is None:
        return JsonResponse(
            {"detail": "فایل صوتی ارسال نشده است.", "code": "audio_required"},
            status=400,
        )

    max_bytes = int(getattr(settings, "AI_STT_MAX_AUDIO_BYTES", 1_500_000) or 1_500_000)
    try:
        declared = int(request.META.get("CONTENT_LENGTH") or 0)
    except (TypeError, ValueError):
        declared = 0
    if declared and declared > max_bytes + 64_000:
        return JsonResponse(
            {"detail": "فایل صوتی بزرگ‌تر از حد مجاز است.", "code": "audio_too_large"},
            status=413,
        )
    data = upload.read(max_bytes + 1)
    if len(data) > max_bytes:
        return JsonResponse(
            {"detail": "فایل صوتی بزرگ‌تر از حد مجاز است.", "code": "audio_too_large"},
            status=413,
        )
    if len(data) < 12:
        return JsonResponse(
            {"detail": "فرمت فایل صوتی پشتیبانی نمی‌شود.", "code": "bad_audio_format"},
            status=400,
        )
    if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
        mime = "audio/wav"
    elif data.startswith(b"\x1a\x45\xdf\xa3"):
        mime = "audio/webm"
    elif data.startswith(b"OggS"):
        mime = "audio/ogg"
    elif data[4:8] == b"ftyp":
        mime = "audio/mp4"
    else:
        return JsonResponse(
            {"detail": "فرمت فایل صوتی پشتیبانی نمی‌شود.", "code": "bad_audio_format"},
            status=400,
        )

    denied = ratelimit.check_stt_ip(request)
    if denied:
        return denied

    from apps.arman import speech

    try:
        transcript = speech.transcribe(data, mime)
    except speech.SpeechBusy:
        return JsonResponse(
            {"detail": "ظرفیت تشخیص گفتار محلی پر است؛ کمی بعد دوباره تلاش کن.", "code": "speech_capacity"},
            status=429,
        )
    except speech.SpeechUnavailable:
        return JsonResponse(
            {"detail": "Whisper محلی روی VPS در دسترس نیست.", "code": "local_stt_unavailable"},
            status=503,
        )
    except speech.SpeechError:
        return JsonResponse(
            {"detail": "تبدیل صدای محلی به متن ناموفق بود.", "code": "local_stt_failed"},
            status=502,
        )

    transcript = str(transcript or "").replace("\ufffd", "").strip()[:2000]
    if not transcript:
        return JsonResponse(
            {"detail": "گفتاری تشخیص داده نشد؛ واضح‌تر صحبت کن.", "code": "empty_transcript"},
            status=422,
        )
    response = JsonResponse({"text": transcript, "engine": "self-hosted-whisper"})
    response["Cache-Control"] = "private, no-store"
    response["X-STT-Mode"] = "local-vps"
    return response
