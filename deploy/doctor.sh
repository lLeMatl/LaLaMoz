#!/usr/bin/env bash
# دکترِ LaLaMoz — تشخیص خودکارِ «سایت روی VPS بالا نمی‌آید / باگ دارد»
#
#   sudo bash deploy/doctor.sh                  ← تشخیص + رفع موارد بی‌خطر
#   sudo bash deploy/doctor.sh --no-fix         ← فقط گزارش
#   sudo bash deploy/doctor.sh --domain example.com   ← بررسی دامنه/SSL هم
#
# خروجی: برای هر مورد OK / WARN / FAIL + دستور رفع. هیچ داده‌ای پاک نمی‌شود.
set -uo pipefail
# This diagnostic reads production configuration and may encounter credentials
# in command output.  Never inherit xtrace or create shared temporary captures.
set +x
umask 077
FIX=1
DOMAIN=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-fix) FIX=0 ;;
    --domain) DOMAIN="${2:-}"; shift ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "گزینهٔ ناشناخته: $1"; exit 1 ;;
  esac
  shift
done

FAILS=0; WARNS=0
ok()   { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
warn() { printf '  \033[33mWARN\033[0m %s\n' "$*"; WARNS=$((WARNS+1)); }
bad()  { printf '  \033[31mFAIL\033[0m %s\n' "$*"; FAILS=$((FAILS+1)); }
sec()  { printf '\n\033[1m%s\033[0m\n' "$*"; }

# کد HTTP را تمیز برمی‌گرداند (curl با شکست، 000 چاپ می‌کند و کد خروج غیرصفر می‌دهد)
http_code() {
  local out=""
  out=$(curl -s -o "${2:-/dev/null}" -w '%{http_code}' -m "${3:-8}" -H "Host: ${4:-${DOMAIN:-$IP}}" "$1" 2>/dev/null) || true
  out=$(printf '%s' "$out" | tr -dc '0-9' | tail -c 3)
  printf '%s' "${out:-000}"
}

CAPTURE_DIR=$(mktemp -d)
trap 'rm -rf "$CAPTURE_DIR"' EXIT

IP=$(hostname -I 2>/dev/null | awk '{print $1}')
echo "LaLaMoz doctor — $(date -u '+%Y-%m-%d %H:%M UTC')  |  IP=$IP  domain=${DOMAIN:-—}"

# ───────────────────────── ۱) سرویس‌ها ─────────────────────────
sec "۱) سرویس‌ها"
for svc in postgresql nginx aop-gunicorn; do
  if systemctl is-active --quiet "$svc"; then ok "$svc فعال است"
  else bad "$svc فعال نیست (raw status/journal output suppressed)"
  fi
done

# ───────────────────────── ۲) Nginx ─────────────────────────
sec "۲) Nginx"
if /usr/sbin/nginx -t >"$CAPTURE_DIR/nginx-test" 2>&1; then ok "پیکربندی nginx معتبر است"
else bad "پیکربندی nginx خطا دارد (raw configuration output suppressed)"
fi

LISTEN80=$(ss -lntp 2>/dev/null | grep -c ':80 ')
[[ "$LISTEN80" -gt 0 ]] && ok "پورت ۸۰ در حال شنیدن است" || bad "هیچ فرایندی روی پورت ۸۰ گوش نمی‌دهد"

# سایت aop در sites-enabled؟
if [[ -e /etc/nginx/sites-enabled/aop.conf ]]; then ok "سایت aop.conf فعال است"
else
  bad "aop.conf در sites-enabled نیست"
  if [[ $FIX -eq 1 && -f /etc/nginx/sites-available/aop.conf ]]; then
    ln -sfn /etc/nginx/sites-available/aop.conf /etc/nginx/sites-enabled/aop.conf
    /usr/sbin/nginx -t && /usr/bin/systemctl reload nginx && ok "لینک ساخته و nginx ری‌لود شد"
  fi
fi

# default_server تکراری؟
DUP=$(grep -rl "default_server" /etc/nginx/sites-enabled/ 2>/dev/null | wc -l)
if [[ "$DUP" -gt 1 ]]; then
  warn "بیش از یک سایت default_server دارد (احتمال تداخل):"
  grep -rl "default_server" /etc/nginx/sites-enabled/ | sed 's/^/       /'
  if [[ $FIX -eq 1 && -e /etc/nginx/sites-enabled/default ]]; then
    [[ -f /etc/nginx/sites-available/aop.conf ]] && systemctl is-active --quiet aop-gunicorn && {
      rm -f /etc/nginx/sites-enabled/default
      /usr/sbin/nginx -t && /usr/bin/systemctl reload nginx && ok "سایت default حذف شد (aop جای آن است)"
    }
  fi
fi

# ───────────────────────── ۳) هستهٔ فرانت‌اند ─────────────────────────
sec "۳) فایل‌های فرانت‌اند"
ROOT=/
[[ -e /opt/aop/current ]] || bad "لینک /opt/aop/current وجود ندارد — نصب کامل نشده (install.sh را دوباره بزنید)"
[[ -e /opt/aop/current ]] && ROOT=/opt/aop/current
for f in index.html aop-entry.html assets/css/app.css assets/js/app.js assets/js/auth-gate.js assets/js/api-client.js assets/js/backend-sync.js; do
  if [[ -f "$ROOT/$f" ]]; then ok "$f"
  else bad "$f نیست (ریلیز ناقص است)"
  fi
done
# مراجع داخل HTML
if [[ -f "$ROOT/index.html" ]]; then
  MISS=$(grep -oE '(src|href)="\./assets/[^"?]+' "$ROOT/index.html" | sed 's/.*="\.\///' | sort -u | while read -r a; do [[ -f "$ROOT/$a" ]] || echo "$a"; done)
  if [[ -z "$MISS" ]]; then ok "همهٔ دارایی‌های ارجاع‌شده وجود دارند"
  else bad "دارایی‌های گم‌شده:"; echo "$MISS" | sed 's/^/       /'; fi
fi
# مجوز خواندن برای کاربر nginx
if [[ -f "$ROOT/index.html" ]]; then
  sudo -u www-data test -r "$ROOT/index.html" && ok "www-data می‌تواند index.html را بخواند" \
    || { bad "www-data به فایل‌ها دسترسی ندارد (مجوز/مالکیت)"; chmod -R a+rX "$(readlink -f /opt/aop/current)" 2>/dev/null; }
fi
# فایل کنترلرها/داده‌ها باید از وب در دسترس نباشند (بدون تست شبکه: بررسی وجود rule)
grep -q 'location ~ \* ^/(backend|deploy|docs|scripts)' /etc/nginx/sites-available/aop.conf 2>/dev/null \
  && ok "مسیرهای حساس در nginx مسدود شده‌اند" || warn "rule مسدودسازی مسیرهای حساس پیدا نشد"

# ───────────────────────── ۴) پاسخ HTTP محلی ─────────────────────────
sec "۴) پاسخ HTTP از خود سرور"
code_root=$(http_code "http://127.0.0.1/" "$CAPTURE_DIR/root-body" 8)
case "$code_root" in
  200) ok "GET / → 200 ($(wc -c <"$CAPTURE_DIR/root-body") بایت)"
       grep -qi '<html' "$CAPTURE_DIR/root-body" && ok "HTML سالم برمی‌گردد" || bad "پاسخ HTML نیست"
       ;;
  000) bad "GET / پاسخی نداد (اتصال بسته شد) — nginx بالا نیست" ;;
  403) bad "GET / → 403 (مجوز فایل یا deny شدن مسیر) — خروجی ترکیب root/perm بالا را ببینید" ;;
  404) bad "GET / → 404 (root یا index اشتباه است) — باید /opt/aop/current/index.html باشد" ;;
  5??) bad "GET / → $code_root — خطای سرور" ;;
  *)   warn "GET / → $code_root" ;;
