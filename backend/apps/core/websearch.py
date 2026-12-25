"""جست‌وجوی واقعی وب برای آرمان و هستهٔ AI — با fallback صادقانه.

نکته‌های امنیتی:
- فقط میزبان‌های ثابت جست‌وجو فراخوانی می‌شوند؛ هیچ URL ساخته‌شده از متن کاربر
  واکشی نمی‌شود (ضد SSRF).
- کلید (Tavily) فقط سمت سرور می‌ماند و هرگز لاگ نمی‌شود.
- اگر هیچ سرویسی در دسترس نبود، WebSearchUnavailable برمی‌گردد؛ هیچ نتیجهٔ
  ساختگی ساخته نمی‌شود.

ترتیب ارائه‌دهنده‌ها: Tavily (در صورت وجود کلید) → DuckDuckGo Lite →
پاسخ آنی DuckDuckGo + ویکی‌پدیا (فارسی/انگلیسی).
"""
from __future__ import annotations

import html
import json
import logging
import re
import urllib.parse
import urllib.request
from urllib.error import HTTPError
from urllib.parse import urlsplit

from django.conf import settings

logger = logging.getLogger(__name__)

_UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
)
_MAX_BODY = 700_000


class WebSearchUnavailable(Exception):
    """هیچ سرویس جست‌وجویی جواب نداد — صادقانه، بدون نتیجهٔ جعلی."""


_ALLOWED_HOSTS = {
    "api.tavily.com", "lite.duckduckgo.com", "api.duckduckgo.com",
    "fa.wikipedia.org", "en.wikipedia.org",
}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _fetch(url: str, *, data: bytes | None = None, headers: dict | None = None, timeout: float = 8.0) -> bytes:
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname not in _ALLOWED_HOSTS or parsed.username or parsed.password:
        raise ValueError("web search host is not allowlisted")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"User-Agent": _UA, "Accept-Language": "fa,en;q=0.8", **(headers or {})},
        method="POST" if data else "GET",
    )
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        with opener.open(req, timeout=timeout) as resp:
            return resp.read(_MAX_BODY)
    except HTTPError:
        # Redirectها دنبال نمی‌شوند تا میزبان ثابت به URL خصوصی/دلخواه نرود.
        raise


def _clean(text: str, cap: int) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html.unescape(str(text or "")))).strip()[:cap]


def _safe_result_url(value) -> str:
    url = str(value or "").strip()
    try:
        parsed = urlsplit(url)
        if parsed.scheme.lower() != "https" or not parsed.hostname or parsed.username or parsed.password:
            return ""
        if any(ord(char) < 32 for char in url):
            return ""
    except ValueError:
        return ""
    return url[:2000]


def _tavily(query: str, limit: int, *, topic: str = "general", time_range: str = ""):
    key = str(getattr(settings, "TAVILY_API_KEY", "") or "").strip()
    if not key:
        return None
    payload = {
        "api_key": key,
        "query": query,
        "max_results": limit,
        "search_depth": "advanced",
        "topic": topic if topic in {"general", "news"} else "general",
        "include_answer": False,
        "include_raw_content": False,
        "include_images": False,
    }
    if time_range in {"day", "week", "month", "year"}:
        payload["time_range"] = time_range
    body = json.dumps(payload, ensure_ascii=False).encode()
    timeout = max(3.0, min(float(getattr(settings, "TAVILY_SEARCH_TIMEOUT", 12.0) or 12.0), 20.0))
    raw = _fetch(
        "https://api.tavily.com/search",
        data=body,
        headers={"Content-Type": "application/json"},
        timeout=timeout,
    )
    data = json.loads(raw)
    out = []
    for row in data.get("results", [])[:limit]:
        if not isinstance(row, dict):
            continue
        url = _safe_result_url(row.get("url"))
        snippet = _clean(row.get("content"), 1000)
        if not url or not snippet:
            continue
        out.append(
            {
                "title": _clean(row.get("title"), 200) or "منبع وب",
                "url": url,
                "snippet": snippet,
                "published_date": _clean(row.get("published_date"), 40),
                "score": row.get("score"),
            }
        )
    return out or None


def _ddg_lite(query: str, limit: int):
    page = _fetch("https://lite.duckduckgo.com/lite/?q=" + urllib.parse.quote(query)).decode("utf-8", "replace")
    links = re.findall(r'<a[^>]+class="result-link"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', page, re.S)
    if not links:
        links = re.findall(r'<a[^>]+rel="nofollow"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', page, re.S)
    snippets = re.findall(r'<td[^>]*class="result-snippet"[^>]*>(.*?)</td>', page, re.S)
    out = []
    for i, (href, title) in enumerate(links):
        if len(out) >= limit:
            break
        href = html.unescape(href)
        if href.startswith("//duckduckgo.com/l/"):
            query_params = urllib.parse.parse_qs(urllib.parse.urlparse("https:" + href).query)
            href = (query_params.get("uddg") or [href])[0]
        href = _safe_result_url(href)
        if not href:
            continue
        snippet = snippets[i] if i < len(snippets) else ""
        out.append({"title": _clean(title, 200), "url": href, "snippet": _clean(snippet, 800)})
    return out or None


