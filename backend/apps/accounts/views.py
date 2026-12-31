"""احراز هویت Session-based: ثبت‌نام، ورود، خروج، پروفایل، رمز."""
import logging

from django.conf import settings
from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.contrib.auth.tokens import default_token_generator
from django.core.mail import send_mail
from django.middleware.csrf import get_token
from django.template.loader import render_to_string
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from .models import User
from .phone_accounts import (
    PhoneProfileInactive,
    PhoneProfileBadCredentials,
    authenticate_phone_profile,
    PhoneProfileSignupClosed,
    PhoneProfileWeakPassword,
    get_or_create_phone_profile,
)
from .serializers import (
    LoginByPhoneSerializer,
    LoginSerializer,
    PasswordChangeSerializer,
    PasswordResetConfirmSerializer,
    PasswordResetRequestSerializer,
    RegisterSerializer,
    UserSerializer,
)

logger = logging.getLogger(__name__)


class _FixedScopeThrottle(SimpleRateThrottle):
    """محدودیت نرخ با scope ثابت (مستقل از ویژگی‌های view)."""

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


# فیلدهایی که «هویت حساب» را در بدنهٔ درخواست حمل می‌کنند (به ترتیب اولویت).
_SUBJECT_FIELDS = ("phone_number", "username", "email")


def _subject(request) -> str:
    """شناسهٔ حسابِ هدفِ درخواست (شماره/نام کاربری/ایمیل) — اگر در بدنه باشد."""
    data = getattr(request, "data", None)
    if not isinstance(data, dict):
        return ""
    for field in _SUBJECT_FIELDS:
        value = data.get(field)
        if isinstance(value, str) and value.strip():
            return value.strip().lower()[:64]
    return ""


class _SubjectThrottle(_FixedScopeThrottle):
    """سهمیهٔ ورود/ثبت‌نام به‌ازای «IP + حساب»، نه IP تنها.

    چرا: هر خروجیِ VPN، NAT اپراتور موبایل یا شبکهٔ مشترک یک IP بین صدها نفر
    است. با کلیدِ فقط-IP، ده تلاش ورودِ *کاربران دیگر* سهمیهٔ این کاربر را تمام
    می‌کرد و او با پیام 429 («درخواست بیش از حد») پشت صفحهٔ ورود گیر می‌افتاد —
    یعنی «سایت با فیلترشکن کار نمی‌کند». با کلید ترکیبی، حملهٔ حدسِ رمز روی یک
    حساب همچنان محدود می‌ماند، ولی حساب‌های مختلف سهمیهٔ جدا دارند. سقف
    کلیِ هر IP در کلاس‌های `*IpThrottle` (و با نرخی بسیار بازتر) حفظ شده است.
    """

    def get_cache_key(self, request, view):
        ip = self.get_ident(request)
        subject = _subject(request)
        ident = f"{ip}|{subject}" if subject else ip
        return self.cache_format % {"scope": self.scope, "ident": ident}


class LoginThrottle(_SubjectThrottle):
    scope = "login"


class LoginIpThrottle(_FixedScopeThrottle):
    """سقف کلیِ هر IP برای ورود — فقط دیوارِ سوءاستفاده، بسیار بازتر از سهمیهٔ حساب."""

    scope = "login_ip"


class RegisterThrottle(_SubjectThrottle):
    scope = "register"


class RegisterIpThrottle(_FixedScopeThrottle):
    scope = "register_ip"


class ResetThrottle(_SubjectThrottle):
    scope = "password_reset"


class ResetIpThrottle(_FixedScopeThrottle):
    scope = "password_reset_ip"


@api_view(["GET"])
@permission_classes([AllowAny])
@ensure_csrf_cookie
def csrf(request):
    """توکن CSRF را در کوکی می‌نشاند و در بدن هم برمی‌گرداند."""
    return Response({"csrf": get_token(request)})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([RegisterThrottle, RegisterIpThrottle])
def register(request):
    if not settings.ALLOW_SIGNUP:  # تنظیم سرور؛ دروازهٔ ورود هم تب ثبت‌نام را پنهان می‌کند
        return Response(
            {"detail": "ثبت‌نام روی این سرور بسته است. با مدیر تماس بگیرید."},
            status=status.HTTP_403_FORBIDDEN,
        )
    ser = RegisterSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    user = ser.save()
    login(request, user)  # چرخش کلید نشست
    return Response({"user": UserSerializer(user).data}, status=status.HTTP_201_CREATED)


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle, LoginIpThrottle])
def login_view(request):
    ser = LoginSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    user = authenticate(
        request,
        username=ser.validated_data["username"],
        password=ser.validated_data["password"],
    )
    if user is None:
        return Response(
            {"detail": "نام کاربری یا رمز عبور نادرست است.", "code": "bad_credentials"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    login(request, user)
    return Response({"user": UserSerializer(user).data})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle, LoginIpThrottle])
