"""موتور محاسبهٔ جریمه و چرخهٔ صورتحساب — همه‌چیز فقط سمت سرور.

اصول (قابل استناد در تست):
1. مبلغ فقط از snapshot قوانین می‌آید؛ هیچ مبلغی از کلاینت پذیرفته نمی‌شود.
2. فعالیت مشمول باید «پس از پذیرش تعهد» انتخاب و صریحاً تأیید شده باشد.
3. فعالیت انجام‌شده، لغوشده، یا با مهلت باقی‌مانده جریمه نمی‌شود.
4. صدور صورتحساب idempotent است: یک رکورد برای هر (تعهد، روز) — قید DB + get_or_create.
5. پذیرش با پرداخت موفق یکی نیست.
"""
from __future__ import annotations

import datetime as dt
import hashlib
from typing import Any, Iterable

from django.db import transaction
from django.utils import timezone

from .models import (
    DAILY_CAP,
    PENALTY_PER_TASK,
    AuditLog,
    Commitment,
    CommitmentRule,
    CommitmentTask,
    DailyInvoice,
    InvoiceItem,
)

INTRO_TITLE = "به قولی که به خودت دادی پایبند بمون!"
INTRO_BODY = (
    "گاهی فاصله بین چیزی که می‌خواهیم به آن برسیم و چیزی که واقعاً انجام می‌دهیم، "
    "فقط به میزان تعهدمان بستگی دارد.\n\n"
    "در لالاموز می‌توانی با پذیرش یک تعهد مالی اختیاری، خودت را برای انجام فعالیت‌هایی که "
    "انتخاب کرده‌ای جدی‌تر پایبند کنی.\n\n"
    "به ازای هر فعالیت انجام‌نشده، ۱۰٬۰۰۰ تومان جریمه محاسبه می‌شود. در پایان روز، مبلغ جریمه "
    "به تو نمایش داده می‌شود و خودت درباره پذیرش یا رد آن تصمیم می‌گیری.\n\n"
    "انتخاب با توئه."
)


def active_rule() -> CommitmentRule:
    rule = CommitmentRule.objects.filter(active=True).order_by("-id").first()
    if rule:
        return rule
    return CommitmentRule.objects.create(
        version="v1", per_task_amount=PENALTY_PER_TASK, daily_cap=DAILY_CAP,
        intro_title=INTRO_TITLE, intro_body=INTRO_BODY, active=True,
    )


def consent_fingerprint(rule: CommitmentRule) -> str:
    payload = f"{rule.version}|{rule.per_task_amount}|{rule.daily_cap}|{INTRO_TITLE}|{INTRO_BODY}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _ip_hash(request) -> str:
    meta = getattr(request, "META", {}) or {}
    raw = (meta.get("HTTP_X_FORWARDED_FOR") or meta.get("REMOTE_ADDR") or "").split(",")[0].strip()
    return hashlib.sha256(f"lalamoz-commit:{raw}".encode("utf-8")).hexdigest()[:32] if raw else ""


def audit(user, action: str, entity: str, entity_id: Any = "", detail: dict | None = None,
          request=None) -> None:
    AuditLog.objects.create(
        user=user, action=action, entity=entity, entity_id=str(entity_id or ""),
        detail=detail or {}, ip_hash=_ip_hash(request) if request is not None else "",
    )


def calculate_amount(missed_count: int, rule: CommitmentRule) -> int:
    """min(تعداد × مبلغ واحد، سقف روزانه) — بدون اعتماد به هیچ ورودی کلاینتی."""
    count = max(0, int(missed_count))
    return min(count * int(rule.per_task_amount), int(rule.daily_cap))


def eligible_tasks(commitment: Commitment, day: dt.date) -> list[CommitmentTask]:
    """فقط فعالیت‌های انتخاب‌شدهٔ معتبر تا آن روز."""
    return list(
        commitment.tasks.filter(included=True).filter(
            models_q_created_before_accept(commitment)
        ).order_by("id")
    )


def models_q_created_before_accept(commitment: Commitment):
    from django.db.models import Q  # noqa: PLC0415

    return Q(created_at__gte=commitment.accepted_at)


