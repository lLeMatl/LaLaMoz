"""استخر کلیدهای بالادست AI — «همه از هم حمایت می‌کنند» و **بی‌وقفه جابه‌جا می‌شوند**.

چرا: چند کلید داریم (Coarena). اگر یکی سهمیه‌اش تمام شود (429/402)، باطل شود (401/403)
یا بالادست خطای ۵xx بدهد، باید *بی‌صدا* کلید بعدی امتحان شود؛ کاربر نباید چیزی ببیند.

قواعد:
  - چرخش نوبتی قطعی (round-robin) با شمارندهٔ **مشترک بین workerها**؛
    نه «تصادفی» و نه «همیشه از اول» — همهٔ ۹ کلید به‌یک‌اندازه بار می‌گیرند.
  - کلید خطادار برای مدتی «سرد» می‌شود (cooldown نمایی تا سقف) و از چرخه بیرون می‌رود؛
    این وضعیت هم **مشترک** است، پس worker دیگری همان کلید را دوباره نمی‌سوزاند.
  - کلید سالم با اولین پاسخ موفق دوباره گرم می‌شود (fails صفر).
  - هیچ‌جا کلید کامل لاگ/برگردانده/ذخیره نمی‌شود؛ فقط «index»، ۴ کاراکتر آخر و
    هشِ کوتاه برای شناسایی جایگاه در دیتابیس.
  - وضعیت چرخش/خطا در دیتابیس نگه داشته می‌شود؛ اگر دیتابیس در دسترس نباشد،
    تلمتری می‌تواند محلی ادامه دهد، اما رزرو هم‌زمانی fail-closed است و هیچ درخواست
    سروری بدون رزرو معتبر به بالادست فرستاده نمی‌شود.
"""
from __future__ import annotations

import hashlib
import logging
import threading
import time
import uuid

from django.conf import settings

logger = logging.getLogger(__name__)

# وضعیت‌هایی که یعنی «این کلید الان به کار نمی‌آید» (نباید به کاربر نشان داده شوند)
KEY_FAILURE_STATUSES = {401, 402, 403, 429}
SERVER_ERROR_MIN = 500


def key_slot(key: str) -> str:
    """شناسهٔ پایدار و بی‌خطر برای یک کلید: ۴ کاراکتر آخر + ۱۲ کاراکتر هش.

    نه برگشت‌پذیر است و نه چیزی از میانهٔ کلید را لو می‌دهد؛ برای «همان کلید
    است یا نه؟» کافی است. طول کلید هم عمداً در هش می‌آید تا دو کلید با آخر
    یکسان قاطی نشوند.
    """
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:12]
    return f"{key[-4:]}:{digest}"


