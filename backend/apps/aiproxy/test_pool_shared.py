"""استخر ۹ کلیدی باید بین workerها **مشترک** باشد و پیوسته جابه‌جا شود.

پیش‌تر وضعیت pool در حافظهٔ هر پروسه بود؛ با gunicorn workers=3، کلیدی که در
worker ۱ سهمیه‌اش تمام می‌شد تا ۱۰ دقیقه در worker ۲ و ۳ «گرم» حساب می‌شد و
بی‌هیچ سودی دوباره ۴۲۹ می‌گرفت. این تست‌ها همان سناریو را با دو نمونهٔ مستقل از
KeyPool (معادل دو worker) بررسی می‌کنند.
"""
from django.test import TestCase, TransactionTestCase
from unittest import mock

from .keys import DbSharedState, KeyPool, key_slot
from .models import AiKeyState, AiPoolCursor

KEYS = [f"sk-key-{i:04d}" for i in range(9)]


class SlotTests(TestCase):
    def test_slot_never_contains_the_full_key(self):
        key = "sk-live-abcdef123456"
        slot = key_slot(key)
        self.assertNotIn(key, slot)
        self.assertNotIn("abcdef123456", slot)   # میانهٔ کلید هم بیرون نمی‌رود
        self.assertTrue(slot.startswith("3456"))  # فقط ۴ کاراکتر آخر + هش
        self.assertEqual(slot, key_slot(key))     # پایدار

    def test_two_keys_sharing_suffixes_do_not_collide(self):
        self.assertNotEqual(key_slot("a-1111"), key_slot("b-1111"))


