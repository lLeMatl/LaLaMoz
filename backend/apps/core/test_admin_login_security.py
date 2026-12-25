from django.contrib.auth import get_user_model
from django.test import TestCase


class AdminPasswordLoginTests(TestCase):
    def setUp(self):
        from django.core.cache import cache
        cache.clear()
        self.user = get_user_model().objects.create_superuser(
            username="admin-password-test", email="admin@example.invalid", password="Strong-admin-Password-88"
        )

    def test_login_page_shows_only_password(self):
        response = self.client.get("/admin/login/")
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "گذرواژه")
        self.assertNotContains(response, "نام کاربری")
        self.assertNotContains(response, "اسمت چیه؟")

    def test_valid_password_logs_in_without_username(self):
        response = self.client.post("/admin/login/", {"password": "Strong-admin-Password-88", "next": "/admin/"})
        self.assertEqual(response.status_code, 302)
        self.assertIn("_auth_user_id", self.client.session)

    def test_wrong_password_is_rejected(self):
        response = self.client.post("/admin/login/", {"password": "wrong-password", "next": "/admin/"})
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("_auth_user_id", self.client.session)

    def test_login_fails_closed_if_more_than_one_active_staff_account_exists(self):
        get_user_model().objects.create_superuser(
            username="second-admin-test", email="admin2@example.invalid", password="Other-Strong-Password-88"
        )
        response = self.client.post("/admin/login/", {"password": "Strong-admin-Password-88"})
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("_auth_user_id", self.client.session)

    def test_repeated_wrong_passwords_lock_login_temporarily(self):
        for _ in range(5):
            response = self.client.post("/admin/login/", {"password": "wrong-password"})
            self.assertEqual(response.status_code, 200)
        response = self.client.post("/admin/login/", {"password": "Strong-admin-Password-88"})
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("_auth_user_id", self.client.session)
        self.assertContains(response, "ورود موقتاً قفل شده است")

    def test_wrong_password_is_not_reported_as_a_lock(self):
        response = self.client.post("/admin/login/", {"password": "wrong-password"})
        self.assertContains(response, "گذرواژه نادرست است")
        self.assertNotContains(response, "ورود موقتاً قفل شده است")
