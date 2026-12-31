#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# AOP — تکمیل راه‌اندازی پس از اتصال دامنه
#   sudo bash deploy/setup-domain.sh example.com [admin@example.com] [--no-www]
#   sudo bash deploy/setup-domain.sh --ip-only        ← اگر فعلاً فقط IP دارید
#
# چه کار می‌کند (idempotent؛ چندبار اجرا بی‌خطر است):
#   ۱) ALLOWED_HOSTS / CSRF_TRUSTED_ORIGINS / SSL را در /opt/aop/shared/.env ست می‌کند
#   ۲) server_name دامنه را در Nginx می‌گذارد (aop.conf)
#   ۳) گواهی Let's Encrypt را با certbot می‌گیرد و HTTPS/ریدایرکت را فعال می‌کند
#   ۴) سرویس را ری‌استارت و سلامت را بررسی می‌کند
#
# پیش‌نیاز: رکورد DNS دامنه (A/AAAA) به IP همین سرور اشاره کند و پورت‌های 80/443 باز باشند.
# نصب اولیه (install.sh) از ابتدا روی IP با HTTP کار می‌کند.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
# The script edits the production environment; inherited xtrace is unsafe.
set +x

[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید: sudo bash deploy/setup-domain.sh example.com"; exit 1; }

DOMAIN=""; EMAIL=""; USE_WWW=1; IP_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --no-www)  USE_WWW=0 ;;
    --ip-only) IP_ONLY=1 ;;
    --*)       echo "گزینهٔ ناشناخته: $arg"; exit 1 ;;
    *) if [[ -z "$DOMAIN" ]]; then DOMAIN="$arg"; else EMAIL="$arg"; fi ;;
  esac
done
if [[ $IP_ONLY -eq 0 && -z "$DOMAIN" ]]; then
  echo "usage: setup-domain.sh <domain> [email] [--no-www]   |   setup-domain.sh --ip-only"
  exit 1
fi

BASE=/opt/aop
ENV_FILE="$BASE/shared/.env"
NGINX_SITE=/etc/nginx/sites-available/aop.conf
[[ -f "$ENV_FILE" ]] || { echo "خطا: $ENV_FILE پیدا نشد؛ اول deploy/install.sh را اجرا کنید."; exit 1; }

# ── نوشتن مقادیر در .env (بدون نیاز به ابزار جانبی) ───────────────────────────
write_env() {   # write_env KEY=VALUE [KEY=VALUE ...]
  local pair key val tmp
  tmp="$(mktemp)"
  cp "$ENV_FILE" "$tmp"
  for pair in "$@"; do
    key="${pair%%=*}"; val="${pair#*=}"
    if grep -q "^${key}=" "$tmp"; then
      # جای‌گزینی امن مقدار (بدون تفسیر کاراکترهای خاص sed)
      awk -v k="$key" -v v="$val" 'BEGIN{FS=OFS="="} $1==k{$0=k"="v} {print}' "$tmp" > "$tmp.new"
      mv "$tmp.new" "$tmp"
    else
      printf '%s=%s\n' "$key" "$val" >> "$tmp"
    fi
  done
  cat "$tmp" > "$ENV_FILE"   # حفظ مالکیت/مجوز فایل
  rm -f "$tmp"
}

# ── حالت بدون دامنه: IP + HTTP ───────────────────────────────────────────────
if [[ $IP_ONLY -eq 1 ]]; then
  echo "── ۰) حالت بدون دامنه (IP + HTTP) ──"
  SERVER_IP=$(hostname -I | awk '{print $1}')
  write_env "DJANGO_ALLOWED_HOSTS=$SERVER_IP,localhost,127.0.0.1" \
            "DJANGO_CSRF_TRUSTED_ORIGINS=http://$SERVER_IP" \
            "DJANGO_SSL=0" \
            "DJANGO_SECURE_SSL_REDIRECT=0"
  [[ -f "$NGINX_SITE" ]] && sed -i "s/^\( *\)server_name .*/\1server_name $SERVER_IP;/" "$NGINX_SITE" && nginx -t && systemctl reload nginx
  systemctl restart aop-gunicorn
  echo
  echo "✅ آماده روی HTTP:  http://$SERVER_IP/"
  echo "   برای HTTPS: رکورد A دامنه را به $SERVER_IP وصل کنید (یا همین حالا با --ip-only جلو بروید)، سپس:"
  echo "   sudo bash deploy/setup-domain.sh <domain> <email>"
  exit 0
