"""تنظیمات پایهٔ مشترک — dev/prod/test از این ارث می‌برند."""
from pathlib import Path

import environ

BASE_DIR = Path(__file__).resolve().parent.parent.parent   # backend/
REPO_ROOT = BASE_DIR.parent                                # ریشهٔ ریپو (فرانت‌اند)

env = environ.Env()

SECRET_KEY = env("DJANGO_SECRET_KEY", default="dev-insecure-key-change-me")
DEBUG = False
ALLOWED_HOSTS: list[str] = []

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "apps.core",
    "apps.accounts",
    "apps.appstate",
    "apps.aiproxy",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

DATABASES = {
    "default": env.db_url(
        "DATABASE_URL", default=f"sqlite:///{BASE_DIR / 'db.sqlite3'}"
    ),
}
DATABASES["default"]["CONN_MAX_AGE"] = 60
DATABASES["default"]["CONN_HEALTH_CHECKS"] = True
if DATABASES["default"]["ENGINE"] == "django.db.backends.postgresql":
    DATABASES["default"]["OPTIONS"] = {"connect_timeout": 10}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

AUTH_USER_MODEL = "accounts.User"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
     "OPTIONS": {"min_length": 8}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "fa-ir"
TIME_ZONE = "Asia/Tehran"
USE_I18N = True
USE_TZ = True

# فایل‌های استاتیک خود جنگو (ادمین/DRF). فرانت‌اند را Nginx از ریشهٔ ریپو سرو می‌کند.
STATIC_URL = "/django-static/"
STATIC_ROOT = env("DJANGO_STATIC_ROOT", default=str(BASE_DIR / "staticfiles"))
MEDIA_URL = "/media/"
MEDIA_ROOT = env("DJANGO_MEDIA_ROOT", default=str(BASE_DIR / "media"))

# ── نشست و CSRF (احراز هویت Session-based،同源) ──
SESSION_ENGINE = "django.contrib.sessions.backends.db"
SESSION_COOKIE_AGE = 60 * 60 * 24 * 14          # ۱۴ روز
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_SAVE_EVERY_REQUEST = True               # انقضای لغزان
CSRF_COOKIE_HTTPONLY = False                    # کلاینت JS باید توکن را بخواند
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_AGE = 60 * 60 * 24 * 14
SESSION_COOKIE_SECURE = False                   # در prod روشن می‌شود
CSRF_COOKIE_SECURE = False
CSRF_TRUSTED_ORIGINS: list[str] = env.list("DJANGO_CSRF_TRUSTED_ORIGINS", default=[])

# ── DRF ──
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "apps.core.authentication.CsrfSessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
    "DEFAULT_THROTTLE_CLASSES": [
        "rest_framework.throttling.AnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
        "rest_framework.throttling.ScopedRateThrottle",
    ],
    "DEFAULT_THROTTLE_RATES": {
        "anon": "60/min",
        "user": "240/min",
        "login": "10/min",
        "register": "6/hour",
        "password_reset": "5/hour",
        "state_write": "90/min",
        "ai": "30/min",
    },
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 50,
    "EXCEPTION_HANDLER": "apps.core.exceptions.fa_exception_handler",
    "UNAUTHENTICATED_USER": "django.contrib.auth.models.AnonymousUser",
}

CACHES = {
    # بدون Redis: کش حافظهٔ محلی هر worker برای throttle. برای استقرار چندنودی
    # در آینده می‌توان Redis اضافه کرد (فعلاً نیاز واقعی نیست).
    "default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}
}

# ── ایمیل (بازیابی رمز) ──
EMAIL_BACKEND = env(
    "DJANGO_EMAIL_BACKEND", default="django.core.mail.backends.console.EmailBackend"
)
_email = env.email_url("EMAIL_URL", default="consolemail://")
vars().update(_email)
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", default="noreply@example.com")
PASSWORD_RESET_TIMEOUT = 60 * 60 * 2            # ۲ ساعت

# ── پروکسی هوش مصنوعی (کلید فقط سمت سرور) ──
AI_PROXY_ENABLED = env.bool("AI_PROXY_ENABLED", default=False)
AI_UPSTREAM_BASE = env("AI_UPSTREAM_BASE", default="https://coarena.ai/api/v1")
AI_UPSTREAM_KEY = env("AI_UPSTREAM_KEY", default="")
AI_PROXY_TIMEOUT = env.float("AI_PROXY_TIMEOUT", default=120.0)
AI_PROXY_MAX_BODY = 1_000_000                   # ~1MB

# ── سرو فرانت‌اند توسط جنگو (فقط dev/preview؛ در production با Nginx) ──
SERVE_FRONTEND = env.bool("SERVE_FRONTEND", default=False)
FRONTEND_ROOT = env("FRONTEND_ROOT", default=str(REPO_ROOT))

# ── لاگ با چرخش حجمی ──
LOG_DIR = env("DJANGO_LOG_DIR", default="")
_handlers = {
    "console": {"class": "logging.StreamHandler", "formatter": "simple"},
}
_root_handlers = ["console"]
if LOG_DIR:
    _handlers["file"] = {
        "class": "logging.handlers.RotatingFileHandler",
        "filename": str(Path(LOG_DIR) / "django.log"),
        "maxBytes": 10 * 1024 * 1024,
        "backupCount": 5,
        "formatter": "simple",
        "encoding": "utf-8",
    }
    _root_handlers.append("file")
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"simple": {"format": "{asctime} {levelname} {name} {message}", "style": "{"}},
    "handlers": _handlers,
    "root": {"handlers": _root_handlers, "level": "INFO"},
    "loggers": {
        "django.request": {"handlers": _root_handlers, "level": "WARNING", "propagate": False},
        "apps": {"handlers": _root_handlers, "level": "INFO", "propagate": False},
    },
}

DATA_UPLOAD_MAX_MEMORY_SIZE = 3_000_000         # سقف بدنۀ درخواست state
FILE_UPLOAD_MAX_MEMORY_SIZE = 3_000_000
