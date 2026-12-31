"""تست‌های واقعی احراز هویت — روی PostgreSQL اجرا می‌شوند."""
import re

from django.core import mail
from django.core.cache import caches
from django.core.management import call_command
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

    @override_settings(ALLOW_SIGNUP=False)
    def test_register_closed_returns_403(self):
        resp = self._register(username="closed1")
        self.assertEqual(resp.status_code, 403)
        self.assertFalse(User.objects.filter(username="closed1").exists())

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

    def test_register_with_phone_number_normalizes_to_e164(self):
        """حساب‌سازی آنبوردینگ: نام + شماره، بدون هیچ کد یک‌بارمصرف."""
        resp = self._register(username="phone_user", display_name="آرمان", phone_number="۰۹۱۲ ۳۴۵ ۶۷۸۹")
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.json()["user"]["phone_number"], "+989123456789")
        self.assertEqual(resp.json()["user"]["display_name"], "آرمان")
        self.assertEqual(User.objects.get(username="phone_user").phone_number, "+989123456789")
        # نشست بلافاصله برقرار است (بدون گام تأیید)
        self.assertEqual(self.client.get("/api/v1/auth/me/").status_code, 200)

    def test_register_phone_accepts_common_prefixes(self):
        for i, raw in enumerate(["+989121110000", "00989121110001", "989121110002", "09121110003"]):
            resp = self._register(username=f"prefix_{i}", phone_number=raw)
            self.assertEqual(resp.status_code, 201, raw)
        numbers = sorted(User.objects.exclude(phone_number="").values_list("phone_number", flat=True))
        self.assertEqual(numbers, sorted([
            "+989121110000", "+989121110001", "+989121110002", "+989121110003",
        ]))

    def test_register_phone_invalid_is_rejected(self):
        for raw in ["12345", "09123456789012", "0812345678", "not-a-phone"]:
            resp = self._register(username="bad_phone", phone_number=raw)
            self.assertEqual(resp.status_code, 400, raw)

    def test_register_allows_same_phone_and_name_up_to_ten_profiles(self):
        for index in range(10):
            resp = self._register(
                username=f"same_phone_{index}", display_name="آرمان", phone_number="09121112233"
            )
            self.assertEqual(resp.status_code, 201, resp.content)
        blocked = self._register(
            username="same_phone_10", display_name="آرمان", phone_number="+989121112233"
        )
        self.assertEqual(blocked.status_code, 400)
        self.assertIn("phone_number", blocked.json())
        self.assertEqual(User.objects.filter(phone_number="+989121112233").count(), 10)

    def test_register_without_phone_still_works(self):
        resp = self._register(username="no_phone")
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.json()["user"]["phone_number"], "")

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


