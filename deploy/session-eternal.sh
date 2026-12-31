#!/usr/bin/env bash
# ساخت «راه ورود بی‌پایان» روی سرور، بدون SSH دستی و بدون کوکی دست‌ساز.
#
# مسئله: سیاست محصول عمداً هیچ مودال ورود/ثبت‌نامی ندارد و ثبت‌نام = آنبوردینگ؛ پس اگر
# نشست ۱۴ روزه منقضی شود، تنها راه ورود بسته می‌ماند. این اسکریپت:
#   ۱) SESSION_COOKIE_AGE را در /opt/aop/shared/.env روی ۱۰ سال می‌گذارد (بدون ویرایش کد)،
#   ۲) نشست‌های زندهٔ دیتابیس را — حتی با expire_date چهارده‌روزه — تمدید می‌کند،
#   ۳) فقط با --adopt <username> یک نشست تازه می‌سازد و مقدار کوکی را در فایل
#      root-only با مجوز 0600 ذخیره می‌کند؛ مقدار کوکی هرگز در stdout، stderr یا لاگ چاپ نمی‌شود.
#      مسیر فایل به مدیر نمایش داده می‌شود.
# اجرا با root:  sudo bash /opt/aop/current/deploy/session-eternal.sh [--age SEC] [--adopt USER] [--quiet]
set -euo pipefail
# This script loads the production environment as data; inherited xtrace must
# not expose its values in update.log or a terminal transcript.
set +x
umask 077

AGE=315360000            # ۱۰ سال
QUIET=0
NO_RESTART=0
ADOPT=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --age) AGE="${2:?}"; shift 2 ;;
    --quiet) QUIET=1; shift ;;
    --no-restart) NO_RESTART=1; shift ;;
    --adopt) ADOPT="${2:?--adopt <username>}"; shift 2 ;;
    *) echo "usage: session-eternal.sh [--age SECONDS] [--adopt USER] [--no-restart] [--quiet]"; exit 2 ;;
  esac
