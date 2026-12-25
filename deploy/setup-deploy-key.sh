#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# LaLaMoz — ساخت کلید دیپلوی برای GitHub Actions (قابل انجام از گوشی با Termius)
#
#   sudo bash deploy/setup-deploy-key.sh            ← ساخت کلید + نمایش کلید خصوصی
#   sudo bash deploy/setup-deploy-key.sh --cleanup  ← پاک کردن کلید خصوصی از سرور
#
# چرا: workflow «Deploy to VPS» با SSH به سرور وصل می‌شود. SSH فعلی سرور شما فقط
# با رمز root کار می‌کند و آن را نمی‌توان به GitHub Secret داد. این اسکریپت یک
# کلید ed25519 می‌سازد، کلید عمومی را به کاربر aopdeploy می‌دهد و کلید خصوصی را
# یک‌بار چاپ می‌کند تا در GitHub Secret بگذارید.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید: sudo bash deploy/setup-deploy-key.sh"; exit 1; }

KEY=/root/lalamoz_deploy_ed25519

if [[ "${1:-}" == "--cleanup" ]]; then
  rm -f "$KEY" "$KEY.pub"
  echo "✔ کلید خصوصی از سرور پاک شد. (در GitHub Secret باقی می‌ماند و کار می‌کند.)"
  exit 0
fi

echo "── ۱) کاربر و کلید ──"
if [[ ! -f "$KEY" ]]; then
  ssh-keygen -t ed25519 -C "github-actions-lalamoz" -f "$KEY" -N "" >/dev/null
  chmod 600 "$KEY"
  echo "   کلید ساخته شد: $KEY"
else
  echo "   کلید از قبل هست: $KEY (برای ساخت نو، اول --cleanup)"
fi

# نصب کلید عمومی روی کاربر aopdeploy + sudoers محدود (اسکریپت موجود پروژه)
if [[ -f "$(dirname "$0")/setup-ci-deploy.sh" ]]; then
  bash "$(dirname "$0")/setup-ci-deploy.sh" "$KEY.pub"
else
  echo "⚠️  setup-ci-deploy.sh پیدا نشد؛ آن را از ریپو اجرا کنید:"
  echo "   sudo bash /opt/aop/current/deploy/setup-ci-deploy.sh $KEY.pub"
fi

echo
echo "── ۲) مقدارهایی که باید در GitHub بگذارید ──"
echo
echo "Settings → Secrets and variables → Actions"
echo "  Variables (تب Variables):"
echo "    Name : VPS_DEPLOY_ENABLED"
echo "    Value: true"
echo "  Secrets (تب Secrets):"
echo "    Name : VPS_HOST"
echo "    Value: $(hostname -I 2>/dev/null | awk '{print $1}')"
echo "    Name : VPS_USER"
echo "    Value: aopdeploy"
echo "    Name : VPS_SSH_KEY"
echo "    Value: ← کلید خصوصی زیر (از BEGIN تا END، کامل کپی کنید)"
echo
echo "────────────── کلید خصوصی (فقط یک‌بار نمایش داده می‌شود) ──────────────"
cat "$KEY"
echo "───────────────────────────────────────────────────────────────────────"
echo
echo "بعد از اینکه Secret را ذخیره کردید:"
echo "  • Deploy to VPS را دستی اجرا کنید (Actions → Deploy to VPS → Run workflow)"
echo "  • اگر موفق بود، کلید خصوصی را از سرور پاک کنید:  sudo bash $0 --cleanup"
echo "  • در ترمینال Termius تاریخچه/اسکرول را پاک کنید تا کلید نماند."
