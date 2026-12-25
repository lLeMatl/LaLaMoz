#!/usr/bin/env bash
# بکاپ PostgreSQL (فرمت فشردهٔ سفارشی pg_dump) + نگهداری نسخه‌ها + پایش دیسک.
# اجرا با root (سیستم‌تایمر روزانه یا دستی):  sudo bash deploy/backup.sh [--tag NAME]
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید"; exit 1; }
TAG="auto"
[[ "${1:-}" == "--tag" ]] && TAG="${2:-auto}"

DIR=/var/lib/aop/backups
mkdir -p "$DIR"
STAMP=$(date +%Y%m%d-%H%M%S)
OUT="$DIR/aop-$TAG-$STAMP.dump"

sudo -u postgres pg_dump -Fc aop > "$OUT"
chmod 600 "$OUT"

# نگهداری: ۱۴ بکاپ روزانه + ۱۰ بکاپ پیش‌ازدیپلوی
ls -1t "$DIR"/aop-auto-*.dump 2>/dev/null | tail -n +15 | xargs -r rm -f
ls -1t "$DIR"/aop-predeploy-*.dump 2>/dev/null | tail -n +11 | xargs -r rm -f

USE=$(df --output=pcent /var/lib/aop | tail -1 | tr -dc '0-9')
if [[ "${USE:-0}" -gt 90 ]]; then
  echo "⚠️ هشدار: دیسک ${USE}% پر است — بکاپ‌های قدیمی یا لاگ‌ها را بررسی کنید"
  exit 1
fi
echo "✅ بکاپ: $OUT ($(du -h "$OUT" | cut -f1))"
