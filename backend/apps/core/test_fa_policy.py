"""قانون زبان فارسی — یک متن، همهٔ سطوح.

این تست‌ها بدون شبکه اجرا می‌شوند و فقط قرارداد را می‌سنجند:
- متن قانون در یک ماژول است و پروکسی AI نسخهٔ دوم ندارد؛
- appended قانون روی پرامپت سیستمی موجود، بدون تکرار؛
- پرامپت آرمان همان قاعده را دارد (پیش‌فرض فارسی + استثنای درخواست صریح)؛
- STT محلی فارسی است و TTS محلی متن فارسی را می‌خواند.
"""
from __future__ import annotations

from pathlib import Path

from django.test import SimpleTestCase

from apps.core.fa_policy import (
    PERSIAN_CONTENT_POLICY,
    PERSIAN_LANGUAGE_POLICY,
    PERSIAN_ONLY_POLICY,
    with_persian_policy,
)

ROOT = Path(__file__).resolve().parents[3]


class PersianPolicyTextTests(SimpleTestCase):
    def test_default_policy_states_persian_default_and_explicit_exception(self):
        self.assertIn("پیش‌فرض فارسی معیار", PERSIAN_LANGUAGE_POLICY)
        self.assertIn("فقط وقتی خودِ کاربر صریحاً درخواست پاسخ به زبان", PERSIAN_LANGUAGE_POLICY)
        self.assertIn("صرفِ نوشتن پیام به انگلیسی", PERSIAN_LANGUAGE_POLICY)

    def test_policies_are_distinct_and_persian(self):
        texts = {PERSIAN_LANGUAGE_POLICY, PERSIAN_ONLY_POLICY, PERSIAN_CONTENT_POLICY}
        self.assertEqual(len(texts), 3)
        for text in texts:
            self.assertRegex(text, "[\u0600-\u06ff]")
            self.assertNotIn("English only", text)

    def test_append_never_duplicates_the_policy(self):
        base = "تو دستیار فارسی هستی."
        once = with_persian_policy(base)
        twice = with_persian_policy(once)
        self.assertTrue(once.startswith(base))
        self.assertEqual(once, twice)
        self.assertEqual(once.count(PERSIAN_LANGUAGE_POLICY), 1)

    def test_append_to_empty_prompt_is_the_policy_itself(self):
        self.assertEqual(with_persian_policy(""), PERSIAN_LANGUAGE_POLICY)
        self.assertEqual(with_persian_policy(None), PERSIAN_LANGUAGE_POLICY)


class PersianPolicyWiringTests(SimpleTestCase):
    def test_proxy_has_no_second_copy_and_uses_shared_policy(self):
        proxy = (ROOT / "backend/apps/aiproxy/views.py").read_text(encoding="utf-8")
        self.assertIn("from apps.core.fa_policy import PERSIAN_LANGUAGE_POLICY", proxy)
        self.assertIn("from apps.core.fa_policy import PERSIAN_LANGUAGE_POLICY, with_persian_policy", proxy)
        self.assertNotIn("_PERSIAN_LANGUAGE_POLICY = (", proxy)
        self.assertIn("_enforce_persian_language_policy(payload)", proxy)

    def test_arman_persona_keeps_the_rule_and_the_voice_language(self):
        from apps.arman import context

        prompt = context.system_prompt()
        self.assertIn("همیشه پاسخ را به فارسی معیار، درست و روان بنویس", prompt)
        self.assertIn("فقط اگر صریحاً خواست پاسخ یا گفت‌وگو به زبان دیگری باشد", prompt)
        self.assertIn("زبان صوتیِ پاسخ هم همین زبان است", prompt)

    def test_local_speech_stays_persian_and_needs_no_language_switch(self):
        service = (ROOT / "backend/arman_speech/service.py").read_text(encoding="utf-8")
        self.assertIn('language="fa"', service)
        client = (ROOT / "backend/apps/aiproxy/views.py").read_text(encoding="utf-8")
        # TTS محلی فارسی است؛ پارامتر زبان از کلاینت پذیرفته نمی‌شود (بدون سطح حمله).
        self.assertIn("def speech_synthesis(request):", client)
        self.assertIn("speech.synthesize(text)", client)

    def test_client_policy_exists_and_is_loaded_by_both_pages(self):
        policy = (ROOT / "assets/js/reply-lang.js").read_text(encoding="utf-8")
        self.assertIn("AopReplyLang", policy)
        self.assertIn("function forReply", policy)
        for page in ("index.html", "aop-entry.html"):
            html = (ROOT / page).read_text(encoding="utf-8")
            self.assertIn("assets/js/reply-lang.js", html, page)
