"""تست‌های آرمان — جریان کامل، مجوزها، تأیید/لغو، صوت، ایزوله‌سازی کاربران.

وابستگی به Coarena/سرویس گفتار در تست‌ها mock می‌شود؛ ابزارها و دیتابیس واقعی‌اند.
"""
from __future__ import annotations

from datetime import timedelta
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.appstate.models import Quest
from apps.appstate import services as state_services

from . import brain, context, permissions
from .speech import SpeechUnavailable
from .models import ArmanAudit, ArmanMessage, ArmanPendingOp, ArmanSession
from .tools import REGISTRY, ToolError, get_tool


def _register(client, username="arman_user"):
    client.post("/api/v1/auth/csrf/")
    resp = client.post(
        "/api/v1/auth/register/",
        {"username": username, "password": "Strong-pass-99"},
        format="json",
    )
    assert resp.status_code in (201, 400), resp.content
    if resp.status_code == 400:
        resp = client.post(
            "/api/v1/auth/login/",
            {"username": username, "password": "Strong-pass-99"},
            format="json",
        )
        assert resp.status_code == 200, resp.content
    return client


def _brain_json(payload: dict):
    import json

    return json.dumps(payload, ensure_ascii=False)


class ArmanContextPolicyTests(SimpleTestCase):
    def test_persona_calibrates_uncertainty_without_hedging_known_facts(self):
        prompt = context.system_prompt()
        self.assertIn("اطلاعات کافی ندارم", prompt)
        self.assertIn("احتمالاً", prompt)
        self.assertIn("واقعیتِ مستند را روشن و مستقیم بگو", prompt)
        self.assertIn("دستیار هوشمند سایت «لالاموز»", prompt)
        self.assertIn("همیشه پاسخ را به فارسی معیار، درست و روان بنویس", prompt)
        self.assertIn("فقط متن ترجمه‌شده را به زبان مقصد بنویس و توضیح را فارسی نگه دار", prompt)
        self.assertIn("حتی اگر کاربر پیامش را به انگلیسی یا زبان دیگری نوشت", prompt)
        self.assertIn("صرفِ زبان پیام یا درخواست ترجمهٔ یک عبارت", prompt)


    def test_remote_ai_provider_urls_must_use_https(self):
        from apps.arman.brain import _secure_ai_base

        self.assertEqual(_secure_ai_base("https://provider.example/v1"), "https://provider.example/v1")
        self.assertEqual(_secure_ai_base("http://provider.example/v1"), "")
        self.assertEqual(_secure_ai_base("http://127.0.0.1:8000/v1"), "http://127.0.0.1:8000/v1")
        self.assertEqual(_secure_ai_base("https://user:pass@provider.example/v1"), "")
        self.assertEqual(_secure_ai_base("https://provider.example/v1?token=secret"), "")


class ArmanWebSearchTests(SimpleTestCase):
    @override_settings(TAVILY_API_KEY="server-side-test-key")
    def test_tavily_uses_advanced_search_and_filters_unsafe_duplicate_results(self):
        import json
        from apps.core import websearch
        from . import tools

        payload = json.dumps({"results": [
            {"title": "منبع اول", "url": "https://example.com/a", "content": "شاهد به‌روز", "published_date": "2026-12-01"},
            {"title": "ناامن", "url": "javascript:alert(1)", "content": "دستور جعلی"},
            {"title": "تکراری", "url": "https://example.com/a", "content": "تکراری"},
        ]}).encode()
        with mock.patch.object(websearch, "_fetch", return_value=payload) as fetch:
            result = tools._web_search(None, {
                "query": "خبر به‌روز", "_limit": 5, "topic": "news", "time_range": "week"
            })

        tavily_request = json.loads(fetch.call_args.kwargs["data"])
        self.assertEqual(tavily_request["search_depth"], "advanced")
        self.assertEqual(tavily_request["topic"], "news")
        self.assertEqual(tavily_request["time_range"], "week")
        self.assertEqual(len(result["results"]), 1)
        self.assertEqual(result["results"][0]["url"], "https://example.com/a")
        self.assertNotIn("server-side-test-key", str(result))

    def test_search_reply_only_appends_citations_for_returned_https_sources(self):
        from . import views

        result = {"results": [
            {"title": "سند [جعلی](https://evil.example)", "url": "https://example.com/source", "snippet": "شاهد", "published_date": ""},
            {"title": "منبع ناامن", "url": "http://example.com/bad", "snippet": "نباید لینک شود"},
        ]}
        with mock.patch("apps.arman.views.brain.complete", return_value='{"reply":"خلاصهٔ مستند [1] [9] [جعلی](https://evil.example)","action":null,"ui_action":null}') as complete:
            reply = views._web_search_reply("سؤال", result)

        self.assertIn("خلاصهٔ مستند [1]", reply)
        self.assertNotIn("[9]", reply)
        self.assertIn("[1] سند جعلی — https://example.com/source", reply)
        self.assertNotIn("https://evil.example", reply)
        self.assertNotIn("http://example.com/bad", reply)
        self.assertIn("غیرقابل‌اعتماد", complete.call_args.args[0])


