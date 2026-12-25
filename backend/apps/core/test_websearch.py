"""تست‌های سرویس جست‌وجوی وب — parse درست، fallback صادقانه، بدون نتیجهٔ جعلی."""
from __future__ import annotations

import json
from unittest import mock

from django.test import SimpleTestCase, override_settings

from . import websearch


class WebSearchProviderTests(SimpleTestCase):
    def test_ddg_lite_parses_links_and_snippets(self):
        page = """
        <html><body>
        <a rel="nofollow" class="result-link" href="https://example.com/a">عنوان اول</a>
        <td class="result-snippet">چکیدهٔ اول</td>
        <a rel="nofollow" class="result-link" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fb">عنوان دوم</a>
        <td class="result-snippet">چکیدهٔ دوم</td>
        </body></html>
        """
        with mock.patch.object(websearch, "_fetch", return_value=page.encode()):
            rows = websearch._ddg_lite("قهوه", 5)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["url"], "https://example.com/a")
        self.assertEqual(rows[0]["title"], "عنوان اول")
        self.assertEqual(rows[1]["url"], "https://example.org/b")  # uddg decoded

    @override_settings(TAVILY_API_KEY="")
    def test_search_web_falls_through_to_later_providers(self):
        payload = json.dumps(
            {"results": [{"title": "T", "url": "https://t.example", "content": "C"}]}
        ).encode()
        with mock.patch.object(websearch, "_tavily", return_value=None), \
             mock.patch.object(websearch, "_ddg_lite", side_effect=OSError("net down")), \
             mock.patch.object(websearch, "_instant_and_wiki", return_value=[{"title": "W", "url": "https://w.example", "snippet": "S"}]):
            out = websearch.search_web("قهوه", 5)
        self.assertEqual(out["provider"], "instant+wikipedia")
        self.assertEqual(out["results"][0]["url"], "https://w.example")

    @override_settings(TAVILY_API_KEY="")
    def test_search_web_unavailable_is_honest(self):
        with mock.patch.object(websearch, "_tavily", return_value=None), \
             mock.patch.object(websearch, "_ddg_lite", return_value=None), \
             mock.patch.object(websearch, "_instant_and_wiki", return_value=None):
            with self.assertRaises(websearch.WebSearchUnavailable):
                websearch.search_web("قهوه", 5)

    @override_settings(TAVILY_API_KEY="secret-key")
    def test_tavily_used_when_key_configured(self):
        payload = json.dumps(
            {"results": [{"title": "T", "url": "https://t.example", "content": "C"}]}
        ).encode()
        with mock.patch.object(websearch, "_fetch", return_value=payload) as m_fetch:
            out = websearch.search_web("قهوه", 5)
        self.assertEqual(out["provider"], "tavily")
        self.assertEqual(out["results"][0]["title"], "T")
        self.assertTrue(m_fetch.called)
        # کلید هرگز در URL نیست (body است) و لاگ نمی‌شود
        self.assertNotIn("secret-key", m_fetch.call_args[0][0])

    def test_empty_query_rejected(self):
        with self.assertRaises(websearch.WebSearchUnavailable):
            websearch.search_web("   ", 5)

    def test_no_user_url_is_fetched(self):
        """ضد SSRF: فقط میزبان‌های ثابت جست‌وجو فراخوانی می‌شوند؛ متن پرس‌وجو فقط query است."""
        from urllib.parse import urlparse

        allowed = {"api.tavily.com", "lite.duckduckgo.com", "api.duckduckgo.com", "fa.wikipedia.org", "en.wikipedia.org"}
        with mock.patch.object(websearch, "_fetch", return_value=b"[]") as m_fetch:
            try:
                websearch.search_web("https://internal.host/steal", 5)
            except websearch.WebSearchUnavailable:
                pass
        self.assertTrue(m_fetch.called)
        for call in m_fetch.call_args_list:
            self.assertIn(urlparse(call[0][0]).hostname, allowed)
