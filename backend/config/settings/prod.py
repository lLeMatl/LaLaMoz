"""Production (VPS): امنیت کامل، بدون دیباگ، پشت Nginx با TLS."""
from .base import *  # noqa: F401,F403
from .base import env
from django.core.exceptions import ImproperlyConfigured

DEBUG = False
ALLOWED_HOSTS = env.list("DJANGO_ALLOWED_HOSTS", default=[])
CSRF_TRUSTED_ORIGINS = env.list("DJANGO_CSRF_TRUSTED_ORIGINS", default=[])
SECRET_KEY = env("DJANGO_SECRET_KEY", default="").strip()  # بدون پیش‌فرض امن؛ نبود آن باید deploy را متوقف کند

# Fail closed: Django's deployment checks are easy to ignore; reject unsafe
# production configuration before serving a request instead.
if len(SECRET_KEY) < 50 or SECRET_KEY in {"dev-insecure-key-change-me", "__GENERATE_ME__"}:
    raise ImproperlyConfigured("DJANGO_SECRET_KEY must be a unique, random value of at least 50 characters.")
if not ALLOWED_HOSTS or "*" in ALLOWED_HOSTS:
    raise ImproperlyConfigured("DJANGO_ALLOWED_HOSTS must contain explicit hostnames; wildcards are unsafe in production.")

# Nginx TLS را خاتمه می‌دهد و X-Forwarded-Proto می‌فرستد
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
USE_X_FORWARDED_HOST = False

_ssl = env.bool("DJANGO_SSL", default=True)
SESSION_COOKIE_SECURE = _ssl
CSRF_COOKIE_SECURE = _ssl
# دامنهٔ کوکی‌ها (اختیاری): مثلاً `.lalamoz.ir` تا نشست بین apex و www مشترک شود.
# پیش‌فرض خالی = رفتار فعلی (کوکی فقط برای همان میزبان).
SESSION_COOKIE_DOMAIN = env("DJANGO_SESSION_COOKIE_DOMAIN", default=None) or None
CSRF_COOKIE_DOMAIN = env("DJANGO_CSRF_COOKIE_DOMAIN", default=None) or None
SECURE_SSL_REDIRECT = _ssl and env.bool("DJANGO_SECURE_SSL_REDIRECT", default=True)
SECURE_HSTS_SECONDS = 60 * 60 * 24 * 365 if _ssl else 0
SECURE_HSTS_INCLUDE_SUBDOMAINS = _ssl
SECURE_HSTS_PRELOAD = _ssl
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
X_FRAME_OPTIONS = "DENY"

SERVE_FRONTEND = env.bool("SERVE_FRONTEND", default=False)  # در VPS: Nginx

# ادمین فقط از مسیر استاندارد؛ کوکی ادمین جدا
ADMIN_URL = env("DJANGO_ADMIN_URL", default="admin/")
