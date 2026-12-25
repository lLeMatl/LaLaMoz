from datetime import date, timedelta
from unittest import mock

from django.contrib import admin
from django.contrib.auth import get_user_model
from django.contrib.staticfiles import finders
from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from apps.aiproxy.models import AiUsage
from apps.appstate.models import AppState, Quest
from apps.core import admin_stats


class AdminDashboardTests(TestCase):
    def setUp(self):
        self.staff = get_user_model().objects.create_superuser(
            username="dashboard-admin", email="dashboard@example.invalid", password="Strong-admin-Password-88"
        )
        self.client.force_login(self.staff)

    def test_dashboard_counts_unique_nonempty_phone_numbers_only(self):
        User = get_user_model()
        User.objects.create_user(
            username="regular-account", email="regular@example.invalid", password="Strong-user-Password-88",
            phone_number="+989121112233",
        )
        User.objects.create_user(
            username="same-phone-account", email="same@example.invalid", password="Strong-user-Password-88",
            phone_number="+989121112233",
        )
        User.objects.create_user(
            username="another-phone-account", email="another@example.invalid", password="Strong-user-Password-88",
            phone_number="+989121112234",
        )
        response = self.client.get(reverse("admin:index"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "تعداد شماره‌های ثبت‌شده")
        self.assertContains(response, '<dd id="account-count">۲</dd>', html=True)
        self.assertNotContains(response, "نام‌های ثبت‌شده")
        self.assertEqual(response.context["app_list"], [])

    def test_no_models_are_exposed_in_admin_registry(self):
        self.assertEqual(admin.site._registry, {})

    def _user(self, n, *, joined_days_ago=0, **extra):
        user = get_user_model().objects.create_user(
            username=f"acct-{n}", email=f"acct{n}@example.invalid", password="Strong-user-Password-88",
            phone_number=f"+98912000{n:04d}", **extra,
        )
        if joined_days_ago:
            get_user_model().objects.filter(pk=user.pk).update(
                date_joined=timezone.now() - timedelta(days=joined_days_ago))
        return user

    def test_dashboard_never_shows_personal_data(self):
        user = self._user(1, display_name="نام محرمانه")
        Quest.objects.create(user=user, client_id="q1", title="عنوان محرمانه")
        response = self.client.get(reverse("admin:index"))
        for secret in ("محرمانه", "+989120000001", "acct-1", "acct1@example.invalid", "test-server-key"):
            self.assertNotContains(response, secret)

    def test_signup_windows_and_week_comparison(self):
        for n, days in enumerate((0, 0, 3, 8, 20, 45)):
            self._user(n, joined_days_ago=days)
        signups = admin_stats.build_dashboard()["signups"]
        self.assertEqual(
            (signups["today"], signups["week"], signups["week_delta"], signups["month"]), (2, 3, 2, 5))
        self.assertEqual(len(signups["days"]), admin_stats.CHART_DAYS)
        self.assertEqual(signups["days"][-1]["height"], 100)
        self.assertEqual(signups["days"][0]["height"], 0)

    def test_activity_counts_recent_state_and_done_quests(self):
        recent, stale = self._user(1), self._user(2)
        AppState.objects.create(user=recent)
        AppState.objects.create(user=stale)
        AppState.objects.create(user=self.staff)  # حساب مدیریت کاربر فعال حساب نمی‌شود
        AppState.objects.filter(user=stale).update(updated_at=timezone.now() - timedelta(days=9))
        Quest.objects.create(user=recent, client_id="a", title="a", status="done")
        Quest.objects.create(user=recent, client_id="b", title="b")
        activity = admin_stats.build_dashboard()["activity"]
        self.assertEqual((activity["active_day"], activity["active_week"]), (1, 1))
        self.assertEqual((activity["quests"], activity["quests_done"]), (2, 1))

    @override_settings(AI_GLOBAL_DAILY_LIMIT=100)
    def test_quota_uses_only_todays_window_and_warns_when_high(self):
        row = AiUsage.objects.create(key="gday", count=85, window_start=timezone.now() - timedelta(days=2))
        self.assertEqual(admin_stats.build_dashboard()["service"]["quotas"][0]["used"], 0)
        row.window_start = timezone.now()
        row.save()
        response = self.client.get(reverse("admin:index"))
        self.assertContains(response, "نیاز به رسیدگی")
        self.assertContains(response, "۸۵ درصد از سهمیهٔ امروز")
        self.assertContains(response, 'style="width:85%"')

    def test_alert_when_every_ai_key_is_cooling_down(self):
        health = {"total": 2, "ready": 0, "items": []}
        with mock.patch("apps.core.views._ai_key_health", return_value=health):
            response = self.client.get(reverse("admin:index"))
        self.assertContains(response, "همهٔ کلیدهای پشتیبان هوش مصنوعی")

    @override_settings(AI_UPSTREAM_KEYS=[], AI_API_KEY="", AI_UPSTREAM_KEY="")
    def test_alert_when_no_ai_key_exists(self):
        self.assertContains(self.client.get(reverse("admin:index")), "هیچ کلید هوش مصنوعی")

    @override_settings(AI_UPSTREAM_KEYS=[], AI_API_KEY="primary-secret-key", AI_UPSTREAM_KEY="",
                       AI_BASE_URL="https://provider.example/v1", AI_MODEL="m")
    def test_primary_provider_alone_is_not_reported_as_missing(self):
        response = self.client.get(reverse("admin:index"))
        self.assertNotContains(response, "نیاز به رسیدگی")
        self.assertNotContains(response, "primary-secret-key")

    def test_healthy_empty_panel_has_no_alerts_and_an_empty_state(self):
        response = self.client.get(reverse("admin:index"))
        self.assertNotContains(response, "نیاز به رسیدگی")
        self.assertContains(response, "در ۳۰ روز اخیر ثبت‌نامی انجام نشده است.")

    def test_dashboard_requires_staff(self):
        self.client.logout()
        self.assertEqual(self.client.get(reverse("admin:index")).status_code, 302)
        self.client.force_login(self._user(1))
        self.assertEqual(self.client.get(reverse("admin:index")).status_code, 302)

    def test_inner_admin_pages_render_with_shared_shell(self):
        self.assertIsNotNone(finders.find("admin_panel/panel.css"))
        response = self.client.get(reverse("admin:password_change"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "admin_panel/panel.css")


class JalaliTests(SimpleTestCase):
    def test_known_dates(self):
        for gregorian, jalali in (
            (date(2024, 3, 19), (1402, 12, 29)),
            (date(2024, 3, 20), (1403, 1, 1)),
            (date(2025, 3, 20), (1403, 12, 30)),  # سال کبیسه
            (date(2025, 3, 21), (1404, 1, 1)),
            (date(2026, 12, 22), (1405, 10, 1)),
        ):
            self.assertEqual(admin_stats.to_jalali(gregorian), jalali)

    def test_labels_use_persian_digits(self):
        self.assertEqual(admin_stats.jalali_label(date(2026, 12, 22), with_year=True), "۱ دی ۱۴۰۵")
        self.assertEqual(admin_stats.fa_number(12345), "۱۲٬۳۴۵")
