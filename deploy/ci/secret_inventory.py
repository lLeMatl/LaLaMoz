#!/usr/bin/env python3
"""صورت‌وضعیت اسرار/متغیرهای لازم برای زنجیرهٔ دیپلوی و هوش مصنوعی.

نتیجه در *issue* گیت‌هاب نوشته می‌شود (نه در لاگ اکشن‌ها، که از میزبان blob سرو
می‌شوند و از این محیط/موبایل خواندنی نیستند). فقط «نام» و «تنظیم بودن یا نه» چاپ
می‌شود؛ هیچ مقداری خوانده یا چاپ نمی‌شود.
"""
import json
import os
import sys
import urllib.error
import urllib.request

REQUIRED = [
    ("secret", "VPS_HOST", "آدرس سرور برای SSH"),
    ("secret", "VPS_USER", "کاربر دیپلوی (aopdeploy)"),
    ("secret", "VPS_SSH_KEY", "کلید خصوصی دیپلوی"),
    ("variable", "VPS_DEPLOY_ENABLED", "true تا دیپلوی اجرا شود"),
]
OPTIONAL = [
    ("secret", "VPS_PORT", "پورت SSH (پیش‌فرض ۲۲)"),
    ("variable", "VPS_APP_DIR", "مسیر نصب (پیش‌فرض /opt/aop)"),
    ("secret", "AI_API_KEY", "کلید ارائه‌دهندهٔ اصلی Ahura، فقط سمت سرور"),
    ("secret", "COARENA_API_KEY", "کلید پشتیبان اول بعد از Ahura، فقط سمت سرور"),
    ("variable", "AI_BASE_URL", "قدیمی؛ دیپلوی Production روی Ahura ثابت است"),
    ("variable", "AI_MODEL", "قدیمی؛ دیپلوی Production روی puta ثابت است"),
    ("variable", "AI_AUTH_SCHEME", "طرح احراز هویت، معمولاً bearer"),
    ("variable", "AI_MODEL_FALLBACKS", "مدل‌های جایگزین ارائه‌دهنده"),
    ("secret", "AI_UPSTREAM_KEYS", "استخر کلیدهای پشتیبان Coarena و ارائه‌دهنده‌های قدیمی"),
    ("secret", "AI_UPSTREAM_KEY", "کلید پشتیبان تکی قدیمی — فقط سمت سرور"),
    ("variable", "AI_UPSTREAM_BASE", "قدیمی؛ دیپلوی Production روی Coarena ثابت است"),
    ("variable", "AI_PROXY_ENABLED", "1 تا پروکسی AI فعال شود"),
]


def present(name: str, kind: str) -> bool:
    """وجود داشتن را از env می‌فهمیم که workflow برای همین کار ست کرده است."""
    value = os.environ.get(f"INV_{kind.upper()}_{name}", "")
    return bool(value.strip())


def main() -> int:
    repo = os.environ["GITHUB_REPOSITORY"]
    token = os.environ["GH_TOKEN"]
    api = os.environ.get("GITHUB_API_URL", "https://api.github.com")
    title = "deploy-inventory: اسرار و متغیرهای لازم"

    lines = ["| نام | نوع | وضعیت | توضیح |", "|---|---|---|---|"]
    missing_required = []
    for kind, name, desc in REQUIRED + OPTIONAL:
        ok = present(name, kind)
        icon = "✅ تنظیم شده" if ok else ("⛔ غایب" if (kind, name, desc) in REQUIRED else "▫️ خالی")
        if not ok and (kind, name, desc) in REQUIRED:
            missing_required.append(name)
        lines.append(f"| `{name}` | {kind} | {icon} | {desc} |")
    body = "\n".join(lines)

    payload = {"title": title, "body": body, "labels": ["deploy-inventory"]}
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "Content-Type": "application/json",
    }

    def call(method: str, url: str, data=None):
        req = urllib.request.Request(url, method=method, headers=headers,
                                     data=json.dumps(data).encode() if data else None)
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode())

    try:
        existing = call("GET", f"{api}/repos/{repo}/issues?state=open&labels=deploy-inventory")
        if existing:
            num = existing[0]["number"]
            call("PATCH", f"{api}/repos/{repo}/issues/{num}", {"body": body})
            print(f"updated issue #{num}")
        else:
            created = call("POST", f"{api}/repos/{repo}/issues", payload)
            print(f"created issue #{created['number']}")
    except urllib.error.HTTPError as exc:  # noqa: BLE001
        print(f"issue write failed: {exc.code} {exc.read()[:200]!r}", file=sys.stderr)
    except Exception as exc:  # noqa: BLE001
        print(f"issue write failed: {exc}", file=sys.stderr)

    # خط خلاصه در لاگ (خواندنی از annotation هم نیست، ولی برای انسان مفید است)
    print(body)
    if missing_required:
        print(f"::warning title=deploy-inventory::غایب: {', '.join(missing_required)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
