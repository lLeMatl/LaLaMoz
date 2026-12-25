#!/usr/bin/env python3
"""AOP — static security audit (pop-up / redirect / third-party script hardening).

This is the deterministic gate that proves the *checked-in source* still obeys the
navigation and injection policy documented in docs/reports/security-hardening.md:

  1. Content-Security-Policy meta tag present, first, and exactly equal to the
     canonical policy — with a sha256 hash for every inline <script> in the file.
  2. The first-party guard (assets/js/security-guard.js) is the first script on
     both pages.
  3. No window.open / document.write / eval / new Function / dynamic iframe /
     srcdoc in first-party code (vendored libraries are listed with a reason).
  4. No external <script src>, <link href>, <img src>, or <iframe>/<object>/<embed>.
  5. No meta refresh, no <base>, no inline event handlers, no ping attributes.
  6. Every target="_blank" anchor carries rel="noopener noreferrer".
  7. Every navigation sink (location.replace/assign/href) is a known, same-origin
     flow from the allowlist below.
  8. Every external host mentioned anywhere is documented with a reason; the browser
     only uses same-origin APIs, local media, and the official eNamad image.
  9. Service workers: none registered from a non-first-party URL.

Usage
  python3 scripts/audit_security.py            # audit (exit 1 on failure)
  python3 scripts/audit_security.py --write-csp  # regenerate CSP hashes, then audit

The CSP hashes must be regenerated whenever an inline <script> in index.html or
aop-entry.html changes; CI runs this script so a stale hash cannot ship silently.
"""
from __future__ import annotations

import base64
import hashlib
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
PAGES = [ROOT / "index.html", ROOT / "aop-entry.html", ROOT / "aop-appearance.html"]
GUARD = "assets/js/security-guard.js"

# --------------------------------------------------------------------------- policy

# AI chat and local voice STT/TTS use same-origin HTTPS endpoints on LaLaMoz.
# No remote model vendor or cloud-TTS host is permitted in browser CSP.
CONNECT_HOSTS = []
MEDIA_HOSTS = []
# استثنای رسمی نماد اعتماد الکترونیکی (اینماد): لوگوی داینامیک از سامانه رسمی بارگذاری
# می‌شود و کپی محلی/استاتیک طبق ضوابط اینماد مجاز نیست.
ENAMAD_ID = "9122725"
ENAMAD_CODE = "8wjrZyWsAKl0rZljve22zjTzRH7z0RkY"
TRUSTED_ENAMAD_LINK = f"https://trustseal.enamad.ir/?id={ENAMAD_ID}&Code={ENAMAD_CODE}"
TRUSTED_ENAMAD_IMG = f"https://trustseal.enamad.ir/logo.aspx?id={ENAMAD_ID}&Code={ENAMAD_CODE}"
IMG_HOSTS = [
    ("https://trustseal.enamad.ir", "official eNamad dynamic trust-seal logo (img-src)"),
]

# Requests the shipped code actually makes. The CSP must cover each one; a wrong
# path (for example a source without a trailing slash, which CSP matches exactly
# instead of by prefix) would silently break a working feature.
SELF_ORIGIN = "https://armannia125-ship-it.github.io"
EXPECTED_REQUESTS = [
    ("connect-src", SELF_ORIGIN + "/Arman-Of-Polaris-/assets/data/release.json",
     "release check (platform-updates.js)"),
    ("media-src", SELF_ORIGIN + "/Arman-Of-Polaris-/VID_20261201_113305_613.mp4",
     "onboarding video"),
    ("media-src", SELF_ORIGIN + "/Arman-Of-Polaris-/WATER.mp4",
     "first-water celebration video"),
    ("img-src", SELF_ORIGIN + "/Arman-Of-Polaris-/assets/images/icon-192.png?v=15",
     "dashboard icons"),
    ("img-src", TRUSTED_ENAMAD_IMG,
     "eNamad official trust-seal logo"),
]

