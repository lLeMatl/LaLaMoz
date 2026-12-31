#!/usr/bin/env bash
# نصب یک‌بارهٔ AOP روی Ubuntu 24.04 LTS (VPS: 2 vCPU / 4GB / 60GB SSD)
# اجرا با root:
#   sudo bash deploy/install.sh                 ← از روی همین چکاوت ریپو
#   sudo bash deploy/install.sh release.tar.gz  ← از آرشیو ریلیز (ساختهٔ GitHub Actions)
#   sudo bash deploy/install.sh https://github.com/OWNER/REPO.git
#   GIT_BRANCH=arena/xxx sudo bash deploy/install.sh <git-url>   ← شاخهٔ دلخواه (پیش‌فرض: main)
#   برای مخزن خصوصی: از SSH key یا credential helper استفاده کنید؛ توکن را در URL یا تاریخچهٔ shell نگذارید.
# ایده‌مپوتنت: اجرای دوباره داده‌ها را پاک نمی‌کند.
set -euo pipefail
# This installer generates and writes credentials; never inherit xtrace and
# keep newly created secret files private from the outset.
set +x
umask 077

[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید: sudo bash deploy/install.sh"; exit 1; }

APP_USER=aop
BASE=/opt/aop
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_MODE="local"; SRC_ARG=""
case "${1:-}" in
  "") SRC_MODE="local" ;;
  *.tar.gz|*.tgz) SRC_MODE="tarball"; SRC_ARG="$1" ;;
  https://*|git@*) SRC_MODE="git"; SRC_ARG="$1" ;;
  *.zip) echo "این فایل ZIP است؛ از اسکریپت مخصوص آن استفاده کنید:"; echo "  sudo bash deploy/from-zip.sh $1"; exit 1 ;;
  *) echo "usage: install.sh [release.tar.gz | git-url]"; exit 1 ;;
esac
if [[ "$SRC_MODE" == "git" && "$SRC_ARG" == *://*@* ]]; then
  echo "خطا: توکن/اطلاعات ورود را در URL مخزن نگذارید؛ از SSH key یا credential helper استفاده کنید." >&2
  exit 2
fi

echo "── ۱) بسته‌های سیستم ──"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y python3-venv python3-pip postgresql nginx curl ca-certificates rsync openssl netcat-openbsd
[[ "$SRC_MODE" == "git" ]] && apt-get install -y git

echo "── ۲) کاربر و مسیرها ──"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --home-dir "$BASE" --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$BASE/releases" "$BASE/shared" "$BASE/incoming" /var/lib/aop/backups /var/lib/aop/media /var/log/aop
chown -R "$APP_USER:$APP_USER" "$BASE" /var/lib/aop /var/log/aop
chmod 755 "$BASE" "$BASE/shared"

echo "── ۳) ریلیز اولیه ──"
TS=$(date +%Y%m%d%H%M%S)
REL="$BASE/releases/$TS"
mkdir -p "$REL"
case "$SRC_MODE" in
  tarball) tar -xzf "$SRC_ARG" -C "$REL" ;;
  git) sudo -u "$APP_USER" git clone --depth 1 --branch "${GIT_BRANCH:-main}" "$SRC_ARG" "$REL" ;;
  local)
    # فایل‌های آرشیو/ویدئوی محلی و آرتیفکت‌های QA منتشر نمی‌شوند
    rsync -a --exclude '.git' --exclude '.venv' --exclude 'backend/.env' \
      --exclude '*.zip' --exclude 'Unselected files' --exclude '*.log' \
      --exclude 'backend/staticfiles' --exclude 'backend/media' --exclude 'backend/db.sqlite3' \
      --exclude 'node_modules' --exclude '.pgdata' "$REPO_DIR/" "$REL/"
    ;;
esac
chown -R "$APP_USER:$APP_USER" "$REL"

echo "── ۴) محیط پایتون ──"
# venv باید مالکش کاربر aop باشد، وگرنه pip با Permission denied متوقف می‌شود
if [[ ! -x "$BASE/venv/bin/python" ]]; then
  rm -rf "$BASE/venv"
  sudo -u "$APP_USER" python3 -m venv "$BASE/venv" \
    || { python3 -m venv "$BASE/venv" && chown -R "$APP_USER:$APP_USER" "$BASE/venv"; }
