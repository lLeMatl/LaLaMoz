"""`manage.py keypool` — دیدن و چرخاندن استخر ۹ کلید، بدون چاپ هیچ کلیدی.

چرا: استخر واقعی روی VPS در فایل env است و دیدن «کدام کلید سرد است» از لاگ سخت
بود. این دستور همان وضعیت مشترک (دیتابیس) را می‌خواند و می‌نویسد؛ خروجی هرگز
کلید کامل ندارد — فقط شمارهٔ خانه، ۴ کاراکتر آخر و اثر انگشت کوتاه.

نمونه‌ها:
    manage.py keypool                      # نمایش وضعیت (مثل /health)
    manage.py keypool --check              # یک درخواست آزمایشی کوچک به بالادست
    manage.py keypool --rotate             # نوبت را یک خانه جلو ببر
    manage.py keypool --warm-all           # همهٔ کلیدهای سرد را گرم کن
    manage.py keypool --cool 3 --seconds 1800   # خانهٔ ۳ را دستی سرد کن
"""
from __future__ import annotations

import json

import httpx
from django.conf import settings
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "نمایش/چرخاندن استخر کلیدهای بالادست AI (بدون افشای کلید)"

    def add_arguments(self, parser):
        parser.add_argument("--check", action="store_true",
                            help="یک درخواست کوچک واقعی به بالادست بفرست (چک سلامت)")
        parser.add_argument("--rotate", action="store_true",
                            help="شمارندهٔ نوبت را یک خانه جلو ببر")
        parser.add_argument("--warm-all", action="store_true",
                            help="همهٔ کلیدهای سرد را گرم کن (cooldown پاک شود)")
        parser.add_argument("--cool", type=int, default=None, metavar="INDEX",
                            help="خانهٔ کلید (از ۰) را دستی سرد کن")
        parser.add_argument("--seconds", type=int, default=1800,
                            help="مدت سردی برای --cool (پیش‌فرض ۱۸۰۰)")
        parser.add_argument("--json", action="store_true", help="خروجی ماشین‌خوان")

    # ── کمکی‌ها ──
    def _keys(self):
        return [k for k in (getattr(settings, "AI_UPSTREAM_KEYS", []) or []) if k]

    def _emit(self, payload, as_json):
        if as_json:
            self.stdout.write(json.dumps(payload, ensure_ascii=False))
        else:
            self._pretty(payload)

    def _pretty(self, snap):
        self.stdout.write(f"استخر: {snap['total']} کلید — گرم: {snap['ready']}")
        if snap.get("next_index") is not None:
            self.stdout.write(f"نوبتِ بعدی: خانهٔ {snap['next_index']}")
        for item in snap.get("items", []):
            state = "گرم" if item["ready"] else f"سرد ({item['cooldown_s']}s)"
            self.stdout.write(
                f"  [{item['index']}] …{item['last4']}  {state}"
                f"  (fails={item['fails']})"
            )
        if snap.get("probe"):
            probe = snap["probe"]
            ok = "موفق" if probe.get("ok") else "ناموفق"
            self.stdout.write(
                f"آزمون بالادست: {ok} — خانهٔ {probe.get('index')}"
                f" — وضعیت {probe.get('status')}"
                + (f" — {probe['error']}" if probe.get("error") else "")
            )

    def _snapshot(self):
        from apps.aiproxy.keys import pool

        keys = self._keys()
        if not keys:
            return {"total": 0, "ready": 0, "items": []}
        snap = pool.snapshot(keys)
        try:
            snap["next_index"] = keys.index(pool.order(keys)[0])
        except Exception:  # noqa: BLE001
            snap["next_index"] = None
        return snap

    # ── اجرا ──
    def handle(self, *args, **options):
        from apps.aiproxy.keys import pool

        keys = self._keys()
        if not keys:
            self.stderr.write("هیچ کلیدی در استخر نیست (AI_UPSTREAM_KEYS / _FILE خالی است).")
            return

        if options["rotate"]:
            self._snapshot()               # نوبت را یک خانه جلو می‌برد
            self.stdout.write("نوبت یک گام جلو رفت.")

        if options["warm_all"]:
            for key in keys:
                pool.reward(key)
            self.stdout.write(f"{len(keys)} کلید گرم شد.")

        cool = options["cool"]
        if cool is not None:
            if not 0 <= cool < len(keys):
                self.stderr.write(f"خانهٔ {cool} وجود ندارد (۰ تا {len(keys) - 1}).")
                return
            pool.penalize(keys[cool], 429, cooldown=options["seconds"], cap=options["seconds"])
            self.stdout.write(f"خانهٔ {cool} برای {options['seconds']} ثانیه سرد شد.")

        snap = self._snapshot()

        if options["check"]:
            snap["probe"] = self._probe(keys)

        self._emit(snap, options["json"])

    def _probe(self, keys):
        """یک درخواست کوچک و ارزان به بالادست با «نوبتِ بعدی» استخر.

        ارزان است چون فقط یک توکن می‌خواهد؛ و هیچ کلیدی چاپ نمی‌شود. اگر 429/401
        بگیرد، همان کلید سرد می‌شود (مثل مسیر واقعی) تا وضعیت درست بماند.
        """
        from apps.aiproxy.keys import pool

        base = settings.AI_UPSTREAM_BASE.rstrip("/")
        model = getattr(settings, "AI_PREFERRED_MODEL", "") or "gemini-3-8-flash"
        order = pool.order(keys)
        index = keys.index(order[0]) if order else 0
        key = order[0] if order else keys[0]
        body = {"model": model, "messages": [{"role": "user", "content": "بگو: آماده"}],
                "max_tokens": 16}
        try:
            with httpx.Client(timeout=20.0) as client:
                resp = client.post(f"{base}/chat/completions", json=body,
                                   headers={"Authorization": f"Bearer {key}"})
            status = resp.status_code
            result = {"index": index, "status": status, "ok": status < 400}
            if status >= 400:
                from apps.aiproxy.keys import is_key_failure

                if is_key_failure(status):
                    pool.penalize(key, status, cooldown=settings.AI_KEY_COOLDOWN,
                                  cap=settings.AI_KEY_COOLDOWN_MAX)
                try:
                    detail = resp.json()
                except ValueError:
                    detail = {"raw": resp.text[:120]}
                # هیچ کلیدی در پیام خطا نیست؛ فقط کد/شناسهٔ خطای بالادست
                result["error"] = str(detail.get("code") or detail.get("error") or "")[:120]
            return result
        except httpx.HTTPError as exc:
            return {"index": index, "status": 0, "ok": False,
                    "error": type(exc).__name__}
