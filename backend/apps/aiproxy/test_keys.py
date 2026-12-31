"""استخر کلیدها + failover واقعی: کلید ۴۲۹/۴۰۱ باید بی‌صدا با کلید بعدی جبران شود."""
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

from django.test import TestCase, TransactionTestCase, override_settings
from rest_framework.test import APIClient

from .keys import KeyPool


class _Flaky(BaseHTTPRequestHandler):
    """کلید «bad-…» را رد می‌کند، کلید «good-…» را می‌پذیرد؛ مدل ناموجود را ۴۰۴ می‌دهد."""

    seen_auth = []
    seen_models = []
    bad_request_seen = threading.Event()
    wait_for_bad_request = False

    def log_message(self, *args):
        pass

    def _send(self, code, payload):
        import json
        raw = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        import json
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")
        auth = self.headers.get("Authorization", "")
        _Flaky.seen_auth.append(auth)
        _Flaky.seen_models.append(body.get("model"))
        if "bad" in auth:
            _Flaky.bad_request_seen.set()
            return self._send(429, {"error": "quota exhausted"})
        if "good" in auth and _Flaky.wait_for_bad_request:
            # Synchronize on the request, not a timing sleep: the good response
            # must not win before the test has observed the dead first key.
            _Flaky.bad_request_seen.wait(timeout=2)
        if body.get("model") == "missing-model":
            return self._send(404, {"error": "model not found"})
        return self._send(200, {"ok": True, "model": body.get("model"), "auth": auth[-4:]})

    def do_GET(self):
        self._send(200, {"data": [{"id": "gpt-6-luna"}]})


class KeyPoolTests(TestCase):
    def test_round_robin_and_cooldown(self):
        p = KeyPool()
        keys = ["k1", "k2", "k3"]
        first = p.order(keys)
        second = p.order(keys)
        self.assertNotEqual(first, second)          # نوبتی می‌چرخد
        p.penalize("k1", 429, cooldown=30, cap=600)
        self.assertNotIn("k1", p.available(keys))
        snap = p.snapshot(keys)
        self.assertEqual(snap["ready"], 2)
        # عدد خالص باشد تا پارسر لاگ دیپلوی درست بخواند (نه true/false)
        self.assertIsInstance(snap["ready"], int)
        self.assertEqual(snap["total"], 3)
        p.reward("k1")
        self.assertIn("k1", p.available(keys))

    def test_cooldown_grows_and_caps(self):
        p = KeyPool()
        for _ in range(5):
            p.penalize("k", 500, cooldown=30, cap=100)
        self.assertLessEqual(p.snapshot(["k"])["items"][0]["cooldown_s"], 100)