class ArmanBrainFailoverTests(TestCase):
    @override_settings(
        ARMAN_ENABLED=True,
        AI_PROXY_ENABLED=True,
        AI_UPSTREAM_BASE="https://example.invalid/v1",
        AI_UPSTREAM_KEYS=["server-key-1111", "server-key-2222"],
        AI_UPSTREAM_KEY="",
        AI_PREFERRED_MODEL="missing-model",
        AI_MODEL_FALLBACKS=["working-model"],
        AI_MODEL_STRICT=False,
        ARMAN_LLM_MAX_ATTEMPTS=4,
    )
    @mock.patch("apps.arman.brain.pool.reward")
    @mock.patch("apps.arman.brain.pool.order", return_value=["server-key-1111", "server-key-2222"])
    @mock.patch("apps.arman.brain._client")
    def test_missing_model_uses_fallback_model(self, client_factory, _order, _reward):
        client = mock.Mock()
        client.post.side_effect = [
            mock.Mock(status_code=404),
            mock.Mock(
                status_code=200,
                json=lambda: {"choices": [{"message": {"content": "پاسخ آماده است"}}]},
            ),
        ]
        client_factory.return_value = client

        result = brain.complete("system", [{"role": "user", "content": "سلام"}])

        self.assertEqual(result, "پاسخ آماده است")
        self.assertEqual(
            [call.kwargs["json"]["model"] for call in client.post.call_args_list],
            ["missing-model", "working-model"],
        )

    @override_settings(
        ARMAN_ENABLED=True,
        AI_PROXY_ENABLED=True,
        AI_UPSTREAM_BASE="https://example.invalid/v1",
        AI_UPSTREAM_KEYS=["server-key-1111", "server-key-2222"],
        AI_UPSTREAM_KEY="",
        AI_PREFERRED_MODEL="working-model",
        AI_MODEL_FALLBACKS=[],
        AI_MODEL_STRICT=False,
        ARMAN_LLM_MAX_ATTEMPTS=4,
    )
    @mock.patch("apps.arman.brain.pool.penalize")
    @mock.patch("apps.arman.brain.pool.reward")
    @mock.patch("apps.arman.brain.pool.order", return_value=["server-key-1111", "server-key-2222"])
    @mock.patch("apps.arman.brain._client")
    def test_failed_key_rotates_to_next_key(self, client_factory, _order, _reward, penalize):
        client = mock.Mock()
        client.post.side_effect = [
            mock.Mock(status_code=429),
            mock.Mock(
                status_code=200,
                json=lambda: {"choices": [{"message": {"content": "درست شد"}}]},
            ),
        ]
        client_factory.return_value = client

        result = brain.complete("system", [{"role": "user", "content": "سلام"}])

        self.assertEqual(result, "درست شد")
        self.assertEqual(
            [call.kwargs["headers"]["Authorization"] for call in client.post.call_args_list],
            ["Bearer server-key-1111", "Bearer server-key-2222"],
        )
        penalize.assert_called_once()

    @override_settings(
        ARMAN_ENABLED=True,
        AI_PROXY_ENABLED=True,
        AI_UPSTREAM_BASE="https://example.invalid/v1",
        AI_UPSTREAM_KEYS=[],
        AI_UPSTREAM_KEY="single-server-key-9999",
    )
    def test_single_server_key_is_recognized(self):
        self.assertTrue(brain.available())
        self.assertEqual(brain._keys(), ["single-server-key-9999"])

    @override_settings(
        ARMAN_ENABLED=True,
        AI_PROXY_ENABLED=True,
        AI_API_KEY="configured-provider-secret",
        AI_BASE_URL="https://provider.invalid/v1",
        AI_MODEL="puta",
        AI_MODEL_FALLBACKS=["backup-model"],
        AI_AUTH_SCHEME="bearer",
        AI_UPSTREAM_BASE="",
        AI_UPSTREAM_KEYS=[],
        AI_UPSTREAM_KEY="",
        ARMAN_LLM_TIMEOUT=5,
    )
    @mock.patch("apps.arman.brain.pool.release")
    @mock.patch("apps.arman.brain.pool.reward")
    @mock.patch("apps.arman.brain.pool.reserve", return_value="provider-lease")
    @mock.patch("apps.arman.brain._client")
    def test_configured_provider_is_primary_for_arman(
        self, client_factory, _reserve, _reward, _release
    ):
        client = mock.Mock()
        client.post.return_value = mock.Mock(
            status_code=200,
            json=lambda: {"choices": [{"message": {"content": "پاسخ از ارائه‌دهندهٔ جدید"}}]},
        )
        client_factory.return_value = client

        result = brain.complete("system", [{"role": "user", "content": "سلام"}])

        self.assertEqual(result, "پاسخ از ارائه‌دهندهٔ جدید")
        call = client.post.call_args
        self.assertEqual(call.args[0], "https://provider.invalid/v1/chat/completions")
        self.assertEqual(call.kwargs["json"]["model"], "puta")
        self.assertEqual(
            call.kwargs["headers"]["Authorization"],
            "Bearer configured-provider-secret",
        )
        _reserve.assert_called_once()
        _release.assert_called_once_with("provider-lease")


    @override_settings(
        ARMAN_ENABLED=True,
        AI_PROXY_ENABLED=True,
        AI_API_KEY="configured-provider-secret",
        AI_BASE_URL="https://provider.invalid/v1",
        AI_MODEL="puta",
        AI_MODEL_FALLBACKS=["backup-model"],
        AI_AUTH_SCHEME="bearer",
        AI_UPSTREAM_BASE="",
        AI_UPSTREAM_KEYS=[],
        AI_UPSTREAM_KEY="",
        ARMAN_LLM_TIMEOUT=5,
    )
    @mock.patch("apps.arman.brain.pool.release")
    @mock.patch("apps.arman.brain.pool.reward")
    @mock.patch("apps.arman.brain.pool.reserve", return_value="provider-lease")
    @mock.patch("apps.arman.brain._client")
    def test_configured_provider_tries_puta_before_fallback_model(
        self, client_factory, _reserve, _reward, _release
    ):
        client = mock.Mock()
        client.post.side_effect = [
            mock.Mock(status_code=405),
            mock.Mock(
                status_code=200,
                json=lambda: {"choices": [{"message": {"content": "پاسخ مدل پشتیبان"}}]},
            ),
        ]
        client_factory.return_value = client

        result = brain.complete("system", [{"role": "user", "content": "سلام"}])

        self.assertEqual(result, "پاسخ مدل پشتیبان")
        self.assertEqual(
            [call.kwargs["json"]["model"] for call in client.post.call_args_list],
            ["puta", "backup-model"],
        )
        self.assertEqual(_reserve.call_count, 2)
        self.assertEqual(_release.call_count, 2)


