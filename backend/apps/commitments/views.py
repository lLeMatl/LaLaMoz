"""API تعهد روزانه — همهٔ مسیرها با نشست + CSRF و محدود به request.user.

قیدهای امنیتی که این‌جا اعمال می‌شوند:
* هیچ مبلغ/تاریخ/وضعیتی از کلاینت پذیرفته نمی‌شود؛ فقط شناسه و تصمیم.
* منابع همیشه با `user=request.user` فیلتر می‌شوند (بدون پذیرش user id از کلاینت).
* تصمیم دوباره روی یک صورتحساب → 409؛ پرداخت دوباره با همان idempotency → همان رکورد.
* پرداخت فقط «ایجاد قصد پرداخت» است؛ تأیید نهایی فقط از callback سرور.
"""
from __future__ import annotations

import datetime as dt

from django.conf import settings
from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from apps.appstate.models import AppState

from .models import Commitment as _CommitmentModel  # noqa: F401  (import order for apps)


class CommitmentWriteThrottle(UserRateThrottle):
    """محدودیت نرخ برای مسیرهای نوشتن تعهد (نرخ در settings.REST_FRAMEWORK تعریف می‌شود)."""

    scope = "state_write"

from . import services
from .models import (
    AuditLog,
    Commitment,
    CommitmentTask,
    DailyInvoice,
    Dispute,
    Payment,
)
from .serializers import (
    AcceptCommitmentSerializer,
    DecisionSerializer,
    DisputeSerializer,
    IncludeTaskSerializer,
    PaymentIntentSerializer,
    PaymentVerifySerializer,
)


def _intro_payload(rule) -> dict:
    return {
        "title": rule.intro_title or services.INTRO_TITLE,
        "body": rule.intro_body or services.INTRO_BODY,
        "per_task_amount": rule.per_task_amount,
        "daily_cap": rule.daily_cap,
        "currency": rule.currency,
        "rule_version": rule.version,
        "consent_sha256": services.consent_fingerprint(rule),
        "options": [
            {"id": "accept", "label": "جریمه رو قبول می‌کنم"},
            {"id": "decline", "label": "رد می‌کنم و بدون تعهد ادامه می‌دم"},
        ],
    }


def _invoice_payload(invoice: DailyInvoice) -> dict:
    items = [
        {"quest_client_id": item.quest_client_id, "title": item.title_snapshot,
         "amount": item.amount, "reason": item.reason}
        for item in invoice.items.all()
    ]
    return {
        "id": invoice.pk,
        "date": invoice.date.isoformat(),
        "missed_count": invoice.missed_count,
        "amount": invoice.amount,
        "cap_amount": invoice.cap_amount,
        "per_task_amount": invoice.per_task_amount,
        "decision": invoice.decision,
        "decided_at": invoice.decided_at.isoformat() if invoice.decided_at else None,
        "rule_version": invoice.rule_version,
        "payable": services.payable_amount(invoice),
        "items": items,
    }


def _payment_payload(payment: Payment) -> dict:
    return {
        "id": payment.pk,
        "invoice_id": payment.invoice_id,
        "amount": payment.amount,
        "amount_rial": payment.amount_rial,
        "state": payment.state,
        "gateway": payment.gateway,
        "gateway_ref": payment.gateway_ref,
        "verified_at": payment.verified_at.isoformat() if payment.verified_at else None,
        "created_at": payment.created_at.isoformat(),
    }


