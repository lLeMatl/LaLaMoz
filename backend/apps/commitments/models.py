"""سیستم «تعهد روزانه» — مدل‌ها.

قواعد سخت این ماژول (از مأموریت):
* اختیاری و بی‌اجبار: رد کردن جریمه هیچ محدودیتی در پلتفرم ایجاد نمی‌کند.
* هیچ بدهی قطعی پیش از پذیرش صریح کاربر ثبت نمی‌شود.
* همهٔ محاسبات سمت سرور و با snapshot قوانین؛ کلاینت فقط شناسه و تصمیم می‌فرستد.
* پرداخت فقط با اقدام مستقیم کاربر؛ برداشت خودکار ممنوع.
* سوابق مالی حذف نمی‌شوند (SoftDelete ممنوع؛ فقط تاریخچه).

مستقل از AppState/بازی: هیچ relation ای به AppState ندارد تا رد کردن جریمه
نتواند هیچ بخشی را قفل کند.
"""
from django.conf import settings
from django.db import models
from django.db.models import F, Q

#: مبلغ‌های پیش‌فرض (تومان) — سقف روزانه ۵۰٬۰۰۰
PENALTY_PER_TASK = 10_000
DAILY_CAP = 50_000


class CommitmentRule(models.Model):
    """نسخهٔ قوانین؛ هر تعهد به یک نسخه قفل می‌شود (snapshot)."""

    version = models.CharField(max_length=32, unique=True)
    per_task_amount = models.PositiveIntegerField(default=PENALTY_PER_TASK)
    daily_cap = models.PositiveIntegerField(default=DAILY_CAP)
    currency = models.CharField(max_length=8, default="IRT")
    intro_title = models.CharField(max_length=200, blank=True, default="")
    intro_body = models.TextField(blank=True, default="")
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "نسخهٔ قوانین تعهد"
        verbose_name_plural = "نسخه‌های قوانین تعهد"
        indexes = [models.Index(fields=["active"], name="commit_rule_active_idx")]

    def __str__(self):
        return f"rules {self.version}"


class Commitment(models.Model):
    """یک تعهد روزانه برای یک کاربر. `stopped_at` فقط آینده را متوقف می‌کند."""

    status_choices = [
        ("active", "فعال"),
        ("stopped", "متوقف‌شده"),
        ("ended", "پایان‌یافته"),
    ]
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
                             related_name="commitments")
    rule = models.ForeignKey(CommitmentRule, on_delete=models.PROTECT, related_name="commitments")
    status = models.CharField(max_length=16, choices=status_choices, default="active")
    accepted_at = models.DateTimeField(auto_now_add=True)
    stopped_at = models.DateTimeField(null=True, blank=True)
    # امضای صریح کاربر روی همان متن معرفی (بدون ذخیرهٔ چیزی از کلاینت جز نسخه)
    consent_text_sha256 = models.CharField(max_length=64, blank=True, default="")
    client_request_id = models.CharField(max_length=64, blank=True, default="")

    class Meta:
        verbose_name = "تعهد"
        verbose_name_plural = "تعهدها"
        constraints = [
            # یک کاربر در هر لحظه فقط یک تعهد فعال — از تعهدهای موازی و جریمهٔ دوباره جلوگیری می‌کند
            models.UniqueConstraint(fields=["user"], condition=Q(status="active"),
                                    name="commit_one_active_per_user"),
        ]
        indexes = [models.Index(fields=["user", "status"], name="commit_user_status_idx")]

    def __str__(self):
        return f"commitment#{self.pk} {self.user_id} {self.status}"


class CommitmentTask(models.Model):
    """فعالیتی که کاربر صریحاً مشمول تعهد کرده — با snapshot قوانین در همان لحظه."""

    commitment = models.ForeignKey(Commitment, on_delete=models.CASCADE, related_name="tasks")
    # شناسهٔ مأموریت در سند کاربر (aop.state.v1) — برای تطبیق امن سمت سرور
    quest_client_id = models.CharField(max_length=64)
    title_snapshot = models.CharField(max_length=500, blank=True, default="")
    due_date = models.DateField(null=True, blank=True)
    included = models.BooleanField(default=True)
    excluded_reason = models.CharField(max_length=32, blank=True, default="")
    per_task_amount = models.PositiveIntegerField(default=PENALTY_PER_TASK)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "فعالیت تعهد"
        verbose_name_plural = "فعالیت‌های تعهد"
        constraints = [
            models.UniqueConstraint(fields=["commitment", "quest_client_id"],
                                    name="commit_task_uniq"),
        ]
        indexes = [models.Index(fields=["commitment", "due_date"], name="commit_task_due_idx")]

    def __str__(self):
        return f"{self.quest_client_id}@{self.commitment_id}"