class FailoverTests(TransactionTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _Flaky)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}/v1"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        super().tearDownClass()

    def setUp(self):
        from apps.accounts.models import User
        from .keys import pool

        _Flaky.seen_auth = []
        _Flaky.seen_models = []
        _Flaky.bad_request_seen.clear()
        _Flaky.wait_for_bad_request = False
        pool.__init__()  # وضعیت تمیز برای هر تست
        # نشان «درخواست تکراری» در کش locmem می‌ماند و تست بعدی را 429 می‌کند
        from django.core.cache import cache

        cache.clear()
        self.user = User.objects.create_user(username="pool", password="S3cure-pass!")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def _cfg(self, **extra):
        values = {
            "AI_PROXY_ENABLED": True,
            "AI_UPSTREAM_BASE": self.base,
            "AI_UPSTREAM_KEYS": ["bad-key-1111", "good-key-2222"],
            "AI_UPSTREAM_KEY": "",
            "AI_PREFERRED_MODEL": "gpt-6-luna",
            "AI_MODEL_FALLBACKS": [],
            "AI_PROXY_TIMEOUT": 5.0,
            "AI_MAX_ATTEMPTS": 0,
        }
        values.update(extra)
        return override_settings(**values)

    def test_second_key_takes_over_silently(self):
        """کلید سالم جواب می‌دهد و کاربر هرگز ۴۲۹ کلید دیگر را نمی‌بیند.

        با مسابقهٔ موازی (AI_PARALLEL_KEYS=2)، کلید سالم می‌تواند **قبل از** اینکه
        کلید ۴۲۹خورده اصلاً فرستاده شود برنده شود — پس تعداد درخواست‌های بالادست
        دیگر همیشه ۲ نیست. چیزی که تضمین می‌شود: پاسخ ۲۰۰ از کلید سالم، و صفر
        ۴۲۹ در پاسخ کاربر. سناریوی «کلید اول شکست می‌خورد، دومی جواب می‌دهد» در
        `test_race_survives_a_dead_first_key` با تأخیر عمدی آزمایش می‌شود.
        """
        with self._cfg():
            resp = self.client.post("/api/v1/ai/chat/completions",
                                    {"model": "gpt-6-luna", "messages": []}, format="json")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["model"], "gpt-6-luna")
        self.assertEqual(resp.json()["auth"], "2222")
        self.assertLessEqual(len(_Flaky.seen_auth), 2)
        self.assertEqual(resp["X-AI-Key"], "key-2222")  # مقدار header باید ASCII باشد

    def test_race_survives_a_dead_first_key(self):
        """کلید اول ۴۲۹ بدهد: کلید دوم (که موازی شروع می‌شود) پاسخ را نجات می‌دهد."""
        from .keys import DbSharedState, pool

        # Keep this integration test focused on the HTTP race, not on SQLite's
        # cross-thread write locks.  The production reservation code is covered
        # separately; here reservations are local tokens and the shared cursor
        # is fixed so the dead key is deterministically first.
        _Flaky.wait_for_bad_request = True
        try:
            with (
                self._cfg(AI_HEDGE_AFTER_MS=0, AI_KEY_ROTATE_SECONDS=0),
                mock.patch.object(pool, "shared", DbSharedState(enabled=False)),
                mock.patch.object(pool, "_cursor", 0),
                mock.patch.object(pool, "reserve", side_effect=lambda key, **kwargs: f"lease-{key}"),
                mock.patch.object(pool, "release", return_value=None),
            ):
                resp = self.client.post("/api/v1/ai/chat/completions",
                                        {"model": "gpt-6-luna", "messages": []}, format="json")
        finally:
            _Flaky.wait_for_bad_request = False
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["auth"], "2222")
        self.assertIn("Bearer bad-key-1111", _Flaky.seen_auth)   # کلید مرده امتحان شد
        self.assertEqual(resp["X-AI-Mode"], "race")

    def test_unknown_model_falls_back_to_preferred(self):
        with self._cfg():
            resp = self.client.post("/api/v1/ai/chat/completions",
                                    {"model": "missing-model", "messages": []}, format="json")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["model"], "gpt-6-luna")
        self.assertIn("missing-model", _Flaky.seen_models)

    def test_client_key_wins_and_no_server_key_used(self):
        with self._cfg():
            resp = self.client.post("/api/v1/ai/chat/completions", {"model": "gpt-6-luna", "messages": []},
                                    format="json", HTTP_AUTHORIZATION="Bearer user-own-key-9999")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(_Flaky.seen_auth, ["Bearer user-own-key-9999"])

    def test_all_keys_dead_returns_503_with_actionable_code(self):
        with self._cfg(AI_UPSTREAM_KEYS=["bad-key-1111", "bad-key-3333"]):
            resp = self.client.post("/api/v1/ai/chat/completions",
                                    {"model": "gpt-6-luna", "messages": []}, format="json")
        self.assertEqual(resp.status_code, 503)
        self.assertEqual(resp.json()["code"], "ai_all_keys_failed")

    def test_health_reports_pool_presence(self):
        with self._cfg():
            resp = self.client.get("/api/v1/health/")
        self.assertTrue(resp.json()["ai_proxy"])


