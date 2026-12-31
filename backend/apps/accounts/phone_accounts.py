"""Creation and password-based authentication for phone-linked profiles."""
from __future__ import annotations

from hashlib import sha256
from uuid import uuid4

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import connection, transaction

from .models import User

# Internal server-side cap. It is deliberately not returned in API responses or UI copy.
_MAX_PROFILES_PER_PHONE = 10


class PhoneProfileLimitReached(Exception):
    """The phone already has the maximum number of linked profiles."""


class PhoneProfileSignupClosed(Exception):
    """No matching profile exists and account creation is disabled."""


class PhoneProfileInactive(Exception):
    """The requested phone/name identity exists but has been deactivated."""


class PhoneProfileBadCredentials(Exception):
    """The phone exists, but no linked profile matches the submitted password."""


class PhoneProfileWeakPassword(Exception):
    """An initial password failed the configured Django password validators."""

    def __init__(self, messages):
        self.messages = messages
        super().__init__("; ".join(messages))


def _validate_initial_password(password: str, user: User) -> None:
    try:
        validate_password(password, user)
    except ValidationError as exc:
        raise PhoneProfileWeakPassword(exc.messages) from exc


def _lock_phone(phone: str) -> None:
    """Serialize profile creation for the same phone across PostgreSQL workers."""
    if connection.vendor != "postgresql":
        return
    lock_key = int.from_bytes(sha256(phone.encode("utf-8")).digest()[:8], "big", signed=True)
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [lock_key])


def _next_onboarding_username(phone: str) -> str:
    base = "u" + phone.lstrip("+")
    if not User.objects.filter(username__iexact=base).exists():
        return base
    while True:
        candidate = f"{base}_{uuid4().hex[:10]}"
        if not User.objects.filter(username__iexact=candidate).exists():
            return candidate


def get_or_create_phone_profile(
    phone: str,
    display_name: str,
    password: str,
    *,
    allow_create: bool = True,
    authenticated_user: User | None = None,
) -> tuple[User, bool]:
    """Authenticate by phone/password, apply the submitted name, or create a profile.

    A phone number and display name are not proof of ownership.  The legacy
    passwordless-account migration therefore requires the active session of the
    very same profile; an anonymous request cannot claim it.
    """
    with transaction.atomic():
        _lock_phone(phone)
        profiles = list(User.objects.filter(phone_number=phone).order_by("pk"))
        active_profiles = [profile for profile in profiles if profile.is_active]

        if active_profiles:
            for profile in active_profiles:
                if profile.has_usable_password() and profile.check_password(password):
                    if profile.display_name != display_name:
                        profile.display_name = display_name
                        profile.save(update_fields=["display_name"])
                    return profile, False

            # One-time migration for old passwordless accounts.  The exact old
            # phone/name pair alone is attacker-controlled identity data, so it
            # is insufficient: the caller must already be authenticated as this
            # profile.  A changed name cannot claim an account.
            legacy_matches = [
                profile for profile in active_profiles
                if not profile.has_usable_password() and profile.display_name == display_name
            ]
            has_passworded_name_match = any(
                profile.has_usable_password() and profile.display_name == display_name
                for profile in active_profiles
            )
            if (
                len(legacy_matches) == 1
                and not has_passworded_name_match
                and authenticated_user is not None
                and authenticated_user.is_active
                and authenticated_user.pk == legacy_matches[0].pk
            ):
                legacy = legacy_matches[0]
                _validate_initial_password(password, legacy)
                legacy.set_password(password)
                legacy.save(update_fields=["password"])
                return legacy, False
            raise PhoneProfileBadCredentials

        if profiles:
            raise PhoneProfileInactive
        if not allow_create:
            raise PhoneProfileSignupClosed
        username = _next_onboarding_username(phone)
        candidate = User(username=username, display_name=display_name, phone_number=phone)
        _validate_initial_password(password, candidate)
        user = User.objects.create_user(
            username=username,
            display_name=display_name,
            phone_number=phone,
            password=password,
        )
        return user, True


def authenticate_phone_profile(phone: str, password: str) -> User:
    """Authenticate an existing phone-linked profile without changing its data.

    Unlike the onboarding login-or-create endpoint, this path never creates a
    profile and never writes a display name. It is safe for returning users who
    only need to restore a session after reinstalling the app.
    """
    profiles = User.objects.filter(phone_number=phone, is_active=True).order_by("pk")
    for profile in profiles:
        if profile.has_usable_password() and profile.check_password(password):
            return profile
    raise PhoneProfileBadCredentials


def create_registered_profile(validated: dict) -> User:
    """Create a standard registration, sharing the same per-phone ceiling."""
    phone = validated.get("phone_number") or ""
    if not phone:
        return User.objects.create_user(**validated)

    with transaction.atomic():
        _lock_phone(phone)
        if User.objects.filter(phone_number=phone).count() >= _MAX_PROFILES_PER_PHONE:
            raise PhoneProfileLimitReached
        return User.objects.create_user(**validated)
