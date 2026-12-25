"""URLconf مخصوص تست سرو فرانت‌اند."""
from django.urls import path, re_path

from .views import health, serve_frontend

urlpatterns = [
    path("api/v1/health/", health),
    re_path(r"^(?P<path>.*)$", serve_frontend),
]
