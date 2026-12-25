#!/usr/bin/env bash
# به‌روزرسانی کنترل‌شده: بکاپ → ریلیز تازه → migrate → restart → health → rollback کد در شکست.
# هیچ‌گاه دیتابیس پاک نمی‌شود. اجرا با root (توسط GitHub Actions یا دستی):
#   sudo bash /opt/aop/current/deploy/update.sh /opt/aop/incoming/release.tar.gz
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید"; exit 1; }
TARBALL="${1:?usage: update.sh <release.tar.gz>}"
[[ -f "$TARBALL" ]] || { echo "آرشیو پیدا نشد: $TARBALL"; exit 1; }

BASE=/opt/aop
APP_USER=aop
TS=$(date +%Y%m%d%H%M%S)
REL="$BASE/releases/$TS"
PREV=$(readlink -f "$BASE/current" 2>/dev/null || true)

rollback_code() {
  if [[ -n "$PREV" && -d "$PREV" ]]; then
    echo "⛔ شکست — بازگشت کد به نسخهٔ قبل: $PREV"
    ln -sfn "$PREV" "$BASE/current"
    systemctl restart aop-gunicorn || true
    echo "اگر migration جدید اجرا شده و ناسازگار است، طبق docs/backend/backup-restore.md"
    echo "بکاپ predeploy-$TS را با restore.sh بازگردانی کنید (دستی و با تأیید)."
  fi
}

echo "── ریلیز $TS ──"
mkdir -p "$REL"
tar -xzf "$TARBALL" -C "$REL"
chown -R "$APP_USER:$APP_USER" "$REL"

# اگر آرشیو یک لایهٔ اضافه ساخته باشد (مثلاً ریلیز دستی از پوشه)، آن را بالا بیاور.
if [[ ! -f "$REL/deploy/update.sh" ]]; then
  INNER=$(find "$REL" -maxdepth 3 -type f -path '*/deploy/update.sh' 2>/dev/null | head -1)
  if [[ -n "$INNER" ]]; then
    ROOTDIR=$(dirname "$(dirname "$INNER")")
    shopt -s dotglob
    mv "$ROOTDIR"/* "$REL"/ 2>/dev/null || true
    shopt -u dotglob
  fi
fi
[[ -f "$REL/deploy/update.sh" ]] || { echo "خطا: ساختار ریلیز معتبر نیست (deploy/update.sh نیست)"; exit 1; }

echo "── بکاپ پیش از دیپلوی ──"
bash "$REL/deploy/backup.sh" --tag "predeploy-$TS"

ln -sfn "$BASE/shared/.env" "$REL/backend/.env"

echo "── وابستگی‌ها ──"
if ! sudo -u "$APP_USER" "$BASE/venv/bin/pip" install -r "$REL/backend/requirements.txt"; then
  rollback_code; exit 1
fi

echo "── migration ──"
if ! sudo -u "$APP_USER" bash -c "set -a; source '$BASE/shared/.env'; set +a; \
    cd '$REL/backend' && '$BASE/venv/bin/python' manage.py migrate --noinput"; then
  rollback_code; exit 1
fi

echo "── collectstatic ──"
if ! sudo -u "$APP_USER" bash -c "set -a; source '$BASE/shared/.env'; set +a; \
    cd '$REL/backend' && '$BASE/venv/bin/python' manage.py collectstatic --noinput"; then
  rollback_code; exit 1
fi

ln -sfn "$REL" "$BASE/current"
systemctl restart aop-gunicorn

echo "── بررسی سلامت (۶۰ ثانیه) ──"
ok=0
for i in $(seq 1 30); do
  sleep 2
  if curl -fsS http://127.0.0.1/api/v1/health/ >/dev/null 2>&1; then ok=1; break; fi
done
if [[ $ok -ne 1 ]]; then
  rollback_code
  exit 1
fi

# نگهداری ۵ ریلیز آخر
ls -1dt "$BASE"/releases/* 2>/dev/null | tail -n +6 | while read -r old; do
  [[ "$old" != "$PREV" && "$old" != "$REL" ]] && rm -rf "$old"
done

echo "✅ دیپلوی موفق: $REL"
