"""تست مسیر سریع گفت‌وگو (بدون tools) در پروکسی AI.

- چت مهلت کوتاه‌تری دارد (AI_CHAT_TIMEOUT) تا failover سریع شود.
- چت سقف تلاش کمتری دارد (AI_CHAT_MAX_ATTEMPTS) تا زنجیرهٔ کامل نچرخد.
- مسیر ابزار (با tools) رفتار قبلی را نگه می‌دارد.
"""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from django.test import TransactionTestCase, override_settings
from rest_framework.test import APIClient


class _Upstream(BaseHTTPRequestHandler):
    behavior = "echo"
    calls = 0

    def log_message(self, *args):
        pass

    def _send(self, code, payload):
        raw = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        self.rfile.read(length)
        _Upstream.calls += 1
        if _Upstream.behavior == "error429":
            self._send(429, {"error": "rate limited"})
        elif _Upstream.behavior == "sleep":
            time.sleep(1.2)
            self._send(200, {"ok": True})
        else:
            self._send(200, {"ok": True})


class FastChatTests(TransactionTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _Upstream)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        super().tearDownClass()

    def setUp(self):
        _Upstream.behavior = "echo"
        _Upstream.calls = 0
        self.client = APIClient()
        self.base = f"http://127.0.0.1:{self.port}/v1"

    def _settings(self, **extra):
        values = {
            "AI_PROXY_ENABLED": True,
            "AI_UPSTREAM_BASE": self.base,
            "AI_UPSTREAM_KEYS": ["test-server-key"],
            "AI_UPSTREAM_KEY": "test-server-key",
            "AI_PROXY_TIMEOUT": 5.0,
            "AI_CHAT_TIMEOUT": 5.0,
            "AI_CHAT_MAX_ATTEMPTS": 3,
        }
        values.update(extra)
        return override_settings(**values)

    def test_chat_uses_short_timeout(self):
        """چت (بدون tools) با AI_CHAT_TIMEOUT کوتاه سریع 504 می‌دهد."""
        _Upstream.behavior = "sleep"
        with self._settings(AI_PROXY_TIMEOUT=30.0, AI_CHAT_TIMEOUT=0.3):
            resp = self.client.post(
                "/api/v1/ai/chat/completions",
                {"messages": [{"role": "user", "content": "سلام"}]},
                format="json",
            )
        self.assertEqual(resp.status_code, 504)
        self.assertEqual(resp.json()["code"], "ai_timeout")

    def test_tool_path_ignores_chat_timeout(self):
        """مسیر ابزار (با tools) مهلت کامل پروکسی را دارد، نه مهلت چت."""
        _Upstream.behavior = "sleep"
        with self._settings(AI_PROXY_TIMEOUT=5.0, AI_CHAT_TIMEOUT=0.3):
            resp = self.client.post(
                "/api/v1/ai/chat/completions",
                {
                    "messages": [{"role": "user", "content": "برام ماموریت بساز"}],
                    "tools": [{"type": "function", "function": {"name": "create_quest"}}],
                },
                format="json",
            )
        self.assertEqual(resp.status_code, 200)

    def test_chat_attempts_are_capped(self):
        """چت با ۳ کلید و بالادست 429 نباید بیش از یک دور کامل + fallback بزند."""
        _Upstream.behavior = "error429"
        keys = ["test-key-one", "test-key-two", "test-key-three"]
        with self._settings(AI_UPSTREAM_KEYS=keys, AI_CHAT_MAX_ATTEMPTS=4):
            resp = self.client.post(
                "/api/v1/ai/chat/completions",
                {"messages": [{"role": "user", "content": "حرف بزنیم"}]},
                format="json",
            )
        self.assertEqual(resp.status_code, 503)  # همهٔ کلیدها مرده‌اند
        # مسابقهٔ موازی، همان بودجهٔ `_attempt_plan` را مصرف می‌کند (کلید گرم × مدل)،
        # و برای تأیید «همهٔ کلیدها» یک دور کامل استخر را امتحان می‌کند:
        # سقف = max(بودجهٔ چت, تعداد کلیدها) و هرگز به اندازهٔ کل زنجیرهٔ مدل‌ها نیست.
        self.assertLessEqual(_Upstream.calls, max(4, len(keys)))
        attempts = resp.headers.get("X-AI-Attempts")
        if attempts is not None:
            self.assertLessEqual(int(attempts), 4)

    def test_success_carries_timing_headers(self):
        with self._settings():
            resp = self.client.post(
                "/api/v1/ai/chat/completions",
                {"messages": [{"role": "user", "content": "سلام"}]},
                format="json",
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("X-AI-Attempts"), "1")
        self.assertTrue(resp.headers.get("X-AI-Time-Ms", "").isdigit())
