# انتشار روی VPS با دامنه — چک‌لیست عملی

این سند مسیر کوتاه «از صفر تا سایتِ روی دامنه» است. مرجع تفصیلی:
[install-ubuntu-24.04.md](install-ubuntu-24.04.md) · [domain-ssl.md](domain-ssl.md) ·
[deployment.md](deployment.md) · [security.md](security.md) · [backup-restore.md](backup-restore.md).

> **پیش‌فرض این پروژه:** مخزن عمومی نیست. کد روی سرور خودتان (یا یک مخزن خصوصی) می‌ماند،
> کلید هوش مصنوعی فقط در `backend/.env` سرور است و در باندل فرانت‌اند هیچ کلیدی وجود ندارد.

---

> **عجله دارید / سرور Ubuntu از قبل نصب شده؟** مستقیم بروید به
> [deploy-now.md](deploy-now.md) — یک فرمان و همان مسیر، بدون توضیح اضافه.

## ۰) پیش‌نیازها

| مورد | مقدار پیشنهادی |
|---|---|
| سرور | Ubuntu 24.04 LTS، ۲ vCPU، ۴ GB RAM، ۶۰ GB SSD |
| نرم‌افزار | Python 3.12، PostgreSQL 16، Nginx، Gunicorn (نصب با `install.sh`) |
| دامنه | یک رکورد `A` برای `@` و `www` به IP سرور |
| پورت‌ها | ۸۰ و ۴۴۳ باز (و ۲۲ برای SSH) |

DNS را قبل از مرحلهٔ SSL تنظیم کنید؛ انتشار رکورد ممکن است چند دقیقه طول بکشد
(بررسی: `dig +short example.com`).

---

## ۱) انتقال کد به سرور

سه راه، هر سه با همان `install.sh` کار می‌کنند:

```bash
# الف) از روی چک‌اوت محلی (rsync):
rsync -a --exclude .git --exclude '*.zip' ./ user@SERVER:/tmp/aop/
ssh user@SERVER 'sudo bash /tmp/aop/deploy/install.sh'

# ب) آرشیو ریلیز:
git archive --format=tar.gz -o /tmp/aop-release.tar.gz HEAD
scp /tmp/aop-release.tar.gz user@SERVER:/tmp/
ssh user@SERVER 'sudo bash /tmp/aop-release.tar.gz' 
#   → sudo bash /tmp/aop/deploy/install.sh /tmp/aop-release.tar.gz   (پس از استخراج)

# ج) مخزن گیت (عمومی یا خصوصی با توکن مستقر):
sudo bash deploy/install.sh https://github.com/OWNER/REPO.git
```

`install.sh` این‌ها را می‌سازد: کاربر `aop`، `/opt/aop/{releases,shared,incoming}`،
venv، دیتابیس `aop` با رمز تصادفی، `shared/.env` با `DJANGO_SECRET_KEY` تصادفی،
migration + collectstatic، سرویس `aop-gunicorn`، سایت Nginx و بکاپ زمان‌بندی‌شده.

در پایان روی IP با HTTP بالا می‌آید: `http://SERVER_IP/` و `http://SERVER_IP/api/v1/health/`.

---

## ۲) ادمین و اولین ورود

```bash
sudo -u aop bash -c 'set -a; source /opt/aop/shared/.env; set +a; \
  cd /opt/aop/current/backend && /opt/aop/venv/bin/python manage.py createsuperuser'
```

سپس در سایت ثبت‌نام کنید (حساب کاربری معمولی)، و برای مدیریت از `/admin/` استفاده کنید.

---

## ۳) دامنه + HTTPS (یک فرمان)

```bash
# اگر www هم دارید (پیش‌فرض):
sudo bash /opt/aop/current/deploy/setup-domain.sh example.com you@example.com

# فقط دامنهٔ اصلی (بدون www):
sudo bash /opt/aop/current/deploy/setup-domain.sh example.com you@example.com --no-www

# فعلاً فقط IP (بدون HTTPS):
sudo bash /opt/aop/current/deploy/setup-domain.sh --ip-only
```