esac

code_api=$(http_code "http://127.0.0.1/api/v1/health/" /dev/null 10)
case "$code_api" in
  200) ok "GET /api/v1/health/ → 200 (health body suppressed)";;
  502) bad "GET /api/health → 502 (Gunicorn بالا نیست یا روی 8001 نیست)"
       ss -lntp 2>/dev/null | grep -q ':8001' && warn "پورت ۸۰۰۱ باز است اما پاسخ نمی‌دهد (crash در worker؟)" \
                                              || bad "پورت ۸۰۰۱ بسته است (gunicorn اجرا نشده)"
       echo "       → journalctl -u aop-gunicorn -n 60 --no-pager" ;;
  500) bad "GET /api/health → 500 (response body suppressed)"
       echo "       → journalctl -u aop-gunicorn -n 60 --no-pager" ;;
  400) warn "GET /api/health → 400 (معمولاً ALLOWED_HOSTS; response body suppressed)" ;;
  000|502|504) : ;;
  *)   warn "GET /api/health → $code_api (response body suppressed)" ;;
esac

# تست واقعی فایل استاتیک
for a in assets/css/app.css assets/js/app.js; do
  c=$(http_code "http://127.0.0.1/$a" /dev/null 8)
  [[ "$c" == "200" ]] && ok "/$a → 200" || bad "/$a → $c"
