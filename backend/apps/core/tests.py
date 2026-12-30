"""Health-check و سرو امن فرانت‌اند در حالت توسعه."""
import tempfile
from pathlib import Path

from unittest.mock import patch

from django.db import IntegrityError
from django.test import TestCase, override_settings

from apps.core.models import SiteState


class HealthTests(TestCase):
    def test_health_ok_without_auth(self):
        resp = self.client.get("/api/v1/health/")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["status"], "ok")
        self.assertTrue(body["db"])
        self.assertEqual(body["auth"], "required")
        self.assertIn("ai_proxy", body)
        self.assertTrue(body["registration"])  # دروازهٔ ورود تب ثبت‌نام را نشان می‌دهد
        self.assertIsInstance(body["onboarding_epoch"], str)
        self.assertGreaterEqual(len(body["onboarding_epoch"]), 16)

    def test_onboarding_epoch_is_stable_and_regenerates_after_wipe(self):
        first = self.client.get("/api/v1/health/").json()["onboarding_epoch"]
        second = self.client.get("/api/v1/health/").json()["onboarding_epoch"]
        self.assertEqual(first, second)
        self.assertEqual(SiteState.objects.get(pk=1).onboarding_epoch, first)

        SiteState.objects.all().delete()
        regenerated = self.client.get("/api/v1/health/").json()["onboarding_epoch"]
        self.assertTrue(regenerated)
        self.assertNotEqual(regenerated, first)
        self.assertEqual(SiteState.objects.get(pk=1).onboarding_epoch, regenerated)

    def test_onboarding_epoch_combines_env_override(self):
        base = SiteState.objects.get(pk=1).onboarding_epoch
        with override_settings(ONBOARDING_EPOCH="v2"):
            epoch = self.client.get("/api/v1/health/").json()["onboarding_epoch"]
        self.assertEqual(epoch, f"{base}:v2")

    def test_site_state_enforces_singleton_constraint(self):
        with self.assertRaises(IntegrityError):
            SiteState.objects.create(id=2, onboarding_epoch="duplicate")

    def test_health_returns_empty_epoch_when_db_fails(self):
        with patch("apps.core.views.connection.cursor", side_effect=RuntimeError("db down")):
            resp = self.client.get("/api/v1/health/")
        self.assertEqual(resp.status_code, 503)
        self.assertEqual(resp.json()["onboarding_epoch"], "")

    def test_onboarding_epoch_returns_empty_on_sitestate_error_even_with_env_override(self):
        with override_settings(ONBOARDING_EPOCH="v2"):
            with patch("apps.core.models.SiteState.objects.filter", side_effect=RuntimeError("glitch")):
                resp = self.client.get("/api/v1/health/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["onboarding_epoch"], "")

    def test_onboarding_epoch_repairs_blank_row(self):
        SiteState.objects.filter(pk=1).update(onboarding_epoch="")
        epoch = self.client.get("/api/v1/health/").json()["onboarding_epoch"]
        self.assertGreaterEqual(len(epoch), 16)
        self.assertEqual(SiteState.objects.get(pk=1).onboarding_epoch, epoch)


@override_settings(ROOT_URLCONF="apps.core.test_urls", SERVE_FRONTEND=True)
class FrontendServeTests(TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        (root / "index.html").write_text("<html>ok</html>", encoding="utf-8")
        (root / "aop-appearance.html").write_text("<html>appearance</html>", encoding="utf-8")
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

    def test_appearance_gate_served(self):
        resp = self.client.get("/aop-appearance.html")
        self.assertEqual(resp.status_code, 200)
        self.assertIn(b"appearance", resp.content)
        self.assertEqual(resp["Cache-Control"], "no-cache")

    def test_asset_served(self):
        resp = self.client.get("/assets/js/app.js")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("javascript", resp["Content-Type"])

    def test_water_video_served(self):
        (Path(self.tmp.name) / "WATER.mp4").write_bytes(b"\x00\x00\x00\x18ftypmp42")
        resp = self.client.get("/WATER.mp4")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("video/mp4", resp["Content-Type"])

    def test_quick_access_music_served(self):
        (Path(self.tmp.name) / "S.opus").write_bytes(b"OggS")
        resp = self.client.get("/S.opus")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("audio/ogg", resp["Content-Type"])

    def test_embedded_game_and_assets_served(self):
        game = Path(self.tmp.name) / "game"
        (game / "assets").mkdir(parents=True)
        (game / "index.html").write_text("<html>game</html>", encoding="utf-8")
        (game / "assets" / "bundle.js").write_text("window.game = true", encoding="utf-8")
        root = self.client.get("/game/")
        page = self.client.get("/game/index.html")
        asset = self.client.get("/game/assets/bundle.js")
        self.assertEqual(root.status_code, 200, "the standalone game's manifest start_url must resolve")
        self.assertIn(b"game", root.content)
        self.assertEqual(page.status_code, 200)
        self.assertIn(b"game", page.content)
        self.assertEqual(asset.status_code, 200)
        self.assertIn("javascript", asset["Content-Type"])

    def test_sensitive_paths_blocked(self):
        for path in ("/secret.md", "/backend/.env", "/backend/config/settings/base.py",
                     "/assets/../secret.md", "/game/../secret.md", "/game/.env",
                     "/.git/config", "/docs/backend/api.md"):
            resp = self.client.get(path)
            self.assertIn(resp.status_code, (403, 404), path)