def due_tasks_for(commitment: Commitment, quests: Iterable[dict], day: dt.date) -> list[CommitmentTask]:
    """فعالیت‌هایی که مهلتشان گذشته و انجام نشده‌اند.

    `quests` همان آرایهٔ سند `aop.state.v1` است: {id, title, status, due?}.
    قواعد معافیت: status == done | canceled | cancelled | exempt، یا due در آینده، یا
    `deleted` بودن کاربر در سند. فقط سرور تصمیم می‌گیرد.
    """
    by_id = {str(q.get("id")): q for q in quests if isinstance(q, dict) and q.get("id")}
    out: list[CommitmentTask] = []
    for link in commitment.tasks.filter(included=True):
        quest = by_id.get(link.quest_client_id)
        if quest is None:
            link.included = False
            link.excluded_reason = "removed"
            link.save(update_fields=["included", "excluded_reason"])
            continue
        status = str(quest.get("status") or "todo").lower()
        if status in ("done", "canceled", "cancelled", "exempt", "archived"):
            continue
        due_raw = quest.get("due") or ""
        due_date = None
        if due_raw:
            try:
                due_date = dt.date.fromisoformat(str(due_raw)[:10])
            except ValueError:
                due_date = None
        if due_date is None:
            due_date = link.due_date
        if due_date is None:
            continue  # مهلت نامشخص → طبق قاعدهٔ «مبلغ و مهلت باید مشخص باشد» جریمه ندارد
        if due_date >= day:
            continue  # مهلت باقی‌مانده → جریمه ندارد
        out.append(link)
    return out


@transaction.atomic
def issue_daily_invoice(commitment: Commitment, quests: Iterable[dict],
                        day: dt.date | None = None, request=None) -> DailyInvoice:
    """صورتحساب روزانهٔ idempotent؛ `pending` می‌ماند تا کاربر تصمیم بگیرد."""
    day = day or timezone.localdate()
    rule = commitment.rule
    due = due_tasks_for(commitment, quests, day)
    amount = calculate_amount(len(due), rule)
    invoice, created = DailyInvoice.objects.select_for_update().get_or_create(
        commitment=commitment, date=day,
        defaults={
            "user": commitment.user, "missed_count": len(due),
            "per_task_amount": rule.per_task_amount, "cap_amount": rule.daily_cap,
            "amount": amount, "rule_version": rule.version,
        },
    )
    if created:
        InvoiceItem.objects.bulk_create([
            InvoiceItem(invoice=invoice, quest_client_id=link.quest_client_id,
                        title_snapshot=link.title_snapshot or "", amount=rule.per_task_amount,
                        reason="missed")
            for link in due
        ], ignore_conflicts=True)
        audit(commitment.user, "invoice_issued", "invoice", invoice.pk,
              {"date": day.isoformat(), "amount": amount, "missed": len(due)}, request)
    return invoice


@transaction.atomic
def decide_invoice(invoice: DailyInvoice, decision: str, request=None) -> DailyInvoice:
    """تصمیم کاربر: accepted | rejected — بار دوم ممنوع (409 در لایهٔ view)."""
    if decision not in ("accepted", "rejected"):
        raise ValueError("نامعتبر")
    locked = DailyInvoice.objects.select_for_update().get(pk=invoice.pk)
    if locked.decision != "pending":
        raise PermissionError("برای این صورتحساب قبلاً تصمیم گرفتی.")
    locked.decision = decision
    locked.decided_at = timezone.now()
    locked.save(update_fields=["decision", "decided_at"])
    audit(locked.user, f"invoice_{decision}", "invoice", locked.pk,
          {"amount": locked.amount if decision == "accepted" else 0}, request)
    return locked


def payable_amount(invoice: DailyInvoice) -> int:
    """مبلغ قطعی قابل پرداخت = پذیرفته‌شده منهای مبلغ مورد اعتراض باز."""
    if invoice.decision != "accepted":
        return 0
    disputed = sum(d.amount for d in invoice.disputes.filter(state="open"))
    return max(0, int(invoice.amount) - int(disputed))


def stop_commitment(commitment: Commitment, request=None) -> Commitment:
    from django.utils import timezone as tz  # noqa: PLC0415

    commitment.status = "stopped"
    commitment.stopped_at = tz.now()
    commitment.save(update_fields=["status", "stopped_at"])
    audit(commitment.user, "commitment_stopped", "commitment", commitment.pk, {}, request)
    return commitment
