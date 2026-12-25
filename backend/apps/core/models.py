"""مدل‌های سراسری هستهٔ سرویس."""
from django.db import models


class SiteState(models.Model):
    """وضعیت تک‌ردیفی پایگاه‌داده (شناسهٔ دورهٔ آنبوردینگ).

    هر بار که پایگاه‌داده از صفر ساخته و migrate شود، مقدار تازه‌ای در
    `onboarding_epoch` ثبت می‌شود تا مرورگرهایی که از قبل ثبت‌نام/آنبوردینگ
    شده‌اند، *فقط یک بار* دادهٔ محلی کهنه را کنار بگذارند و از آنبوردینگ شروع کنند.
    """

    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    onboarding_epoch = models.CharField(max_length=64)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "وضعیت سراسری سرویس"
        verbose_name_plural = "وضعیت سراسری سرویس"
        constraints = [
            models.CheckConstraint(condition=models.Q(id=1), name="core_sitestate_singleton"),
        ]

    def __str__(self) -> str:
        return f"SiteState(epoch={self.onboarding_epoch})"