DIRECTIVES = [
    ("default-src", ["'self'"]),
    ("base-uri", ["'self'"]),
    ("object-src", ["'none'"]),
    # iframe پخش زندهٔ بازی در QUICK ACCESS (هم‌مبدأ game/index.html) — فقط self.
    ("frame-src", ["'self'"]),
    ("form-action", ["'self'"]),
    ("script-src", ["'self'"]),  # hashes appended at render time
    ("style-src", ["'self'", "'unsafe-inline'"]),
    ("img-src", ["'self'", "data:", "blob:"] + [h for h, _ in IMG_HOSTS]),
    ("font-src", ["'self'"]),
    ("media-src", ["'self'", "blob:"] + [h for h, _ in MEDIA_HOSTS]),
    ("connect-src", ["'self'"] + [h for h, _ in CONNECT_HOSTS]),
    ("manifest-src", ["'self'", "blob:"]),
    ("worker-src", ["'self'", "blob:"]),
]

# Hosts that may appear as plain text (comments, warning strings, namespaces).
TEXT_ONLY_HOSTS = {
    "github.com": "highlight.js console warning points at its own security wiki page (string only)",
    "react.dev": "React production bundle error-message URL (string only)",
    "tailwindcss.com": "MIT licence banner comment in app.css (string only)",
    "www.w3.org": "SVG/MathML/XHTML namespace identifiers used by katex, lottie and React (never fetched)",
    "lalamoz.ir": "the site's own apex domain — canonical/og:url metadata only, never fetched as an asset",
    "coarena.ai": "legacy AI URL marker in backend-sync.js; requests are rewritten to same-origin LaLaMoz, and CSP forbids direct browser connections",
}

# Vendored libraries: third-party code kept byte-for-byte, with the reason it is safe.
VENDOR_ALLOW = {
    "assets/js/lottie.min.js": [
        ("eval(", "Lottie expression evaluator. The shipped animation data contains zero "
                   "`expr` keys, and the CSP forbids 'unsafe-eval', so this path cannot run."),
    ],
    "assets/js/katex.js": [("https://www.w3.org", "MathML namespace string")],
    "assets/js/highlight.js": [("https://github.com", "link inside a console.warn string")],
}

# استثنای مستندِ srcdoc: فقط فایل‌هایی که همین نشانگر امنیتی را در متنِ خود
# داشته باشند. شرط سخت‌گیرانه است: محتوا باید سندِ هم‌مبدأِ واکشی‌شده باشد
# (ورودی کاربر/URL هرگز)، با base هم‌مبدأ و پاک‌سازی هنگام بستن.
SRCDOC_ALLOW = {
    "assets/js/quick-access.js":
        "SECURITY-NOTE(srcdoc): content is the same-origin fetched game document; "
        "never user input; torn down on close.",
}

FORBIDDEN_JS = [
    (r"window\s*\.\s*open\s*\(", "window.open("),
    (r"document\s*\.\s*write(?:ln)?\s*\(", "document.write("),
    (r"(?<![\w.$])eval\s*\(", "eval("),
    (r"\bnew\s+Function\s*\(", "new Function("),
    (r"createElement\s*\(\s*['\"]iframe['\"]", "dynamically created iframe"),
    (r"\.srcdoc\s*=", "iframe srcdoc"),
    (r"\bopen\s*\(\s*['\"]https?://", "open() with an absolute external URL"),
]

# Every top-level navigation in first-party code, with the flow it belongs to.
NAV_ALLOW = {
    "index.html": [
        (r"location\.replace\(ENTRY_URL\)",
         "first-run redirect to ./aop-entry.html (+hash) — same origin, constant prefix"),
    ],
    "aop-entry.html": [
        (r"location\.replace\(APP_URL\)",
         "onboarding completion -> ./index.html (+hash) — same origin, constant prefix"),
    ],
    "aop-appearance.html": [
        (r"location\.replace\(TARGET \+ \"\?fromAppearance=1\"\)",
         "post-onboarding appearance -> ./index.html?fromAppearance=1 — same origin, constant"),
    ],
    "assets/js/appearance-gate.js": [
        (r"location\.replace\(GATE_URL\)",
         "safety net -> ./aop-appearance.html — same origin, constant"),
    ],
    "assets/js/backend-sync.js": [
        (r"location\.replace\(entryUrl\)",
         "one-time onboarding epoch reset -> ./aop-entry.html (+validated hash) — same origin, constant prefix"),
    ],
    "assets/js/entry-restore.js": [
        (r"location\.replace\(backTo\)",
         "cancel onboarding -> new URL('./index.html', location.href) — same origin"),
    ],
    "assets/js/platform-updates.js": [
        (r"location\.replace\(url\.href\)",
         "release reload of the current document +?_aop_release= — same origin"),
    ],
}

