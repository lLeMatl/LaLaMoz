from django import template

from apps.core import admin_stats

register = template.Library()


@register.simple_tag
def admin_dashboard():
    """آمار تجمیعی پنل؛ بدون هیچ دادهٔ شخصی (apps.core.admin_stats)."""
    return admin_stats.build_dashboard()


@register.filter
def fa(value):
    """عدد با ارقام فارسی و جداکنندهٔ هزارگان."""
    return admin_stats.fa_number(value)