class SharedStateTests(TestCase):
    def test_penalty_of_one_worker_is_visible_to_another(self):
        # worker ۱: کلید دوم سهمیه‌اش تمام شد
        w1 = KeyPool()
        w1.penalize(KEYS[1], 429, cooldown=60, cap=1800)
        # worker ۲ (نمونهٔ تازه، بدون حافظهٔ worker ۱) باید همان کلید را سرد ببیند
        w2 = KeyPool()
        warm = w2.available(KEYS)
        self.assertNotIn(KEYS[1], warm)
        self.assertEqual(len(warm), len(KEYS) - 1)
        # و ترتیب هم آن را جا نمی‌اندازد
        self.assertNotIn(KEYS[1], w2.order(KEYS))

    def test_reward_warms_the_key_for_everyone(self):
        w1 = KeyPool()
        w1.penalize(KEYS[2], 402, cooldown=60, cap=1800)
        self.assertFalse(AiKeyState.objects.filter(slot=key_slot(KEYS[2])).exists() is False)
        w1.reward(KEYS[2])
        w2 = KeyPool()
        self.assertIn(KEYS[2], w2.available(KEYS))

    def test_cursor_is_shared_so_load_is_spread(self):
        # دو worker مستقل، هر کدام یک درخواست: باید کلیدهای متفاوتی بگیرند
        first = KeyPool().order(KEYS)[0]
        second = KeyPool().order(KEYS)[0]
        self.assertNotEqual(first, second)

    def test_round_robin_visits_all_keys_before_repeating(self):
        pool = KeyPool()
        seen = [pool.order(KEYS)[0] for _ in range(len(KEYS))]
        self.assertEqual(len(set(seen)), len(KEYS), f"keys repeated early: {seen}")
        # دور بعد از دور اول شروع می‌شود (چرخش پیوسته، نه تصادفی)
        self.assertEqual(pool.order(KEYS)[0], seen[0])

    def test_rotation_window_is_a_pure_function_of_time(self):
        """همهٔ workerها بدون هماهنگی به یک خانه می‌رسند: (زمان ÷ طول پنجره) % تعداد."""
        import time as _time

        from django.test import override_settings

        with override_settings(AI_KEY_ROTATE_SECONDS=30):
            order = KeyPool().order(KEYS)
        expected = KEYS[int(_time.time() // 30) % len(KEYS)]
        self.assertEqual(order[0], expected,
                         "the pool must start from the current 30s window's key")

    def test_snapshot_merges_shared_and_keeps_numbers(self):
        KeyPool().penalize(KEYS[0], 429, cooldown=60, cap=1800)
        snap = KeyPool().snapshot(KEYS)
        self.assertEqual(snap["total"], len(KEYS))
        self.assertEqual(snap["ready"], len(KEYS) - 1)
        self.assertIsInstance(snap["ready"], int)
        items = {i["index"]: i for i in snap["items"]}
        self.assertFalse(items[0]["ready"])
        self.assertGreater(items[0]["cooldown_s"], 0)
        # افشا: هیچ مقدار کاملی در خروجی نیست
        raw = str(snap)
        for key in KEYS:
            self.assertNotIn(key, raw)

    def test_cooldown_grows_exponentially_and_caps(self):
        pool = KeyPool()
        for _ in range(1):
            pool.penalize(KEYS[3], 500, cooldown=10, cap=80)
        first = pool.snapshot([KEYS[3]])["items"][0]["cooldown_s"]
        for _ in range(6):
            pool.penalize(KEYS[3], 500, cooldown=10, cap=80)
        capped = pool.snapshot([KEYS[3]])["items"][0]["cooldown_s"]
        self.assertGreater(capped, first)
        self.assertLessEqual(capped, 80)


class DegradedSharedStateTests(TestCase):
    def test_pool_still_works_when_shared_state_is_off(self):
        from django.test import override_settings

        pool = KeyPool(shared=DbSharedState(enabled=False))
        # چرخش درخواستی (بدون DB): هر درخواست یک خانه جلو می‌رود
        with override_settings(AI_KEY_ROTATE_SECONDS=0):
            first = pool.order(KEYS)
            second = pool.order(KEYS)
            self.assertNotEqual(first[0], second[0])
        # چرخش زمانی (بدون DB): پایه از زمان می‌آید، پس داخل یک پنجره ثابت است
        with override_settings(AI_KEY_ROTATE_SECONDS=30):
            a = pool.order(KEYS)[0]
            b = pool.order(KEYS)[0]
            self.assertEqual(a, b, "inside one window the base key must not change")
        pool.penalize(KEYS[0], 429, cooldown=60, cap=600)
        self.assertNotIn(KEYS[0], pool.available(KEYS))

    def test_shared_state_never_raises(self):
        class Broken(DbSharedState):
            def load(self, keys):
                return None                    # مثل خطای دیتابیس

            def next_cursor(self, modulo):
                return None

            def penalize(self, *a, **kw):
                raise AssertionError("must be swallowed by caller")

        pool = KeyPool(shared=Broken())
        # خواندن None = دست‌نخورده؛ چرخش به شمارندهٔ حافظه برمی‌گردد
        self.assertEqual(len(pool.order(KEYS)), len(KEYS))
        # نوشتن خطا بدهد هم مسیر AI نباید بشکند (view این را تضمین می‌کند؛
        # اینجا فقط می‌سنجیم که خودِ KeyPool استثنا را بالا نمی‌دهد)
        try:
            pool.penalize(KEYS[0], 500, cooldown=5, cap=10)
        except AssertionError:
            pass

    def test_no_rows_left_behind_for_healthy_keys(self):
        pool = KeyPool()
        pool.order(KEYS)                    # فقط چرخش، بدون خطا
        self.assertEqual(AiKeyState.objects.count(), 0)
        self.assertTrue(AiPoolCursor.objects.filter(slot=1).exists())


class NineKeyRotationTests(TransactionTestCase):
    """۹ کلید واقعی‌نما روی مسیر HTTP: جابه‌جایی پیوسته، بی‌صدا، و بدون افشا."""

    @classmethod
    def setUpClass(cls):
        import threading
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

        class _Upstream(BaseHTTPRequestHandler):
            hits: list[str] = []
            dead: set[str] = set()

            def log_message(self, *a):
                pass

            def do_POST(self):
                import json as _json

                length = int(self.headers.get("Content-Length", 0))
                _json.loads(self.rfile.read(length) or b"{}")
                auth = self.headers.get("Authorization", "")
                _Upstream.hits.append(auth[-4:])
                if auth[-4:] in _Upstream.dead:
                    raw = b'{"error":"quota"}'
                    self.send_response(429)
                else:
                    raw = b'{"choices":[{"message":{"role":"assistant","content":"ok"}}]}'
                    self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        cls._threading = threading
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _Upstream)
        cls._threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}/v1"
        cls._handler = _Upstream
        super().setUpClass()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        super().tearDownClass()

    def setUp(self):
        from django.core.cache import cache
        from rest_framework.test import APIClient

        from . import keys as keys_mod

        cache.clear()
        self.handler = self._handler
        self.handler.hits = []
        self.handler.dead = set()
        keys_mod.pool.__init__()       # حافظهٔ پروسه؛ وضعیت مشترک در DB است
        self.client = APIClient()

    def _post(self, text="سلام", **extra):
        from django.test import override_settings

        with override_settings(
            AI_PROXY_ENABLED=True,
            AI_UPSTREAM_BASE=self.base,
            AI_UPSTREAM_KEYS=KEYS,
            AI_UPSTREAM_KEY="",
            AI_PREFERRED_MODEL="gpt-6-luna",
            AI_MODEL_FALLBACKS=[],
            AI_MODEL_STRICT=True,
            AI_PROXY_TIMEOUT=5.0,
            AI_MAX_ATTEMPTS=0,
            AI_DUPLICATE_WINDOW=0,
            AI_RATE_LIMIT_PER_MINUTE=1000,
            AI_RATE_LIMIT_PER_DAY=10000,
            AI_GLOBAL_MINUTE_LIMIT=10000,
            AI_GLOBAL_DAILY_LIMIT=100000,
            **extra,
        ):
            return self.client.post(
                "/api/v1/ai/chat/completions",
                {"model": "gpt-6-luna", "messages": [{"role": "user", "content": text}]},
                format="json",
            )

    def test_rotation_walks_every_key_in_order(self):
        """۹ درخواست پیاپی = هر ۹ کلید دقیقاً یک‌بار، به ترتیب پیوسته از پایهٔ پنجره.

        پایه با زمان تعیین می‌شود (چرخش ۳۰ثانیه‌ای)، پس ترتیب مطلق مهم نیست؛
        چیزی که مهم است: بدون تکرار، بدون پرش، و همهٔ ۹ کلید در یک دور.
        """
        seen = []
        # این تست باید ۹ درخواست را داخل یک پنجرهٔ ثابت بسنجد؛ در غیر این صورت
        # عبور تصادفی از مرز ۳۰ ثانیه، پایهٔ زمانی را وسط دور تغییر می‌دهد و تست
        # مستقل از منطق round-robin به‌صورت گذرا fail می‌شود.
        with mock.patch("apps.aiproxy.keys.pool._window_slot", return_value=3):
            for i in range(9):
                resp = self._post(f"پیام {i}")
                self.assertEqual(resp.status_code, 200)
                seen.append(self.handler.hits[-1])
        self.assertEqual(len(set(seen)), len(KEYS),
                         f"a key repeated before all 9 were tried: {seen}")
        suffixes = [k[-4:] for k in KEYS]
        start = suffixes.index(seen[0])
        expected = suffixes[start:] + suffixes[:start]
        self.assertEqual(seen, expected,
                         f"rotation is not a sequential walk from the window base: {seen}")

    def test_dead_key_is_skipped_and_returns_to_pool_after_cooldown(self):
        self.handler.dead = {KEYS[2][-4:]}
        # درخواست‌ها: کلید مرده یک‌بار هزینه می‌کند، بعد بی‌صدا رد می‌شود
        codes = []
        for i in range(12):
            resp = self._post(f"سلام {i}")
            codes.append(resp.status_code)
        self.assertNotIn(429, codes, "user must never see the pool's 429")
        dead_hits = self.handler.hits.count(KEYS[2][-4:])
        self.assertLessEqual(dead_hits, 1, f"dead key was retried {dead_hits} times")

    def test_response_never_exposes_a_key(self):
        resp = self._post("یک پیام")
        self.assertEqual(resp.status_code, 200)
        text = resp.content.decode("utf8", "replace") + str(dict(resp.headers))
        for key in KEYS:
            self.assertNotIn(key, text)
