"""سطوح دسترسی آرمان (مأموریت بخش ۶) و اتصال هر ابزار به سطحش.

READ < ANALYZE < SUGGEST < DRAFT < EXECUTE < CONFIRM

- سطح ابزار ≤ `ARMAN_AUTO_LEVEL` → اجرای خودکار (کم‌خطر).
- بالاتر → فقط با تأیید صریح کاربر (توکن یک‌بارمصرف و منقضی‌شونده).
"""
from django.conf import settings

LEVELS = ("READ", "ANALYZE", "SUGGEST", "DRAFT", "EXECUTE", "CONFIRM")
_ORDER = {name: i for i, name in enumerate(LEVELS)}

# سطح هر ابزار — از دادهٔ خود ابزار است، نه از مدل زبانی.
TOOL_LEVELS = {
    "system.status": "READ",
    "quests.list": "READ",
    "quests.create": "EXECUTE",
    "quests.update": "EXECUTE",
    "quests.delete": "CONFIRM",
    "goals.list": "READ",
    "goals.create": "EXECUTE",
    "goals.update": "EXECUTE",
    "goals.delete": "CONFIRM",
    "report.daily": "ANALYZE",
    "commitments.status": "READ",
    "time.now": "READ",
    "quests.search": "READ",
    "goals.search": "READ",
    "web.search": "READ",
    "commitments.invoices": "READ",
    "commitments.invoice_decide": "CONFIRM",
    "commitments.stop": "CONFIRM",
}


class PermissionError_(Exception):
    """سطح تنظیمات معتبر نیست."""


def rank(level: str) -> int:
    try:
        return _ORDER[level]
    except KeyError as exc:
        raise PermissionError_(f"سطح ناشناخته: {level}") from exc


def auto_max() -> str:
    level = str(getattr(settings, "ARMAN_AUTO_LEVEL", "EXECUTE") or "EXECUTE").upper()
    if level not in _ORDER:
        level = "EXECUTE"
    return level


def requires_confirm(tool: str) -> bool:
    """آیا اجرای این ابزار نیازمند تأیید صریح کاربر است؟"""
    level = TOOL_LEVELS.get(tool)
    if level is None:
        return True  # ابزار ناشناخته هرگز خودکار اجرا نمی‌شود
    return rank(level) > rank(auto_max())