done
[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید"; exit 1; }
[[ "$AGE" =~ ^[0-9]+$ ]] || { echo "خطا: --age باید عدد ثانیه باشد"; exit 1; }

BASE=${AOP_BASE:-/opt/aop}
ENVF="$BASE/shared/.env"
PY="$BASE/venv/bin/python"
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ENV_COMMAND="$SCRIPT_DIR/ci/env_command.py"
[[ -f "$ENVF" ]] || { echo "✖ $ENVF پیدا نشد (نصب ناقص است)"; exit 1; }
[[ -f "$ENV_COMMAND" ]] || { echo "environment runner missing from release" >&2; exit 1; }
if [[ -n "$ADOPT" && ! "$ADOPT" =~ ^[A-Za-z0-9_.@-]+$ ]]; then
  echo "خطا: نام کاربر --adopt نامعتبر است" >&2
  exit 2
fi

say() { [[ "$QUIET" == "1" ]] || echo "$@"; }

# ── ۱) مقدار نشست در .env ──
if grep -q '^SESSION_COOKIE_AGE=' "$ENVF"; then
  sed -i "s/^SESSION_COOKIE_AGE=.*/SESSION_COOKIE_AGE=$AGE/" "$ENVF"
else
  printf '\n# نشست بی‌پایان (ده سال) — سیاست: ثبت‌نام = آنبوردینگ، هیچ فرم ورودی در UI نیست.\nSESSION_COOKIE_AGE=%s\n' "$AGE" >> "$ENVF"
fi
say "✓ SESSION_COOKIE_AGE=$AGE در $ENVF تنظیم شد"
# اثبات از داخل خود فایل (این اسکریپت با root اجرا می‌شود؛ کاربر aopdeploy اجازهٔ خواندن
# .env را ندارد، پس گزارش باید از همین‌جا بیاید و در update.log بماند).
# عمداً echo (نه say): این خط باید حتی در حالت --quiet هم در update.log بماند.
if grep -q "^SESSION_COOKIE_AGE=${AGE}$" "$ENVF"; then
  echo "env-file: SESSION_COOKIE_AGE=configured"
else
  echo "env-file: SESSION_COOKIE_AGE=verification_failed" >&2
  exit 1
fi

# ── ۲) تمدید نشست‌های موجود + ساخت نشست برای کاربران فعال ──
cd "$BASE/current/backend"
export DJANGO_SETTINGS_MODULE=config.settings.prod
# --adopt <username>: فقط اگر بخواهید، یک نشست تازه برای همان کاربر ساخته و کوکی‌اش
# را در فایل root-only ذخیره می‌کند؛ مقدار آن چاپ نمی‌شود.
# The helper loads .env literally before exec'ing Django; no shell source/eval.
PYTHONPATH="$BASE/current/backend" "$PY" "$ENV_COMMAND" "$ENVF" "$PY" - "$AGE" "$ADOPT" <<'PYEOF'
import datetime as dt
import os
import sys
from pathlib import Path

import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.prod")
django.setup()

from django.conf import settings
from django.contrib.sessions.backends.db import SessionStore
from django.contrib.sessions.models import Session
from django.utils import timezone

age = int(sys.argv[1])
adopt = (sys.argv[2] or "").strip()

now = timezone.now()
exp = now + dt.timedelta(seconds=age)
name = settings.SESSION_COOKIE_NAME

print(f"configured: SESSION_COOKIE_AGE={settings.SESSION_COOKIE_AGE} cookie={name}")

# ۱) هر نشست زنده در دیتابیس → انقضای بلند (همان چیزی که با کوکی ۱۴روزه «گم» می‌شد)
live = Session.objects.filter(expire_date__gt=now)
n_live = live.count()
live.update(expire_date=exp)
print(f"renewed {n_live} live session row(s) -> {exp.date().isoformat()}")

# ۲) از لاگ Nginx هیچ کوکی یا شناسهٔ نشست خوانده و منتشر نمی‌شود. لاگ‌های دسترسی
#    ممکن است شامل توکن احراز هویت باشند و نباید به عنوان کانال بازگردانی نشست استفاده شوند.

# ۳) اختیاری: ساخت نشست برای کاربر مشخص و ذخیرهٔ کوکی در فایلی root-only.
if adopt:
    from apps.accounts.models import User

    user = User.objects.filter(username__iexact=adopt, is_active=True).first()
    if not user:
        print(f"ADOPT_ERROR no active user named {adopt!r}")
    else:
        store = SessionStore()
        store["_auth_user_id"] = str(user.pk)
        store["_auth_user_backend"] = "django.contrib.auth.backends.ModelBackend"
        store["_auth_user_hash"] = user.get_session_auth_hash()
        store.set_expiry(age)
        store.save()
        # The caller is root, but a cookie in a journal/log is still a durable
        # credential disclosure.  Write only to a root-owned file outside the
        # served tree and report its path, never its contents.
        output = Path("/root") / f"aop-adopt-{user.username}.cookie"
        flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
        fd = os.open(output, flags, 0o600)
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(f"{name}={store.session_key}\n")
        print(f"ADOPTED user={user.username}; cookie written to root-only file {output} (contents not logged)")
        print(f"ADOPT_EXPIRES {exp.date().isoformat()}")

print(f"expired rows left in the table (harmless): {Session.objects.filter(expire_date__lte=now).count()}")
PYEOF

# ── ۳) بارگذاری مجدد سرویس تا مقدار تازه اعمال شود (مگر با --no-restart) ──
if [[ "$NO_RESTART" == "1" ]]; then
  say "✓ مقدار در .env ست شد؛ سرویس را دیپلوی/ری‌استارت بعدی تازه می‌کند (--no-restart)"
  exit 0
fi
systemctl restart aop-gunicorn
for i in $(seq 1 20); do
  sleep 1
  if curl -fsS -H "X-Forwarded-Proto: https" "http://127.0.0.1:8001/api/v1/health/" >/dev/null 2>&1; then
    say "✓ سرویس با نشست بی‌پایان بالا آمد (health ok)"
    exit 0
  fi
done
echo "⚠️ سرویس بالا نیامد — لاگ: journalctl -u aop-gunicorn -n 30 --no-pager"
exit 1
