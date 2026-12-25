from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path

urlpatterns = [
    path(getattr(settings, "ADMIN_URL", "admin/"), admin.site.urls),
    path("api/v1/", include("apps.core.urls")),
    path("api/v1/auth/", include("apps.accounts.urls")),
    path("api/v1/", include("apps.appstate.urls")),
    path("api/v1/ai/", include("apps.aiproxy.urls")),
]

if settings.SERVE_FRONTEND:
    # فقط توسعه/پیش‌نمایش: در production این کار با Nginx انجام می‌شود.
    from apps.core.views import serve_frontend
    urlpatterns += [re_path(r"^(?P<path>.*)$", serve_frontend, name="frontend")]