done

# ───────────────────────── ۵) Gunicorn/Django ─────────────────────────
sec "۵) Gunicorn و Django"
ss -lntp 2>/dev/null | grep -q ':8001' && ok "پورت ۸۰۰۱ در حال شنیدن" || bad "پورت ۸۰۰۱ شنیده نمی‌شود"
if [[ -f /opt/aop/shared/.env ]]; then
  ok ".env موجود است"
  grep -q '^DJANGO_ENV=production' /opt/aop/shared/.env || warn "DJANGO_ENV=production نیست"
  AH=$(sed -n 's/^DJANGO_ALLOWED_HOSTS=//p' /opt/aop/shared/.env)
  if [[ -n "$AH" ]]; then
    echo "       allowed_hosts=configured (value suppressed)"
  else
    echo "       allowed_hosts=missing"
  fi
  if [[ -n "$IP" ]] && ! echo ",$AH," | grep -q ",$IP,"; then
    warn "IP فعلی ($IP) در ALLOWED_HOSTS نیست"
    if [[ $FIX -eq 1 ]]; then
      sed -i "s#^DJANGO_ALLOWED_HOSTS=.*#DJANGO_ALLOWED_HOSTS=${AH:+$AH,}$IP#" /opt/aop/shared/.env
      systemctl restart aop-gunicorn && ok "IP به ALLOWED_HOSTS اضافه شد و سرویس ری‌استارت شد"
    fi
  fi
  if [[ -n "$DOMAIN" ]] && ! echo "$AH" | grep -q "$DOMAIN"; then
    warn "دامنه ($DOMAIN) در ALLOWED_HOSTS نیست → deploy/setup-domain.sh را اجرا کنید"
  fi
  if grep -q '^DJANGO_SSL=1' /opt/aop/shared/.env; then
    ok "DJANGO_SSL=1 (کوکی‌های امن)"
    if [[ -z "$DOMAIN" ]]; then warn "DJANGO_SSL=1 بدون دامنه/HTTPS: ورود روی http://IP کار نمی‌کند"; fi
  fi
else
  bad "/opt/aop/shared/.env موجود نیست"
fi

# ───────────────────────── ۶) دیتابیس ─────────────────────────
sec "۶) PostgreSQL"
if command -v pg_isready >/dev/null; then
  pg_isready -q && ok "PostgreSQL پاسخ می‌دهد" || bad "PostgreSQL پاسخ نمی‌دهد"
