"""تست پروکسی AI با سرویس بالادستِ mock واقعی (HTTP روی localhost)."""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from django.test import TestCase, override_settings
from rest_framework.test import APIClient


class _Upstream(BaseHTTPRequestHandler):
    behavior = "echo"
    last_auth = None
    last_path = None
    last_body = None

    def log_message(self, *args):
        pass

    def _send(self, code, payload, ctype="application/json"):
        raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        _Upstream.last_path = self.path
        _Upstream.last_auth = self.headers.get("Authorization")
        self._send(200, {"data": [{"id": "gpt-6-luna"}, {"id": "GPT-6 Luna"}]})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length)
        _Upstream.last_path = self.path
        _Upstream.last_auth = self.headers.get("Authorization")
        _Upstream.last_body = body
        behavior = _Upstream.behavior
        if behavior == "error429":
            self._send(429, {"error": "rate limited"})
        elif behavior == "sleep":
            time.sleep(1.2)
            self._send(200, {"ok": True})
        elif behavior == "sse":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for chunk in (b"data: one\n\n", b"data: two\n\n", b"data: [DONE]\n\n"):
                self.wfile.write(chunk)
                self.wfile.flush()
        else:
            self._send(200, {"echo": json.loads(body), "path": self.path})


class AiProxyTests(TestCase):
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
        from apps.accounts.models import User
        _Upstream.behavior = "echo"
        _Upstream.last_auth = None
        self.user = User.objects.create_user(username="aiuser", password="S3cure-pass!")
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.base = f"http://127.0.0.1:{self.port}/v1"

    def _settings(self, **extra):
        values = {
            "AI_PROXY_ENABLED": True,
            "AI_UPSTREAM_BASE": self.base,
            "AI_UPSTREAM_KEY": "test-server-key",
            "AI_PROXY_TIMEOUT": 5.0,
        }
        values.update(extra)
        return override_settings(**values)

    def test_requires_auth(self):
        anon = APIClient()
        with self._settings():
            resp = anon.post("/api/v1/ai/chat/completions", {"messages": []}, format="json")
        self.assertEqual(resp.status_code, 401)

    def test_disabled_returns_503(self):
        with self._settings(AI_PROXY_ENABLED=False):
            resp = self.client.post("/api/v1/ai/chat/completions", {"messages": []}, format="json")
        self.assertEqual(resp.status_code, 503)
        self.assertEqual(resp.json()["code"], "ai_proxy_disabled")

    def test_server_key_injected_and_body_forwarded(self):
        payload = {"model": "gpt-6-luna", "messages": [{"role": "user", "content": "سلام"}]}
        with self._settings():
            resp = self.client.post("/api/v1/ai/chat/completions", payload, format="json")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(_Upstream.last_auth, "Bearer test-server-key")
        self.assertEqual(_Upstream.last_path, "/v1/chat/completions")
        self.assertEqual(resp.json()["echo"], payload)

    def test_user_own_key_forwarded(self):
        with self._settings():
            resp = self.client.post(
                "/api/v1/ai/chat/completions",
                {"messages": []},
                format="json",
                HTTP_AUTHORIZATION="Bearer user-personal-key-123",
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(_Upstream.last_auth, "Bearer user-personal-key-123")

    def test_models_endpoint(self):
        with self._settings():
            resp = self.client.get("/api/v1/ai/models")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(_Upstream.last_path, "/v1/models")
        self.assertEqual(len(resp.json()["data"]), 2)

    def test_upstream_error_passthrough(self):
        _Upstream.behavior = "error429"
        with self._settings():
            resp = self.client.post("/api/v1/ai/chat/completions", {"messages": []}, format="json")
        self.assertEqual(resp.status_code, 429)

    def test_upstream_timeout_maps_to_504(self):
        _Upstream.behavior = "sleep"
        with self._settings(AI_PROXY_TIMEOUT=0.3):
            resp = self.client.post("/api/v1/ai/chat/completions", {"messages": []}, format="json")
        self.assertEqual(resp.status_code, 504)
        self.assertEqual(resp.json()["code"], "ai_timeout")

    def test_upstream_unreachable_maps_to_502(self):
        with self._settings(AI_UPSTREAM_BASE="http://127.0.0.1:9/v1"):
            resp = self.client.post("/api/v1/ai/chat/completions", {"messages": []}, format="json")
        self.assertEqual(resp.status_code, 502)

    def test_sse_streaming_passthrough(self):
        _Upstream.behavior = "sse"
        with self._settings():
            resp = self.client.post("/api/v1/ai/chat/completions", {"stream": True}, format="json")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("text/event-stream", resp["Content-Type"])
        body = b"".join(resp.streaming_content)
        self.assertIn(b"data: [DONE]", body)

    def test_bad_json_rejected(self):
        with self._settings():
            resp = self.client.post(
                "/api/v1/ai/chat/completions", data="not-json", content_type="application/json"
            )
        self.assertEqual(resp.status_code, 400)
