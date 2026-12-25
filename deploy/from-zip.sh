#!/usr/bin/env bash
# استقرار LaLaMoz از یک فایل ZIP دانلودشده (بدون git، بدون توکن) — مناسب کار با گوشی
#
# روی سرور، با root:
#   sudo bash deploy/from-zip.sh /root/LaLaMoz-main.zip
#   sudo bash deploy/from-zip.sh                 ← جدیدترین *.zip در /root یا /root/Downloads
#
# ZIP را از GitHub (Code → Download ZIP) یا با SFTP در Termius آپلود کنید.
# ایده‌مپوتنت: اجرای دوباره چیزی را پاک نمی‌کند.
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید: sudo bash deploy/from-zip.sh <file.zip>"; exit 1; }

ZIP="${1:-}"
if [[ -z "$ZIP" ]]; then
  ZIP=$(ls -t /root/*.zip /root/Downloads/*.zip /root/Download/*.zip 2>/dev/null | head -1 || true)
fi
if [[ -z "${ZIP:-}" || ! -f "$ZIP" ]]; then
  echo "خطا: فایل ZIP پیدا نشد."
  echo "usage: sudo bash deploy/from-zip.sh /root/LaLaMoz-main.zip"
  echo "       فایل‌های موجود: $(ls /root/*.zip 2>/dev/null | tr '\n' ' ' || echo '—')"
  exit 1
fi
echo "── آرشیو: $ZIP ($(du -h "$ZIP" | cut -f1)) ──"

if ! command -v unzip >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y && apt-get install -y unzip
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
unzip -q "$ZIP" -d "$TMP"

# ریشهٔ پروژه = پوشه‌ای که backend/manage.py و deploy/install.sh دارد (عمق دلخواه)
SRC=$(find "$TMP" -maxdepth 3 -type f -path '*/backend/manage.py' -printf '%h\n' | head -1 || true)
[[ -n "$SRC" ]] || { echo "خطا: ساختار پروژه در ZIP پیدا نشد (backend/manage.py نیست)."; exit 1; }
SRC=$(dirname "$SRC")
[[ -f "$SRC/deploy/install.sh" ]] || { echo "خطا: $SRC/deploy/install.sh نیست."; exit 1; }

# پروژه را داخل خود سرور نگه می‌داریم تا آپدیت‌های بعدی راحت باشد
DEST=/root/lalamoz-src
rm -rf "$DEST"
mkdir -p "$DEST"
cp -a "$SRC/." "$DEST/"
rm -rf "$DEST/.git" "$DEST/.venv"

echo "── پروژه در $DEST قرار گرفت؛ اجرای نصب ──"
cd "$DEST"
exec bash deploy/install.sh
