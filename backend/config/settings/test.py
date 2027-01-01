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
AI_PREFERRED_MODEL = "gemini-3-8-flash"  # فقط برای تست مسیر legacy (production خالی است)
AI_UPSTREAM_KEY = "test-server-key"
# در تست، استخر پیش‌فرض همان تک‌کلید است تا /health عدد ۱ بدهد (تست pool خودش مقدار می‌گذارد)
AI_UPSTREAM_KEYS = [k.strip() for k in env("AI_UPSTREAM_KEYS", default="").split(",") if k.strip()] or [
    "test-server-key"
]
# throttle در تست‌ها عملاً خاموش (نرخ بسیار بالا)؛ تستِ throttle نرخ را خودش patch می‌کند
REST_FRAMEWORK = {  # noqa: F405
    **REST_FRAMEWORK,  # noqa: F405
    "DEFAULT_THROTTLE_CLASSES": [],
    "DEFAULT_THROTTLE_RATES": {
        scope: "100000/min"
        for scope in (
            "anon", "user", "login", "login_ip", "register", "register_ip",
            "password_reset", "password_reset_ip", "state_write", "ai",
            "arman", "arman_audio", "arman_speech",
        )
    },
}
CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
# سهمیه‌ها در تست عملاً خاموش؛ تست‌های محدودیت خودشان override_settings می‌کنند.
AI_RATE_LIMIT_PER_MINUTE = 100000
AI_RATE_LIMIT_PER_DAY = 1000000
AI_IP_MINUTE_LIMIT = 100000
AI_IP_DAILY_LIMIT = 1000000
AI_GLOBAL_MINUTE_LIMIT = 1000000
AI_GLOBAL_DAILY_LIMIT = 1000000
AI_DUPLICATE_WINDOW = 0

# پرداخت آزمایشی تعهد روزانه — تا اتصال درگاه واقعی و بررسی حقوقی (مأموریت بخش ۲۰)
COMMITMENT_SANDBOX_PAY = True