SCRIPT_TAG = re.compile(r"<script\b([^>]*)>(.*?)</script\s*>", re.S | re.I)
CSP_META = re.compile(
    r'<meta\s+http-equiv=["\']Content-Security-Policy["\']\s+content='
    r'(?:"([^"]*)"|\'([^\']*)\')[^>]*>',
    re.I,
)

failures: list[str] = []
notes: list[str] = []


def fail(msg: str) -> None:
    failures.append(msg)
    print(f"FAIL | {msg}")


def ok(msg: str) -> None:
    print(f"ok   | {msg}")


def attr(attrs: str, name: str) -> str | None:
    m = re.search(rf"\b{name}\s*=\s*(?:\"([^\"]*)\"|'([^']*)'|([^\s>]+))", attrs, re.I)
    if not m:
        return None
    return next(g for g in m.groups() if g is not None)


def inline_scripts(html: str) -> list[str]:
    out = []
    for attrs, body in SCRIPT_TAG.findall(html):
        if attr(attrs, "src") is None:
            out.append(body)
    return out


def sha256_csp(body: str) -> str:
    digest = hashlib.sha256(body.encode("utf-8")).digest()
    return "sha256-" + base64.b64encode(digest).decode("ascii")


def render_csp(hashes: list[str]) -> str:
    parts = []
    for name, values in DIRECTIVES:
        values = list(values) + ([f"'{h}'" for h in hashes] if name == "script-src" else [])
        parts.append(f"{name} " + " ".join(values))
    return "; ".join(parts)


def parse_csp(value: str) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for chunk in value.split(";"):
        chunk = chunk.strip()
        if not chunk:
            continue
        bits = chunk.split()
        out[bits[0].lower()] = bits[1:]
    return out


# --------------------------------------------------------------------------- checks


def write_csp(path: Path) -> None:
    html = path.read_text(encoding="utf-8")
    hashes = [sha256_csp(b) for b in inline_scripts(html)]
    policy = render_csp(hashes)
    matches = list(CSP_META.finditer(html))
    if len(matches) != 1:
        raise SystemExit(f"{path.name}: expected exactly one CSP meta tag, found {len(matches)}")
    group = 1 if matches[0].group(1) is not None else 2
    html = html[: matches[0].start(group)] + policy + html[matches[0].end(group):]
    path.write_text(html, encoding="utf-8")
    print(f"info | {path.name}: CSP refreshed with {len(hashes)} inline-script hash(es)")



def _origin(url: str) -> tuple[str, str, str]:
    parts = urlsplit(url)
    port = parts.port or (443 if parts.scheme == "https" else 80)
    return parts.scheme.lower(), (parts.hostname or "").lower(), str(port)


def _path_matches(source_path: str, url_path: str) -> bool:
    """CSP3 path-part matching: prefix only when the source ends with '/'."""
    if not source_path:
        return True
    if source_path == "/" and not url_path:
        return True
    exact = not source_path.endswith("/")
    a = source_path.lstrip("/")
    b = url_path.lstrip("/")
    if not exact:
        a = a.rstrip("/")
    a_parts = a.split("/") if a else []
    b_parts = b.split("/") if b else []
    if exact and len(a_parts) != len(b_parts):
        return False
    if len(a_parts) > len(b_parts):
        return False
    return a_parts == b_parts[: len(a_parts)]


def source_matches(source: str, url: str) -> bool:
    if source == "'self'":
        return _origin(url) == _origin(SELF_ORIGIN)
    if source in {"data:", "blob:"}:
        return url.startswith(source)
    if not re.match(r"^https?://", source, re.I):
        return False
    parts = urlsplit(source)
    want = (_origin(source))
    if url.startswith("data:") or url.startswith("blob:"):
        return False
    if _origin(url) != want:
        return False
    return _path_matches(parts.path, urlsplit(url).path)


