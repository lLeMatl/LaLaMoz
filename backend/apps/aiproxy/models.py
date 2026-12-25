"""شمارنده‌های سهمیهٔ پروکسی AI — بین همهٔ workerها مشترک (دیتابیس، بدون وابستگی جدید).

دو نوع ردیف با کلید یکتا:
  - «دقیقه» (`min:<ip>` / `gmin`): پنجرهٔ لغزان ۶۰ثانیه‌ای با لیست زمان‌ها در `hits`.
  - «روز» (`day:<ip>` / `gday`): پنجرهٔ ثابت روزانهٔ UTC با `count` و `window_start`.

کلیدها هرگز مقدار کامل نیستند؛ فقط IP یا برچسب سراسری.
"""
from django.db import models


class AiUsage(models.Model):
    key = models.CharField(max_length=160, unique=True)
    # پنجرهٔ روزانه (برای شمارنده‌های day)
    count = models.PositiveIntegerField(default=0)
    window_start = models.DateTimeField(null=True, blank=True)
    # پنجرهٔ لغزان دقیقه — زمان‌ها به‌صورت epoch ثانیه (float)
    hits = models.JSONField(default=list)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=["updated_at"])]

    def __str__(self) -> str:  # فقط برچسب؛ IP در لاگ ادمین هم قابل مشاهده است
        return self.key


class AiCache(models.Model):
    """کشِ پاسخ‌های AI بین همهٔ workerها — بازی/محتوای تکراری بدون رفتن به بالادست.

    فعال‌سازی: کلاینت `cache_key` (رشتهٔ کوتاه) را در بدنهٔ chat/completions می‌فرستد؛
    توکن = hash(cache_key + مسیر + بدنه) پس هر تغییری در پیام‌ها یعنی «خوش‌نشینی» جدید.
    ذخیره فقط برای پاسخ‌های موفقِ غیرجریانی و کوچکتر از AI_CACHE_MAX_BODY؛
    عمر = AI_CACHE_TTL (پیش‌فرض ۴۸ ساعت) و سقف ردیف = AI_CACHE_MAX_ROWS.
    """

    hash = models.CharField(max_length=64, unique=True)
    label = models.CharField(max_length=80, blank=True, default="")  # برچسب کوتاه برای دیباگ/ادمین
    payload = models.TextField()
    hits = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["created_at"])]

    def __str__(self) -> str:
        return f"ai-cache {self.hash[:12]}… ({self.hits} hits)"


class AiKeyState(models.Model):
    """وضعیت سرد/گرم هر کلید استخر — **مشترک بین همهٔ workerها** (دیتابیس).

    چرا: قبلاً وضعیت pool در حافظهٔ هر پروسه بود؛ با ۳ worker، کلیدی که در worker ۱
    سهمیه‌اش تمام می‌شد تا ۱۰ دقیقه (cooldown) در worker ۲ و ۳ هنوز «گرم» حساب
    می‌شد و بدون هیچ سودی دوباره ۴۲۹ می‌گرفت. حالا یک منبع حقیقت مشترک است.

    هیچ کلیدی اینجا ذخیره نمی‌شود: `slot` = «۴ کاراکتر آخر + ۱۲ کاراکتر هشِ
    sha256» است؛ برای شناسایی چرخش کافی است و کلید را افشا نمی‌کند.
    """

    slot = models.CharField(max_length=40, unique=True)
    fails = models.PositiveIntegerField(default=0)
    cooldown_until = models.FloatField(default=0.0)   # epoch seconds
    last_status = models.PositiveSmallIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=["cooldown_until"])]

    def __str__(self) -> str:
        return f"key-state {self.slot} (fails={self.fails})"


class AiKeyLease(models.Model):
    """رزرو کوتاه‌مدت یک کلید برای محدودکردن درخواست‌های هم‌زمان بین workerها.

    قفل AiKeyState تضمین می‌کند شمارش/ایجاد رزروها در PostgreSQL اتمیک باشد.
    انقضا، رزروهای باقی‌مانده پس از crash یا kill شدن worker را پاک‌سازی می‌کند.
    """

    key_slot = models.CharField(max_length=40)
    token = models.CharField(max_length=32, unique=True)
    expires_at = models.FloatField()

    class Meta:
        indexes = [models.Index(fields=["key_slot", "expires_at"], name="aiproxy_lease_slot_exp_idx")]

    def __str__(self) -> str:
        return f"key-lease {self.key_slot} (expires={int(self.expires_at)})"


class AiPoolCursor(models.Model):
    """شمارندهٔ چرخش نوبتی (round-robin) — مشترک بین workerها تا بار واقعاً پخش شود."""

    slot = models.PositiveSmallIntegerField(primary_key=True, default=1)
    value = models.PositiveIntegerField(default=0)

    def __str__(self) -> str:
        return f"pool-cursor {self.value}"
