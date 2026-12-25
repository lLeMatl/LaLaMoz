#!/usr/bin/env bash
# setup-auto-pull.sh — راه‌اندازی بروزرسانی خودکارِ VPS از GitHub (بدون هیچ توکنی).
#
# یک‌بار با root اجرا کنید:
#   sudo bash /opt/aop/current/deploy/setup-auto-pull.sh
#
# نصب/پیکربندی می‌کند:
#   • deploy/pull-latest.sh          (کد را از GitHub می‌گیرد و update.sh را اجرا می‌کند)
#   • deploy/webhook-receiver.py     (گیرندهٔ وب‌هوک GitHub با تأیید HMAC)
#   • systemd: aop-pull-latest.{path,service,timer} + aop-deploy-webhook.service
#   • /opt/aop/shared/deploy-source.env  +  webhook-secret  +  پوشهٔ درخواست‌ها
#
# امنیت:
#   • وب‌سرور/پنل فقط یک فایل درخواستِ خالی لمس می‌کند؛ اجرای واقعی با root و فقط
#     همین اسکریپتِ ثابت انجام می‌شود (هیچ ورودی کاربر به shell نمی‌رود).
#   • وب‌هوک با HMAC (secret روی سرور) تأیید می‌شود؛ فقط رویداد push شاخهٔ هدف معتبر است.
#   • گیرنده فقط روی loopback گوش می‌دهد؛ nginx پس از TLS پروکسی می‌کند.
#
# ایمن برای اجرای تکراری (idempotent): بدون اثر مخرب، فقط وضعیت را به‌روز می‌کند.
set -euo pipefail

BASE=${AOP_BASE:-/opt/aop}
REPO=${AOP_PULL_REPO:-MrOsram/LaLaMoz}
BRANCH=${AOP_PULL_BRANCH:-main}
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say()  { printf '\n\033[1;36m%s\033[0m\n' "$*"; }
ok()   { printf '  \033[1;32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[1;33m!\033[0m %s\n' "$*"; }
die()  { printf '  \033[1;31m✖\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "این اسکریپت را با sudo اجرا کنید"

say "۱) بررسی پیش‌نیازها"
[[ -f "$BASE/shared/.env" ]] || die "$BASE/shared/.env نیست (اول write-env.sh را اجرا کنید)"
command -v curl >/dev/null || die "curl نصب نیست: apt-get install -y curl"
command -v systemctl >/dev/null || die "systemd در دسترس نیست"
command -v python3 >/dev/null || die "python3 نصب نیست"
ok "پیش‌نیازها حاضرند"

say "۲) نصب اسکریپت‌ها"
install -m 755 -o root -g root "$SRC_DIR/pull-latest.sh" "$BASE/current/deploy/pull-latest.sh"
install -m 755 -o root -g root "$SRC_DIR/webhook-receiver.py" "$BASE/current/deploy/webhook-receiver.py"
ok "اسکریپت‌ها نصب شدند → $BASE/current/deploy/"

say "۳) پیکربندی (deploy-source.env + webhook-secret + درخواست‌ها)"
cat > "$BASE/shared/deploy-source.env" <<EOF
REPO=$REPO
BRANCH=$BRANCH
EOF
chmod 644 "$BASE/shared/deploy-source.env"
ok "deploy-source.env: repo=$REPO branch=$BRANCH"

SECRET_FILE="$BASE/shared/webhook-secret"
if [[ ! -f "$SECRET_FILE" ]]; then
  python3 -c "import secrets;open('$SECRET_FILE','w').write(secrets.token_hex(32)+'\n')"
  chown aop:aop "$SECRET_FILE" 2>/dev/null || chown root:root "$SECRET_FILE"
  chmod 600 "$SECRET_FILE"
  ok "webhook-secret تولید شد"
else
  ok "webhook-secret موجود است"
fi

mkdir -p "$BASE/shared/requests"
chown aop:aop "$BASE/shared/requests" 2>/dev/null || chown root:root "$BASE/shared/requests"
chmod 755 "$BASE/shared/requests"
ok "پوشهٔ درخواست‌ها آماده شد (مالک: aop)"

# نسخهٔ فعلی را از متای صفحه بخوان تا اولین اجرا دیپلوی بی‌مورد نسازد.
CUR_SHA=$(grep -o 'name="aop-release" content="[0-9a-f]\{40\}"' "$BASE/current/index.html" 2>/dev/null \
          | sed 's/.*content="//;s/"//' | head -1 || true)
if [[ -n "$CUR_SHA" ]]; then
  printf '%s\n' "$CUR_SHA" > "$BASE/shared/deployed-sha"
  chmod 644 "$BASE/shared/deployed-sha"
  ok "نسخهٔ فعلی ثبت شد: ${CUR_SHA:0:12}"
else
  warn "SHA نسخهٔ فعلی در index.html پیدا نشد؛ اولین اجرا دوباره نصب می‌کند (بی‌خطر)"
fi

say "۴) نصب یونیت‌های systemd"
for u in aop-pull-latest.path aop-pull-latest.service aop-pull-latest.timer aop-deploy-webhook.service; do
  install -m 644 -o root -g root "$SRC_DIR/systemd/$u" "/etc/systemd/system/$u"
done
systemctl daemon-reload
systemctl enable --now aop-pull-latest.path
systemctl enable --now aop-pull-latest.timer
systemctl enable --now aop-deploy-webhook.service
ok "یونیت‌ها نصب و فعال شدند (path + timer + webhook)"

say "۵) اعمال مسیر وب‌هوک در nginx"
# aop.conf در ریپو مسیر /.well-known/aop-deploy را دارد؛ فقط ریلود کافی است.
if nginx -t >/dev/null 2>&1; then
  systemctl reload nginx && ok "nginx ریلود شد (مسیر وب‌هوک فعال است)"
else
  warn "تست nginx رد شد؛ پس از اصلاح، 'systemctl reload nginx' را اجرا کنید"
fi

say "۶) بررسی دسترسی خروجی به GitHub"
if curl -fsI --connect-timeout 10 --max-time 20 -o /dev/null "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH"; then
  ok "codeload.github.com در دسترس است"
else
  warn "codeload.github.com در دسترس نیست — بروزرسانی خودکار فعلاً کار نمی‌کند (شبکه را رفع کنید)"
fi

say "تمام شد ✅"
cat <<EOF

  راه‌اندازی کامل شد. از این پس:
    • هر push/pull-request-merge روی '$BRANCH' → وب‌هوک GitHub → دیپلوی خودکار (بدون قطعی).
    • تایمر ایمنی هر ۱۵ دقیقه نسخه را بررسی می‌کند.
    • دکمهٔ «بروزرسانی از GitHub» در /admin/ هم کار می‌کند.

  ── تنظیم وب‌هوک در GitHub ──
    Repository → Settings → Webhooks → Add webhook
      Payload URL : https://<دامنه-یا-IP>/.well-known/aop-deploy
      Content type: application/json
      Secret      : $(cat "$SECRET_FILE" 2>/dev/null | tr -d '\n')
      SSL verification: فعال
      Events      : فقط «push»  (یا «Let me select → Push»)
      Active      : ✓

  ── دستورهای مفید ──
    sudo bash $BASE/current/deploy/pull-latest.sh --status
    sudo bash $BASE/current/deploy/pull-latest.sh --check
    sudo bash $BASE/current/deploy/pull-latest.sh --force
    sudo journalctl -u aop-deploy-webhook -f
    tail -f $BASE/shared/update.log
EOF
