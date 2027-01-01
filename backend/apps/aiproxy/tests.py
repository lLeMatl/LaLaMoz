"""تست پروکسی AI با سرویس بالادستِ mock واقعی (HTTP روی localhost)."""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

from django.test import TestCase, override_settings
from rest_framework.test import APIClient


class _Upstream(BaseHTTPRequestHandler):
    behavior = "echo"
    last_auth = None
    last_path = None
    last_body = None
    calls = 0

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
        _Upstream.calls += 1
        _Upstream.last_path = self.path
        _Upstream.last_auth = self.headers.get("Authorization")
        _Upstream.last_body = body
        behavior = _Upstream.behavior
        if behavior == "error429":
            self._send(429, {"error": "rate limited"})
        elif behavior == "error401":
            self._send(401, {"error": {"message": "invalid api key"}})
        elif behavior == "gemini403":
            # بالادست فقط مدلِ اول را غیرمجاز می‌بیند (دسترسی حساب)؛ بقیه سالم‌اند.
            try:
                wanted = json.loads(body).get("model") or ""
            except (ValueError, UnicodeDecodeError):
                wanted = ""
            if wanted == "gemini-3-8-flash":
                self._send(403, {"error": {"message": "model not allowed for this key"}})
            else:
                self._send(200, {"echo": json.loads(body), "path": self.path})
        elif behavior == "error500":
            self._send(500, {"error": "upstream exploded"})
        elif behavior == "first_model405":
            model = json.loads(body).get("model")
            if model == "puta":
                self._send(405, {"error": {"message": "model unavailable"}})
            else:
                self._send(200, {"choices": [{"message": {"content": "fallback model response"}}]})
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
        _Upstream.calls = 0
        from django.core.cache import cache

        cache.clear()      # نشان تکرار/سهمیهٔ کش locmem بین تست‌ها نشت نکند
        self.user = User.objects.create_user(username="aiuser", password="S3cure-pass!")
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.base = f"http://127.0.0.1:{self.port}/v1"

    def _settings(self, **extra):
        values = {
            "AI_PROXY_ENABLED": True,
            "AI_UPSTREAM_BASE": self.base,
            # استخر را هم صریح ست کن؛ در محیط dev تست، env واقعی ممکن است کلیدهای
            # دیگری را در استخر گذاشته باشد و پاسخ از بالادست واقعی بیاید.
            "AI_UPSTREAM_KEYS": ["test-server-key"],
            "AI_UPSTREAM_KEY": "test-server-key",
            "AI_PROXY_TIMEOUT": 5.0,
        }
        values.update(extra)
        return override_settings(**values)

    def test_anonymous_visitor_can_chat_without_session(self):
        """بازدیدکننده بدون ثبت‌نام/ورود/نشست باید پاسخ بگیرد و کلید سرور افشا نشود."""
        anon = APIClient()
        with self._settings():
            resp = anon.post(
                "/api/v1/ai/chat/completions",
                {"messages": [{"role": "user", "content": "سلام"}]},
                format="json",
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(_Upstream.last_auth, "Bearer test-server-key")
        raw = resp.content.decode("utf8", "replace")
        self.assertNotIn("test-server-key", raw)
        for header, value in resp.items():
            self.assertNotIn("test-server-key", str(value))
        # هیچ هدر هویت/کلیدی در پاسخ به کلاینت برنمی‌گردد
        self.assertNotIn("Authorization", dict(resp.headers))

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
        forwarded = resp.json()["echo"]
        self.assertEqual(forwarded["model"], payload["model"])
        self.assertEqual(forwarded["messages"][1:], payload["messages"])
        self.assertEqual(forwarded["messages"][0]["role"], "system")
        self.assertIn("پیش‌فرض فارسی معیار", forwarded["messages"][0]["content"])
        self.assertNotEqual(forwarded, payload)

    def test_configured_provider_is_primary_and_forces_server_model(self):
        with self._settings(
            AI_API_KEY="configured-provider-secret",
            AI_BASE_URL=self.base,
            AI_MODEL="puta",
            AI_AUTH_SCHEME="bearer",
            AI_UPSTREAM_KEYS=[],
            AI_UPSTREAM_KEY="",
        ):
            resp = self.client.post(
                "/api/v1/ai/chat/completions",
                {
                    "model": "client-selected-model",
                    "messages": [{"role": "user", "content": "سلام"}],
                },
                format="json",
            )

        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(_Upstream.last_auth, "Bearer configured-provider-secret")
        self.assertEqual(_Upstream.last_path, "/v1/chat/completions")
        forwarded = json.loads(_Upstream.last_body)
        self.assertEqual(forwarded["model"], "puta")
        self.assertNotIn("configured-provider-secret", resp.content.decode("utf8", "replace"))
        self.assertNotIn("Authorization", dict(resp.headers))

    def test_configured_provider_tries_puta_before_model_fallbacks(self):
        _Upstream.behavior = "first_model405"
        with self._settings(
            AI_API_KEY="configured-provider-secret",
            AI_BASE_URL=self.base,
            AI_MODEL="puta",
            AI_MODEL_FALLBACKS=["backup-model"],
            AI_UPSTREAM_KEYS=[],
            AI_UPSTREAM_KEY="",
        ):
            resp = self.client.post(
                "/api/v1/ai/chat/completions",
                {"model": "client-model", "messages": [{"role": "user", "content": "سلام"}]},
                format="json",
            )

        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["choices"][0]["message"]["content"], "fallback model response")
        self.assertEqual(_Upstream.calls, 2)
        self.assertEqual(json.loads(_Upstream.last_body)["model"], "backup-model")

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

    def test_client_key_walks_model_chain_on_403(self):
        """کلید کاربر + 403 مدل اول → مدل بعدی زنجیره بدون از دست رفتن چت."""
        _Upstream.behavior = "gemini403"
        with self._settings():
            resp = self.client.post(
                "/api/v1/ai/chat/completions",
                {"model": "gemini-3-8-flash", "messages": []},
                format="json",
                HTTP_AUTHORIZATION="Bearer user-personal-key-123",
            )
        self.assertEqual(resp.status_code, 200)
        sent = json.loads(_Upstream.last_body)
        self.assertNotEqual(sent.get("model"), "gemini-3-8-flash")
        self.assertGreaterEqual(_Upstream.calls, 2)

    def test_client_key_401_stops_immediately(self):
        """401 یعنی خودِ کلید مشکل دارد — نباید زنجیرهٔ مدل مصرف شود."""
        _Upstream.behavior = "error401"
        with self._settings():
            resp = self.client.post(
                "/api/v1/ai/chat/completions",
                {"model": "gemini-3-8-flash", "messages": []},
                format="json",
                HTTP_AUTHORIZATION="Bearer user-personal-key-123",
            )
        self.assertEqual(resp.status_code, 401)
        self.assertEqual(_Upstream.calls, 1)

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

    # ── دسترسی ناشناس + CSRF (بند ۵ و ۱۲ الزامات) ──

    def test_anonymous_models_allowed(self):
        anon = APIClient()
        with self._settings():
            resp = anon.get("/api/v1/ai/models")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.json()["data"]), 2)

    def test_csrf_enforced_for_anonymous_post(self):
        """بدون توکن CSRF نمی‌شود؛ با همان توکنی که فرانت از auth/csrf/ می‌گیرد، می‌شود."""
        with self._settings():
            strict = APIClient(enforce_csrf_checks=True)
            denied = strict.post("/api/v1/ai/chat/completions", {"messages": []}, format="json")
            self.assertEqual(denied.status_code, 403)
            token = strict.get("/api/v1/auth/csrf/").json()["csrf"]
            allowed = strict.post(
                "/api/v1/ai/chat/completions",
                {"messages": [{"role": "user", "content": "سلام"}]},
                format="json",
                HTTP_X_CSRFTOKEN=token,
            )
        self.assertEqual(allowed.status_code, 200)

    # ── سهمیه‌های per-IP (بند ۳) ──

    def test_minute_rate_limit_per_ip_with_separate_buckets(self):
        url = "/api/v1/ai/chat/completions"
        with self._settings(AI_RATE_LIMIT_PER_MINUTE=3, AI_RATE_LIMIT_PER_DAY=0):
            anon = APIClient()
            for i in range(3):
                resp = anon.post(
                    url, {"messages": [{"role": "user", "content": f"m{i}"}]}, format="json"
                )
                self.assertEqual(resp.status_code, 200)
            denied = anon.post(
                url, {"messages": [{"role": "user", "content": "fourth"}]}, format="json"
            )
            self.assertEqual(denied.status_code, 429)
            body = denied.json()
            self.assertEqual(body["code"], "rate_limited")
            self.assertIn("Retry-After", denied)
            self.assertTrue(body["detail"])
            # IP دیگر (X-Real-IP بازنویسی‌شدهٔ nginx) سقف جدا دارد
            other = APIClient()
            ok = other.post(
                url,
                {"messages": [{"role": "user", "content": "other-ip"}]},
                format="json",
                HTTP_X_REAL_IP="203.0.113.9",
            )
            self.assertEqual(ok.status_code, 200)

    def test_daily_rate_limit_per_ip(self):
        url = "/api/v1/ai/chat/completions"
        with self._settings(AI_RATE_LIMIT_PER_MINUTE=0, AI_RATE_LIMIT_PER_DAY=2):
            anon = APIClient()
            for i in range(2):
                resp = anon.post(
                    url, {"messages": [{"role": "user", "content": f"d{i}"}]}, format="json"
                )
                self.assertEqual(resp.status_code, 200)
            denied = anon.post(
                url, {"messages": [{"role": "user", "content": "third"}]}, format="json"
            )
            self.assertEqual(denied.status_code, 429)
            self.assertEqual(denied.json()["code"], "daily_limit")

    def test_x_forwarded_for_is_not_trusted(self):
        """XFF قابل‌جعل است؛ فقط X-Real-IP (که nginx می‌نویسد) شناسه می‌شود."""
        url = "/api/v1/ai/chat/completions"
        with self._settings(AI_RATE_LIMIT_PER_MINUTE=1, AI_RATE_LIMIT_PER_DAY=0):
            anon = APIClient()
            first = anon.post(
                url,
                {"messages": [{"role": "user", "content": "a"}]},
                format="json",
                HTTP_X_FORWARDED_FOR="8.8.8.8",
            )
            self.assertEqual(first.status_code, 200)
            spoofed = anon.post(
                url,
                {"messages": [{"role": "user", "content": "b"}]},
                format="json",
                HTTP_X_FORWARDED_FOR="9.9.9.9",
            )
            self.assertEqual(spoofed.status_code, 429)

    # ── سقف سراسری سرور (بند ۴) ──

    def test_global_server_quota_is_independent_of_ip_and_own_key(self):
        url = "/api/v1/ai/chat/completions"
        with self._settings(
            AI_RATE_LIMIT_PER_MINUTE=0,
            AI_RATE_LIMIT_PER_DAY=0,
            AI_GLOBAL_MINUTE_LIMIT=2,
            AI_GLOBAL_DAILY_LIMIT=0,
        ):
            ip_a = APIClient()
            ip_b = APIClient()
            self.assertEqual(
                ip_a.post(
                    url,
                    {"messages": [{"role": "user", "content": "a"}]},
                    format="json",
                    HTTP_X_REAL_IP="203.0.113.1",
                ).status_code,
                200,
            )
            self.assertEqual(
                ip_b.post(
                    url,
                    {"messages": [{"role": "user", "content": "b"}]},
                    format="json",
                    HTTP_X_REAL_IP="203.0.113.2",
                ).status_code,
                200,
            )
            # IP سوم — سقفِ سراسری (دقیقه) پر است، نه سقف IP
            third = ip_a.post(
                url,
                {"messages": [{"role": "user", "content": "c"}]},
                format="json",
                HTTP_X_REAL_IP="203.0.113.3",
            )
            self.assertEqual(third.status_code, 429)
            self.assertEqual(third.json()["code"], "quota_exceeded")
            # درخواست با کلید شخصی کاربر از سهمیهٔ سراسری معاف است (اعتبار سرور مصرف نمی‌شود)
            own = ip_a.post(
                url,
                {"messages": [{"role": "user", "content": "own-key"}]},
                format="json",
                HTTP_X_REAL_IP="203.0.113.4",
                HTTP_AUTHORIZATION="Bearer user-own-key-999",
            )
            self.assertEqual(own.status_code, 200)

    # ── درخواست تکراری و اعتبارسنجی ورودی (بند ۵ و ۶) ──

    def test_duplicate_body_within_window_is_controlled(self):
        from django.core.cache import cache

        url = "/api/v1/ai/chat/completions"
        payload = {"messages": [{"role": "user", "content": "پیام یکسان"}]}
        cache.clear()
        with self._settings(AI_DUPLICATE_WINDOW=5):
            anon = APIClient()
            first = anon.post(url, payload, format="json")
            self.assertEqual(first.status_code, 200)
            dup = anon.post(url, payload, format="json")
            self.assertEqual(dup.status_code, 429)
            self.assertEqual(dup.json()["code"], "duplicate_request")
            other = anon.post(
                url, {"messages": [{"role": "user", "content": "پیام دیگر"}]}, format="json"
            )
            self.assertEqual(other.status_code, 200)
        cache.clear()

    def test_failed_attempt_does_not_block_retry(self):
        """شکستِ بالادست نباید نشان تکرار را نگه دارد؛ تلاش مجدد همان بدنه باید به بالادست برسد.

        قبلاً نشان لحظهٔ ورود گذاشته می‌شد و حتی بعد از 502/504 هم پابرجا می‌ماند؛
        فرانتِ در حال retry با 429 duplicate_request می‌خورد و پیام اشتباه می‌گرفت.
        """
        from django.core.cache import cache

        url = "/api/v1/ai/chat/completions"
        payload = {"messages": [{"role": "user", "content": "تلاش بعد از شکست"}]}
        cache.clear()
        with self._settings(AI_DUPLICATE_WINDOW=5):
            _Upstream.behavior = "error500"
            anon = APIClient()
            first = anon.post(url, payload, format="json")
            self.assertGreaterEqual(first.status_code, 500)
            # همان درخواستِ شکست‌خورده نباید 429 تکراری بگیرد
            retry = anon.post(url, payload, format="json")
            self.assertNotEqual(retry.status_code, 429)
            self.assertNotEqual(retry.json().get("code"), "duplicate_request")
            # وقتی بالادست سالم شود، همان بدنه موفق می‌شود و بعد از آن دوبارهٔ واقعی کنترل می‌شود
            _Upstream.behavior = "echo"
            third = anon.post(url, payload, format="json")
            self.assertEqual(third.status_code, 200)
            fourth = anon.post(url, payload, format="json")
            self.assertEqual(fourth.status_code, 429)
            self.assertEqual(fourth.json()["code"], "duplicate_request")
        cache.clear()

    def test_messages_must_be_list_when_present(self):
        with self._settings():
            resp = self.client.post(
                "/api/v1/ai/chat/completions", {"messages": "not-a-list"}, format="json"
            )
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json()["code"], "bad_payload")

    def test_no_fake_auth_routes_in_aiproxy(self):
        from django.urls import get_resolver

        patterns = [str(u.pattern) for u in get_resolver("apps.aiproxy.urls").url_patterns]
        self.assertEqual(sorted(patterns), ["chat/completions", "models", "speech/", "transcribe/", "web_search"])
        for pat in patterns:
            low = pat.lower()
            for word in ("login", "session", "token", "bypass", "admin"):
                self.assertNotIn(word, low)


    @mock.patch("apps.arman.speech.transcribe", return_value="سلام، برو به سلامت")
    def test_anonymous_local_whisper_transcription_returns_text(self, transcribe):
        from django.core.files.uploadedfile import SimpleUploadedFile

        audio = b"RIFF" + bytes(4) + b"WAVEfmt " + bytes(16)
        upload = SimpleUploadedFile("voice.wav", audio, content_type="audio/wav")
        anon = APIClient()
        with self._settings(
            AI_STT_MAX_AUDIO_BYTES=1_500_000,
            AI_STT_RATE_LIMIT_PER_MINUTE=12,
            AI_STT_RATE_LIMIT_PER_DAY=100,
            AI_STT_GLOBAL_MINUTE_LIMIT=30,
            AI_STT_GLOBAL_DAILY_LIMIT=250,
        ):
            resp = anon.post("/api/v1/ai/transcribe/", {"audio": upload}, format="multipart")

        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json(), {"text": "سلام، برو به سلامت", "engine": "self-hosted-whisper"})
        self.assertEqual(resp["X-STT-Mode"], "local-vps")
        self.assertEqual(resp["Cache-Control"], "private, no-store")
        transcribe.assert_called_once_with(audio, "audio/wav")

    @mock.patch("apps.arman.speech.transcribe")
    def test_local_whisper_rejects_bad_audio_and_oversized_upload(self, transcribe):
        from django.core.files.uploadedfile import SimpleUploadedFile

        anon = APIClient()
        with self._settings(AI_STT_MAX_AUDIO_BYTES=16):
            bad = anon.post(
                "/api/v1/ai/transcribe/",
                {"audio": SimpleUploadedFile("bad.bin", b"bad-audio-data", content_type="application/octet-stream")},
                format="multipart",
            )
            large = anon.post(
                "/api/v1/ai/transcribe/",
                {"audio": SimpleUploadedFile("large.wav", b"RIFF" + bytes(4) + b"WAVEfmt " + bytes(32), content_type="audio/wav")},
                format="multipart",
            )
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(bad.json()["code"], "bad_audio_format")
        self.assertEqual(large.status_code, 413)
        self.assertEqual(large.json()["code"], "audio_too_large")
        transcribe.assert_not_called()

    @mock.patch("apps.arman.speech.transcribe", return_value="متن محرمانهٔ آزمایشی")
    def test_local_whisper_endpoint_requires_csrf_for_anonymous_requests(self, transcribe):
        from django.core.files.uploadedfile import SimpleUploadedFile

        audio = b"RIFF" + bytes(4) + b"WAVEfmt " + bytes(16)
        with self._settings(AI_STT_MAX_AUDIO_BYTES=1_500_000):
            strict = APIClient(enforce_csrf_checks=True)
            denied = strict.post(
                "/api/v1/ai/transcribe/",
                {"audio": SimpleUploadedFile("voice.wav", audio, content_type="audio/wav")},
                format="multipart",
            )
            self.assertEqual(denied.status_code, 403)
            self.assertEqual(denied.json()["code"], "csrf_failed")
            token = strict.get("/api/v1/auth/csrf/").json()["csrf"]
            allowed = strict.post(
                "/api/v1/ai/transcribe/",
                {"audio": SimpleUploadedFile("voice.wav", audio, content_type="audio/wav")},
                format="multipart",
                HTTP_X_CSRFTOKEN=token,
            )
        self.assertEqual(allowed.status_code, 200, allowed.content)
        self.assertEqual(allowed.json()["text"], "متن محرمانهٔ آزمایشی")
        transcribe.assert_called_once()

    def test_remote_ai_providers_require_https(self):
        from apps.aiproxy.views import _configured_providers

        with override_settings(
            AI_API_KEY="configured-provider-secret",
            AI_BASE_URL="http://provider.example/v1",
            AI_MODEL="puta",
            AI_AUTH_SCHEME="bearer",
            AI_PROVIDERS=[],
            AI_UPSTREAM_BASE="",
            AI_UPSTREAM_KEYS=[],
            AI_UPSTREAM_KEY="",
        ):
            self.assertEqual(_configured_providers(), [])

        before = _Upstream.calls
        with self._settings(
            AI_UPSTREAM_BASE="http://coarena.example/api/v1",
            AI_UPSTREAM_KEYS=["test-server-key"],
            AI_UPSTREAM_KEY="test-server-key",
            AI_API_KEY="",
        ):
            resp = self.client.post(
                "/api/v1/ai/chat/completions",
                {"messages": [{"role": "user", "content": "سلام"}]},
                format="json",
            )
        self.assertEqual(resp.status_code, 503)
        self.assertEqual(resp.json()["code"], "ai_insecure_upstream")
        self.assertEqual(_Upstream.calls, before)

    # ── بودجهٔ عملکرد (بند ۱۲) ──

    def test_anonymous_latency_budget(self):
        """۱۵ درخواست متوالی ناشناس با بالادستِ محلیِ echo؛ بودجهٔ سخاوتمندانهٔ CI."""
        import time as _time

        url = "/api/v1/ai/chat/completions"
        with self._settings():
            anon = APIClient()
            start = _time.monotonic()
            for i in range(15):
                resp = anon.post(
                    url, {"messages": [{"role": "user", "content": f"q{i}"}]}, format="json"
                )
                self.assertEqual(resp.status_code, 200)
            elapsed = _time.monotonic() - start
        self.assertLess(elapsed, 15.0, f"15 anonymous requests took {elapsed:.2f}s")


    def test_global_key_concurrency_cap_is_shared_across_pool_instances(self):
        """دو worker شبیه‌سازی‌شده نباید بیش از دو درخواست هم‌زمان روی یک کلید بفرستند."""
        from apps.aiproxy.keys import KeyPool
        from apps.aiproxy.models import AiKeyLease

        key = "shared-upstream-key-for-test"
        worker_a = KeyPool()
        worker_b = KeyPool()

        first = worker_a.reserve(key, max_inflight=2, lease_seconds=60)
        second = worker_b.reserve(key, max_inflight=2, lease_seconds=60)
        third = worker_a.reserve(key, max_inflight=2, lease_seconds=60)

        self.assertIsNotNone(first)
        self.assertIsNotNone(second)
        self.assertIsNone(third)
        self.assertEqual(AiKeyLease.objects.filter(expires_at__gt=time.time()).count(), 2)

        worker_a.release(first)
        third = worker_b.reserve(key, max_inflight=2, lease_seconds=60)
        self.assertIsNotNone(third)
        self.assertEqual(AiKeyLease.objects.filter(expires_at__gt=time.time()).count(), 2)

        worker_b.release(second)
        worker_b.release(third)
        self.assertEqual(AiKeyLease.objects.count(), 0)

    @mock.patch(
        "apps.arman.speech.synthesize",
        return_value=b"RIFF" + bytes(128),
    )
    def test_anonymous_local_persian_tts_returns_wav(self, synthesize):
        """چت‌صوتی ناشناس باید WAV را از موتور محلی بگیرد، نه از سرویس ابری."""
        anon = APIClient()
        with self._settings(
            AI_TTS_RATE_LIMIT_PER_MINUTE=10,
            AI_TTS_RATE_LIMIT_PER_DAY=100,
            AI_TTS_GLOBAL_MINUTE_LIMIT=60,
            AI_TTS_GLOBAL_DAILY_LIMIT=300,
        ):
            resp = anon.post(
                "/api/v1/ai/speech/",
                {"text": "سلام، چطوری؟"},
                format="json",
            )

        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp["Content-Type"], "audio/wav")
        self.assertEqual(resp["X-TTS-Mode"], "local-vps")
        self.assertTrue(resp.content.startswith(b"RIFF"))
        synthesize.assert_called_once_with("سلام، چطوری؟")

    @mock.patch(
        "apps.arman.speech.synthesize",
        return_value=b"RIFF" + bytes(128),
    )
    def test_local_tts_rejects_empty_and_oversized_text(self, synthesize):
        anon = APIClient()
        with self._settings():
            empty = anon.post("/api/v1/ai/speech/", {"text": "  "}, format="json")
            long_text = anon.post(
                "/api/v1/ai/speech/", {"text": "سلام" * 451}, format="json"
            )
        self.assertEqual(empty.status_code, 400)
        self.assertEqual(empty.json()["code"], "empty_text")
        self.assertEqual(long_text.status_code, 413)
        self.assertEqual(long_text.json()["code"], "text_too_long")
        synthesize.assert_not_called()

    @mock.patch(
        "apps.arman.speech.synthesize",
        return_value=b"RIFF" + bytes(128),
    )
    def test_anonymous_local_tts_requires_csrf(self, synthesize):
        with self._settings():
            strict = APIClient(enforce_csrf_checks=True)
            denied = strict.post(
                "/api/v1/ai/speech/", {"text": "سلام"}, format="json"
            )
            self.assertEqual(denied.status_code, 403)
            self.assertEqual(denied.json()["code"], "csrf_failed")
            token = strict.get("/api/v1/auth/csrf/").json()["csrf"]
            allowed = strict.post(
                "/api/v1/ai/speech/",
                {"text": "سلام"},
                format="json",
                HTTP_X_CSRFTOKEN=token,
            )
        self.assertEqual(allowed.status_code, 200)
        synthesize.assert_called_once_with("سلام")


