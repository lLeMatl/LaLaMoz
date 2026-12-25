"""تست‌های واقعی احراز هویت — روی PostgreSQL اجرا می‌شوند."""
import re

from django.core import mail
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import User


class AuthFlowTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def _register(self, username="arman", password="S3cure-pass!", **extra):
        return self.client.post(
            "/api/v1/auth/register/",
            {"username": username, "password": password, **extra},
            format="json",
        )

    def test_register_logs_in_and_returns_user(self):
        resp = self._register(email="a@example.com", display_name="آرمان")
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.json()["user"]["username"], "arman")
        self.assertEqual(resp.json()["user"]["display_name"], "آرمان")
        me = self.client.get("/api/v1/auth/me/")
        self.assertEqual(me.status_code, 200)
        self.assertTrue(User.objects.get(username="arman").check_password("S3cure-pass!"))

    def test_register_persian_username(self):
        resp = self._register(username="آرمان")
        self.assertEqual(resp.status_code, 201)

    def test_register_duplicate_username(self):
        self._register()
        client2 = APIClient()
        resp = client2.post(
            "/api/v1/auth/register/",
            {"username": "ARMAN", "password": "S3cure-pass!"},
            format="json",
        )
        self.assertEqual(resp.status_code, 400)

    def test_register_weak_password_rejected(self):
        resp = self._register(password="12345678")
        self.assertEqual(resp.status_code, 400)

    def test_register_duplicate_email(self):
        self._register(email="a@example.com")
        client2 = APIClient()
        resp = client2.post(
            "/api/v1/auth/register/",
            {"username": "other", "password": "S3cure-pass!", "email": "A@example.com"},
            format="json",
        )
        self.assertEqual(resp.status_code, 400)

    def test_login_logout_login(self):
        self._register()
        self.client.post("/api/v1/auth/logout/", format="json")
        self.assertEqual(self.client.get("/api/v1/auth/me/").status_code, 401)
        bad = self.client.post(
            "/api/v1/auth/login/", {"username": "arman", "password": "wrong"}, format="json"
        )
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(bad.json()["code"], "bad_credentials")
        ok = self.client.post(
            "/api/v1/auth/login/", {"username": "arman", "password": "S3cure-pass!"}, format="json"
        )
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(self.client.get("/api/v1/auth/me/").status_code, 200)

    def test_me_requires_auth(self):
        self.assertEqual(self.client.get("/api/v1/auth/me/").status_code, 401)

    def test_me_patch_profile(self):
        self._register()
        resp = self.client.patch(
            "/api/v1/auth/me/", {"display_name": "نام تازه", "email": "new@example.com"}, format="json"
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["user"]["display_name"], "نام تازه")

    def test_session_cookie_flags(self):
        resp = self._register()
        cookie = resp.client.cookies["sessionid"]
        self.assertTrue(cookie["httponly"])
        self.assertEqual(str(cookie["samesite"]), "Lax")

    def test_password_change(self):
        self._register()
        bad = self.client.post(
            "/api/v1/auth/password/change/",
            {"current_password": "nope", "new_password": "N3w-pass-42!"},
            format="json",
        )
        self.assertEqual(bad.status_code, 400)
        ok = self.client.post(
            "/api/v1/auth/password/change/",
            {"current_password": "S3cure-pass!", "new_password": "N3w-pass-42!"},
            format="json",
        )
        self.assertEqual(ok.status_code, 200)
        # نشست فعلی حفظ می‌شود
        self.assertEqual(self.client.get("/api/v1/auth/me/").status_code, 200)
        # ورود با رمز جدید کار می‌کند
        client2 = APIClient()
        resp = client2.post(
            "/api/v1/auth/login/", {"username": "arman", "password": "N3w-pass-42!"}, format="json"
        )
        self.assertEqual(resp.status_code, 200)

    def test_password_reset_full_flow(self):
        self._register(email="reset@example.com")
        self.client.post("/api/v1/auth/logout/", format="json")
        resp = self.client.post(
            "/api/v1/auth/password/reset/", {"email": "reset@example.com"}, format="json"
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(mail.outbox), 1)
        match = re.search(r"reset=([^.]+)\.([A-Za-z0-9\-]+)", mail.outbox[0].body)
        self.assertIsNotNone(match)
        uid, token = match.group(1), match.group(2)
        confirm = self.client.post(
            "/api/v1/auth/password/reset/confirm/",
            {"uid": uid, "token": token, "new_password": "R3set-pass-9!"},
            format="json",
        )
        self.assertEqual(confirm.status_code, 200)
        login = self.client.post(
            "/api/v1/auth/login/", {"username": "arman", "password": "R3set-pass-9!"}, format="json"
        )
        self.assertEqual(login.status_code, 200)
        # توکن یک‌بارمصرف: استفادهٔ دوباره رد می‌شود
        self.client.post("/api/v1/auth/logout/", format="json")
        reuse = self.client.post(
            "/api/v1/auth/password/reset/confirm/",
            {"uid": uid, "token": token, "new_password": "An0ther-pass-9!"},
            format="json",
        )
        self.assertEqual(reuse.status_code, 400)

    def test_password_reset_no_user_enumeration(self):
        resp = self.client.post(
            "/api/v1/auth/password/reset/", {"email": "ghost@example.com"}, format="json"
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(mail.outbox), 0)

    def test_password_reset_bad_token(self):
        resp = self.client.post(
            "/api/v1/auth/password/reset/confirm/",
            {"uid": "MQ", "token": "bogus", "new_password": "X9x-pass-123!"},
            format="json",
        )
        self.assertEqual(resp.status_code, 400)


class CsrfTests(TestCase):
    def test_login_requires_csrf_token(self):
        client = APIClient(enforce_csrf_checks=True)
        resp = client.post(
            "/api/v1/auth/login/", {"username": "x", "password": "y"}, format="json"
        )
        self.assertEqual(resp.status_code, 403)

    def test_csrf_bootstrap_then_register(self):
        client = APIClient(enforce_csrf_checks=True)
        boot = client.get("/api/v1/auth/csrf/")
        self.assertEqual(boot.status_code, 200)
        token = boot.json()["csrf"]
        self.assertTrue(token)
        resp = client.post(
            "/api/v1/auth/register/",
            {"username": "csrfuser", "password": "S3cure-pass!"},
            format="json",
            HTTP_X_CSRFTOKEN=token,
        )
        self.assertEqual(resp.status_code, 201)

    def test_state_write_requires_csrf(self):
        client = APIClient()
        client.post("/api/v1/auth/register/", {"username": "u1", "password": "S3cure-pass!"}, format="json")
        strict = APIClient(enforce_csrf_checks=True)
        strict.cookies = client.cookies
        resp = strict.put(
            "/api/v1/state/save/", {"base_revision": 0, "data": {}}, format="json"
        )
        self.assertEqual(resp.status_code, 403)


class ThrottleTests(TestCase):
    def setUp(self):
        from django.core.cache import cache
        cache.clear()

    def test_login_throttled(self):
        from unittest import mock

        from .views import LoginThrottle
        client = APIClient()
        # THROTTLE_RATES در DRF صفت کلاسی است؛ مستقیم patch می‌شود
        with mock.patch.dict(LoginThrottle.THROTTLE_RATES, {"login": "3/min"}):
            for _ in range(3):
                resp = client.post("/api/v1/auth/login/", {"username": "x", "password": "y"}, format="json")
                self.assertEqual(resp.status_code, 400)
            resp = client.post("/api/v1/auth/login/", {"username": "x", "password": "y"}, format="json")
            self.assertEqual(resp.status_code, 429)