این اسکریپت (idempotent) این کارها را می‌کند:

1. `DJANGO_ALLOWED_HOSTS` و `DJANGO_CSRF_TRUSTED_ORIGINS` را با دامنه تنظیم می‌کند؛
2. `server_name` را در Nginx می‌نویسد؛
3. گواهی Let's Encrypt می‌گیرد و HTTP→HTTPS را با certbot فعال می‌کند
   (تمدید خودکار با تایمر certbot)؛
4. `DJANGO_SSL=1` و `DJANGO_SECURE_SSL_REDIRECT=1` را روشن می‌کند
   (کوکی Secure، HSTS یک‌ساله، اعتماد به `X-Forwarded-Proto`)؛
5. سرویس را ری‌استارت و سلامت را بررسی می‌کند.

تأیید:

```bash
curl -fsS https://example.com/api/v1/health/
curl -I https://example.com/ | grep -i strict-transport-security
```

> اگر ACME چالش خورد (برخی شبکه‌ها): `certbot certonly --manual --preferred-challenges dns -d example.com`
> و سپس مسیر گواهی را در Nginx بگذارید. جزئیات در [domain-ssl.md](domain-ssl.md).

---

## ۴) کلید هوش مصنوعی (فقط سمت سرور)

کلید سرویس **هرگز** در فرانت‌اند نیست. در `/opt/aop/shared/.env`:

```ini
AI_PROXY_ENABLED=1
AI_GATEWAY_BASE_URL=http://127.0.0.1:4000/v1
AI_GATEWAY_API_KEY=...کلید واقعی...
CROWLLM_BASE_URL=https://crowllm.com/v1
CROWLLM_API_KEY=...کلید واقعی...
```

> در دیپلوی GitHub این مقادیر از سیکرت واحد `AI_ENV_FILE` ساخته می‌شوند (نگاه کنید به `docs/backend/ci-cd.md`).

```bash
sudo systemctl restart aop-gunicorn
curl -fsS https://example.com/api/v1/health/    # باید "ai_proxy": true بدهد
```

رفتار کلاینت (به‌ترتیب اولویت):

1. اگر کاربر در تنظیمات کلید شخصی وارد کرده باشد → همان کلید به بالادست می‌رود؛
2. وگرنه اگر پروکسی سرور فعال باشد → درخواست به `/api/v1/ai/...` (همان دامنه) می‌رود و
   کلید سرور سمت Gunicorn اضافه می‌شود؛
3. وگرنه درخواست مستقیم به ارائه‌دهندهٔ خارجی (فقط تا وقتی کلید شخصی دارید) — بدون کلید جاسازی‌شده.

> **مهم:** نسخهٔ قبل یک کلید `coa_…` داخل `assets/js/app.js` داشت و حالا حذف شده است.
> اگر آن کلید جایی منتشر شده، در پنل سرویس آن را **revoke/rotate** کنید.

---

## ۵) دیپلوی بعدی (به‌روزرسانی بدون قطعی داده)

روش دستی (امن، با بکاپ و rollback خودکار):

```bash
# روی ماشین محلی
git archive --format=tar.gz -o /tmp/aop-release.tar.gz HEAD
scp /tmp/aop-release.tar.gz user@SERVER:/opt/aop/incoming/
ssh user@SERVER 'sudo bash /opt/aop/current/deploy/update.sh /opt/aop/incoming/aop-release.tar.gz'
```

`update.sh`: بکاپ `predeploy-…` → نصب وابستگی‌ها → `migrate` → `collectstatic` →
restart → بررسی سلامت ۶۰ ثانیه → در شکست، بازگشت کد به ریلیز قبلی (داده دست‌نخورده).
پنج ریلیز آخر نگه داشته می‌شود.

روش خودکار (پیشنهادی): **هر merge به `main` روی VPS مستقر می‌شود.** آماده‌سازی یک‌باره:

