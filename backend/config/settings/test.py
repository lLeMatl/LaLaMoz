"""تست: سریع، با PostgreSQL واقعی اگر TEST_DATABASE_URL/DATABASE_URL ست شده باشد."""
from .base import *  # noqa: F401,F403
from .base import env

DEBUG = False
ALLOWED_HOSTS = ["testserver", "localhost", "127.0.0.1"]
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]  # فقط تست
EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
SERVE_FRONTEND = False
AI_PROXY_ENABLED = True
AI_UPSTREAM_BASE = env("AI_UPSTREAM_BASE", default="http://127.0.0.1:9/v1")
AI_UPSTREAM_KEY = "test-server-key"
# throttle در تست‌ها عملاً خاموش (نرخ بسیار بالا)؛ تستِ throttle نرخ را خودش patch می‌کند
REST_FRAMEWORK = {  # noqa: F405
    **REST_FRAMEWORK,  # noqa: F405
    "DEFAULT_THROTTLE_CLASSES": [],
    "DEFAULT_THROTTLE_RATES": {
        scope: "100000/min"
        for scope in ("anon", "user", "login", "register", "password_reset", "state_write", "ai")
    },
}
CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