def login_by_phone(request):
    """ورود/ساخت حساب با نام + شماره + رمز (بدون کد یک‌بارمصرف).

    رمزِ معتبر حساب‌های همین شماره را تشخیص می‌دهد. در صورت تطبیق، نام واردشده
    روی همان حساب به‌روز می‌شود؛ در غیر این صورت حساب جدید ساخته می‌شود اگر
    شماره هنوز حسابی نداشته باشد.
    """
    ser = LoginByPhoneSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    phone = ser.validated_data["phone_number"]
    password = ser.validated_data["password"]
    preserve_name = ser.validated_data.get("preserve_display_name", False)

    try:
        if preserve_name:
            user = authenticate_phone_profile(phone, password)
            created = False
        else:
            user, created = get_or_create_phone_profile(
                phone,
                ser.validated_data["display_name"],
                password,
                allow_create=settings.ALLOW_SIGNUP,
                authenticated_user=request.user if request.user.is_authenticated else None,
            )
    except PhoneProfileBadCredentials:
        return Response(
            {
                "detail": (
                    "شماره یا رمز درست نیست."
                    if preserve_name else
                    "شماره یا رمز درست نیست. برای حساب قدیمی از نشست فعال یا بازیابی رمز استفاده کنید."
                ),
                "code": "bad_credentials",
            },
            status=status.HTTP_400_BAD_REQUEST,
        )
    except PhoneProfileWeakPassword as exc:
        return Response(
            {"detail": exc.messages[0], "code": "weak_password"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    except PhoneProfileSignupClosed:
        return Response(
            {"detail": "ساخت حساب روی این سرور بسته است. با مدیر تماس بگیرید.", "code": "signup_closed"},
            status=status.HTTP_403_FORBIDDEN,
        )
    except PhoneProfileInactive:
        return Response(
            {"detail": "این حساب در دسترس نیست.", "code": "account_unavailable"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    login(request, user)
    body = {"user": UserSerializer(user).data, "created": created}
    return Response(body, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def logout_view(request):
    logout(request)
    return Response({"detail": "خارج شدی."})


@api_view(["GET", "PATCH"])
@permission_classes([IsAuthenticated])
def me(request):
    if request.method == "PATCH":
        ser = UserSerializer(request.user, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
    return Response({"user": UserSerializer(request.user).data})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def password_change(request):
    ser = PasswordChangeSerializer(data=request.data, context={"request": request})
    ser.is_valid(raise_exception=True)
    user = request.user
    if not user.check_password(ser.validated_data["current_password"]):
        return Response(
            {"detail": "رمز فعلیت درست نیست.", "code": "bad_current_password"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    user.set_password(ser.validated_data["new_password"])
    user.save(update_fields=["password"])
    update_session_auth_hash(request, user)  # نشست فعلی حفظ می‌شود
    return Response({"detail": "رمز عوض شد."})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([ResetThrottle, ResetIpThrottle])
def password_reset(request):
    ser = PasswordResetRequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    email = ser.validated_data["email"].strip().lower()
    user = User.objects.filter(email__iexact=email, is_active=True).first()
    if user:
        uid = urlsafe_base64_encode(force_bytes(user.pk))
        token = default_token_generator.make_token(user)
        base = (request.build_absolute_uri("/index.html")).rsplit("/", 1)[0]
        link = f"{base}/index.html?reset={uid}.{token}"
        body = render_to_string("emails/password_reset_fa.txt", {
            "username": user.username, "link": link, "hours": 2,
        })
        try:
            send_mail("بازیابی رمز", body, settings.DEFAULT_FROM_EMAIL, [user.email])
        except Exception:  # noqa: BLE001
            logger.exception("password reset email failed")
    # پاسخ یکسان — بدون افشای وجود ایمیل
    return Response({"detail": "اگر این ایمیل ثبت شده باشد، لینک بازیابی ارسال می‌شود."})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([ResetThrottle, ResetIpThrottle])
def password_reset_confirm(request):
    ser = PasswordResetConfirmSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    user = ser.validated_data["user"]
    user.set_password(ser.validated_data["new_password"])
    user.save(update_fields=["password"])
    # توکن پس از تغییر رمز خودبه‌خود نامعتبر می‌شود (توکن‌ساز جنگو)
    return Response({"detail": "رمز عبور بازنشانی شد؛ حالا وارد شو."})
