"""موتور اجرای ابزارهای آرمان — گلوگاه مجوز، تأیید، idempotency و ممیزی.

مسیرها:
- `execute_auto`: سطح ابزار ≤ سقف خودکار → اجرای مستقیم (با اعتبارسنجی دوباره).
- `request_op`: بالاتر از سقف → ساخت «عملیات در انتظار تأیید» با توکن یک‌بارمصرف و انقضا.
- `confirm_op`: اجرای همان عملیاتِ منحصربه‌فردِ آن توکن (تکرار = همان نتیجه، بدون اجرای دوباره).
- `cancel_op`: لغو صریح.

هیچ‌کدام به مدل زبانی اعتماد ندارند؛ ورودی فقط از رجیستری/اعتبارسنجی عبور می‌کند.
"""
from __future__ import annotations

import logging
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from . import permissions
from .models import ArmanAudit, ArmanPendingOp, ArmanSession
from .tools import ToolError, get_tool

logger = logging.getLogger(__name__)


def audit(user, event: str, *, session=None, tool: str = "", detail: dict | None = None, request_id: str = "") -> None:
    """ثبت رخداد ممیزی — بدون کلید و بدون محتوای کامل مکالمه."""
    safe = {}
    for key, value in (detail or {}).items():
        if isinstance(value, (str, int, float, bool)) or value is None:
            safe[key] = value if not isinstance(value, str) else value[:200]
        elif isinstance(value, (list, dict)):
            safe[key] = str(value)[:200]
    try:
        ArmanAudit.objects.create(
            user=user,
            session=session,
            event=event,
            tool=tool[:64],
            detail=safe,
            request_id=request_id[:64],
        )
    except Exception:  # ممیزی نباید مسیر اصلی را بشکند — فقط لاگ
        logger.exception("arman audit write failed")


def _validate(tool, args) -> dict:
    """اعتبارسنجی ورودی؛ خطای نوع/مقدار از مدل → ToolError (نه ۵۰۰)."""
    if not isinstance(args, dict):
        args = {}
    try:
        return tool.validate(args)
    except (ValueError, TypeError, KeyError, OverflowError) as exc:
        raise ToolError("ورودی عملیات نامعتبر است.", "bad_argument") from exc


def execute_tool(user, session, tool_name: str, args: dict, *, request_id: str = "", via_confirm: bool = False) -> dict:
    """اجرای واقعی ابزار (پس از گیت مجوز). خروجی: دیکت JSON-شونده."""
    tool = get_tool(tool_name)  # ناشناخته → ToolError
    if permissions.requires_confirm(tool.name) and not via_confirm:
        raise ToolError("برای انجام این کار، اول تأییدش کن.", "confirm_required", 409)
    clean = _validate(tool, args)
    try:
        result = tool.handler(user, clean)
    except ToolError:
        audit(user, "error", session=session, tool=tool.name, detail={"code": "tool_failed"}, request_id=request_id)
        raise
    if not isinstance(result, dict):
        result = {"ok": True}
    audit(
        user,
        "tool.execute",
        session=session,
        tool=tool.name,
        detail={"via_confirm": via_confirm, "ok": True},
        request_id=request_id,
    )
    return result


WHERE_SAVED = {
    "quests.create": "بخش مأموریت‌ها",
    "quests.update": "بخش مأموریت‌ها",
    "goals.create": "بخش اهداف",
    "goals.update": "بخش اهداف",
    "commitments.invoice_decide": "بخش تعهد روزانه",
}


def where_saved(tool_name: str) -> str:
    """جای ذخیرهٔ قلم ثبت‌شده — برای اینکه پاسخ بگوید «کجا گذاشته». """
    place = WHERE_SAVED.get(tool_name or "")
    return f" — در {place} ذخیره شد" if place else ""


def summarize(tool_name: str, args: dict) -> str:
    """خلاصهٔ انسانی عملیات برای نمایش/تأیید — از خود ورودیِ اعتبارسنجی‌شده."""
    args = args or {}
    if tool_name == "quests.create":
        return f"ایجاد مأموریت «{(args.get('title') or '')[:80]}»"
    if tool_name == "quests.update":
        return f"ویرایش مأموریت {args.get('client_id', '')}"
    if tool_name == "quests.delete":
        return f"حذف مأموریت {args.get('client_id', '')}"
    if tool_name == "goals.create":
        return f"ایجاد هدف «{(args.get('title') or '')[:80]}»"
    if tool_name == "goals.update":
        return f"ویرایش هدف {args.get('client_id', '')}"
    if tool_name == "goals.delete":
        return f"حذف هدف {args.get('client_id', '')}"
    if tool_name == "commitments.invoice_decide":
        return f"ثبت تصمیم «{args.get('decision', '')}» برای صورتحساب {args.get('invoice_id', '')}"
    if tool_name == "commitments.stop":
        return "توقف تعهد روزانه"
    return f"اجرای {tool_name}"


