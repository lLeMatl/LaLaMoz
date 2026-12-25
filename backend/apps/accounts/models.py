from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """کاربر سفارشی: نام کاربری (فارسی هم مجاز)، ایمیل یکتا برای بازیابی رمز."""

    email = models.EmailField("ایمیل", unique=True, null=True, blank=True)
    display_name = models.CharField("نام نمایشی", max_length=80, blank=True)
    phone_number = models.CharField("شمارهٔ تماس", max_length=20, blank=True)

    class Meta:
        verbose_name = "کاربر"
        verbose_name_plural = "کاربران"

    def save(self, *args, **kwargs):
        # ایمیل خالی → NULL تا constraint یکتایی چند کاربر بدون ایمیل را نشکند
        if not self.email:
            self.email = None
        super().save(*args, **kwargs)

    def __str__(self):
        return self.username