class DailyInvoice(models.Model):
    """صورتحساب روزانه؛ حداکثر یک عدد برای هر (کاربر، تعهد، روز) — با قید یکتایی."""

    decision_choices = [
        ("pending", "در انتظار تصمیم"),
        ("accepted", "پذیرفته‌شده"),
        ("rejected", "رد‌شده"),
    ]
    commitment = models.ForeignKey(Commitment, on_delete=models.CASCADE, related_name="invoices")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="invoices")
    date = models.DateField()
    missed_count = models.PositiveIntegerField(default=0)
    per_task_amount = models.PositiveIntegerField(default=PENALTY_PER_TASK)
    cap_amount = models.PositiveIntegerField(default=DAILY_CAP)
    amount = models.PositiveIntegerField(default=0)  # تومان، محاسبه‌شده سمت سرور
    rule_version = models.CharField(max_length=32, default="")
    decision = models.CharField(max_length=16, choices=decision_choices, default="pending")
    decided_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "صورتحساب روزانه"
        verbose_name_plural = "صورتحساب‌های روزانه"
        constraints = [
            models.UniqueConstraint(fields=["commitment", "date"], name="invoice_one_per_day"),
            models.CheckConstraint(
                condition=Q(amount__lte=F("cap_amount")), name="invoice_amount_within_cap"),
        ]
        indexes = [
            models.Index(fields=["user", "date"], name="invoice_user_date_idx"),
            models.Index(fields=["decision"], name="invoice_decision_idx"),
        ]

    def __str__(self):
        return f"invoice {self.date} {self.amount}IRT"


class InvoiceItem(models.Model):
    """ردیف‌های صورتحساب — شفافیت کامل برای کاربر و حسابرسی."""

    invoice = models.ForeignKey(DailyInvoice, on_delete=models.CASCADE, related_name="items")
    quest_client_id = models.CharField(max_length=64)
    title_snapshot = models.CharField(max_length=500, blank=True, default="")
    amount = models.PositiveIntegerField(default=0)
    reason = models.CharField(max_length=32, default="missed")  # missed | exempt

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["invoice", "quest_client_id"], name="invoice_item_uniq"),
        ]

    def __str__(self):
        return f"{self.quest_client_id} {self.amount}"


class Payment(models.Model):
    """پرداخت دستی؛ مبلغ قطعی = صورتحساب پذیرفته‌شده منهای مبلغ مورد اعتراض."""

    state_choices = [
        ("created", "ایجادشده"),
        ("pending", "در انتظار درگاه"),
        ("paid", "پرداخت‌شده"),
        ("failed", "ناموفق"),
        ("refunded", "برگشت‌خورده"),
    ]
    invoice = models.ForeignKey(DailyInvoice, on_delete=models.PROTECT, related_name="payments")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="payments")
    amount = models.PositiveIntegerField()  # تومان
    amount_rial = models.BigIntegerField()  # ریال — تبدیل صریح در مدل
    state = models.CharField(max_length=16, choices=state_choices, default="created")
    # idempotency: کلید یکتای کلاینت یا شناسهٔ تراکنش درگاه
    idempotency_key = models.CharField(max_length=80, unique=True)
    gateway = models.CharField(max_length=32, blank=True, default="")
    gateway_ref = models.CharField(max_length=128, blank=True, default="", db_index=True)
    verified_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "پرداخت"
        verbose_name_plural = "پرداخت‌ها"
        constraints = [
            models.CheckConstraint(condition=Q(amount__gte=0), name="payment_amount_nonneg"),
        ]
        indexes = [models.Index(fields=["user", "state"], name="payment_user_state_idx")]

    def save(self, *args, **kwargs):
        self.amount_rial = int(self.amount) * 10  # تومان → ریال (بدون گردکردن نامشخص)
        super().save(*args, **kwargs)

    def __str__(self):
        return f"payment#{self.pk} {self.amount}IRT {self.state}"


class Dispute(models.Model):
    """اعتراض کاربر روی یک صورتحساب؛ مبلغ مورد اعتراض از قابل‌پرداخت جدا می‌شود."""

    state_choices = [
        ("open", "باز"),
        ("accepted", "پذیرفته‌شده"),
        ("rejected", "رد‌شده"),
    ]
    invoice = models.ForeignKey(DailyInvoice, on_delete=models.CASCADE, related_name="disputes")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="disputes")
    amount = models.PositiveIntegerField(default=0)
    reason = models.TextField(blank=True, default="")
    state = models.CharField(max_length=16, choices=state_choices, default="open")
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    resolution_note = models.TextField(blank=True, default="")

    class Meta:
        indexes = [models.Index(fields=["user", "state"], name="dispute_user_state_idx")]

    def __str__(self):
        return f"dispute#{self.pk} {self.amount}"


class AuditLog(models.Model):
    """لاگ فقط-افزودنی برای هر رویداد مالی/تصمیم. حذف و ویرایش در API وجود ندارد."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="commit_audit")
    action = models.CharField(max_length=48)
    entity = models.CharField(max_length=32)
    entity_id = models.CharField(max_length=64, blank=True, default="")
    detail = models.JSONField(default=dict, blank=True)
    ip_hash = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "لاگ حسابرسی تعهد"
        verbose_name_plural = "لاگ‌های حسابرسی تعهد"
        indexes = [models.Index(fields=["user", "action"], name="audit_user_action_idx")]

    def __str__(self):
        return f"{self.action}:{self.entity}#{self.entity_id}"