def _ddg_instant(query: str, limit: int):
    raw = _fetch(
        "https://api.duckduckgo.com/?q="
        + urllib.parse.quote(query)
        + "&format=json&no_html=1&skip_disambig=1"
    )
    data = json.loads(raw)
    out = []
    abstract = _clean(data.get("AbstractText"), 400)
    if abstract:
        out.append(
            {
                "title": _clean(data.get("Heading"), 200) or query,
                "url": str(data.get("AbstractURL") or "https://duckduckgo.com/?q=" + urllib.parse.quote(query)),
                "snippet": abstract,
            }
        )
    for topic in data.get("RelatedTopics", []):
        if len(out) >= limit:
            break
        if isinstance(topic, dict) and topic.get("FirstURL"):
            out.append(
                {
                    "title": _clean((topic.get("Text") or "").split(" - ")[0], 200),
                    "url": str(topic.get("FirstURL")),
                    "snippet": _clean(topic.get("Text"), 400),
                }
            )
    return out or None


def _wikipedia(query: str, limit: int):
    out = []
    for host in ("fa.wikipedia.org", "en.wikipedia.org"):
        if len(out) >= limit:
            break
        try:
            raw = _fetch(
                f"https://{host}/w/api.php?action=opensearch&search="
                + urllib.parse.quote(query)
                + f"&limit={limit}&namespace=0&format=json"
            )
            data = json.loads(raw)
            titles, descs, urls = data[1], data[2], data[3]
        except Exception:  # noqa: BLE001 — هر میزبان مستقل شکست می‌خورد
            continue
        for title, desc, url in zip(titles, descs, urls):
            if len(out) >= limit:
                break
            out.append({"title": _clean(title, 200), "url": str(url), "snippet": _clean(desc, 400)})
    return out or None


def _instant_and_wiki(query: str, limit: int):
    """آخرین پله: پاسخ آنی + ویکی‌پدیا با هم، تا حد نتیجه پر شود."""
    out = []
    for fn in (_ddg_instant, _wikipedia):
        try:
            rows = fn(query, limit)
        except Exception:  # noqa: BLE001
            rows = None
        for row in rows or []:
            if all(r["url"] != row["url"] for r in out):
                out.append(row)
            if len(out) >= limit:
                return out
    return out or None


def search_web(
    query: str,
    limit: int = 5,
    *,
    topic: str = "general",
    time_range: str = "",
) -> dict:
    """جست‌وجوی واقعی وب؛ Tavily پیشرفته و fallback چندمنبعی صادقانه.

    شکست همهٔ سرویس‌ها → WebSearchUnavailable (بدون نتیجهٔ ساختگی).
    """
    query = str(query or "").strip()
    if not query:
        raise WebSearchUnavailable("عبارت جست‌وجو خالی است.")
    query = query[:300]
    topic = topic if topic in {"general", "news"} else "general"
    time_range = time_range if time_range in {"day", "week", "month", "year"} else ""
    try:
        limit = max(1, min(int(limit or 5), 8))
    except (TypeError, ValueError):
        limit = 5
    providers = (
        ("tavily", lambda q, n: _tavily(q, n, topic=topic, time_range=time_range)),
        ("duckduckgo", _ddg_lite),
        ("instant+wikipedia", _instant_and_wiki),
    )
    for name, provider in providers:
        try:
            raw_results = provider(query, limit)
        except Exception as exc:  # noqa: BLE001 — خطا یک ارائه‌دهنده نباید بقیه را بسوزاند
            logger.warning("web search provider %s failed: %s", name, type(exc).__name__)
            continue
        results = []
        seen = set()
        for row in raw_results or []:
            if not isinstance(row, dict):
                continue
            url = _safe_result_url(row.get("url"))
            snippet = _clean(row.get("snippet") or row.get("content"), 1000)
            if not url or not snippet or url in seen:
                continue
            seen.add(url)
            clean = {
                "title": _clean(row.get("title"), 200) or "منبع وب",
                "url": url,
                "snippet": snippet,
            }
            published = _clean(row.get("published_date"), 40)
            if published:
                clean["published_date"] = published
            results.append(clean)
            if len(results) >= limit:
                break
        if results:
            return {
                "query": query,
                "provider": name,
                "topic": topic,
                "time_range": time_range or None,
                "results": results,
            }
    raise WebSearchUnavailable("جست‌وجوی وب الان در دسترس نیست؛ کمی بعد دوباره امتحان کن.")
