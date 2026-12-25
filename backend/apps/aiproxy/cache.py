"""کش پاسخ‌های AI — «دفعات بعد از دادهٔ جمع‌آوری‌شده استفاده شود».

طراحی (کوچک و حرفه‌ای، بدون وابستگی جدید):
  - ذخیره در دیتابیس (مشترک بین همهٔ workerهای gunicorn؛ locmem بین workerها دیده نمی‌شود).
  - توکن = SHA-256(cache_key + مسیر + بدنه) — کلاینت فقط «معنا» را می‌دهد (مثلاً
    اثرانگشت جهان بازی + نیت) و هر تفاوتی در پیام‌ها خودکار کلید جدید می‌سازد.
  - خواندنِ قبل از «درخواست تکراری»: درخواست یکسانِ پیاپی به‌جای 429 از کش جواب می‌گیرد.
  - نوشتن فقط وقتی بالادست واقعاً 2xx داده باشد؛ خطاها هرگز پاسخ اصلی را خراب نمی‌کنند.
  - پاک‌سازی در هر نوشتن: ردیف‌های منقضی حذف؛ اگر از سقف ردیف گذشتیم، قدیمی‌ها.
"""
from __future__ import annotations

import hashlib
import logging
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import F
from django.utils import timezone

from .models import AiCache

logger = logging.getLogger(__name__)


def make_token(cache_key: str, path: str, body: bytes) -> str:
    h = hashlib.sha256()
    h.update(cache_key.encode("utf-8", "replace"))
    h.update(b"\x00")
    h.update(path.encode("utf-8", "replace"))
    h.update(b"\x00")
    h.update(hashlib.sha256(body).digest())  # بدنهٔ کامل داخل hash کوتاه می‌شود
    return h.hexdigest()


def get(token: str) -> str | None:
    """payload ذخیره‌شده اگر تازه باشد؛ وگرنه None. هیچ استثنایی به بیرون نمی‌دهد."""
    ttl = int(getattr(settings, "AI_CACHE_TTL", 0) or 0)
    if not token or ttl <= 0:
        return None
    try:
        row = AiCache.objects.get(hash=token)
    except AiCache.DoesNotExist:
        return None
    except Exception:  # noqa: BLE001 — مشکل دیتابیس نباید مسیر اصلی AI را ببندد
        logger.warning("AI cache read failed", exc_info=True)
        return None
    age = (timezone.now() - row.created_at).total_seconds()
    if age > ttl:
        try:
            row.delete()
        except Exception:  # noqa: BLE001
            pass
        return None
    try:
        AiCache.objects.filter(pk=row.pk).update(hits=F("hits") + 1)
    except Exception:  # noqa: BLE001
        pass
    return row.payload


def store(token: str, payload: bytes, label: str = "") -> bool:
    """ذخیره/تازه‌سازی یک پاسخ موفق. True یعنی واقعاً ذخیره شد. خطاها فقط لاگ می‌شوند."""
    ttl = int(getattr(settings, "AI_CACHE_TTL", 0) or 0)
    max_body = int(getattr(settings, "AI_CACHE_MAX_BODY", 0) or 0)
    if not token or ttl <= 0 or max_body <= 0 or len(payload) > max_body:
        return False
    try:
        text = payload.decode("utf-8")
    except UnicodeDecodeError:
        return False
    now = timezone.now()
    try:
        with transaction.atomic():
            AiCache.objects.update_or_create(
                hash=token,
                defaults={
                    "label": (label or "")[:80],
                    "payload": text,
                    "created_at": now,
                },
            )
            # پاک‌سازی منقضی‌ها (ایندکس created_at)
            AiCache.objects.filter(created_at__lt=now - timedelta(seconds=ttl)).delete()
            # سقف ردیف: قدیمی‌ترین‌ها اضافه را حذف می‌کنند
            max_rows = int(getattr(settings, "AI_CACHE_MAX_ROWS", 0) or 0)
            if max_rows > 0:
                total = AiCache.objects.count()
                excess = total - max_rows
                if excess > 0:
                    ids = list(
                        AiCache.objects.order_by("created_at")
                        .values_list("id", flat=True)[:excess]
                    )
                    AiCache.objects.filter(id__in=ids).delete()
        return True
    except Exception:  # noqa: BLE001 — کش هرگز نباید شکستِ پاسخ را باعث شود
        logger.warning("AI cache write failed", exc_info=True)
        return False
