"""مدل‌های آرمان: نشست مکالمه، پیام، عملیات در انتظار تأیید و رخداد ممیزی.

قواعد مأموریت:
- تأیید عملیات به همان عملیات مشخص متصل است (token یک‌بارمصرف، منقضی‌شونده).
- هیچ دادهٔ حساس/کلید در این جدول‌ها ذخیره نمی‌شود؛ `detail` ممیزی فقط خلاصهٔ غیرمحرمانه است.
"""
import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone


class ArmanSession(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="arman_sessions"
    )
    title = models.CharField(max_length=120, blank=True, default="")
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=["user", "-updated_at"], name="arman_session_user_idx")]

    def __str__(self) -> str:
        return f"arman#{self.pk}@{self.user_id}"


class ArmanMessage(models.Model):
    ROLE_CHOICES = [("user", "کاربر"), ("assistant", "آرمان")]
    KIND_CHOICES = [("text", "متن"), ("audio", "صوت")]

    session = models.ForeignKey(
        ArmanSession, on_delete=models.CASCADE, related_name="messages"
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="arman_messages"
    )
    role = models.CharField(max_length=10, choices=ROLE_CHOICES)
    kind = models.CharField(max_length=10, choices=KIND_CHOICES, default="text")
    content = models.TextField()
    transcript = models.TextField(blank=True, default="")  # متن استخراج‌شده از صوت
    is_error = models.BooleanField(default=False)  # پاسخ خطا؛ در context فرستاده نمی‌شود
    meta = models.JSONField(default=dict, blank=True)
    idem_key = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "idem_key"],
                condition=~models.Q(idem_key=""),
                name="arman_message_idem_uniq",
            ),
        ]
        indexes = [models.Index(fields=["session", "created_at"], name="arman_msg_session_idx")]

    def __str__(self) -> str:
        return f"{self.role}:{self.content[:40]}"


class ArmanPendingOp(models.Model):
    """عملیاتی که سطح دسترسی‌اش بالاتر از سقف خودکار است؛ فقط با تأیید صریح کاربر اجرا می‌شود."""

    STATUS_CHOICES = [
        ("pending", "در انتظار"),
        ("used", "اجراشده"),
        ("expired", "منقضی"),
        ("cancelled", "لغوشده"),
    ]

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="arman_pending_ops"
    )
    session = models.ForeignKey(
        ArmanSession, on_delete=models.CASCADE, null=True, blank=True, related_name="pending_ops"
    )
    tool = models.CharField(max_length=64)
    args = models.JSONField(default=dict, blank=True)
    summary = models.TextField(blank=True, default="")
    token = models.UUIDField(default=uuid.uuid4, unique=True)
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default="pending")
    result = models.JSONField(null=True, blank=True)
    request_id = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["user", "status"], name="arman_pending_user_idx")]

    def __str__(self) -> str:
        return f"{self.tool}:{self.status}"

    @property
    def is_expired(self) -> bool:
        return self.expires_at <= timezone.now()


class ArmanAudit(models.Model):
    """رخداد ممیزی آرمان — بدون کلید، بدون محتوای کامل مکالمه، بدون اطلاعات مالی حساس."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="arman_audit_events",
    )
    session = models.ForeignKey(
        ArmanSession, on_delete=models.SET_NULL, null=True, blank=True, related_name="audit_events"
    )
    event = models.CharField(max_length=40)  # message|audio|shortcut|tool.execute|tool.pending|confirm|cancel|error
    tool = models.CharField(max_length=64, blank=True, default="")
    detail = models.JSONField(default=dict, blank=True)
    request_id = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["user", "-created_at"], name="arman_audit_user_idx")]

    def __str__(self) -> str:
        return f"{self.event}:{self.tool}"