fi
chown -R "$APP_USER:$APP_USER" "$BASE/venv"
export PIP_CACHE_DIR=/tmp/aop-pip-cache   # HOME کاربر aop قابل نوشتن نیست (shell=nologin)
sudo -u "$APP_USER" "$BASE/venv/bin/python" -m pip install --upgrade pip
sudo -u "$APP_USER" "$BASE/venv/bin/python" -m pip install -r "$REL/backend/requirements.txt"

echo "── ۵) دیتابیس PostgreSQL ──"
DB_PASS=$(openssl rand -hex 24)
if [[ -f "$BASE/shared/.env" ]]; then
  OLD_PASS=$(sed -n 's#^DATABASE_URL=postgres://aop:\([^@]*\)@.*#\1#p' "$BASE/shared/.env" | head -1)
  [[ -n "$OLD_PASS" ]] && DB_PASS="$OLD_PASS"
fi
# کلاستر باید بالا باشد (روی سرور دستی‌نصب ممکن است سرویس استارت نخورده باشد)
pg_isready -q || systemctl start postgresql || true
for _ in $(seq 1 15); do pg_isready -q && break; sleep 1; done
sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='aop'" | grep -q 1 \
  || printf "CREATE ROLE aop LOGIN PASSWORD '%s';\n" "$DB_PASS" | sudo -u postgres psql >/dev/null 2>&1
# Keep the password out of psql's argv, xtrace, stdout and stderr.
printf "ALTER ROLE aop WITH LOGIN PASSWORD '%s';\n" "$DB_PASS" | sudo -u postgres psql >/dev/null 2>&1
# PostgreSQL 15+ : اسکیمای public برای غیرمالک قابل نوشتن نیست → migrate با خطای permission متوقف می‌شود
sudo -u postgres psql -d aop -c "ALTER SCHEMA public OWNER TO aop;" >/dev/null
sudo -u postgres psql -d aop -c "GRANT ALL ON SCHEMA public TO aop;" >/dev/null
sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='aop'" | grep -q 1 \
  || sudo -u postgres psql -c "CREATE DATABASE aop OWNER aop;"

echo "── ۶) فایل محیط (.env) ──"
if [[ ! -f "$BASE/shared/.env" ]]; then
  SERVER_IP=$(hostname -I | awk '{print $1}')
  SECRET=$(openssl rand -hex 32)
  cat > "$BASE/shared/.env" <<EOF
DJANGO_ENV=production
DJANGO_SECRET_KEY=$SECRET
DJANGO_ALLOWED_HOSTS=$SERVER_IP,localhost,127.0.0.1
DJANGO_CSRF_TRUSTED_ORIGINS=
DATABASE_URL=postgres://aop:$DB_PASS@127.0.0.1:5432/aop
DJANGO_SSL=0
DJANGO_SECURE_SSL_REDIRECT=0
EMAIL_URL=consolemail://
DEFAULT_FROM_EMAIL=noreply@localhost
# ثبت‌نام عمومی: true=باز. برای اپ شخصی/تک‌کاربره 0 کنید (تب «ساخت حساب» پنهان می‌شود).
ALLOW_SIGNUP=true
# عمر نشست. پیش‌فرض کد ۱۴ روز است؛ این پروژه فرم ورود ندارد، پس «نشست ابدی» می‌خواهیم
# (۱۰ سال). برای برگشت به ۱۴ روز: SESSION_COOKIE_AGE=1209600
SESSION_COOKIE_AGE=315360000
AI_PROXY_ENABLED=0
AI_UPSTREAM_BASE=https://coarena.ai/api/v1
# استخر کلیدها (کاما-جدا). خالی = فقط AI_UPSTREAM_KEY. کلیدها فقط سمت سرور می‌مانند.
AI_UPSTREAM_KEYS=
AI_UPSTREAM_KEY=
AI_PREFERRED_MODEL=gpt-6-luna
# خالی = زنجیرهٔ رسمی Coarena از backend/apps/aiproxy/keys.py
AI_MODEL_FALLBACKS=
DJANGO_STATIC_ROOT=$BASE/shared/static
DJANGO_MEDIA_ROOT=/var/lib/aop/media
DJANGO_LOG_DIR=/var/log/aop
SERVE_FRONTEND=0
EOF
  chown "root:$APP_USER" "$BASE/shared/.env"
  chmod 640 "$BASE/shared/.env"
  echo "نکته: پس از اتصال دامنه و SSL، مقادیر DJANGO_ALLOWED_HOSTS / CSRF_TRUSTED_ORIGINS / DJANGO_SSL را طبق docs/backend/domain-ssl.md تنظیم کنید."
