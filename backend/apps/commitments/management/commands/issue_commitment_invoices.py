"""صدور صورتحساب روزانه برای همهٔ تعهدهای فعال — دورِ شبانه (cron/systemd timer).

اجرا:  python manage.py issue_commitment_invoices [--date YYYY-MM-DD] [--dry-run]

قواعد:
* idempotent است: قید یکتایی (تعهد، روز) و get_or_create در سرویس، تکرار را می‌بندد.
* مبلغ فقط با قوانین snapshot همان تعهد محاسبه می‌شود.
* هیچ پرداختی اجرا نمی‌شود؛ فقط صورتحساب `pending` ساخته می‌شود.
"""
import datetime as dt

from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.appstate.models import AppState
from apps.commitments import services
from apps.commitments.models import Commitment, DailyInvoice


class Command(BaseCommand):
    help = "صدور صورتحساب روزانهٔ تعهدهای فعال (idempotent، بدون پرداخت)"

    def add_arguments(self, parser):
        parser.add_argument("--date", default="", help="YYYY-MM-DD (پیش‌فرض: امروز)")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **options):
        day = timezone.localdate()
        if options["date"]:
            day = dt.date.fromisoformat(options["date"])
        created = existing = 0
        total = 0
        for commitment in Commitment.objects.filter(status="active").select_related("user", "rule"):
            state = AppState.objects.filter(user=commitment.user).first()
            quests = (state.data or {}).get("quests") if state else []
            if options["dry_run"]:
                before = DailyInvoice.objects.filter(commitment=commitment, date=day).exists()
                due = services.due_tasks_for(commitment, quests or [], day)
                amount = services.calculate_amount(len(due), commitment.rule)
                self.stdout.write(f"[dry] user={commitment.user_id} date={day} missed={len(due)} amount={amount} exists={before}")
                continue
            before = DailyInvoice.objects.filter(commitment=commitment, date=day).count()
            invoice = services.issue_daily_invoice(commitment, quests or [], day=day)
            if before:
                existing += 1
            else:
                created += 1
                total += invoice.amount
        self.stdout.write(self.style.SUCCESS(
            f"روز {day}: {created} صورتحساب تازه، {existing} از قبل موجود، جمع مبلغ پیشنهادی {total} تومان"))