class KeyPool:
    def __init__(self, *, shared: "DbSharedState | None" = None) -> None:
        self._lock = threading.Lock()
        self._fails: dict[str, int] = {}
        self._until: dict[str, float] = {}
        self._cursor = 0
        # وضعیت مشترک بین workerها (دیتابیس). برای تست می‌توان با shared=... خاموش کرد.
        self.shared = shared if shared is not None else DbSharedState()

    # ── وضعیت ──
    def _cooldown(self, fails: int, cooldown: int, cap: int) -> int:
        # 2^n با سقف: ۳۰s، ۶۰s، ۱۲۰s… تا ۱۰ دقیقه
        return min(cap, cooldown * (2 ** max(0, fails - 1)))

    def penalize(self, key: str, status: int, *, cooldown: int, cap: int) -> None:
        now = time.time()
        with self._lock:
            fails = self._fails.get(key, 0) + 1
            self._fails[key] = fails
            self._until[key] = now + self._cooldown(fails, cooldown, cap)
            until = self._until[key]
        # وضعیت مشترک: workerهای دیگر همان کلید را دوباره نسوزانند
        self.shared.penalize(key, fails=fails, until=until, status=status)

    def reward(self, key: str) -> None:
        with self._lock:
            self._fails.pop(key, None)
            self._until.pop(key, None)
        self.shared.reward(key)

    def reserve(
        self,
        key: str,
        *,
        max_inflight: int = 2,
        lease_seconds: float = 35.0,
    ) -> str | None:
        """رزرو اتمیک یک جایگاه کلید بین همهٔ workerها و کاربران.

        ردیف AiKeyState قفل هماهنگی است؛ در PostgreSQL، select_for_update
        اجازه نمی‌دهد دو worker هم‌زمان از سقف عبور کنند. در صورت خرابی DB
        fail-closed می‌کنیم؛ چون fallback حافظه‌ای سقف سراسری را تضمین نمی‌کند.
        """
        if max_inflight < 1:
            return None
        try:
            from django.db import transaction
            from .models import AiKeyLease, AiKeyState

            slot = key_slot(key)
            AiKeyState.objects.get_or_create(slot=slot)
            now = time.time()
            with transaction.atomic():
                AiKeyState.objects.select_for_update().get(slot=slot)
                AiKeyLease.objects.filter(
                    key_slot=slot, expires_at__lte=now
                ).delete()
                active = AiKeyLease.objects.filter(
                    key_slot=slot, expires_at__gt=now
                ).count()
                if active >= max_inflight:
                    return None
                token = uuid.uuid4().hex
                AiKeyLease.objects.create(
                    key_slot=slot,
                    token=token,
                    expires_at=now + max(5.0, float(lease_seconds)),
                )
                return token
        except Exception:  # noqa: BLE001 — بدون DB سقف سراسری قابل تضمین نیست
            logger.exception("AI key pool: concurrency reservation failed")
            return None

    def release(self, token: str | None) -> None:
        """آزادسازی رزرو؛ توکن تصادفی است و مقدار کلید را افشا نمی‌کند."""
        if not token:
            return
        try:
            from .models import AiKeyLease

            AiKeyLease.objects.filter(token=token).delete()
        except Exception:  # noqa: BLE001
            logger.exception("AI key pool: concurrency reservation release failed")

    def renew(self, token: str | None, *, lease_seconds: float = 40.0) -> bool:
        """تمدید رزرو حین SSE؛ اگر رزرو از دست رفته باشد جریان باید بسته شود."""
        if not token:
            return False
        try:
            from .models import AiKeyLease

            updated = AiKeyLease.objects.filter(token=token).update(
                expires_at=time.time() + max(5.0, float(lease_seconds))
            )
            return updated == 1
        except Exception:  # noqa: BLE001
            logger.exception("AI key pool: concurrency reservation renewal failed")
            return False

    def available(self, keys: list[str], *, sync: bool = True) -> list[str]:
        """کلیدهای گرم. پیش‌فرض هم‌ترازی با وضعیت مشترک دارد تا worker دیگر
        کلیدِ سردشده در این پروسه را «گرم» نبیند."""
        if sync:
            self.sync(keys)
        now = time.time()
        with self._lock:
            warm = [k for k in keys if self._until.get(k, 0) <= now]
        return warm

    def sync(self, keys: list[str]) -> None:
        """وضعیت حافظه را با وضعیت مشترک (دیتابیس) هم‌تراز می‌کند.

        هرگز روی وضعیت «تازه‌تر» حافظه نمی‌نویسد: اگر دیتابیس کلیدی را گرم می‌داند
        ولی این پروسه همین حالا آن را سرد کرده، حالت سردتر می‌ماند (محافظه‌کارانه).
        """
        shared = self.shared.load(keys)
        if shared is None:
            return
        now = time.time()
        with self._lock:
            for key, (fails, until) in shared.items():
                local_until = self._until.get(key, 0)
                if until > local_until and until > now:
                    self._until[key] = until
                    self._fails[key] = max(self._fails.get(key, 0), fails)
                elif until <= now and local_until <= now:
                    # دیتابیس می‌گوید گرم است؛ حافظهٔ محلی هم چیزی برای گفتن ندارد
                    self._until.pop(key, None)
                    self._fails.pop(key, None)
            # کلیدهایی که دیتابیس اصلاً نمی‌شناسد و در حافظه هم سرد نیستند: دست‌نخورده

    def _window_slot(self, size: int) -> int | None:
        """خانهٔ چرخش بر اساس **زمان** (هر `AI_KEY_ROTATE_SECONDS` ثانیه یک پله).

        صاحب محصول خواست کلیدها «هر ۳۰ ثانیه جای‌شان را عوض کنند». این تابع همان
        را پیاده می‌کند: از epoch، پنجره‌ها را می‌شماریم و هر پنجره یک خانه جلو
        می‌رویم. مزیت مهم: همهٔ workerها **بدون هماهنگی** به یک خانه می‌رسند، و
        کلیدِ فعالِ هر بازه در کل استخر یکی است (نه یک کلید به‌ازای هر درخواست).
        مقدار صفر یعنی «این حالت خاموش است» → همان round-robin قبلی.
        """
        seconds = float(getattr(settings, "AI_KEY_ROTATE_SECONDS", 0) or 0)
        if seconds <= 0 or size <= 0:
            return None
        window = int(time.time() // seconds)
        return window % size

    def order(self, keys: list[str]) -> list[str]:
        """ترتیب تلاش کلیدها.

        ۱) اگر `AI_KEY_ROTATE_SECONDS` > ۰ باشد: چرخش زمانی (پیش‌فرض ۳۰s) — در هر
           بازه یک کلید «اول صف» است و بقیه به همان ترتیب بعد از آن می‌آیند.
        ۲) وگرنه round-robin درخواستی با شمارندهٔ مشترک (سازگاری با نسخهٔ قبل).
        کلیدهای سرد (سهمیه‌تمام/خطادار) در هر دو حالت آخر صف می‌روند.
        """
        keys = [k for k in keys if k]
        if not keys:
            return []
        warm = self.available(keys)
        if not warm:
            warm = keys[:]
        window = self._window_slot(len(warm))
        cursor = self.shared.next_cursor(len(warm))
        if window is not None and cursor is not None:
            # هر ۳۰ ثانیه «پایهٔ» چرخش یک خانه جلو می‌رود و در همان پنجره،
            # درخواست‌ها نوبتی از همان پایه پخش می‌شوند. این‌طور هم خواستهٔ
            # «جابه‌جایی هر ۳۰ ثانیه» برآورده می‌شود، هم ترافیک زیاد روی یک کلید
            # متمرکز نمی‌شود (که سهمیهٔ همان کلید را می‌سوزاند).
            start = (window + cursor) % len(warm)
        elif cursor is not None:
            start = cursor
        elif window is not None:
            start = window
        else:
            with self._lock:
                start = self._cursor % len(warm)
                self._cursor = (self._cursor + 1) % max(1, len(warm))
        return warm[start:] + warm[:start]

    def snapshot(self, keys: list[str]) -> dict:
        """برای /health — بدون افشای مقدار."""
        now = time.time()
        keys = [k for k in keys if k]
        shared = self.shared.load(keys) or {}
        items = []
        for i, key in enumerate(keys):
            with self._lock:
                fails = self._fails.get(key, 0)
                until = self._until.get(key, 0)
            sf, su = shared.get(key, (0, 0.0))
            fails = max(fails, sf)
            until = max(until, su) if su > now else until
            left = max(0, int(until - now))
            items.append({
                "index": i,
                "last4": key[-4:],
                # ناشناس‌سازی: json.dumps کاراکترهای کنترلی را \u00XX می‌کند و
                # در لاگ به‌شکل عجیب دیده می‌شود؛ برای گزارش فقط حروف/ارقام می‌ماند.
                "masked": "".join(c if c.isalnum() else "*" for c in key[-4:]),
                "fails": fails,
                "cooldown_s": left,
                "ready": left == 0,
            })
        # «ready» صریحاً با == True تا خروجی همیشه 0/1 باشد (نه True/False)؛
        # parsers لاگ (sed) با true/false گیج می‌شوند.
        ready = sum(1 for x in items if x["ready"] is True)
        return {"total": len(items), "ready": ready, "items": items}


class DbSharedState:
    """وضعیت استخر در دیتابیس: فقط بهترین‌تلاش (best-effort) و بدون شکستن مسیر AI.

    هر متد یا نتیجه می‌دهد یا None برمی‌گرداند؛ هیچ استثنایی بیرون نمی‌رود.
    """

    def __init__(self, *, enabled: bool = True) -> None:
        self.enabled = enabled

    # ── خواندن ──
    def load(self, keys: list[str]) -> dict[str, tuple[int, float]] | None:
        """{key: (fails, cooldown_until)} برای کلیدهای داده‌شده."""
        if not self.enabled or not keys:
            return {} if self.enabled else None
        try:
            from .models import AiKeyState

            slots = {key_slot(k): k for k in keys}
            rows = AiKeyState.objects.filter(slot__in=list(slots)).values_list(
                "slot", "fails", "cooldown_until"
            )
            out: dict[str, tuple[int, float]] = {}
            for slot, fails, until in rows:
                key = slots.get(slot)
                if key:
                    out[key] = (int(fails), float(until))
            return out
        except Exception:  # noqa: BLE001 — تلمتری هرگز مسیر AI را نمی‌بندد
            logger.warning("AI key pool: shared state read failed", exc_info=True)
            return None

    # ── نوشتن ──
    def penalize(self, key: str, *, fails: int, until: float, status: int) -> None:
        if not self.enabled:
            return
        try:
            from .models import AiKeyState

            AiKeyState.objects.update_or_create(
                slot=key_slot(key),
                defaults={"fails": fails, "cooldown_until": until, "last_status": status},
            )
        except Exception:  # noqa: BLE001
            logger.warning("AI key pool: shared state write failed", exc_info=True)

    def reward(self, key: str) -> None:
        if not self.enabled:
            return
        try:
            from .models import AiKeyState

            # ردیف وضعیت، قفل هماهنگی رزروهای هم‌زمان است؛ حذف آن می‌تواند
            # قفل بین دو درخواست را بشکند. وضعیت سالم را در همان ردیف ثبت کن.
            AiKeyState.objects.update_or_create(
                slot=key_slot(key),
                defaults={"fails": 0, "cooldown_until": 0.0, "last_status": 200},
            )
        except Exception:  # noqa: BLE001
            logger.warning("AI key pool: shared state reset failed", exc_info=True)

    def next_cursor(self, modulo: int) -> int | None:
        """شمارندهٔ نوبتی مشترک: هر بار یکی جلو می‌رود (اتمیک در دیتابیس)."""
        if not self.enabled or modulo <= 0:
            return None
        try:
            from django.db import transaction
            from django.db.models import F

            from .models import AiPoolCursor

            with transaction.atomic():
                AiPoolCursor.objects.get_or_create(slot=1, defaults={"value": 0})
                AiPoolCursor.objects.filter(slot=1).update(value=F("value") + 1)
                value = (
                    AiPoolCursor.objects.filter(slot=1).values_list("value", flat=True).first()
                )
            # مقدار را بعد از افزایش خواندیم؛ منهای یک تا اولین درخواست از ایندکس ۰
            # شروع شود (وگرنه هر استقرار تازه با کلید دوم آغاز می‌شد).
            return (int(value or 1) - 1) % modulo
        except Exception:  # noqa: BLE001
            logger.warning("AI key pool: shared cursor failed", exc_info=True)
            return None


pool = KeyPool()


# ── مدل‌ها و زنجیرهٔ اولویت ─────────────────────────────────────────────────
# تصمیم صاحب محصول (دسامبر ۲۰۲۶):
#   اولویت ۱ = gemini-3-8-flash  (ترجیحِ هم پلتفرم و هم ایجنت‌ها)
#   اولویت ۲ = فهرست کامل زیر، به همین ترتیب (۳۲ مدل رسمی Coarena) — gpt-6-luna
#              که پیش‌تر اولویت ۱ بود، حالا اولین پشتیبان است.
# منبع فهرست: فهرست مدل‌های CrowLLM (legacy؛ مسیر فعلی در providers.py است).
PREFERRED_MODEL = "gemini-3-8-flash"

SECOND_PRIORITY_MODELS = [
    "gpt-6-luna",
    "claude-fable-5",
    "claude-fable-5-1",
    "claude-fable-5-2",
    "claude-haiku-5-5",
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "deepseek-v4-1-flash-1017",
    "ergo-1-0",
    "gemini-4-argon",
    "gemini-4-carbon",
    "glm-5-3-flash",
    "gpt-6-1-sol",
    "gpt-6-1-terra",
    "gpt-6-2-astra",
    "gpt-6-2-sol",
    "gpt-6-astra",
    "grok-4-7",
    "hy4",
    "kimi-k2-5",
    "kimi-k3",
    "kimi-k3-1-pro",
    "mimo-v2-6-pro",
    "minimax-m3-1-flash",
    "ministral-3-14b",
    "ministral-3-3b",
    "ministral-3-8b",
    "mistral-large-3",
    "nova-2-lite",
    "nova-lite",
    "nova-pro",
    "qwen3-8-2-4t-a95b",
]

# سازگاری با نسخهٔ قبل (نام قدیمی همین فهرست)
COARENA_MODELS = SECOND_PRIORITY_MODELS


def default_model_chain(preferred: str = "") -> list[str]:
    """اولویت ۱ (gemini-3-8-flash) و بعد اولویت ۲ با همان ترتیب ثبت‌شده.

    اگر `preferred` چیز دیگری باشد، اول می‌آید و سپس همان زنجیره.
    """
    chain: list[str] = []
    for m in ([preferred or PREFERRED_MODEL] + SECOND_PRIORITY_MODELS):
        m = (m or "").strip()
        if m and m.lower() not in {x.lower() for x in chain}:
            chain.append(m)
    return chain


def is_key_failure(status: int) -> bool:
    """خطاهایی که یعنی «این کلید الان به کار نمی‌آید» → کلید بعدی."""
    return status in KEY_FAILURE_STATUSES or status >= SERVER_ERROR_MIN


def has_next_model(status: int) -> bool:
    """خطاهایی که با مدل بعدی شانس دارد (مدل ناموجود/غیرمجاز)."""
    # 405 هم در برخی بالادست‌ها یعنی «این مدل سرو نمی‌شود» (نه خطای کلید).
    return status in (400, 404, 405, 422)