def _current_state_data(user) -> dict:
    state = AppState.objects.filter(user=user).first()
    return (state.data if state else {}) or {}


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def intro(request):
    """متن مدال معرفی + قوانین فعال؛ هیچ تعهدی ایجاد نمی‌کند."""
    return Response(_intro_payload(services.active_rule()))


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def status_view(request):
    commitment = Commitment.objects.filter(user=request.user, status="active").first()
    invoices = DailyInvoice.objects.filter(user=request.user).order_by("-date")[:14]
    quests = {
        str(q.get("id")): q
        for q in (_current_state_data(request.user).get("quests") or [])
        if isinstance(q, dict) and q.get("id")
    }
    tasks = []
    if commitment:
        for t in commitment.tasks.filter(included=True):
            quest = quests.get(t.quest_client_id)
            live = "removed" if quest is None else str(quest.get("status") or "todo")
            tasks.append({
                "quest_client_id": t.quest_client_id,
                "title": t.title_snapshot,
                "due_date": t.due_date.isoformat() if t.due_date else None,
                "status": live,
                "per_task_amount": t.per_task_amount,
            })
    done = sum(1 for t in tasks if t["status"] == "done")
    payments = Payment.objects.filter(user=request.user).order_by("-id")[:20]
    return Response({
        "commitment": None if not commitment else {
            "id": commitment.pk,
            "status": commitment.status,
            "accepted_at": commitment.accepted_at.isoformat(),
            "rule_version": commitment.rule.version,
            "stopped_at": commitment.stopped_at.isoformat() if commitment.stopped_at else None,
            "tasks": tasks,
            "counts": {"committed": len(tasks), "done": done,
                       "remaining": len(tasks) - done},
        },
        "invoices": [_invoice_payload(invoice) for invoice in invoices],
        "payments": [_payment_payload(p) for p in payments],
        "rules": _intro_payload(services.active_rule()),
    })


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([CommitmentWriteThrottle])
def accept(request):
    """پذیرش صریح تعهد: فقط اثر انگشت متن رضایت + شناسهٔ درخواست. هیچ پولی حرکت نمی‌کند."""
    serializer = AcceptCommitmentSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    rule = services.active_rule()
    expected = services.consent_fingerprint(rule)
    if serializer.validated_data["consent_sha256"] != expected:
        return Response({"detail": "متن رضایت‌نامه تغییر کرده است؛ صفحه را تازه کنید.",
                         "code": "consent_mismatch"}, status=status.HTTP_409_CONFLICT)
    if Commitment.objects.filter(user=request.user, status="active").exists():
        return Response({"detail": "یک تعهد فعال داری.", "code": "already_active"},
                        status=status.HTTP_409_CONFLICT)
    try:
        with transaction.atomic():
            commitment = Commitment.objects.create(
                user=request.user, rule=rule, status="active",
                consent_text_sha256=expected,
                client_request_id=serializer.validated_data.get("client_request_id", ""),
            )
            services.audit(request.user, "commitment_accepted", "commitment", commitment.pk,
                           {"rule_version": rule.version}, request)
    except IntegrityError:
        return Response({"detail": "تعهد تکراری است.", "code": "already_active"},
                        status=status.HTTP_409_CONFLICT)
    return Response({"commitment_id": commitment.pk, "rule_version": rule.version,
                     "accepted_at": commitment.accepted_at.isoformat()}, status=status.HTTP_201_CREATED)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([CommitmentWriteThrottle])
def decline(request):
    """رد تعهد: هیچ رکورد مالی ساخته نمی‌شود؛ فقط یک لاگ حسابرسی برای شفافیت."""
    services.audit(request.user, "commitment_declined", "commitment", "", {}, request)
    return Response({"ok": True, "debt_created": False})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([CommitmentWriteThrottle])
