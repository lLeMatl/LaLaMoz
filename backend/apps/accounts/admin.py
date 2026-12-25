from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import User


@admin.register(User)
class AopUserAdmin(UserAdmin):
    list_display = ("username", "email", "display_name", "is_active", "date_joined")
    search_fields = ("username", "email", "display_name")
    fieldsets = UserAdmin.fieldsets + (
        ("پروفایل", {"fields": ("display_name", "phone_number")}),
    )