class PhoneAccountTests(TestCase):
    """حساب با نام + شماره + رمز ساخته و بازیابی می‌شود."""

    def setUp(self):
        self.client = APIClient()

    def _login_by_phone(self, name="آرمان", phone="09123456789", password="S3cure-pass!"):
        return self.client.post(
            "/api/v1/auth/login-phone/",
            {"display_name": name, "phone_number": phone, "password": password},
            format="json",
        )

    def test_first_entry_creates_password_protected_account_and_session(self):
        resp = self._login_by_phone(phone="۰۹۱۲ ۳۴۵ ۶۷۸۹")
        self.assertEqual(resp.status_code, 201)
        body = resp.json()
        self.assertTrue(body["created"])
        self.assertEqual(body["user"]["display_name"], "آرمان")
        self.assertEqual(body["user"]["phone_number"], "+989123456789")
        user = User.objects.get(phone_number="+989123456789")
        self.assertTrue(user.has_usable_password())
        self.assertTrue(user.check_password("S3cure-pass!"))
        me = self.client.get("/api/v1/auth/me/")
        self.assertEqual(me.status_code, 200)

    def test_second_entry_reuses_the_same_account(self):
        first = self._login_by_phone()
        self.assertEqual(first.status_code, 201)
        uid = first.json()["user"]["username"]
        self.client.post("/api/v1/auth/logout/")
        again = self._login_by_phone(phone="+989123456789")
        self.assertEqual(again.status_code, 200)
        self.assertFalse(again.json()["created"])
        self.assertEqual(again.json()["user"]["username"], uid)
        self.assertEqual(User.objects.filter(phone_number="+989123456789").count(), 1)
        self.assertEqual(self.client.get("/api/v1/auth/me/").status_code, 200)

    def test_correct_password_logs_into_existing_phone_account_and_updates_name(self):
        first = self._login_by_phone()
        self.assertEqual(first.status_code, 201)
        username = first.json()["user"]["username"]
        self.client.post("/api/v1/auth/logout/")

        changed = self._login_by_phone(name="نام جدید")
        self.assertEqual(changed.status_code, 200)
        self.assertFalse(changed.json()["created"])
        self.assertEqual(changed.json()["user"]["username"], username)
        self.assertEqual(changed.json()["user"]["display_name"], "نام جدید")
        self.assertEqual(User.objects.filter(phone_number="+989123456789").count(), 1)

    def test_wrong_password_does_not_rename_existing_account(self):
        self._login_by_phone()
        self.client.post("/api/v1/auth/logout/")
        response = self._login_by_phone(name="نام اشتباه", password="Wrong-pass-123!")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "bad_credentials")
        self.assertEqual(User.objects.get(phone_number="+989123456789").display_name, "آرمان")

    def test_returning_user_login_preserves_profile_and_never_creates(self):
        created = self._login_by_phone(name="پروفایل اصلی")
        user = User.objects.get(username=created.json()["user"]["username"])
        self.client.post("/api/v1/auth/logout/")

        response = self.client.post(
            "/api/v1/auth/login-phone/",
            {"phone_number": "۰۹۱۲ ۳۴۵ ۶۷۸۹", "password": "S3cure-pass!", "preserve_display_name": True},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["created"])
        self.assertEqual(response.json()["user"]["display_name"], "پروفایل اصلی")
        user.refresh_from_db()
        self.assertEqual(user.display_name, "پروفایل اصلی")

        self.client.post("/api/v1/auth/logout/")
        unknown = self.client.post(
            "/api/v1/auth/login-phone/",
            {"phone_number": "09121110000", "password": "S3cure-pass!", "preserve_display_name": True},
            format="json",
        )
        self.assertEqual(unknown.status_code, 400)
        self.assertEqual(unknown.json()["code"], "bad_credentials")
        self.assertFalse(User.objects.filter(phone_number="+989121110000").exists())

    def test_password_selects_the_matching_profile_for_a_shared_phone(self):
        first = User.objects.create_user(
            username="duplicate-name-first", password="First-password-88!",
            display_name="آرمان", phone_number="+989123456789",
        )
        second = User.objects.create_user(
            username="duplicate-name-second", password="Second-password-88!",
            display_name="آرمان", phone_number="+989123456789",
        )
        response = self._login_by_phone(name="نام دوم", password="Second-password-88!")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user"]["username"], second.username)
        self.assertEqual(first.display_name, "آرمان")
        second.refresh_from_db()
        self.assertEqual(second.display_name, "نام دوم")

    def test_legacy_passwordless_account_cannot_be_claimed_anonymously(self):
        user = User.objects.create_user(
            username="legacy-phone-user", display_name="آرمان", phone_number="+989123456789"
        )
        response = self._login_by_phone()
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "bad_credentials")
        user.refresh_from_db()
        self.assertFalse(user.has_usable_password())

    def test_legacy_passwordless_account_can_set_password_with_active_session(self):
        user = User.objects.create_user(
            username="legacy-phone-user", display_name="آرمان", phone_number="+989123456789"
        )
        User.objects.create_user(
            username="legacy-phone-other-name", display_name="نام قدیمی دیگر", phone_number="+989123456789"
        )
        self.assertFalse(user.has_usable_password())
        self.client.force_login(user)
        response = self._login_by_phone()
        self.assertEqual(response.status_code, 200)
        user.refresh_from_db()
        self.assertTrue(user.check_password("S3cure-pass!"))

    def test_legacy_passwordless_account_cannot_be_claimed_by_another_session(self):
        legacy = User.objects.create_user(
            username="legacy-phone-user", display_name="آرمان", phone_number="+989123456789"
        )
        other = User.objects.create_user(
            username="other-user", display_name="کاربر دیگر", password="Other-password-88!"
        )
        self.client.force_login(other)
        response = self._login_by_phone()
        self.assertEqual(response.status_code, 400)
        legacy.refresh_from_db()
        self.assertFalse(legacy.has_usable_password())

    def test_weak_initial_password_is_rejected_without_creating_account(self):
        response = self._login_by_phone(password="12345678")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "weak_password")
        self.assertFalse(User.objects.filter(phone_number="+989123456789").exists())

    def test_missing_password_is_rejected(self):
        response = self.client.post(
            "/api/v1/auth/login-phone/",
            {"display_name": "آرمان", "phone_number": "09123456789"},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("password", response.json())

    def test_invalid_phone_rejected(self):
        for raw in ["123", "09123456789012", "0812345678"]:
            self.assertEqual(self._login_by_phone(phone=raw).status_code, 400, raw)

    def test_blank_name_rejected(self):
        self.assertEqual(self._login_by_phone(name="   ").status_code, 400)

    def test_signup_can_be_closed_but_existing_users_still_enter(self):
        self.assertEqual(self._login_by_phone().status_code, 201)
        self.client.post("/api/v1/auth/logout/")
        with override_settings(ALLOW_SIGNUP=False):
            self.assertEqual(self._login_by_phone().status_code, 200)
            closed = self._login_by_phone(phone="09121110000")
            self.assertEqual(closed.status_code, 403)
            self.assertEqual(closed.json()["code"], "signup_closed")

    def test_endpoint_requires_csrf(self):
        anon = APIClient(enforce_csrf_checks=True)
        resp = anon.post(
            "/api/v1/auth/login-phone/",
            {"display_name": "آرمان", "phone_number": "09123456789", "password": "S3cure-pass!"},
            format="json",
        )
        self.assertEqual(resp.status_code, 403)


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

    def test_login_quota_is_per_account_not_per_shared_ip(self):
        """کاربرانِ پشت یک IP مشترک (فیلترشکن/NAT) نباید سهمیهٔ هم را بخورند."""
        from unittest import mock

        from .views import LoginIpThrottle, LoginThrottle
        client = APIClient()
        with mock.patch.dict(LoginThrottle.THROTTLE_RATES, {"login": "1/min"}), \
             mock.patch.dict(LoginIpThrottle.THROTTLE_RATES, {"login_ip": "100/min"}):
            # یک IP واحد (REMOTE_ADDR در تست) و سه حساب متفاوت: هر سه باید رد شوند
            # با 400 (نام کاربری نادرست) — نه 429 «درخواست بیش از حد».
            for name in ("vpn-user-a", "vpn-user-b", "vpn-user-c"):
                resp = client.post(
                    "/api/v1/auth/login/", {"username": name, "password": "y"}, format="json"
                )
                self.assertEqual(resp.status_code, 400, name)
            # حملهٔ حدسِ رمز روی همان حساب همچنان محدود می‌شود
            again = client.post(
                "/api/v1/auth/login/", {"username": "vpn-user-a", "password": "y"}, format="json"
            )
            self.assertEqual(again.status_code, 429)

    def test_login_phone_shared_ip_does_not_block_new_accounts(self):
        """ساخت حساب/ورودِ آنبوردینگ از یک IP مشترک نباید 429 بدهد."""
        from unittest import mock

        from .views import LoginIpThrottle, LoginThrottle
        with mock.patch.dict(LoginThrottle.THROTTLE_RATES, {"login": "1/min"}), \
             mock.patch.dict(LoginIpThrottle.THROTTLE_RATES, {"login_ip": "100/min"}):
            for idx, phone in enumerate(("09120000001", "09120000002", "09120000003")):
                client = APIClient()
                resp = client.post(
                    "/api/v1/auth/login-phone/",
                    {"display_name": f"کاربر {idx}", "phone_number": phone, "password": "S3cure-pass!"},
                    format="json",
                )
                self.assertEqual(resp.status_code, 201, phone)


class SharedDatabaseCacheTests(TestCase):
    def test_database_cache_is_shared_across_cache_instances(self):
        backend = {
            "BACKEND": "django.core.cache.backends.db.DatabaseCache",
            "LOCATION": "test_shared_cache",
            "TIMEOUT": 60,
        }
        with override_settings(CACHES={"default": backend, "second": backend.copy()}):
            call_command("createcachetable", "test_shared_cache", database="default", verbosity=0)
            writer = caches["default"]
            writer.set("shared-throttle-probe", "visible", timeout=30)
            reader = caches["second"]
            self.assertEqual(reader.get("shared-throttle-probe"), "visible")
            writer.delete("shared-throttle-probe")