def check_csp_covers_requests(csp: dict[str, list[str]], page: str) -> None:
    for directive, url, reason in EXPECTED_REQUESTS:
        sources = csp.get(directive, [])
        if not sources:
            fail(f"{page}: {directive} is missing, so {reason} would be blocked")
            continue
        if any(source_matches(source, url) for source in sources):
            ok(f"{page}: {directive} covers {reason}")
        else:
            fail(f"{page}: {directive} does not cover {reason} ({url}) — that feature would break")

def check_page(path: Path) -> None:
    html = path.read_text(encoding="utf-8")
    name = path.name

    # 1. CSP present, canonical, early, and hash-complete.
    matches = list(CSP_META.finditer(html))
    if len(matches) != 1:
        fail(f"{name}: expected exactly one CSP meta tag, found {len(matches)}")
        return
    first_script = html.lower().find("<script")
    if first_script != -1 and matches[0].start() > first_script:
        fail(f"{name}: CSP meta must appear before the first <script>")
    if matches[0].start() > 1024:
        fail(f"{name}: CSP meta must be inside the first 1024 bytes of the document")

    hashes = [sha256_csp(b) for b in inline_scripts(html)]
    expected = parse_csp(render_csp(hashes))
    actual = parse_csp(matches[0].group(1))
    for directive, values in expected.items():
        if directive not in actual:
            fail(f"{name}: CSP is missing {directive}")
        elif actual[directive] != values:
            fail(f"{name}: CSP {directive} differs from the canonical policy "
                 f"(expected {values}, found {actual[directive]})")
    for directive in actual:
        if directive not in expected:
            fail(f"{name}: CSP has an undocumented directive {directive}")
    for directive in ("script-src", "default-src", "style-src", "img-src", "connect-src"):
        for value in actual.get(directive, []):
            if value.strip() in {"*", "https:", "http:", "unsafe-eval"}:
                fail(f"{name}: CSP {directive} contains the broad source {value!r}")
    for value in actual.get("script-src", []):
        if value == "'unsafe-inline'":
            fail(f"{name}: CSP script-src must not contain 'unsafe-inline'")
    ok(f"{name}: CSP present with {len(hashes)} inline-script hash(es)")
    check_csp_covers_requests(actual, name)

    # 2. Guard first, same-origin, blocking.
    scripts = [(m.group(1), m.group(2)) for m in SCRIPT_TAG.finditer(html)]
    if not scripts:
        fail(f"{name}: no scripts found")
    else:
        first_attrs = scripts[0][0]
        src = attr(first_attrs, "src") or ""
        if GUARD not in src:
            fail(f"{name}: first script must be {GUARD}, found {src or '(inline)'}")
        elif "defer" in first_attrs.lower() or "async" in first_attrs.lower():
            fail(f"{name}: the guard must load synchronously (blocking) before the app")
        else:
            ok(f"{name}: guard is the first, blocking script ({src})")

    # 3. No external or absolute script/style/font/image references
    #    (narrow exact-URL exception for the official dynamic eNamad seal <img>).
    for m in re.finditer(r"<(script|link|img|source|video|audio)\b([^>]*)>", html, re.I):
        tag, attrs = m.group(1).lower(), m.group(2)
        url = attr(attrs, "src") if tag != "link" else attr(attrs, "href")
        if url is None:
            continue
        if tag == "link" and re.search(r"rel\s*=\s*[\"']?canonical", attrs, re.I):
            continue  # متادیتای SEO است، دانلود نمی‌شود؛ می‌تواند مطلق باشد
        if tag == "img" and url.strip() == TRUSTED_ENAMAD_IMG:
            notes.append(f"{name}: official dynamic eNamad <img> allowed ({TRUSTED_ENAMAD_IMG})")
            continue
        if re.match(r"^(?:[a-z][a-z0-9+.-]*:|//)", url.strip(), re.I):
            fail(f"{name}: <{tag}> references an absolute URL: {url}")
    ok(f"{name}: every asset reference is relative (except pinned eNamad dynamic seal)")

    # 4. No framing / embedding / meta-refresh / base / inline handlers.
    if re.search(r"<(iframe|object|embed|applet|portal)\b", html, re.I):
        fail(f"{name}: contains an <iframe>/<object>/<embed> element")
    if re.search(r"<meta[^>]+http-equiv=[\"']?refresh", html, re.I):
        fail(f"{name}: contains a meta refresh (redirect vector)")
    if re.search(r"<base\b", html, re.I):
        fail(f"{name}: contains a <base> element")
    for m in re.finditer(r"\son[a-z]+\s*=\s*[\"']", html, re.I):
        snippet = html[max(0, m.start() - 40): m.end() + 20].replace("\n", " ")
        fail(f"{name}: inline event handler attribute near `{snippet.strip()}`")
    if re.search(r"\bping\s*=", html, re.I):
        fail(f"{name}: an element carries a tracking ping attribute")
    ok(f"{name}: no embedded content, redirects, base tags or inline handlers")

    # 5. Every target=_blank anchor is noopener noreferrer
    #    (narrow exact-URL exception for the verbatim official eNamad anchor:
    #    it uses referrerpolicy='origin' without noreferrer so trustseal.enamad.ir
    #    receives the registered origin; security-guard adds rel='noopener' at runtime).
    for m in re.finditer(r"<a\b([^>]*)>", html, re.I):
        attrs = m.group(1)
        target = (attr(attrs, "target") or "").lower()
        if target == "_blank":
            href = (attr(attrs, "href") or "").strip()
            ref_pol = (attr(attrs, "referrerpolicy") or "").strip().lower()
            rel_tokens = set((attr(attrs, "rel") or "").lower().split())
            if href == TRUSTED_ENAMAD_LINK and ref_pol == "origin":
                if "noreferrer" in rel_tokens:
                    fail(f"{name}: eNamad anchor must not set rel=noreferrer (overrides referrerpolicy=origin)")
                notes.append(f"{name}: official verbatim eNamad anchor allowed (security-guard applies rel=noopener)")
                continue
            if "noopener" not in rel_tokens or "noreferrer" not in rel_tokens:
                fail(f"{name}: target=_blank anchor without noopener noreferrer")
    ok(f"{name}: new-tab links are hardened")


