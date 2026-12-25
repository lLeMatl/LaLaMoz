#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# AOP — آماده‌سازی سرور برای دیپلوی خودکار از GitHub Actions
#   sudo bash deploy/setup-ci-deploy.sh [github-actions-public-key.pub]
#
# چه می‌کند:
#   ۱) کاربر سیستمی `aopdeploy` می‌سازد (بدون shell تعاملی) و کلید عمومی دیپلوی را
#      در authorized_keys او می‌گذارد (اگر مسیر کلید داده شود).
#   ۲) یک sudoers امن می‌نویسد: فقط اجرای update.sh/backup.sh به‌صورت root، بدون رمز.
#   ۳) دسترسی خواندن/اجرا روی /opt/aop را می‌دهد.
#
# سپس در GitHub (Settings → Secrets and variables → Actions):
#   Variables: VPS_DEPLOY_ENABLED=true  (و اختیاری VPS_APP_DIR=/opt/aop)
#   Secrets:   VPS_HOST  VPS_USER=aopdeploy  VPS_SSH_KEY=<private key>  (اختیاری VPS_PORT)
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید"; exit 1; }
PUBKEY_FILE="${1:-}"
APP_USER=aop
DEPLOY_USER=aopdeploy
BASE=/opt/aop

echo "── ۱) کاربر دیپلوی ──"
id -u "$DEPLOY_USER" >/dev/null 2>&1 || \
  useradd --system --create-home --home-dir "/home/$DEPLOY_USER" --shell /bin/bash "$DEPLOY_USER"
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "/home/$DEPLOY_USER/.ssh"
if [[ -n "$PUBKEY_FILE" ]]; then
  [[ -f "$PUBKEY_FILE" ]] || { echo "کلید پیدا نشد: $PUBKEY_FILE"; exit 1; }
  touch "/home/$DEPLOY_USER/.ssh/authorized_keys"
  grep -qxF "$(cat "$PUBKEY_FILE")" "/home/$DEPLOY_USER/.ssh/authorized_keys" 2>/dev/null || \
    cat "$PUBKEY_FILE" >> "/home/$DEPLOY_USER/.ssh/authorized_keys"
  chown "$DEPLOY_USER:$DEPLOY_USER" "/home/$DEPLOY_USER/.ssh/authorized_keys"
  chmod 600 "/home/$DEPLOY_USER/.ssh/authorized_keys"
else
  echo "   (بدون کلید) بعداً با: sudo bash deploy/setup-ci-deploy.sh /path/id_ed25519.pub"
fi

echo "── ۲) sudoers محدود ──"
cat > /etc/sudoers.d/aop-deploy <<EOF
# دیپلوی خودکار: فقط این دو فرمان، بدون رمز، بدون shell آزاد.
$DEPLOY_USER ALL=(root) NOPASSWD: /usr/bin/bash $BASE/current/deploy/update.sh *, /usr/bin/bash $BASE/current/deploy/update.sh, /usr/bin/bash $BASE/current/deploy/backup.sh, /usr/bin/bash $BASE/current/deploy/backup.sh *
Defaults:$DEPLOY_USER !requiretty
EOF
chmod 440 /etc/sudoers.d/aop-deploy
visudo -cf /etc/sudoers.d/aop-deploy

echo "── ۳) دسترسی مسیرها ──"
DEPLOY_GROUP="$APP_USER"
getent group "$APP_USER" >/dev/null 2>&1 || DEPLOY_GROUP="$(id -gn "$DEPLOY_USER")"
[[ -d "$BASE" ]] || { echo "⚠️  $BASE وجود ندارد؛ اول deploy/install.sh را اجرا کنید."; }
chmod 755 "$BASE" 2>/dev/null || true
[[ -e "$BASE/current" ]] && chmod 755 "$BASE/current" 2>/dev/null || true
install -d -m 775 -o "$DEPLOY_USER" -g "$DEPLOY_GROUP" "$BASE/incoming"
chown -R "$DEPLOY_USER:$DEPLOY_GROUP" "$BASE/incoming"

echo "── ۴) آزمون ──"
sudo -u "$DEPLOY_USER" sudo -n -l 2>/dev/null | sed -n '1,20p' || true

echo
echo "✅ آمادهٔ دیپلوی خودکار."
echo "   در GitHub → Settings → Secrets and variables → Actions:"
echo "     Variables: VPS_DEPLOY_ENABLED=true  (اختیاری VPS_APP_DIR=$BASE)"
echo "     Secrets:   VPS_HOST=<ip-or-domain>  VPS_USER=$DEPLOY_USER"
echo "                VPS_SSH_KEY=<محتوی کلید خصوصی>  (اختیاری VPS_PORT=22)"
echo "   سپس هر merge به main به‌طور خودکار روی سرور مستقر می‌شود"
echo "   (docs/backend/ci-cd.md)."