def include_task(request):
    """مشمول کردن یک فعالیت — فقط برای تعهد فعال و فعالیت موجود در سند کاربر."""
    serializer = IncludeTaskSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    commitment = Commitment.objects.filter(user=request.user, status="active").first()
    if not commitment:
        return Response({"detail": "تعهد فعالی نداری.", "code": "no_commitment"},
                        status=status.HTTP_409_CONFLICT)
    quest_id = serializer.validated_data["quest_client_id"]
    quests = _current_state_data(request.user).get("quests") or []
    quest = next((q for q in quests if isinstance(q, dict) and str(q.get("id")) == quest_id), None)
    if quest is None:
        return Response({"detail": "این فعالیت در دادهٔ شما پیدا نشد.", "code": "quest_not_found"},
                        status=status.HTTP_404_NOT_FOUND)
    task, created = CommitmentTask.objects.get_or_create(
        commitment=commitment, quest_client_id=quest_id,
        defaults={
            "title_snapshot": str(quest.get("title") or "")[:500],
            "due_date": serializer.validated_data.get("due_date"),
            "per_task_amount": commitment.rule.per_task_amount,
        },
    )
    if not created and not task.included:
        task.included = True
        task.excluded_reason = ""
        task.save(update_fields=["included", "excluded_reason"])
    return Response({"quest_client_id": task.quest_client_id, "included": True,
                     "created": created}, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([CommitmentWriteThrottle])
def exclude_task(request):
    """حذف یک فعالیت از تعهدِ آینده. سوابق مالی قبی (صورتحساب/ردیف) دست‌نخورده می‌ماند."""
    serializer = IncludeTaskSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    commitment = Commitment.objects.filter(user=request.user, status="active").first()
    if not commitment:
        return Response({"detail": "تعهد فعالی نداری.", "code": "no_commitment"},
                        status=status.HTTP_409_CONFLICT)
    task = get_object_or_404(CommitmentTask, commitment=commitment,
                             quest_client_id=serializer.validated_data["quest_client_id"])
    if task.included:
        task.included = False
        task.excluded_reason = "user_removed"
        task.save(update_fields=["included", "excluded_reason"])
        services.audit(request.user, "task_excluded", "commitment_task", task.pk,
                       {"quest_client_id": task.quest_client_id}, request)
    return Response({"quest_client_id": task.quest_client_id, "included": False})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([CommitmentWriteThrottle])
def issue_invoice(request):
    """صدور/بازیابی صورتحساب امروز — idempotent؛ مبلغ فقط سمت سرور."""
    commitment = Commitment.objects.filter(user=request.user, status="active").first()
    if not commitment:
        return Response({"detail": "تعهد فعالی نداری.", "code": "no_commitment"},
                        status=status.HTTP_409_CONFLICT)
    quests = _current_state_data(request.user).get("quests") or []
    invoice = services.issue_daily_invoice(commitment, quests, request=request)
    return Response(_invoice_payload(invoice))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([CommitmentWriteThrottle])
def decide_invoice(request, invoice_id: int):
    serializer = DecisionSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    invoice = get_object_or_404(DailyInvoice, pk=invoice_id, user=request.user)
    try:
        invoice = services.decide_invoice(invoice, serializer.validated_data["decision"], request)
    except PermissionError:
        return Response({"detail": "تصمیم این صورتحساب قبلاً ثبت شده است.",
                         "code": "already_decided"}, status=status.HTTP_409_CONFLICT)
    return Response(_invoice_payload(invoice))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([CommitmentWriteThrottle])
def payment_intent(request):
    """ایجاد قصد پرداخت دستی. مبلغ از سرور؛ idempotency با کلید کلاینت."""
    serializer = PaymentIntentSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    invoice = get_object_or_404(DailyInvoice, pk=serializer.validated_data["invoice_id"],
                                user=request.user)
    amount = services.payable_amount(invoice)
    if amount <= 0:
        return Response({"detail": "برای این صورتحساب مبلغ قابل پرداختی نیست.",
                         "code": "nothing_payable"}, status=status.HTTP_409_CONFLICT)
    key = serializer.validated_data["idempotency_key"]
    payment, created = Payment.objects.get_or_create(
        idempotency_key=key,
        defaults={"invoice": invoice, "user": request.user, "amount": amount, "state": "created"},
    )
    if not created and payment.user_id != request.user.pk:
        return Response({"detail": "کلید پرداخت نامعتبر", "code": "bad_key"},
                        status=status.HTTP_409_CONFLICT)
    return Response({"payment_id": payment.pk, "amount": payment.amount,
                     "amount_rial": payment.amount_rial, "state": payment.state,
                     "reused": not created, "gateway": payment.gateway or "manual"})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([CommitmentWriteThrottle])
def payment_verify(request):
    """تأیید سمت سرورِ وضعیت پرداخت — بازگشت مرورگر به‌تنهایی هرگز پرداخت موفق نمی‌سازد.

    بدون درگاه واقعی فقط وقتی `COMMITMENT_SANDBOX_PAY` (کانفیگ سرور) روشن باشد
    تسویهٔ آزمایشی مجاز است؛ وگرنه پاسخ صادقانهٔ `gateway_not_configured`.
    تکرار درخواست روی پرداختِ قبلاً paid بی‌اثر و idempotent است.
    """
    serializer = PaymentVerifySerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    payment = get_object_or_404(Payment, pk=serializer.validated_data["payment_id"],
                                user=request.user)
    if payment.state == "paid":
        return Response(_payment_payload(payment))
    if payment.state in ("failed", "refunded"):
        return Response({"detail": "این پرداخت نهایی شده.", "code": "payment_final"},
                        status=status.HTTP_409_CONFLICT)
    if not getattr(settings, "COMMITMENT_SANDBOX_PAY", False):
        return Response({"detail": "درگاه پرداخت هنوز متصل نیست؛ پرداخت واقعی غیرفعال است.",
                         "code": "gateway_not_configured"},
                        status=status.HTTP_409_CONFLICT)
    with transaction.atomic():
        locked = Payment.objects.select_for_update().get(pk=payment.pk)
        if locked.state != "paid":
            locked.state = "paid"
            locked.gateway = locked.gateway or "sandbox"
            locked.gateway_ref = locked.gateway_ref or f"sandbox-{locked.pk}"
            locked.verified_at = timezone.now()
            locked.save(update_fields=["state", "gateway", "gateway_ref", "verified_at"])
            services.audit(locked.user, "payment_paid", "payment", locked.pk,
                           {"amount": locked.amount, "gateway": locked.gateway}, request)
        return Response(_payment_payload(locked))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([CommitmentWriteThrottle])
def dispute_create(request):
    serializer = DisputeSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    invoice = get_object_or_404(DailyInvoice, pk=serializer.validated_data["invoice_id"],
                                user=request.user)
    if invoice.decision != "accepted":
        return Response({"detail": "فقط روی صورتحساب پذیرفته‌شده می‌توان اعتراض ثبت کرد.",
                         "code": "not_accepted"}, status=status.HTTP_409_CONFLICT)
    # اعتراض نمی‌تواند از مبلغ قطعی بیشتر باشد؛ اگر کاربر مبلغی نگوید، کل قابل‌پرداخت است
    requested = serializer.validated_data.get("amount")
    payable = services.payable_amount(invoice)
    amount = payable if requested is None else min(int(requested), payable)
    dispute = Dispute.objects.create(user=request.user, invoice=invoice, amount=amount,
                                     reason=serializer.validated_data.get("reason", ""))
    services.audit(request.user, "dispute_opened", "dispute", dispute.pk,
                   {"invoice": invoice.pk, "amount": amount}, request)
    return Response({"dispute_id": dispute.pk, "amount": dispute.amount, "state": dispute.state,
                     "payable": services.payable_amount(invoice)}, status=status.HTTP_201_CREATED)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def dispute_list(request):
    rows = Dispute.objects.filter(user=request.user).order_by("-id")[:50]
    return Response({"results": [
        {"id": d.pk, "invoice_id": d.invoice_id, "amount": d.amount,
         "reason": d.reason, "state": d.state,
         "created_at": d.created_at.isoformat(),
         "resolved_at": d.resolved_at.isoformat() if d.resolved_at else None,
         "resolution_note": d.resolution_note}
        for d in rows
    ]})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@throttle_classes([CommitmentWriteThrottle])
def stop(request):
    commitment = get_object_or_404(Commitment, user=request.user, status="active")
    services.stop_commitment(commitment, request)
    return Response({"status": "stopped", "stopped_at": commitment.stopped_at.isoformat()})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def audit_log(request):
    rows = AuditLog.objects.filter(user=request.user).order_by("-id")[:100]
    return Response({"results": [
        {"action": row.action, "entity": row.entity, "entity_id": row.entity_id,
         "detail": row.detail, "at": row.created_at.isoformat()} for row in rows
    ]})
