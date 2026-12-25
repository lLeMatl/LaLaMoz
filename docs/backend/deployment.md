# استقرار و CI/CD

## معماری دیپلوی (push-based — مناسب سرور تهران)
```
push به main → GitHub Actions (backend-ci) → تست‌ها روی PostgreSQL واقعی
        → اگر سبز بود و VPS_DEPLOY_ENABLED=true:
          git archive → scp به /opt/aop/incoming → ssh اجرای update.sh
update.sh: بکاپ DB → ریلیز تازه → pip install → migrate → collectstatic
          → تعویض symlink current → restart gunicorn → health check
          → اگر شکست: rollback کد به ریلیز قبل (دیتابیس پاک نمی‌شود)
```
چون بیلد روی runner گیت‌هاب انجام و با SSH به سرور **ارسال** می‌شود، سرور لازم نیست
به GitHub دسترسی داشته باشد — فقط SSH ورودی کافی است (مناسب دیتاسنتر تهران).

## فعال‌سازی دیپلوی خودکار (merge = deploy)
1. روی سرور یک‌بار `deploy/install.sh` را اجرا کنید.
2. روی سرور: `sudo bash deploy/setup-ci-deploy.sh <deploy_key.pub>`
   → کاربر `aopdeploy` + `authorized_keys` + sudoers محدود (فقط `update.sh`/`backup.sh`).
3. کلید دیپلوی روی ماشین خودتان: `ssh-keygen -t ed25519 -f lalamoz_deploy -N ''`
   (کلید عمومی در مرحلهٔ ۲، کلید خصوصی فقط در GitHub Secrets).
4. در GitHub → Settings → Secrets and variables → Actions:
   - **Variables**: `VPS_DEPLOY_ENABLED=true` (و اختیاری `VPS_APP_DIR=/opt/aop`)
   - **Secrets**: `VPS_HOST` (IP/دامنه), `VPS_USER=aopdeploy`, `VPS_SSH_KEY` (کلید خصوصی),
     `VPS_PORT` (اختیاری، پیش‌فرض ۲۲)
5. از این پس **هر merge/push به `main`** و همچنین «PR مرج‌شده به main» و اجرای دستی workflow
   «Deploy to VPS»، دیپلوی می‌کند. اگر CI شکست بخورد، چیزی روی سرور تغییر نمی‌کند.
   راهنمای کامل و عیب‌یابی: [ci-cd.md](ci-cd.md).

> کلید خصوصی هرگز در چت یا ریپو قرار نمی‌گیرد؛ فقط در GitHub Secrets.
> بدون `VPS_DEPLOY_ENABLED=true` این workflow فقط CI را اجرا می‌کند و منتظر می‌ماند.

## دیپلوی دستی
```bash
git archive --format=tar.gz -o /tmp/aop-release.tar.gz HEAD
scp /tmp/aop-release.tar.gz root@SERVER:/opt/aop/incoming/
ssh root@SERVER 'sudo bash /opt/aop/current/deploy/update.sh /opt/aop/incoming/aop-release.tar.gz'
```

## Rollback
- **خودکار:** اگر health check بعد از دیپلوی ظرف ۶۰ ثانیه سبز نشود، `update.sh` symlink
  `current` را به ریلیز قبل برمی‌گرداند و gunicorn را restart می‌کند.
- **دستی (کد):** `sudo ln -sfn /opt/aop/releases/<قبلی> /opt/aop/current && sudo systemctl restart aop-gunicorn`
- **دیتابیس:** migrationها افزایشی‌اند و داده پاک نمی‌کنند. اگر یک migration ناسازگار بود،
  بکاپ `predeploy-<ts>` را طبق `backup-restore.md` بازگردانی کنید (دستی، با تأیید).

## نگهداری ریلیزها
`update.sh` فقط ۵ ریلیز آخر را نگه می‌دارد. بکاپ‌های پیش‌ازدیپلوی: ۱۰ نسخه.

## گردش کار شاخه‌ها
- کار روی شاخهٔ نشست (`arena/…`)؛ `main` فقط با PR و تأیید مالک منتشر می‌شود.
- `backend-ci.yml` روی push به `main`/`arena/**` و PRها اجرا می‌شود.
- `deploy-pages.yml` همچنان آینهٔ استاتیک GitHub Pages را منتشر می‌کند (حالت آفلاین/بدون بک‌اند).

## صفر downtime تقریبی
restart gunicorn با `ExecReload` (HUP) قابل انجام است؛ `update.sh` از restart کامل استفاده
می‌کند (چند ثانیه قطعی). برای downtime صفر واقعی می‌توان socket-activation یا blue/green
اضافه کرد (در `unfinished.md`).
