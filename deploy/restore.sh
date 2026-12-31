#!/usr/bin/env bash
# بازگردانی دیتابیس از بکاپ — دادهٔ فعلی جایگزین می‌شود (با تأیید صریح).
#   sudo bash deploy/restore.sh /var/lib/aop/backups/aop-auto-YYYYmmdd-HHMMSS.dump
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید"; exit 1; }
DUMP="${1:?usage: restore.sh <dump-file>}"
[[ -f "$DUMP" ]] || { echo "فایل بکاپ پیدا نشد: $DUMP"; exit 1; }

echo "این کار تمام دادهٔ فعلی دیتابیس aop را با نسخهٔ بکاپ جایگزین می‌کند."
read -r -p "برای ادامه دقیقاً بنویسید yes: " ans
[[ "$ans" == "yes" ]] || { echo "لغو شد."; exit 1; }

systemctl stop aop-gunicorn
sudo -u postgres pg_restore --clean --if-exists --no-owner -d aop "$DUMP"
systemctl start aop-gunicorn

sleep 2
curl -fsS -o /dev/null http://127.0.0.1/api/v1/health/ && echo "health check: ok"
echo "✅ بازگردانی انجام شد."