```bash
# روی سرور
sudo bash /opt/aop/current/deploy/setup-ci-deploy.sh /path/to/deploy_key.pub
```
سپس در GitHub → Settings → Secrets and variables → Actions:
Variables `VPS_DEPLOY_ENABLED=true` (و اختیاری `VPS_APP_DIR=/opt/aop`) و
Secrets `VPS_HOST`, `VPS_USER=aopdeploy`, `VPS_SSH_KEY`, (اختیاری) `VPS_PORT`.
جزئیات و عیب‌یابی: [ci-cd.md](ci-cd.md).

---

## ۶) بکاپ و بازیابی

```bash
sudo bash /opt/aop/current/deploy/backup.sh                # بکاپ دستی
sudo bash /opt/aop/current/deploy/restore.sh <file>        # بازیابی
systemctl list-timers | grep aop-backup                    # تایمر روزانه
```

بکاپ روی همان دیسک کافی نیست؛ یک نسخهٔ خارج از سرور (rsync/S3) هم بگذارید — راهنما در
[backup-restore.md](backup-restore.md).

---

## ۷) چک‌لیست پذیرش پس از انتشار

- [ ] `https://DOMAIN/` بالا می‌آید و قفل HTTPS دارد
- [ ] `https://DOMAIN/api/v1/health/` → `status":"ok"`, `db":true`
- [ ] ثبت‌نام/ورود/خروج و بازیابی رمز (با SMTP واقعی، `EMAIL_URL`)
- [ ] ساخت یک ماموریت، رفرش صفحه، ماندگاری داده
- [ ] آپلود/دانلود بکاپ JSON از تنظیمات
- [ ] `ai_proxy": true` و پاسخ موفق در «آزمون اتصال» تنظیمات
- [ ] `/admin/` فقط با ادمین باز می‌شود؛ `/backend/`, `/deploy/`, `/docs/`, `/.env` → 403/404
- [ ] `npm`/`pip` نصب اضافه لازم نیست؛ `python manage.py check --deploy` بدون هشدار بحرانی
- [ ] موبایل واقعی: ورود، اپلیکیشن PWA (افزودن به صفحهٔ اصلی)، RTL
- [ ] بکاپ دستی گرفته شد و در مسیر خارج از سرور هم کپی شد

موارد باقی‌ماندهٔ شناخته‌شده (Redis، 2FA، تست بار، Lighthouse میدانی) در
[unfinished.md](unfinished.md) فهرست شده‌اند؛ تا پاس‌شدن آن‌ها «production-ready» اعلام نکنید.

---

## ۸) یک نکتهٔ پیش از انتشار

CSP داخل `index.html`/`aop-entry.html` (و `scripts/audit_security.py`) فقط دامنهٔ میزبان
GitHub Pages (`armannia125-ship-it.github.io`) را به‌عنوان «همان مبدأ» می‌شناسد. روی سرور
خودتان این تنها در یک حالت اثر دارد: **بررسی به‌روزرسانی در صفحهٔ «تغییرات پلتفرم»** ممکن است
خطای شبکه بدهد (درخواست `assets/data/release.json` در CSP مجاز شمرده نمی‌شود). بقیهٔ اپ
(ورود، همگام‌سازی، AI، تمرین) از مبدأ واقعی خودتان سرو می‌شود و دست‌نخورده کار می‌کند.
اگر می‌خواهید این هم بی‌نقص باشد، دامنه را در آن سه فایل اضافه کنید و
`python3 scripts/audit_security.py --write-csp` را اجرا کنید.

## ۹) کارهایی که عمداً انجام نشده‌اند (شفاف)

- راه‌اندازی SSH به سرور واقعی شما از این محیط ممکن نیست؛ نصب/دامنه را خودتان اجرا کنید.
- تست مرورگری (Puppeteer/Playwright) در این محیط اجرا نشد چون مرورگر دانلود نمی‌شود؛
  به‌جایش: تست‌های Node (CJS+ESM)، ۴۸ تست Django، `ux.py check` و `audit_security.py` پاس شدند.
- Lighthouse میدانی، تست بار و صفحه‌خوان واقعی روی سرور همچنان لازم است
  ([QA-BACKLOG.md](../../QA-BACKLOG.md)).
