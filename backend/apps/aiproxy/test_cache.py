"""تست کش پاسخ AI: خوش‌نشینی، ردِ تغییر پیام، انقضا، و عدم ارسال cache_key به بالادست."""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from django.test import TestCase, override_settings
from rest_framework.test import APIClient


class _Echo(BaseHTTPRequestHandler):
    hits = 0
    last_body = None

    def log_message(self, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length)
        _Echo.hits += 1
        _Echo.last_body = body
        raw = json.dumps({"echo": json.loads(body), "n": _Echo.hits}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class AiCacheTests(TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _Echo)
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        super().tearDownClass()

    def setUp(self):
        from apps.aiproxy.models import AiCache

        _Echo.hits = 0
        _Echo.last_body = None
        AiCache.objects.all().delete()
        self.client = APIClient()
        self.base = f"http://127.0.0.1:{self.port}/v1"

    def _cfg(self, **extra):
        values = {
            "AI_PROXY_ENABLED": True,
            "AI_UPSTREAM_BASE": self.base,
            "AI_UPSTREAM_KEYS": ["test-server-key"],
            "AI_UPSTREAM_KEY": "",
            "AI_PREFERRED_MODEL": "gpt-6-luna",
            "AI_MODEL_FALLBACKS": [],
            "AI_PROXY_TIMEOUT": 5.0,
            "AI_MAX_ATTEMPTS": 0,
            "AI_CACHE_TTL": 172800,
            "AI_CACHE_MAX_BODY": 32768,
            "AI_CACHE_MAX_ROWS": 5000,
            "AI_DUPLICATE_WINDOW": 0,  # تست کش نباید به لایهٔ تکراری بخورد
        }
        values.update(extra)
        return override_settings(**values)

    def _post(self, **extra):
        payload = {"model": "gpt-6-luna", "messages": [{"role": "user", "content": "سلام"}]}
        payload.update(extra)
        return self.client.post("/api/v1/ai/chat/completions", payload, format="json")

    def test_miss_then_hit_and_cache_key_stripped_upstream(self):
        with self._cfg():
            r1 = self._post(cache_key="king|pulse|fp42")
            r2 = self._post(cache_key="king|pulse|fp42")
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1["X-AI-Cache"], "STORE")
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2["X-AI-Cache"], "HIT")
        self.assertEqual(r2.json(), r1.json())
        self.assertEqual(_Echo.hits, 1)                 # بار دوم به بالادست نرفت
        upstream = json.loads(_Echo.last_body)
        self.assertNotIn("cache_key", upstream)         # به بالادست فرستاده نشد

    def test_different_body_is_a_different_entry(self):
        with self._cfg():
            self._post(cache_key="k1")
            self._post(cache_key="k1", messages=[{"role": "user", "content": "دیگر"}])
        self.assertEqual(_Echo.hits, 2)  # بدنهٔ فرق یعنی کلید جدید

    def test_disabled_ttl_means_no_cache(self):
        with self._cfg(AI_CACHE_TTL=0):
            r1 = self._post(cache_key="k1")
            r2 = self._post(cache_key="k1")
        self.assertNotEqual(r1.get("X-AI-Cache"), "STORE")
        self.assertIsNone(r2.get("X-AI-Cache"))
        self.assertEqual(_Echo.hits, 2)

    def test_expired_entry_is_a_miss(self):
        from apps.aiproxy.models import AiCache
        from django.utils import timezone
        from datetime import timedelta

        with self._cfg():
            self._post(cache_key="old")
            AiCache.objects.all().update(
                created_at=timezone.now() - timedelta(seconds=200000)
            )
            r = self._post(cache_key="old")
        # منقضی → ردیف حذف → درخواست واقعاً به بالادست رفته (پاسخ کهنه هرگز دیده نشد)
        self.assertEqual(_Echo.hits, 2)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get("X-AI-Cache"), "STORE")  # ذخیرهٔ تازه جایگزین شد

    def test_no_cache_key_means_normal_flow(self):
        with self._cfg():
            self._post()
            r = self._post()
        self.assertIsNone(r.get("X-AI-Cache"))
        self.assertEqual(_Echo.hits, 2)

    def test_row_cap_keeps_table_small(self):
        from apps.aiproxy.models import AiCache

        with self._cfg(AI_CACHE_MAX_ROWS=3):
            for i in range(6):
                time.sleep(0.01)
                self._post(cache_key=f"cap-{i}")
        self.assertLessEqual(AiCache.objects.count(), 3)