def request_op(user, session, tool_name: str, args: dict, *, request_id: str = "") -> ArmanPendingOp:
    tool = get_tool(tool_name)
    clean = _validate(tool, args)  # زودتر شکست بخورد، قبل از ساخت توکن
    ttl = int(getattr(settings, "ARMAN_PENDING_TTL_SECONDS", 300) or 300)
    op = ArmanPendingOp.objects.create(
        user=user,
        session=session,
        tool=tool.name,
        args=clean,
        summary=summarize(tool.name, clean),
        request_id=request_id[:64],
        expires_at=timezone.now() + timedelta(seconds=ttl),
    )
    audit(
        user,
        "tool.pending",
        session=session,
        tool=tool.name,
        detail={"token": str(op.token), "summary": op.summary},
        request_id=request_id,
    )
    return op


def dispatch(user, session, tool_name: str, args: dict, *, request_id: str = "") -> dict:
    """تصمیم خودکار vs نیاز به تأیید + در صورت نیاز، اجرای فوری."""
    tool = get_tool(tool_name)
    if permissions.requires_confirm(tool.name):
        op = request_op(user, session, tool.name, args, request_id=request_id)
        return {
            "status": "needs_confirm",
            "pending": {
                "token": str(op.token),
                "summary": op.summary,
                "expires_at": op.expires_at.isoformat(),
            },
        }
    result = execute_tool(user, session, tool.name, args, request_id=request_id)
    return {"status": "executed", "result": result}


def confirm_op(user, token) -> dict:
    """تأیید صریح کاربر → اجرای همان عملیات. تکراری‌سازی امن (یک‌بار اجرا).

    خطاها بعد از بسته شدن تراکنش raise می‌شوند تا `update`های داخل بلوک
    (مثل ثبتِ expired) با rollback از بین نروند.
    """
    outcome: dict | None = None
    error: ToolError | None = None
    with transaction.atomic():
        op = (
            ArmanPendingOp.objects.select_for_update()
            .filter(user=user, token=token)
            .first()
        )
        if op is None:
            error = ToolError("درخواست تأیید پیدا نشد.", "not_found", 404)
        elif op.status == "used":
            # idempotency: تأیید دوباره همان نتیجه را برمی‌گرداند، اجرای دوباره ندارد
            outcome = {"status": "already_done", "tool": op.tool, "result": op.result, "summary": op.summary}
        elif op.status == "cancelled":
            error = ToolError("این درخواست لغو شده.", "cancelled", 409)
        elif op.status == "expired" or op.is_expired:
            if op.status == "pending":
                op.status = "expired"
                op.decided_at = timezone.now()
                op.save(update_fields=["status", "decided_at"])
            error = ToolError("درخواست تأیید منقضی شده است؛ دوباره از آرمان بخواه.", "expired", 409)
        else:
            try:
                result = execute_tool(
                    user, op.session, op.tool, op.args,
                    request_id=op.request_id, via_confirm=True,
                )
            except ToolError as exc:
                error = exc  # op در انتظار می‌ماند؛ کاربر می‌تواند دوباره تلاش کند
            else:
                op.status = "used"
                op.result = result
                op.decided_at = timezone.now()
                op.save(update_fields=["status", "result", "decided_at"])
                audit(
                    user,
                    "confirm",
                    session=op.session,
                    tool=op.tool,
                    detail={"token": str(op.token), "ok": True},
                    request_id=op.request_id,
                )
                outcome = {"status": "executed", "tool": op.tool, "result": result, "summary": op.summary}
    if error is not None:
        raise error
    assert outcome is not None
    return outcome


def cancel_op(user, token) -> dict:
    with transaction.atomic():
        op = (
            ArmanPendingOp.objects.select_for_update()
            .filter(user=user, token=token)
            .first()
        )
        if op is None:
            raise ToolError("درخواست تأیید پیدا نشد.", "not_found", 404)
        if op.status == "used":
            raise ToolError("این کار قبلاً انجام شده.", "already_done", 409)
        if op.status in ("cancelled", "expired"):
            return {"status": op.status, "tool": op.tool}
        op.status = "cancelled"
        op.decided_at = timezone.now()
        op.save(update_fields=["status", "decided_at"])
        audit(
            user,
            "cancel",
            session=op.session,
            tool=op.tool,
            detail={"token": str(op.token)},
            request_id=op.request_id,
        )
        return {"status": "cancelled", "tool": op.tool}