fi

DOMAINS=("$DOMAIN")
[[ $USE_WWW -eq 1 ]] && DOMAINS+=("www.$DOMAIN")
SERVER_NAMES="${DOMAINS[*]}"

echo "── ۱) بررسی DNS ──"
SERVER_IP=$(curl -fsS --max-time 8 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
for d in "${DOMAINS[@]}"; do
  RESOLVED=$(getent hosts "$d" | awk '{print $1}' | head -1 || true)
  echo "   $d → ${RESOLVED:-?}   |   این سرور → $SERVER_IP"
  if [[ -n "$RESOLVED" && "$RESOLVED" != "$SERVER_IP" ]]; then
    echo "⚠️  DNS این نام هنوز به سرور اشاره نمی‌کند؛ certbot برای آن شکست می‌خورد."
    echo "    رکورد A را اصلاح کنید و دوباره اجرا کنید (تنظیمات .env ذخیره می‌شود)."
  fi
done

echo "── ۲) نوشتن تنظیمات محیط ──"
HOSTS_CSV=$(printf '%s,' "${DOMAINS[@]}"); HOSTS_CSV=${HOSTS_CSV%,}
TRUSTED_CSV=""
for d in "${DOMAINS[@]}"; do TRUSTED_CSV="${TRUSTED_CSV}https://$d,"; done
TRUSTED_CSV=${TRUSTED_CSV%,}
write_env "DJANGO_ALLOWED_HOSTS=$HOSTS_CSV" \
          "DJANGO_CSRF_TRUSTED_ORIGINS=$TRUSTED_CSV" \
          "DJANGO_SSL=1" \
          "DJANGO_SECURE_SSL_REDIRECT=1"
echo "   .env به‌روز شد: ${DOMAINS[*]}"

echo "── ۳) server_name در Nginx ──"
if [[ -f "$NGINX_SITE" ]]; then
  sed -i "s/^\( *\)server_name .*/\1server_name $SERVER_NAMES;/" "$NGINX_SITE"
  nginx -t
  systemctl reload nginx
fi

echo "── ۴) گواهی SSL ──"
export DEBIAN_FRONTEND=noninteractive
apt-get install -y certbot python3-certbot-nginx >/dev/null
CERT_ARGS=(--nginx --redirect --agree-tos --non-interactive)
for d in "${DOMAINS[@]}"; do CERT_ARGS+=(-d "$d"); done
if [[ -n "$EMAIL" ]]; then CERT_ARGS+=(-m "$EMAIL"); else CERT_ARGS+=(--register-unsafely-without-email); fi
if ! certbot "${CERT_ARGS[@]}"; then
  echo "⚠️  گرفتن گواهی ناموفق بود (اغلب DNS). پس از اصلاح DNS دوباره اجرا کنید:"
  echo "    sudo bash deploy/setup-domain.sh $DOMAIN $EMAIL"
fi

echo "── ۵) ری‌استارت و بررسی سلامت ──"
systemctl restart aop-gunicorn
sleep 2
for _ in $(seq 1 15); do
  if curl -fsS -o /dev/null "https://$DOMAIN/api/v1/health/" 2>/dev/null; then echo; break; fi
  if curl -fsS "http://127.0.0.1/api/v1/health/" >/dev/null 2>&1; then
    echo "   (سلامت محلی OK؛ HTTPS ممکن است چند لحظه بعد بالا بیاید)"; break
  fi
  sleep 2
done

echo
echo "✅ دامنه آماده است."
echo "   سایت:  https://$DOMAIN/"
echo "   ادمین: https://$DOMAIN/admin/"
echo "   سپس: AI_UPSTREAM_KEY را در $ENV_FILE بگذارید، AI_PROXY_ENABLED=1 کنید و"
echo "         sudo systemctl restart aop-gunicorn"
