"""آمار پنل مدیریت — فقط تجمیعی و فقط خواندنی.

هیچ نام، شماره، ایمیل، متن گفت‌وگو یا عنوان مأموریتی از اینجا بیرون نمی‌رود؛
خروجی فقط شمارش و وضعیت سرویس است تا پنل دادهٔ شخصی کاربران را نشان ندهد.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone as dt_timezone

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db.models import Count, Q
from django.db.models.functions import TruncDate
from django.utils import timezone

CHART_DAYS = 30
JALALI_MONTHS = (
    "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
    "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
)
_FA_DIGITS = str.maketrans("0123456789,", "۰۱۲۳۴۵۶۷۸۹٬")


def fa_number(value) -> str:
    """۱۲۳۴۵ → «۱۲٬۳۴۵»؛ غیرعدد فقط ارقامش فارسی می‌شود."""
    text = f"{value:,}" if isinstance(value, int) else str(value)
    return text.translate(_FA_DIGITS)


def to_jalali(day: date) -> tuple[int, int, int]:
    """تبدیل میلادی به هجری شمسی (الگوریتم چرخهٔ ۳۳ساله؛ معتبر برای تاریخ‌های معاصر)."""
    cumulative = (0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334)
    leap_base = day.year + 1 if day.month > 2 else day.year
    days = (
        355666 + 365 * day.year + (leap_base + 3) // 4 - (leap_base + 99) // 100
        + (leap_base + 399) // 400 + day.day + cumulative[day.month - 1]
    )
    year = -1595 + 33 * (days // 12053)
    days %= 12053
    year += 4 * (days // 1461)
    days %= 1461
    if days > 365:
        year += (days - 1) // 365
        days = (days - 1) % 365
    if days < 186:
        return year, 1 + days // 31, 1 + days % 31
    return year, 7 + (days - 186) // 30, 1 + (days - 186) % 30


def jalali_label(day: date, *, with_year: bool = False) -> str:
    year, month, dom = to_jalali(day)
    label = f"{dom} {JALALI_MONTHS[month - 1]}"
    return (f"{label} {year}" if with_year else label).translate(_FA_DIGITS)


def _registered():
    """کاربران واقعی: حساب‌هایی که شماره دارند (حساب مدیریت شماره ندارد)."""
    return get_user_model()._default_manager.exclude(phone_number="")


def registered_account_count() -> int:
    """تعداد شماره‌های یکتای ثبت‌شده."""
    return _registered().values("phone_number").distinct().count()


def _signups(today: date) -> dict:
    # دو برابر بازهٔ ۷روزه همیشه داخل CHART_DAYS است، پس یک کوئری کافی است.
    start = today - timedelta(days=CHART_DAYS - 1)
    counts = dict(
        _registered()
        .annotate(day=TruncDate("date_joined"))
        .filter(day__gte=start)
        .values("day")
        .annotate(n=Count("phone_number", distinct=True))
        .values_list("day", "n")
    )
    series = [(start + timedelta(days=i)) for i in range(CHART_DAYS)]
    values = [counts.get(day, 0) for day in series]
    peak = max(values)
    week, previous = sum(values[-7:]), sum(values[-14:-7])
    return {
        "today": values[-1],
        "week": week,
        "week_delta": week - previous,
        "week_delta_abs": abs(week - previous),
        "month": sum(values),
        "peak": peak,
        "days": [
            {
                "label": jalali_label(day),
                "count": n,
                # عدد صحیح: اعشار در زبان fa با «٫» چاپ می‌شود و CSS را خراب می‌کند
                "height": max(4, round(n * 100 / peak)) if n else 0,
            }
            for day, n in zip(series, values)
        ],
    }


def _activity(now) -> dict:
    from apps.appstate.models import AppState, Goal, Quest
    from apps.arman.models import ArmanMessage
    from apps.commitments.models import Commitment, Dispute

    week_ago = now - timedelta(days=7)
    states = AppState.objects.exclude(user__phone_number="").aggregate(
        day=Count("pk", filter=Q(updated_at__gte=now - timedelta(days=1))),
        week=Count("pk", filter=Q(updated_at__gte=week_ago)),
    )
    quests = Quest.objects.aggregate(total=Count("pk"), done=Count("pk", filter=Q(status="done")))
    return {
        "active_day": states["day"],
        "active_week": states["week"],
        "quests": quests["total"],
        "quests_done": quests["done"],
        "goals": Goal.objects.count(),
        "arman_messages": ArmanMessage.objects.filter(role="user", created_at__gte=week_ago).count(),
        "arman_errors": ArmanMessage.objects.filter(
            role="assistant", is_error=True, created_at__gte=week_ago).count(),
        "commitments": Commitment.objects.filter(status="active").count(),
        "open_disputes": Dispute.objects.filter(state="open").count(),
    }


def _quota(label: str, key: str, limit: int) -> dict:
    """مصرف امروز یک شمارندهٔ سراسری. پنجرهٔ روز مثل ratelimit._day_check به UTC است."""
    from apps.aiproxy.models import AiUsage

    day_start = datetime.now(dt_timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    used = (
        AiUsage.objects.filter(key=key, window_start__gte=day_start)
        .values_list("count", flat=True).first() or 0
    )
    percent = min(100, round(used * 100 / limit)) if limit > 0 else 0
    return {"label": label, "used": used, "limit": limit, "percent": percent,
            "unlimited": limit <= 0, "high": limit > 0 and percent >= 80}


def _service() -> dict:
    from apps.aiproxy.views import _configured_providers

    from .views import SERVICE_VERSION, _ai_key_health

    # زنجیرهٔ ارائه‌دهندگان (منبع واحد با پروکسی و مغز آرمان). خالی‌بودن زنجیره
    # یعنی «هوش مصنوعی قطع است»؛ خالی‌بودن استخر به‌تنهایی یعنی «پشتیبان نداریم».
    providers = _configured_providers()
    keys = _ai_key_health()
    return {
        "version": SERVICE_VERSION,
        "ai_enabled": bool(settings.AI_PROXY_ENABLED),
        "primary_configured": bool(providers),
        "providers_total": len(providers),
        "providers": [p.name for p in providers],
        "keys_total": keys["total"],
        "keys_ready": keys["ready"],
        "model": providers[0].primary_model if providers else "",
        "signup_open": bool(settings.ALLOW_SIGNUP),
        "quotas": [
            _quota("درخواست‌های هوش مصنوعی", "gday", settings.AI_GLOBAL_DAILY_LIMIT),
            _quota("تبدیل گفتار به متن", "stt:gday", settings.AI_STT_GLOBAL_DAILY_LIMIT),
        ],
    }


def _alerts(service: dict, activity: dict) -> list[str]:
    """فقط چیزهایی که به اقدام مدیر نیاز دارند."""
    alerts = []
    if not service["ai_enabled"]:
        alerts.append("هوش مصنوعی در تنظیمات سرور خاموش است.")
    elif not service["primary_configured"] and not service["keys_total"]:
        alerts.append("هیچ کلید هوش مصنوعی روی سرور تنظیم نشده است.")
    elif service["keys_total"] and not service["keys_ready"]:
        alerts.append("همهٔ کلیدهای پشتیبان هوش مصنوعی پس از خطا موقتاً کنار گذاشته شده‌اند.")
    for quota in service["quotas"]:
        if quota["high"]:
            alerts.append(
                f"{fa_number(quota['percent'])} درصد از سهمیهٔ امروز «{quota['label']}» مصرف شده است.")
    if activity["open_disputes"]:
        alerts.append(f"{fa_number(activity['open_disputes'])} اعتراض باز روی صورتحساب‌ها در انتظار رسیدگی است.")
    return alerts


def build_dashboard() -> dict:
    now = timezone.now()
    local = timezone.localtime(now)
    activity, service = _activity(now), _service()
    return {
        "generated_at": f"{jalali_label(local.date(), with_year=True)}، ساعت {fa_number(local.strftime('%H:%M'))}",
        "accounts": registered_account_count(),
        "signups": _signups(local.date()),
        "activity": activity,
        "service": service,
        "alerts": _alerts(service, activity),
    }
