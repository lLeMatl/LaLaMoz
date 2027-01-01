"""تنظیمات پایهٔ مشترک — dev/prod/test از این ارث می‌برند."""
from pathlib import Path

import environ

BASE_DIR = Path(__file__).resolve().parent.parent.parent   # backend/
REPO_ROOT = BASE_DIR.parent                                # ریشهٔ ریپو (فرانت‌اند)

env = environ.Env()


def _load_ai_providers(environ_env):
    """زنجیرهٔ ارائه‌دهندگان AI را از محیط می‌سازد (ناقص‌ها بی‌صدا کنار می‌مانند).

    `AI_PROVIDER_CHAIN` اگر ست شود کل زنجیره را دستی تعیین می‌کند؛ وگرنه
    زنجیرهٔ پیش‌فرض (gateway → crowllm → kitani → infercom → gemini → groq →
    aihorde) ساخته می‌شود و فقط ارائه‌دهنده‌ای وارد می‌شود که کلیدش ست شده.
    """
    from apps.aiproxy import providers

    return providers.load(environ_env, environ_env("AI_PROVIDER_CHAIN", default=""))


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
    "apps.commitments",
    "apps.arman",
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
# ثبت‌نام عمومی: true = باز. اگر روی VPS آن را 0 کنید، صفحهٔ ورود تب «ساخت حساب» را
# پنهان می‌کند و endpoint ثبت‌نام هم 403 می‌دهد (مثلاً اپ شخصی/تک‌کاربره).
ALLOW_SIGNUP = env.bool("ALLOW_SIGNUP", default=True)
# برچسب اختیاری برای آغاز دوبارهٔ یک‌بارهٔ آنبوردینگ بدون پاک‌کردن دیتابیس.
# در حالت عادی خالی است و هر ریست کامل دیتابیس خودش epoch تازه در SiteState می‌سازد.
ONBOARDING_EPOCH = env("AOP_ONBOARDING_EPOCH", default="").strip()
# ۱۴ روز پیش‌فرض. برای «نشست ابدی» در /opt/aop/shared/.env مقدار
# SESSION_COOKIE_AGE=315360000 بگذارید (۱۰ سال) — از env خوانده می‌شود تا بدون تغییر کد
# و فقط با ری‌استارت سرویس اعمال شود.
SESSION_COOKIE_AGE = env.int("SESSION_COOKIE_AGE", default=60 * 60 * 24 * 14)
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_SAVE_EVERY_REQUEST = True               # انقضای لغزان
CSRF_COOKIE_HTTPONLY = False                    # کلاینت JS باید توکن را بخواند
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_AGE = env.int("CSRF_COOKIE_AGE", default=SESSION_COOKIE_AGE)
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
    # سقف ورود/ثبت‌نام به‌ازای «IP + حساب» است (apps.accounts.views._SubjectThrottle)؛
    # سقف‌های `*_ip` فقط دیوارِ سوءاستفاده برای هر IP مشترک‌اند و عمداً باز هستند،
    # وگرنه یک خروجیِ VPN/NAT ده‌ها کاربر را از ورود محروم می‌کرد.
    "DEFAULT_THROTTLE_RATES": {
        "anon": "300/min",
        "user": "240/min",
        "login": "10/min",
        "login_ip": "240/min",
        "register": "6/hour",
        "register_ip": "120/hour",
        "password_reset": "5/hour",
        "password_reset_ip": "60/hour",
        "state_write": "90/min",
        "ai": "30/min",
        "arman": "30/min",
        "arman_audio": "8/min",
        "arman_speech": "30/min",
    },
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 50,
    "EXCEPTION_HANDLER": "apps.core.exceptions.fa_exception_handler",
    "UNAUTHENTICATED_USER": "django.contrib.auth.models.AnonymousUser",
    # nginx تنها پروکسیِ جلوی Gunicorn است و `X-Forwarded-For` را با
    # `$proxy_add_x_forwarded_for` می‌سازد؛ یعنی آخرین عضو زنجیره همیشه IP واقعیِ
    # دیده‌شده توسط nginx است. بدون این عدد DRF کل رشتهٔ XFF را (که کلاینت هم
    # می‌تواند در آن بنویسد) به‌عنوان شناسه برمی‌داشت و محدودیت نرخ با یک هدرِ
    # ساختگی قابل دور زدن بود.
    "NUM_PROXIES": 1,
}

