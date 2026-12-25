"""پیام‌های خطای فارسی و یکدست برای همهٔ APIها."""
from rest_framework.views import exception_handler

_FA = {
    "not_authenticated": "برای این کار باید وارد حساب شوی.",
    "authentication_failed": "احراز هویت ناموفق بود.",
    "permission_denied": "اجازهٔ این کار را نداری.",
    "not_found": "مورد درخواستی پیدا نشد.",
    "method_not_allowed": "این متد برای این مسیر مجاز نیست.",
    "throttled": "تعداد درخواست‌ها زیاد بود؛ کمی بعد دوباره تلاش کن.",
    "parse_error": "بدنهٔ درخواست قابل خواندن نیست.",
    "unsupported_media_type": "قالب درخواست پشتیبانی نمی‌شود.",
}


def fa_exception_handler(exc, context):
    response = exception_handler(exc, context)
    if response is None:
        return None
    data = response.data
    if isinstance(data, dict) and "detail" in data:
        code = getattr(data["detail"], "code", None)
        text = str(data["detail"])
        if "CSRF" in text:
            # پیام اختصاصی CSRF حفظ می‌شود تا کلاینت توکن را تازه کند
            data["code"] = "csrf_failed"
        elif code in _FA:
            data["detail"] = _FA[code]
            data.setdefault("code", code or "error")
        else:
            data.setdefault("code", code or "error")
    elif isinstance(data, dict):
        data.setdefault("code", "validation_error")
    elif isinstance(data, list):
        response.data = {"detail": "داده‌های ارسالی معتبر نیست.", "code": "validation_error", "errors": data}
    return response
