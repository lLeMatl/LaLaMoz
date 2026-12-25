"""SessionAuthentication که CSRF را برای درخواست‌های ناامنِ ناشناس هم اجبار می‌کند.

DRF به‌صورت پیش‌فرض CSRF را فقط برای کاربرِ نشست‌دار چک می‌کند؛ این کلاس
حملات Login-CSRF روی endpointهای ورود/ثبت‌نام را هم می‌بندد.
"""
from rest_framework.authentication import CSRFCheck, SessionAuthentication
from rest_framework.exceptions import PermissionDenied

SAFE_METHODS = ("GET", "HEAD", "OPTIONS", "TRACE")


class CsrfSessionAuthentication(SessionAuthentication):
    def authenticate(self, request):
        user = getattr(request._request, "user", None)
        if user and user.is_authenticated:
            self.enforce_csrf(request)
            return (user, None)
        if request.method not in SAFE_METHODS:
            self.enforce_csrf(request)
        return None

    def enforce_csrf(self, request):
        check = CSRFCheck(lambda req: None)
        check.process_request(request)
        reason = check.process_view(request, None, (), {})
        if reason:
            raise PermissionDenied("توکن CSRF نامعتبر یا غایب است.")

    def authenticate_header(self, request):
        # باعث می‌شود پاسخِ کاربرِ ناشناس 401 باشد (نه 403) تا کلاینت نشست را تازه کند
        return "Session"
