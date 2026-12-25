"""Production (VPS): امنیت کامل، بدون دیباگ، پشت Nginx با TLS."""
from .base import *  # noqa: F401,F403
from .base import env

DEBUG = False
ALLOWED_HOSTS = env.list("DJANGO_ALLOWED_HOSTS")
CSRF_TRUSTED_ORIGINS = env.list("DJANGO_CSRF_TRUSTED_ORIGINS", default=[])
SECRET_KEY = env("DJANGO_SECRET_KEY")  # بدون پیش‌فرض؛ اگر ست نشده باشد بالا نمی‌آید

# Nginx TLS را خاتمه می‌دهد و X-Forwarded-Proto می‌فرستد
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
USE_X_FORWARDED_HOST = False

_ssl = env.bool("DJANGO_SSL", default=True)
SESSION_COOKIE_SECURE = _ssl
CSRF_COOKIE_SECURE = _ssl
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