CACHES = {
    # کش مشترک دیتابیسی بین تمام workerهای Gunicorn؛ LocMem باعث می‌شد هر worker
    # شمارندهٔ throttle جداگانه داشته باشد و سقف درخواست عملاً قابل دور زدن شود.
    "default": {
        "BACKEND": "django.core.cache.backends.db.DatabaseCache",
        "LOCATION": "django_cache",
        "TIMEOUT": 300,
        "OPTIONS": {"MAX_ENTRIES": 100000},
    }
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
# پیش‌فرض روشن: با وجود کلیدها در سکرت‌های گیت‌هاب، اتصال بدون هیچ var دستی
# انجام می‌شود. نبودِ کلید یعنی health.ai_proxy=false و فرانت حالت direct می‌ماند.
AI_PROXY_ENABLED = env.bool("AI_PROXY_ENABLED", default=True)
# جست‌وجوی وب آرمان: با کلید Tavily نتایج بهتر؛ بدون کلید از DuckDuckGo/ویکی‌پدیا.
TAVILY_API_KEY = env("TAVILY_API_KEY", default="")
# ── زنجیرهٔ ارائه‌دهندگان (جایگزینِ Ahura `puta` و Coarena) ──
# منبع واحد حقیقت: apps.aiproxy.providers. ترتیب = اولویت؛ فقط ارائه‌دهنده‌ای
# وارد می‌شود که نشانی امن + کلید + مدل داشته باشد. پیش‌فرض همان اولویت صاحب
# محصول: uncensored-strong (CrowLLM Nemotron) → uncensored-free → uncensored-backup
# (AI Horde) → smart-free (Infercom/Gemini/Groq).
# کلیدها فقط از سکرت/محیط می‌آیند و هرگز در ریپو نوشته نمی‌شوند.
AI_PROVIDERS = _load_ai_providers(env)
# زنجیرهٔ دستی (اختیاری): `name|base_url|KEY_ENV_VAR|model1,model2|scheme;...`
# اگر ست شود به‌جای زنجیرهٔ پیش‌فرض استفاده می‌شود.
AI_PROVIDER_CHAIN = env("AI_PROVIDER_CHAIN", default="").strip()
# ── سازگاری با نسخهٔ قبل (تک‌ارائه‌دهنده) ──
# اگر AI_API_KEY + AI_BASE_URL + AI_MODEL ست شود، به‌عنوان ارائه‌دهندهٔ `primary`
# در ابتدای زنجیره اضافه می‌شود. پیش‌فرض خالی است تا Ahura دیگر پیش‌فرض نباشد.
AI_API_KEY = env("AI_API_KEY", default="")
AI_BASE_URL = env("AI_BASE_URL", default="").rstrip("/")
AI_MODEL = env("AI_MODEL", default="").strip()
AI_AUTH_SCHEME = env("AI_AUTH_SCHEME", default="bearer").strip() or "bearer"
# ── سازگاری با استخر کلید قدیمی ──
# AI_UPSTREAM_BASE اگر با AI_UPSTREAM_KEYS ست شود، ارائه‌دهندهٔ `legacy` می‌سازد
# (همان رفتار قبلی). پیش‌فرض خالی تا Coarena دیگر پیش‌فرض نباشد.
AI_UPSTREAM_BASE = env("AI_UPSTREAM_BASE", default="")
AI_UPSTREAM_KEY = env("AI_UPSTREAM_KEY", default="")
# ── استخر کلیدها: چند کلید که «از هم حمایت می‌کنند» ──
# AI_UPSTREAM_KEYS = "key1,key2,key3" (اولویت) — یا AI_UPSTREAM_KEYS_FILE که هر خط یک کلید
# دارد (برای ۹ کلید خواناتر است). کلید تکِ AI_UPSTREAM_KEY هم اگر باشد اضافه می‌شود.
def _load_keys() -> list[str]:
    found: list[str] = []
    raw = env("AI_UPSTREAM_KEYS", default="")
    if raw:
        found += [k.strip() for k in raw.replace("\n", ",").split(",") if k.strip()]
    path = env("AI_UPSTREAM_KEYS_FILE", default="")
    if path:
        try:
            with open(path, encoding="utf-8") as fh:
                found += [ln.strip() for ln in fh if ln.strip() and not ln.startswith("#")]
        except OSError:
            pass
    single = env("AI_UPSTREAM_KEY", default="")
    # جای‌نگهدارهای نمونه/env نباید کلید واقعی حساب شوند
    if single and not single.startswith("__"):
        found.append(single.strip())
    # بدون تکرار، با حفظ ترتیب
    return list(dict.fromkeys(k for k in found if len(k) >= 8))


AI_UPSTREAM_KEYS = _load_keys()
# مدل ترجیحی و زنجیرهٔ پشتیبان (هر کدام جدا با کاما). اگر خالی باشد، مدل خواستهٔ کلاینت
# دست‌نخورده می‌ماند و فقط کلیدها می‌چرخند.
AI_PREFERRED_MODEL = env("AI_PREFERRED_MODEL", default="gemini-3-8-flash")

# ── آرمان — دستیار صوتی هوشمند (apps/arman + arman_speech) ──
ARMAN_ENABLED = env.bool("ARMAN_ENABLED", default=True)
# سقف عملیات خودکار بدون تأیید (READ..EXECUTE). بالاتر (CONFIRM) همیشه تأیید صریح می‌خواهد.
ARMAN_AUTO_LEVEL = env("ARMAN_AUTO_LEVEL", default="EXECUTE")
ARMAN_LLM_TIMEOUT = env.int("ARMAN_LLM_TIMEOUT", default=18)
ARMAN_LLM_TOTAL_TIMEOUT = env.float("ARMAN_LLM_TOTAL_TIMEOUT", default=24.0)
ARMAN_LLM_MAX_ATTEMPTS = env.int("ARMAN_LLM_MAX_ATTEMPTS", default=4)
ARMAN_LLM_MAX_TOKENS = env.int("ARMAN_LLM_MAX_TOKENS", default=700)
ARMAN_CONTEXT_MESSAGES = env.int("ARMAN_CONTEXT_MESSAGES", default=12)
ARMAN_PENDING_TTL_SECONDS = env.int("ARMAN_PENDING_TTL_SECONDS", default=300)
TAVILY_SEARCH_TIMEOUT = env.float("TAVILY_SEARCH_TIMEOUT", default=12.0)
ARMAN_MAX_TEXT = env.int("ARMAN_MAX_TEXT", default=2000)
ARMAN_MAX_AUDIO_BYTES = env.int("ARMAN_MAX_AUDIO_BYTES", default=2_000_000)
ARMAN_SPEECH_URL = env("ARMAN_SPEECH_URL", default="http://127.0.0.1:8765")
ARMAN_STT_TIMEOUT = env.int("ARMAN_STT_TIMEOUT", default=45)
# ── سهمیهٔ مستقل Whisper محلی (CPU VPS) ──
AI_STT_MAX_AUDIO_BYTES = env.int("AI_STT_MAX_AUDIO_BYTES", default=1_500_000)
AI_STT_RATE_LIMIT_PER_MINUTE = env.int("AI_STT_RATE_LIMIT_PER_MINUTE", default=12)
AI_STT_RATE_LIMIT_PER_DAY = env.int("AI_STT_RATE_LIMIT_PER_DAY", default=100)
AI_STT_GLOBAL_MINUTE_LIMIT = env.int("AI_STT_GLOBAL_MINUTE_LIMIT", default=30)
AI_STT_GLOBAL_DAILY_LIMIT = env.int("AI_STT_GLOBAL_DAILY_LIMIT", default=250)
ARMAN_TTS_TIMEOUT = env.int("ARMAN_TTS_TIMEOUT", default=30)
# زنجیرهٔ پشتیبان: اگر خالی باشد، فهرست رسمی Coarena (۳۳ مدل) به‌ترتیب اولویت استفاده
# می‌شود — از apps.aiproxy.keys.default_model_chain. اگر پر باشد، همان اولویت است.
AI_MODEL_FALLBACKS = [m.strip() for m in env("AI_MODEL_FALLBACKS", default="").split(",") if m.strip()]
AI_MODEL_STRICT = env.bool("AI_MODEL_STRICT", default=False)  # True = مدل کلاینت را عوض نکن
# سوخت‌گیری استخر
# cooldown کلید خطادار: پایه ۶۰ ثانیه و سقف ۳۰ دقیقه. قبلاً ۳۰s/۶۰۰s بود؛ با سهمیهٔ
# روزانهٔ بالادست، ۱۰ دقیقه خیلی زود تمام می‌شد و کلیدِ تمام‌شده دوباره امتحان می‌شد.
# حالا بعد از چند خطا کلید عملاً برای نیم‌ساعت کنار می‌رود و بقیهٔ استخر کار می‌کنند.
AI_KEY_COOLDOWN = env.int("AI_KEY_COOLDOWN", default=60)        # پایه، ثانیه
AI_KEY_COOLDOWN_MAX = env.int("AI_KEY_COOLDOWN_MAX", default=1800)
AI_MAX_ATTEMPTS = env.int("AI_MAX_ATTEMPTS", default=0)         # ۰ = خودکار
# سقف مدل‌های امتحان‌شده در یک درخواست. ۰ = همهٔ زنجیره (اولویت ۱ + ۳۲ مدل اولویت ۲).
# با ۹ کلید، بدترین حالت ۹×۳۳ تلاش است؛ برای پاسخ سریع‌تر مثلاً 3 بگذارید.
AI_MAX_MODEL_TRIES = env.int("AI_MAX_MODEL_TRIES", default=0)
# مهلت هر تلاش به بالادست. ۶۰ ثانیه کافی است (فرانت در ۹۰ ثانیه قطع می‌کند) و
# failover به کلید بعدی را سریع‌تر می‌کند؛ برای تولید بلند ابزار هم کافی است.
AI_PROXY_TIMEOUT = env.float("AI_PROXY_TIMEOUT", default=60.0)
# گفت‌وگوی آزاد (بدون tools): مهلت کوتاه‌تر + تلاش کمتر تا پاسخ در چند ثانیه برسد.
# سقف تلاش چت = یک دور کامل کلیدها با حداقل این مقدار (fallback مدل).
# ۳۰s → ۱۸s: بالادست سالم در چند ثانیه جواب می‌دهد؛ مهلت طولانی‌تر فقط یعنی
# کاربر پشت یک کلید کند گیر می‌کند. مسیر ابزار (تولید بلند) مهلت کامل را دارد.
AI_CHAT_TIMEOUT = env.float("AI_CHAT_TIMEOUT", default=18.0)
# ── سرعت: مسابقهٔ موازی کلیدها + چرخش زمانی ──
# تعداد درخواست هم‌زمان به کلیدهای مختلف برای یک پیام چت (۱ = خاموش، صف قدیمی).
# ۲ یعنی اگر کلید اول کند/۴۲۹ بود، کلید دوم موازی شروع می‌شود و هرکدام اول
# جواب داد همان به کاربر می‌رسد. بیش از ۲ فقط مصرف سهمیه را بالا می‌برد.
AI_PARALLEL_KEYS = env.int("AI_PARALLEL_KEYS", default=2)
# چقدر صبر کنیم کلید اول جواب بدهد و بعد کلید دوم را موازی شروع کنیم (میلی‌ثانیه)
AI_HEDGE_AFTER_MS = env.int("AI_HEDGE_AFTER_MS", default=700)
# چرخش زمانی کلیدها: هر N ثانیه کلید فعال استخر یک خانه جلو می‌رود (۰ = خاموش).
# با ۹ کلید و ۳۰ ثانیه، هر کلید در ۴.۵ دقیقه یک‌بار صدرنشین می‌شود و بار
# کاربرانِ هم‌زمان بین کلیدها پخش می‌شود؛ همهٔ workerها بدون هماهنگی هم‌نظرند.
AI_KEY_ROTATE_SECONDS = env.int("AI_KEY_ROTATE_SECONDS", default=30)
AI_CHAT_MAX_ATTEMPTS = env.int("AI_CHAT_MAX_ATTEMPTS", default=4)
AI_PROXY_MAX_BODY = 1_000_000                   # ~1MB
# ── سهمیه‌های سمت سرور (هیچ‌کدام در فرانت‌اند پیاده نمی‌شوند) ──
# سهمیهٔ هر **حساب** (و برای بازدیدکنندهٔ ناشناس، هر مرورگر با کوکی `aop_vid`).
# ۲۰ در دقیقه: گفت‌وگوی پیوسته (چت) نباید بعد از ۷ پیام 429 بگیرد؛ سقف روزانه
# (۱۰۰) و سقف سراسری همچنان تخلیهٔ اعتبار را می‌بندند.
AI_RATE_LIMIT_PER_MINUTE = env.int("AI_RATE_LIMIT_PER_MINUTE", default=20)
AI_RATE_LIMIT_PER_DAY = env.int("AI_RATE_LIMIT_PER_DAY", default=100)
# سقفِ شبکه (روی همان IP) — فقط برای بازدیدکنندهٔ کوکی‌دار، تا پاک‌کردن کوکی
# «سهمیهٔ بی‌نهایت» نسازد. اکثریت کاربران ایرانی از فیلترشکن می‌آیند و یک IP
# خروجی بین صدها نفر مشترک است؛ پس این سقف عمداً چند برابر سهمیهٔ یک نفر است
# و نقشش «دیوار سوءاستفاده» است، نه محدودکردن کاربر واقعی. با سقف‌های سراسری
# (۱۲۰/دقیقه و ۱۰۰۰/روز) هم‌پوشانی دارد و در عمل سراسری زودتر می‌بندد.
AI_IP_MINUTE_LIMIT = env.int("AI_IP_MINUTE_LIMIT", default=90)
AI_IP_DAILY_LIMIT = env.int("AI_IP_DAILY_LIMIT", default=600)
# سراسری (فقط مصرف‌کنندهٔ کلید سرور): تخلیهٔ اعتبار از IPهای متعدد را می‌بندد.
AI_GLOBAL_MINUTE_LIMIT = env.int("AI_GLOBAL_MINUTE_LIMIT", default=120)
AI_GLOBAL_DAILY_LIMIT = env.int("AI_GLOBAL_DAILY_LIMIT", default=1000)
# درخواست کاملاً یکسان از یک IP در این پنجره (ثانیه) → 429 duplicate_request. 0 = خاموش.
AI_DUPLICATE_WINDOW = env.int("AI_DUPLICATE_WINDOW", default=5)
# ── کش پاسخ AI (بازی/محتوای تکراری — «دفعات بعد از دادهٔ جمع‌آوری‌شده») ──
# فقط با `cache_key` در بدنهٔ درخواست فعال می‌شود؛ 0 = خاموش. ذخیره در دیتابیس
# (مشترک بین workerها) با سقف حجم و سقف ردیف تا فضای اشغال‌شده کوچک بماند.
AI_CACHE_TTL = env.int("AI_CACHE_TTL", default=172800)          # ۴۸ ساعت
AI_CACHE_MAX_BODY = env.int("AI_CACHE_MAX_BODY", default=32_768)  # ~۳۲KB هر پاسخ
AI_CACHE_MAX_ROWS = env.int("AI_CACHE_MAX_ROWS", default=5000)    # سقف ردیف (قدیمی‌ها حذف)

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