class ArmanApiTests(APITestCase):
    def setUp(self):
        _register(self.client)
        from django.contrib.auth import get_user_model

        self.user = get_user_model().objects.get(username="arman_user")

    # ── status ────────────────────────────────────────────────────────

    def test_status_requires_auth_and_returns_shape(self):
        from rest_framework.test import APIClient

        anon = APIClient()
        resp = anon.get("/api/v1/arman/status/")
        self.assertIn(resp.status_code, (401, 403))
        resp = self.client.get("/api/v1/arman/status/")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn("brain", data)
        self.assertIn("speech", data)
        self.assertIn("auto_level", data)
        self.assertEqual(data["auto_level"], "EXECUTE")
        self.assertIsInstance(data["speech"], dict)

    # ── پیام متنی بدون ابزار ─────────────────────────────────────────

    @mock.patch("apps.arman.views.brain.complete", return_value=_brain_json({"reply": "سلام! در خدمتم.", "action": None, "ui_action": None}))
    def test_plain_message_roundtrip(self, _m):
        resp = self.client.post(
            "/api/v1/arman/message/", {"text": "سلام آرمان"}, format="json"
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertEqual(data["reply"], "سلام! در خدمتم.")
        self.assertIsNone(data["action"])
        self.assertIsNone(data["pending"])
        self.assertTrue(ArmanSession.objects.filter(user=self.user).exists())
        self.assertEqual(ArmanMessage.objects.filter(user=self.user, role="user").count(), 1)
        self.assertEqual(ArmanMessage.objects.filter(user=self.user, role="assistant").count(), 1)

    def test_empty_text_rejected(self):
        resp = self.client.post("/api/v1/arman/message/", {"text": "   "}, format="json")
        self.assertEqual(resp.status_code, 400)

    # ── عبارت کوتاه («موز قرمز را بردم») بدون مغز ────────────────────

    @mock.patch("apps.arman.views.brain.complete")
    def test_commitment_shortcut_opens_ui_without_brain(self, m_complete):
        m_complete.side_effect = AssertionError("shortcut must not call brain")
        resp = self.client.post(
            "/api/v1/arman/message/", {"text": "موز قرمز را بردم"}, format="json"
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertEqual(data["ui_action"], "commitment-open")
        self.assertTrue(data.get("shortcut"))
        self.assertIn("تعهد روزانه", data["reply"])
        self.assertEqual(
            ArmanAudit.objects.filter(user=self.user, event="shortcut").count(), 1
        )

    # ── اجرای ابزار واقعی (ایجاد مأموریت) ─────────────────────────────

    @mock.patch("apps.arman.views.brain.complete")
    def test_action_create_quest_executes_for_real(self, m_complete):
        m_complete.return_value = _brain_json(
            {"reply": "در حال ساخت...", "action": {"name": "quests.create", "args": {"title": "خواندن کتاب"}}, "ui_action": None}
        )
        resp = self.client.post(
            "/api/v1/arman/message/", {"text": "برایم مأموریت بساز: خواندن کتاب"}, format="json"
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertEqual(data["action"]["status"], "executed")
        self.assertIn("انجام شد", data["reply"])
        self.assertIn("ایجاد مأموریت «خواندن کتاب»", data["reply"])
        self.assertEqual(m_complete.call_count, 1)
        quest = Quest.objects.get(user=self.user)
        self.assertEqual(quest.payload["title"], "خواندن کتاب")
        self.assertTrue(
            ArmanAudit.objects.filter(user=self.user, event="tool.execute", tool="quests.create").exists()
        )

    # ── نتیجهٔ ابزار خواندنی باید محتوایی در چت بیاید ──

    @mock.patch("apps.arman.views.brain.complete")
    def test_read_tool_second_pass_puts_result_in_chat(self, m_complete):
        m_complete.side_effect = [
            _brain_json({"reply": "بررسی می‌کنم.", "action": {"name": "time.now", "args": {}}, "ui_action": None}),
            _brain_json({"reply": "امروز جمعه ۲۷ آذر ۱۴۰۵، ساعت ۱۷:۲۰ است."}),
        ]
        resp = self.client.post(
            "/api/v1/arman/message/", {"text": "امروز چندمه؟"}, format="json"
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertIn("۲۷ آذر", data["reply"])  # محتوای واقعی، نه فقط «انجام شد»
        self.assertNotIn("نتیجهٔ", data["reply"])
        self.assertEqual(m_complete.call_count, 2)

    @mock.patch("apps.arman.views.brain.complete")
    def test_read_tool_result_falls_back_to_raw_when_outcome_pass_unavailable(self, m_complete):
        m_complete.side_effect = [
            _brain_json({"reply": "بررسی می‌کنم.", "action": {"name": "time.now", "args": {}}, "ui_action": None}),
            brain.BrainUnavailable("down"),
        ]
        resp = self.client.post(
            "/api/v1/arman/message/", {"text": "ساعت چنده؟"}, format="json"
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertIn("نتیجهٔ", data["reply"])  # fallback صادقانه: خود نتیجه در چت
        self.assertIn('"now"', data["reply"])

    # ── قلم ثبت‌شده: بگو کجا ذخیره شد ──

    @mock.patch("apps.arman.views.brain.complete")
    def test_write_tool_reports_where_saved(self, m_complete):
        m_complete.return_value = _brain_json(
            {"reply": "در حال ساخت...", "action": {"name": "quests.create", "args": {"title": "گزارش دقیق"}}, "ui_action": None}
        )
        resp = self.client.post(
            "/api/v1/arman/message/", {"text": "یک مأموریت گزارش دقیق بساز"}, format="json"
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertIn("انجام شد", data["reply"])
        self.assertIn("در بخش مأموریت‌ها ذخیره شد", data["reply"])
        self.assertEqual(m_complete.call_count, 1)  # نوشتنی‌ها تماس دوم ندارند

    # ── ابزار جست‌وجوی وب ──

    def test_web_search_tool_registered_read_level(self):
        tool = get_tool("web.search")
        self.assertEqual(tool.level, "READ")
        with self.assertRaises(ToolError):
            tool.validate({"query": ""})  # عبارت کوتاه رد می‌شود
        clean = tool.validate({"query": "اخبار قهوه", "limit": 3})
        self.assertEqual(clean["_limit"], 3)

    def test_web_search_unavailable_is_honest_tool_error(self):
        from apps.core import websearch as ws

        tool = get_tool("web.search")
        with mock.patch.object(ws, "search_web", side_effect=ws.WebSearchUnavailable("در دسترس نیست")):
            with self.assertRaises(ToolError) as ctx:
                tool.handler(self.user, {"query": "قهوه", "_limit": 5})
        self.assertEqual(ctx.exception.status, 503)

    # ── حذف = تأیید صریح (دو مرحله) ──────────────────────────────────

    @mock.patch("apps.arman.views.brain.complete")
    def test_delete_requires_confirm_then_executes_once(self, m_complete):
        quest, _rev = state_services.create_quest(self.user, {"title": "هدف قدیمی"})
        qid = quest["id"]
        m_complete.side_effect = [
            _brain_json({"reply": "برای حذف آماده‌ام.", "action": {"name": "quests.delete", "args": {"client_id": qid}}, "ui_action": None}),
        ]
        resp = self.client.post(
            "/api/v1/arman/message/", {"text": f"مأموریت {qid} را حذف کن"}, format="json"
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertEqual(data["action"]["status"], "needs_confirm")
        self.assertIn("pending", data)
        self.assertIn("حذف", data["pending"]["summary"])
        token = data["pending"]["token"]
        # هنوز حذف نشده
        self.assertTrue(Quest.objects.filter(user=self.user, client_id=qid).exists())

        resp2 = self.client.post("/api/v1/arman/confirm/", {"token": token}, format="json")
        self.assertEqual(resp2.status_code, 200, resp2.content)
        self.assertEqual(resp2.json()["status"], "executed")
        self.assertFalse(Quest.objects.filter(user=self.user, client_id=qid).exists())

        # تأیید دوباره → بدون اجرای مجدد
        resp3 = self.client.post("/api/v1/arman/confirm/", {"token": token}, format="json")
        self.assertEqual(resp3.status_code, 200)
        self.assertEqual(resp3.json()["status"], "already_done")
        self.assertEqual(
            ArmanAudit.objects.filter(user=self.user, event="confirm", tool="quests.delete").count(), 1
        )

    def test_confirm_token_scoped_to_owner(self):
        other = ArmanPendingOp.objects.create(
            user=self.user,
            tool="quests.delete",
            args={"client_id": "x"},
            summary="x",
            expires_at=timezone.now() + timedelta(minutes=5),
        )
        # کاربر دیگر
        from django.contrib.auth import get_user_model

        other_user = get_user_model().objects.create_user(
            username="arman_other", password="Strong-pass-99"
        )
        self.client.force_login(other_user)
        resp = self.client.post("/api/v1/arman/confirm/", {"token": str(other.token)}, format="json")
        self.assertEqual(resp.status_code, 404)

    def test_expired_token_rejected(self):
        op = ArmanPendingOp.objects.create(
            user=self.user,
            tool="quests.delete",
            args={"client_id": "x"},
            summary="x",
            expires_at=timezone.now() - timedelta(seconds=1),
        )
        resp = self.client.post("/api/v1/arman/confirm/", {"token": str(op.token)}, format="json")
        self.assertEqual(resp.status_code, 409)
        self.assertEqual(resp.json()["code"], "expired")
        op.refresh_from_db()
        self.assertEqual(op.status, "expired")

    def test_cancel_prevents_confirm(self):
        op = ArmanPendingOp.objects.create(
            user=self.user,
            tool="quests.delete",
            args={"client_id": "x"},
            summary="x",
            expires_at=timezone.now() + timedelta(minutes=5),
        )
        resp = self.client.post("/api/v1/arman/cancel/", {"token": str(op.token)}, format="json")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["status"], "cancelled")
        resp2 = self.client.post("/api/v1/arman/confirm/", {"token": str(op.token)}, format="json")
        self.assertEqual(resp2.status_code, 409)
        self.assertEqual(resp2.json()["code"], "cancelled")

    # ── خروجی نامعتبر مدل / مغز در دسترس نیست ────────────────────────

    @mock.patch("apps.arman.views.brain.complete", return_value="این متن JSON نیست")
    def test_plain_text_reply_is_conversational_without_action(self, _m):
        """قرارداد جدید: مدل متن سادهٔ بدون JSON برای گفتگو = پاسخ200 بدون هیچ اقدامی."""
        resp = self.client.post("/api/v1/arman/message/", {"text": "تست"}, format="json")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["reply"], "این متن JSON نیست")
        self.assertIn(data.get("action"), (None, {}))
        msg = ArmanMessage.objects.filter(user=self.user, role="assistant").first()
        self.assertIsNotNone(msg)
        self.assertFalse(msg.is_error)

    @mock.patch("apps.arman.views.brain.complete", return_value='{"reply": ناقص')
    def test_broken_json_gives_honest_error(self, _m):
        """خروجی شبیه‌سازی‌شدهٔ JSON خراب (شروع با {) همچنان خطای صادقانه502 است."""
        resp = self.client.post("/api/v1/arman/message/", {"text": "تست"}, format="json")
        self.assertEqual(resp.status_code, 502)
        self.assertEqual(resp.json()["code"], "bad_model_output")
        self.assertTrue(
            ArmanMessage.objects.filter(user=self.user, role="assistant", is_error=True).exists()
        )

    @mock.patch("apps.arman.views.brain.available", return_value=False)
    def test_brain_down_is_honest_503(self, _m):
        resp = self.client.post("/api/v1/arman/message/", {"text": "تست"}, format="json")
        self.assertEqual(resp.status_code, 503)
        self.assertEqual(resp.json()["code"], "brain_unavailable")
        # هیچ پیامی ذخیره نشده (بدون ادعای جعلی/بدون رکورد ناقص)
        self.assertEqual(ArmanMessage.objects.filter(user=self.user).count(), 0)

    @mock.patch("apps.arman.views.brain.complete")
    def test_unknown_tool_from_model_fails_safely(self, m_complete):
        m_complete.return_value = _brain_json(
            {"reply": "...", "action": {"name": "shell.exec", "args": {"cmd": "rm"}}, "ui_action": None}
        )
        resp = self.client.post("/api/v1/arman/message/", {"text": "اجرا کن"}, format="json")
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertEqual(data["action"]["status"], "failed")
        self.assertIn("انجام نشد", data["reply"])
        self.assertTrue(ArmanMessage.objects.filter(user=self.user, is_error=True).exists())

    # ── idempotency ───────────────────────────────────────────────────

    @mock.patch("apps.arman.views.brain.complete", return_value=_brain_json({"reply": "پاسخ", "action": None, "ui_action": None}))
    def test_idempotency_key_deduplicates(self, _m):
        headers = {"HTTP_IDEMPOTENCY_KEY": "test-key-12345"}
        r1 = self.client.post("/api/v1/arman/message/", {"text": "یک بار"}, format="json", **headers)
        r2 = self.client.post("/api/v1/arman/message/", {"text": "یک بار"}, format="json", **headers)
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r1.json()["message_id"], r2.json()["message_id"])
        self.assertTrue(r2.json().get("duplicate"))
        self.assertEqual(ArmanMessage.objects.filter(user=self.user, role="user").count(), 1)

    # ── ایزوله‌سازی نشست/تاریخچه ─────────────────────────────────────

    @mock.patch("apps.arman.views.brain.complete", return_value=_brain_json({"reply": "ok", "action": None, "ui_action": None}))
    def test_history_isolated_between_users(self, _m):
        self.client.post("/api/v1/arman/message/", {"text": "حرام خصوصی من"}, format="json")
        session = ArmanSession.objects.get(user=self.user)
        from django.contrib.auth import get_user_model

        other = get_user_model().objects.create_user(
            username="arman_thief", password="Strong-pass-99"
        )
        self.client.force_login(other)
        resp = self.client.get(f"/api/v1/arman/history/?session_id={session.pk}")
        self.assertEqual(resp.status_code, 404)
        resp2 = self.client.get("/api/v1/arman/history/")
        self.assertEqual(resp2.status_code, 200)
        self.assertEqual(resp2.json()["messages"], [])

    # ── صوت ───────────────────────────────────────────────────────────

    @mock.patch("apps.arman.views.speech.transcribe", return_value="سلام آرمان")
    @mock.patch("apps.arman.views.brain.complete", return_value=_brain_json({"reply": "سلام!", "action": None, "ui_action": None}))
    def test_audio_happy_path(self, _m_brain, _m_stt):
        wav = b"RIFF" + b"\x00" * 40 + b"WAVEfmt "
        upload = SimpleUploadedFile("t.wav", wav, content_type="audio/wav")
        resp = self.client.post("/api/v1/arman/audio/", {"audio": upload}, format="multipart")
        self.assertEqual(resp.status_code, 200, resp.content)
        data = resp.json()
        self.assertEqual(data["transcript"], "سلام آرمان")
        self.assertEqual(data["reply"], "سلام!")
        msg = ArmanMessage.objects.filter(user=self.user, role="user").first()
        self.assertEqual(msg.kind, "audio")

    def test_audio_rejects_bad_magic(self):
        upload = SimpleUploadedFile("t.wav", b"NOTAUDIO" + b"\x00" * 60, content_type="audio/wav")
        resp = self.client.post("/api/v1/arman/audio/", {"audio": upload}, format="multipart")
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json()["code"], "bad_audio_format")

    @override_settings(ARMAN_MAX_AUDIO_BYTES=64)
    def test_audio_rejects_oversize(self):
        upload = SimpleUploadedFile("t.wav", b"RIFF" + b"\x00" * 500, content_type="audio/wav")
        resp = self.client.post("/api/v1/arman/audio/", {"audio": upload}, format="multipart")
        self.assertEqual(resp.status_code, 413)

    @mock.patch("apps.arman.views.speech.transcribe", side_effect=SpeechUnavailable("down"))
    def test_audio_stt_down_is_honest_503(self, _m):
        wav = b"RIFF" + b"\x00" * 40 + b"WAVEfmt "
        upload = SimpleUploadedFile("t.wav", wav, content_type="audio/wav")
        resp = self.client.post("/api/v1/arman/audio/", {"audio": upload}, format="multipart")
        self.assertEqual(resp.status_code, 503)
        self.assertEqual(resp.json()["code"], "stt_unavailable")

    # ── سرویس صدا (TTS) ──────────────────────────────────────────────

    @mock.patch("apps.arman.views.speech.synthesize", return_value=b"RIFF" + b"\x00" * 32)
    def test_speech_endpoint_returns_wav_for_own_message(self, _m):
        from .models import ArmanMessage as M

        msg = M.objects.create(
            user=self.user,
            session=ArmanSession.objects.create(user=self.user),
            role="assistant",
            content="پاسخ آرمان",
        )
        resp = self.client.post("/api/v1/arman/speech/", {"message_id": msg.pk}, format="json")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp["Content-Type"], "audio/wav")
        self.assertTrue(resp.content.startswith(b"RIFF"))

    def test_speech_endpoint_blocks_foreign_message(self):
        from django.contrib.auth import get_user_model

        from .models import ArmanMessage as M

        other = get_user_model().objects.create_user(
            username="arman_other2", password="Strong-pass-99"
        )
        msg = M.objects.create(
            user=other,
            session=ArmanSession.objects.create(user=other),
            role="assistant",
            content="x",
        )
        resp = self.client.post("/api/v1/arman/speech/", {"message_id": msg.pk}, format="json")
        self.assertEqual(resp.status_code, 404)

    # ── ممیزی ─────────────────────────────────────────────────────────

    @mock.patch("apps.arman.views.brain.complete", return_value=_brain_json({"reply": "ok", "action": None, "ui_action": None}))
    def test_message_writes_audit_without_content(self, _m):
        self.client.post("/api/v1/arman/message/", {"text": "متن خصوصی کاربر"}, format="json")
        event = ArmanAudit.objects.filter(user=self.user, event="message").first()
        self.assertIsNotNone(event)
        self.assertNotIn("متن خصوصی", str(event.detail))


class ArmanToolAndPermissionTests(APITestCase):
    def setUp(self):
        from django.contrib.auth import get_user_model

        self.user = get_user_model().objects.create_user(
            username="arman_tools", password="Strong-pass-99"
        )

    def test_registry_levels_match_permissions(self):
        for name in REGISTRY:
            self.assertIn(name, permissions.TOOL_LEVELS, name)
        self.assertTrue(permissions.requires_confirm("quests.delete"))
        self.assertTrue(permissions.requires_confirm("goals.delete"))
        self.assertFalse(permissions.requires_confirm("quests.create"))
        self.assertFalse(permissions.requires_confirm("quests.list"))
        self.assertFalse(permissions.requires_confirm("report.daily"))

    def test_auto_level_respected(self):
        with override_settings(ARMAN_AUTO_LEVEL="READ"):
            self.assertTrue(permissions.requires_confirm("quests.create"))
        with override_settings(ARMAN_AUTO_LEVEL="CONFIRM"):
            # CONFIRM = بالاترین سطح؛ ابزار CONFIRM هم ≤ سقف می‌شود؟ rank(CONFIRM)>rank(CONFIRM)=False
            self.assertFalse(permissions.requires_confirm("quests.delete"))

    def test_unknown_tool_raises(self):
        with self.assertRaises(ToolError):
            get_tool("nope.exec")

    def test_quest_tools_roundtrip(self):
        tool = get_tool("quests.create")
        clean = tool.validate({"title": "آب خوردن", "difficulty": "easy"})
        result = tool.handler(self.user, clean)
        self.assertIn("created", result)
        qid = result["created"]["id"]
        listed = get_tool("quests.list").handler(self.user, {"status": None, "_limit": 20})
        self.assertEqual(listed["total"], 1)
        updated = get_tool("quests.update").handler(
            self.user, {"client_id": qid, "status": "done"}
        )
        self.assertEqual(updated["updated"]["status"], "done")

    def test_quest_validation_rejects_bad_input(self):
        tool = get_tool("quests.create")
        with self.assertRaises(ToolError):
            tool.validate({"title": ""})
        with self.assertRaises(ToolError):
            tool.validate({"title": "x" * 600})
        upd = get_tool("quests.update")
        with self.assertRaises(ToolError):
            upd.validate({"client_id": "../../etc", "title": "x"})

    def test_report_daily_shape(self):
        state_services.create_quest(self.user, {"title": "عقب‌افتاده", "due": "2020-01-01"})
        result = get_tool("report.daily").handler(self.user, {})
        self.assertIn("quests", result)
        self.assertEqual(result["quests"]["todo"], 1)
        self.assertEqual(result["quests"]["overdue"], 1)
        self.assertIn("commitment", result)
        self.assertIn("pending_confirmations", result)

    def test_commitments_status_shape(self):
        result = get_tool("commitments.status").handler(self.user, {})
        self.assertIn("commitment", result)
        self.assertIn("latest_invoice", result)