class SharedEgressQuotaTests(TestCase):
    """«سایت با فیلترشکن کار نمی‌کند» — سهمیه‌ها نباید به IP مشترک بسته باشند.

    ریشهٔ باگ: سهمیهٔ روزانه/دقیقه‌ایِ پروکسی AI با کلید `min:<ip>` / `day:<ip>`
    شمرده می‌شد. هر خروجیِ VPN/NAT یک IP را بین صدها نفر تقسیم می‌کند، پس کاربری
    که تازه فیلترشکن را روشن می‌کرد — بدون آنکه حتی یک پیام فرستاده باشد —
    پیام «سهمیهٔ روزانهٔ این آدرس اینترنتی به پایان رسیده» می‌گرفت و چت/صدا/گفتار
    کامل از کار می‌افتاد. اکنون شناسهٔ سهمیه «حساب» است و IP فقط برای ترافیک
    ناشناس (و دیوارِ سوءاستفاده) به کار می‌رود.
    """

    VPN_IP = "198.51.100.23"   # IP مشترکِ خروجیِ فیلترشکن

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
        from django.core.cache import cache
        from apps.accounts.models import User

        _Upstream.behavior = "echo"
        _Upstream.calls = 0
        cache.clear()
        self.alice = User.objects.create_user(username="alice", password="S3cure-pass!")
        self.bob = User.objects.create_user(username="bob", password="S3cure-pass!")
        self.url = "/api/v1/ai/chat/completions"
        self.base = f"http://127.0.0.1:{self.port}/v1"

    def _settings(self, **extra):
        values = {
            "AI_PROXY_ENABLED": True,
            "AI_UPSTREAM_BASE": self.base,
            "AI_UPSTREAM_KEYS": ["test-server-key"],
            "AI_UPSTREAM_KEY": "test-server-key",
            "AI_PROXY_TIMEOUT": 5.0,
        }
        values.update(extra)
        return override_settings(**values)

    def _client(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    def _post(self, client, text):
        return client.post(
            self.url,
            {"messages": [{"role": "user", "content": text}]},
            format="json",
            HTTP_X_REAL_IP=self.VPN_IP,
        )

    def test_one_vpn_ip_does_not_share_the_daily_quota_between_accounts(self):
        with self._settings(AI_RATE_LIMIT_PER_MINUTE=0, AI_RATE_LIMIT_PER_DAY=2):
            alice = self._client(self.alice)
            for i in range(2):
                self.assertEqual(self._post(alice, f"a{i}").status_code, 200)
            denied = self._post(alice, "a-last")
            self.assertEqual(denied.status_code, 429)
            self.assertEqual(denied.json()["code"], "daily_limit")

            # همان IPِ مشترک، حساب دیگر: سهمیهٔ خودش را دارد و قفل نیست
            bob = self._client(self.bob)
            ok = self._post(bob, "b0")
            self.assertEqual(ok.status_code, 200)

    def test_anonymous_client_without_cookie_falls_back_to_ip_bucket(self):
        """کلاینتی که کوکی ندارد (ربات/ابزار) همان رفتار قبلی را دارد: سهمیهٔ IP."""
        with self._settings(AI_RATE_LIMIT_PER_MINUTE=0, AI_RATE_LIMIT_PER_DAY=1):
            first = self._post(APIClient(), "anon-1")
            self.assertEqual(first.status_code, 200)
            second = self._post(APIClient(), "anon-2")
            self.assertEqual(second.status_code, 429)
            self.assertEqual(second.json()["code"], "daily_limit")
            # پیام باید راهِ حل را بگوید، نه فقط «تمام شد»
            self.assertIn("حساب", second.json()["detail"])

    def test_health_sets_the_visitor_cookie(self):
        from apps.core.views import VISITOR_COOKIE

        resp = APIClient().get("/api/v1/health/")
        self.assertEqual(resp.status_code, 200)
        self.assertIn(VISITOR_COOKIE, resp.cookies)
        value = resp.cookies[VISITOR_COOKIE].value
        self.assertRegex(value, r"^[a-f0-9]{32}$")
        self.assertTrue(resp.cookies[VISITOR_COOKIE]["httponly"])

    def test_two_anonymous_visitors_behind_one_ip_have_separate_quota(self):
        """بازدیدکنندهٔ بدون حساب هم هویت کوکی دارد، نه IP مشترکِ فیلترشکن."""
        with self._settings(AI_RATE_LIMIT_PER_MINUTE=0, AI_RATE_LIMIT_PER_DAY=2):
            alice = APIClient()
            self.assertEqual(alice.get("/api/v1/health/").status_code, 200)
            for i in range(2):
                self.assertEqual(self._post(alice, f"a{i}").status_code, 200)
            self.assertEqual(self._post(alice, "a-last").status_code, 429)

            # مرورگر دیگر، همان IP خروجی VPN: سهمیهٔ خودش
            bob = APIClient()
            self.assertEqual(bob.get("/api/v1/health/").status_code, 200)
            self.assertEqual(self._post(bob, "b0").status_code, 200)

    def test_network_ceiling_bounds_a_cookie_rotating_client(self):
        """پاک‌کردن/چرخاندن کوکی سهمیهٔ بی‌نهایت نمی‌سازد؛ سقفِ شبکه می‌بندد."""
        with self._settings(
            AI_RATE_LIMIT_PER_MINUTE=0,
            AI_RATE_LIMIT_PER_DAY=0,
            AI_IP_MINUTE_LIMIT=2,
            AI_IP_DAILY_LIMIT=0,
        ):
            for i in range(2):
                client = APIClient()
                resp = client.post(
                    self.url,
                    {"messages": [{"role": "user", "content": f"rot{i}"}]},
                    format="json",
                    HTTP_X_REAL_IP=self.VPN_IP,
                    HTTP_COOKIE=f"aop_vid={i:032x}",
                )
                self.assertEqual(resp.status_code, 200, i)
            denied = APIClient().post(
                self.url,
                {"messages": [{"role": "user", "content": "rot-last"}]},
                format="json",
                HTTP_X_REAL_IP=self.VPN_IP,
                HTTP_COOKIE="aop_vid=" + "f" * 32,
            )
            self.assertEqual(denied.status_code, 429)
            self.assertEqual(denied.json()["code"], "rate_limited")

    def test_duplicate_guard_does_not_collide_across_accounts_on_one_ip(self):
        with self._settings(
            AI_RATE_LIMIT_PER_MINUTE=0,
            AI_RATE_LIMIT_PER_DAY=0,
            AI_DUPLICATE_WINDOW=5,
        ):
            first = self._post(self._client(self.alice), "سلام")
            self.assertEqual(first.status_code, 200)
            # کاربر دیگر پشت همان IP، همان متن: درخواست او «تکراری» نیست
            other = self._post(self._client(self.bob), "سلام")
            self.assertEqual(other.status_code, 200)

    def test_quota_identity_uses_account_when_signed_in(self):
        from apps.aiproxy.ratelimit import quota_identity

        class _Req:
            def __init__(self, user):
                self.user = user
                self.META = {"HTTP_X_REAL_IP": self_ip}

        self_ip = self.VPN_IP
        self.assertEqual(quota_identity(_Req(self.alice)), f"u:{self.alice.pk}")
        from django.contrib.auth.models import AnonymousUser
        self.assertEqual(quota_identity(_Req(AnonymousUser())), f"ip:{self.VPN_IP}")
