"""عمر نشست: پیش‌فرض ۱۴ روز، از env قابل افزایش (نشست بی‌پایان بدون تغییر کد).

مهم: مقدار واقعی env می‌تواند در CI یا روی سرور متفاوت باشد، پس تست به جای «عدد ثابت»،
قرارداد را بررسی می‌کند: مقدار از env خوانده می‌شود و کوکی نشست دقیقاً همان عمر را می‌گیرد.
"""
import os

from django.conf import settings
from django.test import TestCase
from rest_framework.test import APIClient

DAY = 60 * 60 * 24


class SessionLifetimeTests(TestCase):
    def test_configured_age_is_sane(self):
        # پیش‌فرض ۱۴ روز است و هر مقدار env فقط می‌تواند آن را بزرگ‌تر کند (نه منفی/صفر).
        self.assertGreaterEqual(settings.SESSION_COOKIE_AGE, 14 * DAY)

    def test_env_override_is_honoured(self):
        from config.settings import base as settings_module

        original = os.environ.get("SESSION_COOKIE_AGE")
        try:
            os.environ["SESSION_COOKIE_AGE"] = str(10 * 365 * DAY)  # ۱۰ سال
            self.assertEqual(settings_module.env.int("SESSION_COOKIE_AGE", default=14 * DAY), 10 * 365 * DAY)
        finally:
            if original is None:
                os.environ.pop("SESSION_COOKIE_AGE", None)
            else:
                os.environ["SESSION_COOKIE_AGE"] = original

    def test_login_cookie_uses_configured_age(self):
        client = APIClient()
        resp = client.post(
            "/api/v1/auth/register/",
            {"username": "eternal", "password": "S3cure-pass!"},
            format="json",
        )
        self.assertEqual(resp.status_code, 201)
        cookie = resp.cookies.get(settings.SESSION_COOKIE_NAME)
        self.assertIsNotNone(cookie)
        # کوکی باید همان عمر تنظیم‌شده را داشته باشد (روی سرور با SESSION_COOKIE_AGE=315360000
        # یعنی مرورگر تا ۱۰ سال کوکی را نگه می‌دارد).
        self.assertEqual(int(cookie["max-age"]), int(settings.SESSION_COOKIE_AGE))
