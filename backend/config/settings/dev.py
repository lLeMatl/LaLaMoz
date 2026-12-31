"""توسعه/پیش‌نمایش: سرو فرانت‌اند توسط خود جنگو، دیباگ روشن."""
from .base import *  # noqa: F401,F403
from .base import env

DEBUG = env.bool("DJANGO_DEBUG", default=True)
# 0.0.0.0 is a bind address, not a valid HTTP Host value.  Keep the development
# default limited to loopback; preview hosts are supplied explicitly by env.
ALLOWED_HOSTS = env.list("DJANGO_ALLOWED_HOSTS", default=["localhost", "127.0.0.1"])
if env.bool("DJANGO_DEV_ALLOW_ALL", default=False):
    ALLOWED_HOSTS = ["*"]
    # پیش‌نمایش Arena روی https://{port}-{sandbox}.e2b.app سرو می‌شود
    CSRF_TRUSTED_ORIGINS = env.list(
        "DJANGO_CSRF_TRUSTED_ORIGINS",
        default=["https://*.e2b.app", "http://localhost:8000", "http://127.0.0.1:8000"],
    )
SERVE_FRONTEND = True
SESSION_COOKIE_SECURE = False
CSRF_COOKIE_SECURE = False

# پرداخت آزمایشی تعهد روزانه — تا اتصال درگاه واقعی و بررسی حقوقی (مأموریت بخش ۲۰)
COMMITMENT_SANDBOX_PAY = True
