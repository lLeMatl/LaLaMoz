"""Password-only login for the single configured Django admin staff account."""
from __future__ import annotations

import hashlib

from django import forms
from django.contrib.admin.forms import AdminAuthenticationForm
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.exceptions import ValidationError


def _record_failure(key: str) -> None:
    if not cache.add(key, 1, timeout=15 * 60):
        try:
            cache.incr(key)
        except ValueError:
            cache.add(key, 1, timeout=15 * 60)


class AdminPasswordLoginForm(AdminAuthenticationForm):
    """Accept one password, resolving it only to a sole active staff account."""

    username = forms.CharField(required=False, widget=forms.HiddenInput())
    password = forms.CharField(
        label="گذرواژه", strip=False,
        widget=forms.PasswordInput(attrs={"autocomplete": "current-password", "autofocus": True}),
    )
    max_attempts = 5
    locked = False  # قالب ورود با این، پیام «قفل موقت» را از «گذرواژهٔ نادرست» جدا می‌کند

    def __init__(self, request=None, *args, **kwargs):
        self.request = request
        super().__init__(request, *args, **kwargs)

    @staticmethod
    def _attempt_key() -> str:
        digest = hashlib.sha256(b"admin-password-only").hexdigest()
        return f"admin-password-login:{digest}"

    def clean(self):
        key = self._attempt_key()
        if int(cache.get(key, 0) or 0) >= self.max_attempts:
            self.locked = True
            raise ValidationError("ورود موقتاً قفل شده است؛ ۱۵ دقیقه دیگر تلاش کن.")

        staff_users = get_user_model()._default_manager.filter(is_active=True, is_staff=True)
        if staff_users.count() != 1:
            _record_failure(key)
            raise ValidationError("ورود فقط با یک حساب کاربری مدیریتی فعال پیکربندی می‌شود.")

        self.data = self.data.copy()
        resolved_username = staff_users.get().get_username()
        self.data[self.add_prefix("username")] = resolved_username
        self.cleaned_data["username"] = resolved_username
        try:
            result = super().clean()
        except ValidationError:
            _record_failure(key)
            raise
        cache.delete(key)
        return result
