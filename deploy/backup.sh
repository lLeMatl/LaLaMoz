#!/usr/bin/env bash
# بکاپ PostgreSQL (فرمت فشردهٔ سفارشی pg_dump) + نگهداری نسخه‌ها + پایش دیسک.
# اجرا با root (سیستم‌تایمر روزانه یا دستی):  sudo bash deploy/backup.sh [--tag NAME]
set -euo pipefail
# Backup commands can include connection details in diagnostics; never trace or
# publish those diagnostics.
set +x
umask 077

[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید"; exit 1; }

# ── خودترمیمی اسکریپت‌های دیپلوی ──
# update.sh قدیمی روی سرور، آرگومان ناشناخته را «آرشیو پیدا نشد» می‌خواند و قبل از هر
# کاری خارج می‌شود؛ پس تنها راه رساندن نسخهٔ سالم، همین اسکریپت است که همان updater قدیمی
# از داخل آرشیو تازه اجرا می‌کند. اینجا اسکریپت‌های کنارِ خود را روی مسیر رسمی نصب می‌کنیم.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
CANON_DIR=${AOP_DEPLOY_DIR:-/opt/aop/current/deploy}
if [[ "$HERE" != "$CANON_DIR" && -d "$CANON_DIR" ]]; then
  for f in update.sh backup.sh doctor.sh from-zip.sh setup-deploy-key.sh session-eternal.sh write-env.sh; do
    [[ -f "$HERE/$f" ]] || continue
    if ! cmp -s "$HERE/$f" "$CANON_DIR/$f"; then
      install -m 755 -o root -g root "$HERE/$f" "$CANON_DIR/$f" 2>/dev/null \
        && echo "bootstrap: installed $(basename "$f") -> $CANON_DIR"
    fi
  done
fi
TAG="auto"
[[ "${1:-}" == "--tag" ]] && TAG="${2:-auto}"

DIR=/var/lib/aop/backups
mkdir -p "$DIR"
STAMP=$(date +%Y%m%d-%H%M%S)
OUT="$DIR/aop-$TAG-$STAMP.dump"

DB=${AOP_DB_NAME:-aop}
# این اسکریپت با root اجرا می‌شود (تایمر روزانه یا از update.sh). هر sudo تودرتو، از
# طرف کاربر دیپلوی، رمز می‌خواهد و بکاپ را می‌کشد؛ root مستقیم با کاربر postgres کار می‌کند.
if [[ $EUID -eq 0 ]] && id postgres >/dev/null 2>&1; then
  PG=(setpriv --reuid=postgres --regid=postgres --init-groups)
elif [[ $EUID -eq 0 ]]; then
  PG=(sudo -u postgres)     # root اما postgres وجود ندارد؟ بهتر است صریح شکست بخورد
else
  PG=()
fi
echo "backup: db=$DB client=$(pg_dump --version 2>/dev/null | awk '{print $3}') server=$("${PG[@]}" psql -tAc 'show server_version' 2>/dev/null | tr -d ' ')"
ERR=$(mktemp)
trap 'rm -f "$ERR"' EXIT
: > "$ERR"
# بکاپ همیشه با کاربر postgres تا به رمز/نقش اپ وابسته نباشد؛ در صورت شکست یک تلاش دوم
if ! "${PG[@]}" pg_dump -Fc -d "$DB" > "$OUT" 2>"$ERR" || [[ ! -s "$OUT" ]]; then
  echo "backup_attempt=failed (raw pg_dump diagnostics suppressed)"
  if ! "${PG[@]}" pg_dump -Fc --no-owner -d "$DB" > "$OUT" 2>>"$ERR" || [[ ! -s "$OUT" ]]; then
    rm -f "$OUT"
    echo "backup=failed (raw pg_dump diagnostics suppressed)"
    echo "   بررسی محلی: sudo -u postgres psql -l  و  systemctl status postgresql"
    exit 1
  fi
fi
chmod 600 "$OUT"

# نگهداری: ۱۴ بکاپ روزانه + ۱۰ بکاپ پیش‌ازدیپلوی
ls -1t "$DIR"/aop-auto-*.dump 2>/dev/null | tail -n +15 | xargs -r rm -f
ls -1t "$DIR"/aop-predeploy-*.dump 2>/dev/null | tail -n +11 | xargs -r rm -f
echo "backup: kept $(ls -1 "$DIR" 2>/dev/null | wc -l) dumps in $DIR"

# نگه‌داری «۱۰ بکاپ آخر» فقط روی پیش‌دیپلوی‌ها نباید نسخهٔ Auto را دست بزند؛ اگر دیسک
# در حال پر شدن است، هشدار بده ولی هرگز هیچ نسخهٔ سالمی را حذف نکن (بکاپ آخر باید بماند).
USE=$(df --output=pcent /var/lib/aop | tail -1 | tr -dc '0-9')
if [[ "${USE:-0}" -gt 90 ]]; then
  # هشدار نگهداری است، نه شکست: بکاپ گرفته شده و باید دیپلوی ادامه پیدا کند.
  echo "⚠️ هشدار: دیسک ${USE}% پر است — بکاپ‌های قدیمی یا لاگ‌ها را بررسی کنید"
  exit 0
fi
echo "✅ بکاپ: $OUT ($(du -h "$OUT" | cut -f1))"
