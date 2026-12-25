# دیپلوی خودکار از GitHub به VPS (merge = deploy)

هدف: هر تغییری که در GitHub روی `main` مرج شد، **خودکار** روی VPS مستقر شود.
این کار با `.github/workflows/deploy-vps.yml` انجام می‌شود.

```
PR → merge به main ──► GitHub Actions
                        ├─ CI: Django (PostgreSQL) + Node + audit/ux  (باید پاس شود)
                        ├─ ساخت آرشیو ریلیز با شمارهٔ همان commit
                        └─ SSH به سرور → update.sh
                                          ├─ بکاپ دیتابیس (predeploy)
                                          ├─ migrate + collectstatic
                                          ├─ restart سرویس
                                          ├─ بررسی سلامت ۶۰ ثانیه
                                          └─ در شکست: بازگشت خودکار کد (داده سالم می‌ماند)
```

## ۱) آماده‌سازی سرور (یک‌بار)

```bash
# روی سرور، پس از نصب اولیه:
cd /opt/aop/current
sudo bash deploy/setup-ci-deploy.sh              # کاربر aopdeploy + sudoers محدود
# یا با کلید عمومی دیپلوی از همان ابتدا:
sudo bash deploy/setup-ci-deploy.sh /root/id_ed25519.pub
```

این اسکریپت:

- کاربر `aopdeploy` (بدون shell آزاد برای root) می‌سازد؛
- فقط دو فرمان را با `sudo` بدون رمز مجاز می‌کند:
  `bash /opt/aop/current/deploy/update.sh …` و `bash /opt/aop/current/deploy/backup.sh`;
- پوشهٔ `/opt/aop/incoming` را برای آپلود ریلیز آماده می‌کند.

کلید دیپلوی بسازید (روی ماشین خودتان، نه سرور):

```bash
ssh-keygen -t ed25519 -C "github-actions-lalamoz" -f ~/.ssh/lalamoz_deploy -N ""
# کلید عمومی → سرور (یا همان آرگومان اسکریپت بالا)
ssh-copy-id -i ~/.ssh/lalamoz_deploy.pub aopdeploy@SERVER
# کلید خصوصی → GitHub Secret با نام VPS_SSH_KEY
cat ~/.ssh/lalamoz_deploy      # تمام محتوا، از -----BEGIN تا -----END
```

## ۲) تنظیم GitHub (یک‌بار)

`Repository → Settings → Secrets and variables → Actions`

| نوع | نام | مقدار |
|---|---|---|
| Variable | `VPS_DEPLOY_ENABLED` | `true` |
| Variable | `VPS_APP_DIR` *(اختیاری)* | `/opt/aop` |
| Secret | `VPS_HOST` | IP یا دامنهٔ سرور |
| Secret | `VPS_USER` | `aopdeploy` |
| Secret | `VPS_SSH_KEY` | محتوای کامل کلید خصوصی |
| Secret | `VPS_PORT` *(اختیاری)* | `22` اگر پورت دیگری است |

> اگر `VPS_DEPLOY_ENABLED` ست نشود، job دیپلوی **skipped** می‌شود (نه failed): CI سبز می‌ماند
> و هیچ ریلیزی ارسال نمی‌شود. پس می‌توانید همین حالا merge کنید و بعداً فقط Variable/Secretها را بگذارید.

## ۳) آزمایش

`Actions → Deploy to VPS → Run workflow` (workflow_dispatch) و لاگ را ببینید.
بعد از موفقیت، سایت: `https://DOMAIN/api/v1/health/` (باید `status":"ok"` بدهد).

## ۴) از این پس

- merge به `main` → ریلیز خودکار (بدون کار دستی).
- PR بسته‌شدهٔ merge‌شده → همان مسیر (رویداد `pull_request.closed` با `merged == true`).
- اگر CI شکست بخورد، چیزی روی سرور تغییر نمی‌کند.
- اگر بررسی سلامت سرور شکست بخورد، `update.sh` خودش کد را به ریلیز قبلی برمی‌گرداند
  و migration را دست نمی‌زند؛ بکاپ `predeploy-…` برای بازیابی دستی موجود است.

## ۵) عیب‌یابی

| نشانه | علت رایج | راه‌حل |
|---|---|---|
| `VPS_DEPLOY_ENABLED is not 'true'` | Variable ست نشده | بخش ۲ |
| `Missing secrets: …` | Secret خالی/غلط | نام‌ها را دقیقاً مثل جدول بگذارید |
| `Permission denied (publickey)` | کلید عمومی در `authorized_keys` نیست | `sudo bash deploy/setup-ci-deploy.sh key.pub` |
| `sudo: a password is required` | کاربر اشتباه (`VPS_USER`) | باید `aopdeploy` باشد |
| `Host key verification failed` | DNS/IP عوض شده | `ssh-keyscan` در workflow خودکار است؛ `VPS_HOST` را درست کنید |
| health check failed + rollback | کد/متغیر محیط ناقص | لاگ `journalctl -u aop-gunicorn -n 100`؛ بکاپ `predeploy-…` |

## ۶) نکته دربارهٔ Pages و تست‌های مرورگری

- `deploy-pages.yml` به‌طور پیش‌فرض **منتشر نمی‌کند** (job دیپلوی skipped): فقط تست‌های
  فرانت‌اند/Puppeteer را روی هر push و PR اجرا می‌کند. برای انتشار استاتیک اختیاری:
  `Settings → Variables → Actions → DEPLOY_PAGES=true` و `Pages → Source: GitHub Actions`.
- لاگ تست‌های مرورگری روی این ریپو قابل دانلود نیست؛ هر تست خروجی‌اش را در
  `/tmp/browser-logs` می‌ریزد و در صورت شکست artifact با نام `browser-test-logs` آپلود می‌شود.
- `Deploy to VPS` تا وقتی `VPS_DEPLOY_ENABLED=true` نشده skipped می‌ماند؛
  پس merge‌ها از همان ابتدا سبز هستند و با ست‌کردن Secretها بدون تغییر کد فعال می‌شود.
