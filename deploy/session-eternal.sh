#!/usr/bin/env bash
# ساخت «راه ورود بی‌پایان» روی سرور، بدون SSH دستی و بدون کوکی دست‌ساز.
#
# مسئله: سیاست محصول عمداً هیچ مودال ورود/ثبت‌نامی ندارد و ثبت‌نام = آنبوردینگ؛ پس اگر
# نشست ۱۴ روزه منقضی شود، تنها راه ورود بسته می‌ماند. این اسکریپت:
#   ۱) SESSION_COOKIE_AGE را در /opt/aop/shared/.env روی ۱۰ سال می‌گذارد (بدون ویرایش کد)،
#   ۲) نشست‌های زندهٔ دیتابیس را — حتی با expire_date چهارده‌روزه — تمدید می‌کند،
#   ۳) با کوکی نشستی که در لاگ Nginx دیده، همان نشست مرورگر خودمان را تمدید می‌کند
#      (رمز حدس زده نمی‌شود)،
#   ۴) فقط با --adopt <username> یک نشست تازه می‌سازد و مقدار کوکی را چاپ می‌کند تا اگر
#      لازم شد روی گوشی ست شود؛ در حالت عادی هیچ کوکی چاپ نمی‌شود.
# اجرا با root:  sudo bash /opt/aop/current/deploy/session-eternal.sh [--age SEC] [--adopt USER] [--quiet]
set -euo pipefail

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
ACCESS_LOG=${AOP_ACCESS_LOG:-/var/log/nginx/access.log}
[[ -f "$ENVF" ]] || { echo "✖ $ENVF پیدا نشد (نصب ناقص است)"; exit 1; }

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
echo "env-file: $(grep -n '^SESSION_COOKIE_AGE=' "$ENVF" | tail -1)"

# ── ۲) تمدید نشست‌های موجود + ساخت نشست برای کاربران فعال ──
cd "$BASE/current/backend"
set -a; source "$ENVF"; set +a
export DJANGO_SETTINGS_MODULE=config.settings.prod
# --adopt <username>: فقط اگر بخواهید، یک نشست تازه برای همان کاربر ساخته و کوکی‌اش
# را چاپ می‌کند تا روی گوشی در حالت «همیشه وارد» ست شود. این کار رمزی حدس نمی‌زند.
PYTHONPATH="$BASE/current/backend" "$PY" - "$AGE" "$ACCESS_LOG" "$ADOPT" <<'PYEOF'
import datetime as dt
import os
import re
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
access_log = Path(sys.argv[2])
adopt = (sys.argv[3] or "").strip()

now = timezone.now()
exp = now + dt.timedelta(seconds=age)
name = settings.SESSION_COOKIE_NAME

print(f"configured: SESSION_COOKIE_AGE={settings.SESSION_COOKIE_AGE} cookie={name}")

# ۱) هر نشست زنده در دیتابیس → انقضای بلند (همان چیزی که با کوکی ۱۴روزه «گم» می‌شد)
live = Session.objects.filter(expire_date__gt=now)
n_live = live.count()
live.update(expire_date=exp)
print(f"renewed {n_live} live session row(s) -> {exp.date().isoformat()}")

# ۲) آیا مرورگر خودمان اخیراً کوکی فرستاده؟ شناسه‌اش را از لاگ Nginx برمی‌داریم و
#    (اگر ردیفش زنده باشد) تمدید می‌کنیم؛ نیازی به رمز نیست.
latest = None
if access_log.exists():
    pat = re.compile(r"Cookie:.*?" + re.escape(name) + r"=([A-Za-z0-9_\-]{20,})")
    try:
        with access_log.open("r", errors="ignore") as fh:
            for line in fh:
                m = pat.search(line)
                if m:
                    latest = m.group(1)
    except PermissionError:
        print("(no permission for the nginx log; using the database only)")

if latest:
    store = SessionStore(session_key=latest)
    if store.exists():
        store.set_expiry(age)
        store.save()
        print(f"browser session {latest[:8]}… renewed (matched cookie seen in nginx log)")
    else:
        print(f"cookie {latest[:8]}… from the log is no longer valid (logged out or pruned)")

# ۳) اختیاری: ساخت نشست برای کاربر مشخص و چاپ کوکی برای ست‌کردن روی گوشی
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
        print(f"ADOPTED user={user.username}")
        print(f"ADOPT_COOKIE {name}={store.session_key}")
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