class ModelChainTests(TestCase):
    def test_gemini_3_8_flash_is_priority_one(self):
        # تصمیم صاحب محصول (دسامبر ۲۰۲۶): ترجیح اول gemini-3-8-flash برای
        # هم پلتفرم و هم ایجنت‌ها؛ gpt-6-luna حالا اولین پشتیبان است.
        from .keys import PREFERRED_MODEL, SECOND_PRIORITY_MODELS, default_model_chain

        self.assertEqual(PREFERRED_MODEL, "gemini-3-8-flash")
        self.assertEqual(default_model_chain()[0], "gemini-3-8-flash")
        self.assertEqual(SECOND_PRIORITY_MODELS[0], "gpt-6-luna")

    def test_priority_two_is_exactly_the_requested_order(self):
        from .keys import SECOND_PRIORITY_MODELS, default_model_chain

        chain = default_model_chain()
        self.assertEqual(chain[1:], SECOND_PRIORITY_MODELS)
        self.assertEqual(len(SECOND_PRIORITY_MODELS), 32)

    def test_chain_covers_all_provider_families(self):
        from .keys import PREFERRED_MODEL, SECOND_PRIORITY_MODELS, default_model_chain

        chain = default_model_chain()
        families = ("gpt-", "claude-", "gemini-", "grok-", "kimi-", "qwen", "glm-",
                    "deepseek-", "nova-", "mistral", "ministral-", "hy4")
        for prefix in families:
            self.assertTrue(any(m.startswith(prefix) for m in chain), f"missing family {prefix}")
        lowered = [m.lower() for m in chain]
        self.assertEqual(len(lowered), len(set(lowered)))
        self.assertTrue(set(chain) <= set(SECOND_PRIORITY_MODELS) | {PREFERRED_MODEL})

    def test_explicit_fallbacks_win_over_default_chain(self):
        with override_settings(AI_MODEL_FALLBACKS=["nova-lite"], AI_PREFERRED_MODEL="gpt-6-luna"):
            from .views import _model_candidates

            chain = _model_candidates({"model": "gpt-6-luna"})
        self.assertEqual(chain, ["gpt-6-luna", "nova-lite"])

    def test_strict_mode_never_swaps_the_model(self):
        with override_settings(AI_MODEL_STRICT=True, AI_MODEL_FALLBACKS=["nova-lite"]):
            from .views import _model_candidates

            self.assertEqual(_model_candidates({"model": "gpt-6-luna"}), ["gpt-6-luna"])

    def test_client_model_is_tried_first(self):
        with override_settings(AI_MODEL_FALLBACKS=[], AI_MODEL_STRICT=False, AI_PREFERRED_MODEL="gpt-6-luna"):
            from .views import _model_candidates

            chain = _model_candidates({"model": "kimi-k3"})
        self.assertEqual(chain[0], "kimi-k3")

    def test_chain_is_unlimited_by_default(self):
        from .views import _cap_chain

        chain = [f"m{i}" for i in range(33)]
        with override_settings(AI_MAX_MODEL_TRIES=0):
            self.assertEqual(len(_cap_chain(chain, keys_len=9)), 33)

    def test_chain_can_be_capped_explicitly(self):
        from .views import _cap_chain

        with override_settings(AI_MAX_MODEL_TRIES=2):
            self.assertEqual(len(_cap_chain(["a", "b", "c", "d"], keys_len=3)), 2)


class AttemptBudgetTests(TestCase):
    """بودجهٔ تلاش باید با تعداد کلیدها مقیاس بخورد، نه با طول زنجیرهٔ مدل.

    با ۹ کلید و ۳۳ مدل، پیش‌فرض قبلی در بدترین حالت ۲۹۷ درخواست به بالادست می‌زد؛
    با timeout ۱۲۰ ثانیه‌ای این یعنی سقف نظری ~۱۰ ساعت برای یک پیام کاربر.
    مستندات (`docs/backend/ci-cd.md`) هم صریح می‌گوید «تعداد تلاش‌ها خودکار = تعداد کلیدها».
    """

    def setUp(self):
        from apps.aiproxy.views import _attempt_plan

        self.plan = _attempt_plan

    def _kw(self, keys, fallbacks=None, preferred="gpt-6-luna"):
        from django.test import override_settings

        return override_settings(
            AI_PREFERRED_MODEL=preferred,
            AI_MODEL_FALLBACKS=fallbacks or [],
            AI_MODEL_STRICT=False,
            AI_MAX_ATTEMPTS=0,
        )

    def test_default_budget_is_bounded_by_keys_not_by_chain_length(self):
        keys = [f"key-{i:04d}" for i in range(9)]
        with self._kw(keys):
            plan = self.plan({"model": "gpt-6-luna"}, keys, "")
        self.assertLessEqual(len(plan), 2 * len(keys),
                             f"budget {len(plan)} for {len(keys)} keys is unbounded")
        self.assertGreater(len(plan), 0)

    def test_every_key_is_tried_before_switching_model(self):
        keys = [f"key-{i:04d}" for i in range(3)]
        with self._kw(keys):
            plan = self.plan({"model": "gpt-6-luna"}, keys, "")
        first_keys = [k for k, _ in plan[:3]]
        self.assertEqual(len(set(first_keys)), 3, "same key repeated before all keys were tried")

    def test_explicit_attempt_cap_is_respected(self):
        keys = [f"key-{i:04d}" for i in range(9)]
        with self._kw(keys), override_settings(AI_MAX_ATTEMPTS=4):
            plan = self.plan({"model": "gpt-6-luna"}, keys, "")
        self.assertEqual(len(plan), 4)

    def test_client_key_never_uses_server_keys_but_walks_model_chain(self):
        """کلید کاربر: هرگز کلید سرور وارد برنامه نمی‌شود، ولی زنجیرهٔ مدل طی می‌شود.

        قرارداد قبلی [(کلید, None)] بود و 403 بالادست برای یک مدلِ غیرمجاز را به
        شکلِ گمراه‌کنندهٔ «کلید نامعتبر» به کاربر برمی‌گرداند.
        """
        keys = [f"key-{i:04d}" for i in range(9)]
        with self._kw(keys):
            plan = self.plan({"model": "gpt-6-luna"}, keys, "user-own-key-9999")
        self.assertTrue(plan)
        self.assertEqual({k for k, _ in plan}, {"user-own-key-9999"})
        self.assertEqual(plan[0], ("user-own-key-9999", "gpt-6-luna"))
        self.assertLessEqual(len(plan), 4, "client chain default cap is 4 attempts")
        self.assertEqual(len({m for _, m in plan}), len(plan), "models must not repeat")