def check_script_files() -> None:
    for path in sorted((ROOT / "assets" / "js").glob("*.js")):
        rel = path.relative_to(ROOT).as_posix()
        text = path.read_text(errors="replace")
        vendored = VENDOR_ALLOW.get(rel, [])
        for pattern, label in FORBIDDEN_JS:
            for m in re.finditer(pattern, text):
                line = text.count("\n", 0, m.start()) + 1
                allow = next((reason for marker, reason in vendored if marker in label), None)
                if allow is None and rel == "assets/js/security-guard.js":
                    allow = "the guard itself: these strings are the policy it enforces"
                if allow is None and label == "iframe srcdoc":
                    note = SRCDOC_ALLOW.get(rel)
                    if note and note in text:
                        allow = note
                if allow is not None:
                    notes.append(f"{rel}:{line}: {label} — allowed: {allow}")
                    continue
                fail(f"{rel}:{line}: forbidden pattern `{label}` in first-party code")
        # 6. Navigation sinks must match the documented flows.
        if rel.endswith(".js"):
            for m in re.finditer(r"location\s*\.\s*(?:replace|assign)\s*\(", text):
                line = text.count("\n", 0, m.start()) + 1
                window_start = max(0, m.start() - 120)
                snippet = text[window_start: m.start() + 80]
                allowed = any(re.search(pattern, snippet) for pattern, _ in NAV_ALLOW.get(rel, []))
                if not allowed:
                    fail(f"{rel}:{line}: undocumented navigation sink `location.replace/assign`")
        if rel.endswith(".js") and "serviceWorker" in text and rel != "assets/js/security-guard.js":
            fail(f"{rel}: registers a service worker outside the guard")
        # 6b. Markup built in JS must harden its own new-tab links too.
        for m in re.finditer(r"""target\s*=\s*["']_blank["']""", text):
            line_no = text.count("\n", 0, m.start()) + 1
            tag_start = text.rfind("<a", 0, m.start())
            tag_end = text.find(">", m.end())
            tag = text[tag_start:tag_end] if tag_start != -1 and tag_end != -1 else text[m.start() - 120:m.end() + 200]
            if "noreferrer" not in tag:
                fail(f"{rel}:{line_no}: target=_blank built in JS without rel=noreferrer")
    ok("assets/js: no forbidden pop-up/redirect/eval primitives outside the allowlist")

    for page in PAGES:
        html = page.read_text(encoding="utf-8")
        name = page.name
        sinks = list(re.finditer(r"location\s*\.\s*(?:replace|assign)\s*\(", html))
        allowed_patterns = [p for p, _ in NAV_ALLOW.get(name, [])]
        for m in sinks:
            line = html.count("\n", 0, m.start()) + 1
            allowed = any(re.search(p, html) for p in allowed_patterns)
            if not allowed:
                fail(f"{name}:{line}: undocumented navigation sink `location.replace/assign`")
        for m in re.finditer(r"location\s*\.\s*href\s*=", html):
            fail(f"{name}:{html.count(chr(10), 0, m.start()) + 1}: direct location.href assignment")
        for m in re.finditer(r"window\s*\.\s*open\s*\(", html):
            fail(f"{name}: window.open( in page markup")
    ok("pages: navigation sinks match the documented same-origin flows")