else warn "pg_isready نصب نیست"; fi
if [[ -f /opt/aop/shared/.env ]]; then
  DBURL=$(sed -n 's/^DATABASE_URL=//p' /opt/aop/shared/.env)
  PW=$(printf '%s' "$DBURL" | sed -n 's#.*://aop:\([^@]*\)@.*#\1#p')
  if [[ -n "$PW" ]] && PGPASSWORD="$PW" psql -h 127.0.0.1 -U aop -d aop -tAc 'select 1' >/dev/null 2>&1; then
    ok "ورود اپلیکیشن به دیتابیس aop موفق است"
    T=$(PGPASSWORD="$PW" psql -h 127.0.0.1 -U aop -d aop -tAc "select count(*) from information_schema.tables where table_schema='public'" 2>/dev/null)
    [[ "${T:-0}" -gt 5 ]] && ok "جدول‌ها ساخته شده‌اند ($T جدول)" || bad "جدول‌ها ساخته نشده‌اند → migrate را اجرا کنید"
  else
    bad "ورود به دیتابیس ناموفق (رمز/نقش/مجوز schema)"
    echo "       → sudo -u postgres psql -d aop -c 'ALTER SCHEMA public OWNER TO aop;'"
  fi
fi

# ───────────────────────── ۷) وضعیت سایت از دید کاربر ─────────────────────────
sec "۷) دسترسی از بیرون (به‌صورت محلی شبیه‌سازی می‌شود)"
if [[ -n "$IP" ]]; then
  c=$(HTTPCODE_PLAIN=1 http_code "http://$IP/" /dev/null 8 "$IP")
  [[ "$c" == "200" ]] && ok "http://$IP/ → 200" || warn "http://$IP/ → $c (اگر از گوشی باز نمی‌شود: فایروال/پنل دیتاسنتر)"
fi
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw status | grep -qE '^80(/tcp)? +ALLOW' && ok "ufw پورت ۸۰ را باز گذاشته" || {
    warn "ufw پورت ۸۰ را مسدود می‌کند"
    [[ $FIX -eq 1 ]] && { ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null && ok "۸۰/۴۴۳ باز شد"; }
  }
fi

# ───────────────────────── ۸) دامنه/SSL ─────────────────────────
if [[ -n "$DOMAIN" ]]; then
  sec "۸) دامنه و SSL"
  SND=$(grep -h "server_name" /etc/nginx/sites-available/aop.conf 2>/dev/null | head -1)
  echo "$SND" | grep -q "$DOMAIN" && ok "server_name شامل دامنه است" || bad "server_name دامنه را ندارد → setup-domain.sh"
  if [[ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]]; then
    ok "گواهی Let's Encrypt موجود است"
    echo | openssl s_client -connect 127.0.0.1:443 -servername "$DOMAIN" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | sed 's/^/       /'
  else warn "گواهی برای $DOMAIN نیست (setup-domain.sh را بدون --ip-only اجرا کنید)"; fi
fi

# ───────────────────────── ۹) منابع ─────────────────────────
sec "۹) منابع سرور"
free -m | awk 'NR==2{printf "       RAM: %sMB استفاده‌شده از %sMB\n", $3, $2}'
df -h / | awk 'NR==2{printf "       دیسک /: %s استفاده‌شده از %s (%s)\n", $3, $2, $5}'
NPROC=$(pgrep -cf gunicorn 2>/dev/null | head -1); NPROC=${NPROC:-0}; NPROC=${NPROC//[!0-9]/}
[[ "${NPROC:-0}" -ge 1 ]] && ok "فرایندهای gunicorn: $NPROC" || warn "هیچ فرایند gunicorn نیست"

# ───────────────────────── جمع‌بندی ─────────────────────────
sec "جمع‌بندی"
if [[ "$FAILS" -eq 0 && "$WARNS" -eq 0 ]]; then
  echo "  همه‌چیز سالم است. اگر گوشی صفحه را نمی‌آورد: کش/دادهٔ مرورگر را پاک کنید"
  echo "  یا با ?v=1 به انتهای آدرس بزنید (کش نسخهٔ قبلی CSS/JS)."
else
  echo "  $FAILS خطا · $WARNS هشدار"
  echo "  لاگ‌های مفید:"
  echo "    journalctl -u aop-gunicorn -n 80 --no-pager"
  echo "    tail -50 /var/log/nginx/aop.error.log"
  echo "  راهنمای خطاها: docs/backend/deploy-now.md بخش ۲ و ۹"
fi
[[ "$FAILS" -eq 0 ]] || exit 1