class RaceSpeedTests(TransactionTestCase):
    """سرعت: کلید کند نباید کاربر را معطل کند (مسابقهٔ موازی، نه صف)."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        import threading
        import time as _time
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

        class _Slow(BaseHTTPRequestHandler):
            delay = 0.0
            slow_suffix = "1111"

            def log_message(self, *a):
                pass

            def do_POST(self):
                import json as _json

                length = int(self.headers.get("Content-Length", 0))
                _json.loads(self.rfile.read(length) or b"{}")
                auth = self.headers.get("Authorization", "")
                if auth.endswith(self.slow_suffix):
                    _time.sleep(self.delay)      # کلید «کند»
                raw = b'{"choices":[{"message":{"role":"assistant","content":"ok"}}]}'
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        cls._slow = _Slow
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _Slow)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}/v1"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        super().tearDownClass()

    def setUp(self):
        from django.core.cache import cache
        from rest_framework.test import APIClient

        from .keys import pool

        cache.clear()
        pool.__init__()
        self.client = APIClient()
        self._slow.delay = 0.0

    def _post(self, **extra):
        from django.test import override_settings

        values = {
            "AI_PROXY_ENABLED": True,
            "AI_UPSTREAM_BASE": self.base,
            "AI_UPSTREAM_KEYS": ["slow-key-1111", "fast-key-2222"],
            "AI_UPSTREAM_KEY": "",
            "AI_PREFERRED_MODEL": "gpt-6-luna",
            "AI_MODEL_FALLBACKS": [],
            "AI_MODEL_STRICT": True,
            "AI_PROXY_TIMEOUT": 20.0,
            "AI_CHAT_TIMEOUT": 20.0,
            "AI_MAX_ATTEMPTS": 0,
            "AI_CHAT_MAX_ATTEMPTS": 4,
            "AI_DUPLICATE_WINDOW": 0,
            "AI_KEY_ROTATE_SECONDS": 0,
            "AI_PARALLEL_KEYS": 2,
            "AI_HEDGE_AFTER_MS": 150,
            "AI_RATE_LIMIT_PER_MINUTE": 1000,
            "AI_RATE_LIMIT_PER_DAY": 10000,
            "AI_GLOBAL_MINUTE_LIMIT": 10000,
            "AI_GLOBAL_DAILY_LIMIT": 100000,
        }
        values.update(extra)
        import time as _time

        started = _time.monotonic()
        with override_settings(**values):
            resp = self.client.post(
                "/api/v1/ai/chat/completions",
                {"messages": [{"role": "user", "content": "سلام، یه سؤال"}]},
                format="json",
            )
        return resp, _time.monotonic() - started

    def test_slow_key_does_not_block_the_user(self):
        """کلید اول ۳ ثانیه کند است؛ با hedging پاسخ باید بسیار سریع‌تر برسد."""
        self._slow.delay = 3.0
        # ترتیب تلاش از برنامه می‌آید؛ پایهٔ چرخش را روی کلید کند قفل می‌کنیم
        time_window = 0
        resp, elapsed = self._post()
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp["X-AI-Mode"], "race")
        self.assertLess(elapsed, 2.0,
                        f"a slow key blocked the user for {elapsed:.2f}s (queue behaviour)")

    def test_parallel_can_be_switched_off(self):
        """AI_PARALLEL_KEYS=1 → رفتار صف قبلی (سازگاری و امکان خاموش‌کردن)."""
        self._slow.delay = 0.0
        resp, _elapsed = self._post(AI_PARALLEL_KEYS=1)
        self.assertEqual(resp.status_code, 200)
        self.assertNotEqual(resp.headers.get("X-AI-Mode"), "race")