fi

chmod -R a+rX "$REL"   # Nginx (www-data) باید فایل‌های فرانت‌اند را بخواند
ln -sfn "$REL" "$BASE/current"
ln -sfn "$BASE/shared/.env" "$BASE/current/backend/.env"

echo "── ۷) migration و collectstatic ──"
# Load the environment as data, never as shell code.  The helper is part of the
# release so a malicious value cannot execute during migration.
[[ -f "$REL/deploy/ci/env_command.py" ]] || { echo "environment runner missing from release" >&2; exit 1; }
run_with_env() {
  sudo -u "$APP_USER" "$BASE/venv/bin/python" "$REL/deploy/ci/env_command.py" "$BASE/shared/.env" "$@"
}
(
  cd "$BASE/current/backend" &&
  run_with_env "$BASE/venv/bin/python" manage.py migrate --noinput &&
  run_with_env "$BASE/venv/bin/python" manage.py createcachetable django_cache --database default &&
  run_with_env "$BASE/venv/bin/python" manage.py collectstatic --noinput
)

if [[ -n "${DJANGO_SUPERUSER_USERNAME:-}" && -n "${DJANGO_SUPERUSER_PASSWORD:-}" ]]; then
  (
    cd "$BASE/current/backend" &&
    run_with_env "$BASE/venv/bin/python" manage.py createsuperuser --noinput || true
  )
fi

echo "── ۸) سرویس systemd ──"
install -m 644 "$REL/deploy/systemd/aop-gunicorn.service" /etc/systemd/system/
install -m 644 "$REL/deploy/systemd/aop-backup.service" /etc/systemd/system/
install -m 644 "$REL/deploy/systemd/aop-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now aop-gunicorn.service
systemctl enable --now aop-backup.timer

echo "── ۹) Nginx ──"
install -m 644 "$REL/deploy/nginx/aop.conf" /etc/nginx/sites-available/aop.conf
ln -sfn /etc/nginx/sites-available/aop.conf /etc/nginx/sites-enabled/aop.conf
rm -f /etc/nginx/sites-enabled/default
/usr/sbin/nginx -t
/usr/bin/systemctl reload nginx

echo "── ۱۰) تنظیم PostgreSQL برای 4GB RAM ──"
PGVER=$(ls /etc/postgresql 2>/dev/null | sort -n | tail -1 || true)
if [[ -n "$PGVER" ]]; then
  mkdir -p "/etc/postgresql/$PGVER/main/conf.d"
  install -m 644 "$REL/deploy/postgres/tuning.conf" "/etc/postgresql/$PGVER/main/conf.d/aop-tuning.conf"
  systemctl restart postgresql
fi

if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow 80/tcp || true
  ufw allow 443/tcp || true
fi

echo "── ۱۱) بررسی سلامت ──"
sleep 2
for i in $(seq 1 15); do
  if curl -fsS -o /dev/null http://127.0.0.1/api/v1/health/; then echo; break; fi
  sleep 2
done

echo
# ── خودآزمایی: اگر چیزی بالا نیامد، همین‌جا نشان بده (به‌جای کشف بعدی روی موبایل)
if ! curl -fsS -m 10 http://127.0.0.1/api/v1/health/ >/dev/null 2>&1; then
  echo "⚠️  نصب انجام شد اما health پاسخ نداد؛ تشخیص خودکار:"
  bash "$REL/deploy/doctor.sh" --no-fix || true
fi

echo "✅ نصب کامل شد."
echo "   سایت:        http://IP-سرور/"
echo "   سلامت:       http://IP-سرور/api/v1/health/"
echo "   ادمین:       http://IP-سرور/admin/  (با createsuperuser بسازید)"
echo "   مراحل بعدی:  docs/backend/install-ubuntu-24.04.md و docs/backend/domain-ssl.md"
