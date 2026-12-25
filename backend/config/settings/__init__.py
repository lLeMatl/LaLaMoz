"""انتخاب تنظیمات بر اساس DJANGO_ENV (پیش‌فرض: dev)."""
import os

env = os.environ.get("DJANGO_ENV", "dev").strip().lower()
if env in ("prod", "production"):
    from .prod import *  # noqa: F401,F403
elif env == "test":
    from .test import *  # noqa: F401,F403
else:
    from .dev import *  # noqa: F401,F403
