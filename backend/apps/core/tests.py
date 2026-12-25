"""Health-check و سرو امن فرانت‌اند در حالت توسعه."""
import tempfile
from pathlib import Path

from django.test import TestCase, override_settings


class HealthTests(TestCase):
    def test_health_ok_without_auth(self):
        resp = self.client.get("/api/v1/health/")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["status"], "ok")
        self.assertTrue(body["db"])
        self.assertEqual(body["auth"], "required")
        self.assertIn("ai_proxy", body)


@override_settings(ROOT_URLCONF="apps.core.test_urls", SERVE_FRONTEND=True)
class FrontendServeTests(TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        (root / "index.html").write_text("<html>ok</html>", encoding="utf-8")
        (root / "assets" / "js").mkdir(parents=True)
        (root / "assets" / "js" / "app.js").write_text("console.log(1)", encoding="utf-8")
        (root / "secret.md").write_text("private", encoding="utf-8")
        (root / "backend").mkdir()
        (root / "backend" / ".env").write_text("SECRET=1", encoding="utf-8")
        self.settings_ctx = override_settings(FRONTEND_ROOT=str(root))
        self.settings_ctx.enable()

    def tearDown(self):
        self.settings_ctx.disable()
        self.tmp.cleanup()

    def test_root_serves_index(self):
        resp = self.client.get("/")
        self.assertEqual(resp.status_code, 200)
        self.assertIn(b"ok", resp.content)
        self.assertEqual(resp["Cache-Control"], "no-cache")

    def test_asset_served(self):
        resp = self.client.get("/assets/js/app.js")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("javascript", resp["Content-Type"])

    def test_sensitive_paths_blocked(self):
        for path in ("/secret.md", "/backend/.env", "/backend/config/settings/base.py",
                     "/assets/../secret.md", "/.git/config", "/docs/backend/api.md"):
            resp = self.client.get(path)
            self.assertIn(resp.status_code, (403, 404), path)