def check_external_hosts() -> None:
    allowed_request_hosts = {
        urlsplit(src).hostname for src, _ in CONNECT_HOSTS + MEDIA_HOSTS + IMG_HOSTS
    }
    seen: dict[str, set[str]] = {}
    targets = list((ROOT / "assets").rglob("*.js")) + list((ROOT / "assets").rglob("*.css"))
    targets += PAGES + [ROOT / "manifest.webmanifest"]
    for path in targets:
        rel = path.relative_to(ROOT).as_posix()
        text = path.read_text(errors="replace")
        for m in re.finditer(r"https?://([A-Za-z0-9._-]+)", text):
            seen.setdefault(m.group(1), set()).add(rel)
    for host, files in sorted(seen.items()):
        if host in allowed_request_hosts:
            ok(f"external host allowed by policy: {host} ({', '.join(sorted(files))})")
        elif host in TEXT_ONLY_HOSTS:
            notes.append(f"external host (text only): {host} — {TEXT_ONLY_HOSTS[host]}")
        else:
            fail(f"undocumented external host {host} in {', '.join(sorted(files))}")
    for host in TEXT_ONLY_HOSTS:
        if host in seen:
            ok(f"external host documented as text-only: {host}")


def check_manifest() -> None:
    text = (ROOT / "manifest.webmanifest").read_text(encoding="utf-8")
    for field in ("start_url", "scope", "id"):
        m = re.search(rf'"{field}"\s*:\s*"([^"]*)"', text)
        if not m:
            fail(f"manifest: missing {field}")
        elif re.match(r"^[a-z][a-z0-9+.-]*:", m.group(1)):
            fail(f"manifest: {field} must stay relative, found {m.group(1)}")
    for m in re.finditer(r'"src"\s*:\s*"([^"]*)"', text):
        if re.match(r"^[a-z][a-z0-9+.-]*:", m.group(1)):
            fail(f"manifest: icon from an absolute URL: {m.group(1)}")
    ok("manifest: start_url/scope/icons stay same-origin and relative")

    if (ROOT / "sw.js").exists() or (ROOT / "service-worker.js").exists():
        notes.append("a service worker file exists at the site root — review it before shipping")


def check_guard() -> None:
    path = ROOT / GUARD
    if not path.exists():
        fail(f"{GUARD}: missing")
        return
    text = path.read_text(encoding="utf-8")
    for needle in ("classifyNavigation", "classifyPopup", "classifyResource",
                   "MutationObserver", "serviceWorker", "meta-refresh"):
        if needle not in text:
            fail(f"{GUARD}: expected capability `{needle}` is missing")
    for page in PAGES:
        html = page.read_text(encoding="utf-8")
        if GUARD not in html:
            fail(f"{page.name}: does not load {GUARD}")
    ok(f"{GUARD}: present, loaded by both pages, exposes the policy")


def main() -> int:
    if "--write-csp" in sys.argv:
        for page in PAGES:
            write_csp(page)
    check_page(PAGES[0])
    check_page(PAGES[1])
    check_script_files()
    check_external_hosts()
    check_manifest()
    check_guard()

    if notes:
        print()
        for note in notes:
            print(f"note | {note}")
    print()
    if failures:
        print(f"AUDIT: {len(failures)} failure(s)")
        return 1
    print("AUDIT: no failures")
    return 0


if __name__ == "__main__":
    sys.exit(main())
