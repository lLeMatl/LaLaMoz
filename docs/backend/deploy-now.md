# نصب روی VPS — همین حالا (وضعیت: Ubuntu آماده، سایت هنوز بالا نیست)

این سند دقیقاً برای وضعیت شماست: Ubuntu 24.04 با Python/Git/PostgreSQL 16/Nginx نصب‌شده و
کد هنوز روی سرور نیست. همهٔ کارها با **یک فرمان** انجام می‌شود، چون `deploy/install.sh`
خودش نقش «تکمیل معماری Backend» را هم دارد: دیتابیس، `.env`، venv، migrate، Gunicorn،
Nginx و بکاپ زمان‌بندی‌شده را می‌سازد. نیازی نیست دستی دیتابیس یا سرویس بسازید.

---

## ۰) دو نکتهٔ مهم قبل از شروع

1. **مخزن خصوصی است.** روی سرور، `git clone` از مخزن خصوصی به توکن نیاز دارد. ساده‌ترین و
   امن‌ترین راه: از روی کامپیوتر خودتان آرشیو ریلیز بسازید و بفرستید (روش B). اگر روش A
   (clone) را می‌خواهید، از توکن GitHub با دسترسی فقط-خواندنی استفاده کنید و بعد پاکش کنید.
2. **کلید هوش مصنوعی در بک‌اند است، نه در فرانت‌اند.** بدون `AI_UPSTREAM_KEY` سایت کار
   می‌کند اما هستهٔ AI خاموش می‌ماند (`ai_proxy: false` در `/api/v1/health/`).

---

## ۱) روش B (بدون توکن): آرشیو ریلیز

> **فقط با گوشی کار می‌کنید؟** بخش [۱-ج](#۱-ج-همه‌چیز-با-گوشی-و-termius-بدون-کامپیوتر-بدون-توکن) را
> بخوانید؛ همان مسیر است اما با ZIP و SFTP در Termius. بخش زیر برای وقتی است که به کامپیوتر
> دسترسی دارید.

از **کامپیوتر خودتان** (نه سرور):

```bash
cd /path/to/LaLaMoz
git fetch origin && git checkout main && git pull
git archive --format=tar.gz -o /tmp/lalamoz-release.tar.gz HEAD
scp /tmp/lalamoz-release.tar.gz root@SERVER_IP:/root/
```

روی **سرور**:

```bash
cd /root
mkdir -p /root/lalamoz-src && tar -xzf lalamoz-release.tar.gz -C /root/lalamoz-src
cd /root/lalamoz-src
sudo bash deploy/install.sh
```

`install.sh` این‌ها را انجام می‌دهد (idempotent؛ اجرای دوباره چیزی را پاک نمی‌کند):

| مرحله | چه می‌سازد |
|---|---|
| ۲ | کاربر سیستمی `aop`، مسیرهای `/opt/aop/{releases,shared,incoming}` |
| ۳ | کپی ریلیز به `/opt/aop/releases/<timestamp>` و symlink `current` |
| ۴ | venv در `/opt/aop/venv` + نصب `backend/requirements.txt` |
| ۵ | نقش و دیتابیس PostgreSQL با رمز تصادفی |
| ۶ | `/opt/aop/shared/.env` با `DJANGO_SECRET_KEY` تصادفی |
| ۷ | `migrate` + `collectstatic` |
| ۸ | سرویس `aop-gunicorn` (systemd) + تایمر بکاپ روزانه |
| ۹ | سایت Nginx (`/etc/nginx/sites-available/aop.conf`) روی پورت ۸۰ |
| ۱۰ | تیونینگ PostgreSQL برای ۴GB + باز کردن ۸۰/۴۴۳ در ufw (اگر فعال باشد) |
| ۱۱ | بررسی سلامت |

## ۱-الف) روش A: clone مستقیم از GitHub

```bash
sudo bash deploy/install.sh https://github.com/MrOsram/LaLaMoz.git
# شاخهٔ دیگر:
GIT_BRANCH=arena/dd4715fd-lalamoz sudo bash deploy/install.sh https://github.com/MrOsram/LaLaMoz.git
```

> اگر مخزن خصوصی است و توکن می‌گذارید، بعد از نصب `git` را از مسیر حذف کنید:
> `rm -rf /opt/aop/releases/*/.git` (ریلیزها با `git archive` هم ساخته می‌شوند و `.git` ندارند).

---

## ۱-ج) همه‌چیز با گوشی و Termius (بدون کامپیوتر، بدون توکن)

### بارگذاری فایل پروژه
1. در مرورگر گوشی وارد `github.com` شوید → مخزن `MrOsram/LaLaMoz` → شاخهٔ مورد نظر →
   **Code ▾ → Download ZIP**. (اگر مخزن خصوصی است، باید با همان حساب لاگین باشید.)
2. در Termius: به سرور وصل شوید → آیکون **SFTP** → مسیر `/root` → **Upload** →
   فایل `LaLaMoz-*.zip` را از `Downloads` گوشی انتخاب کنید.
3. در ترمینال Termius (root):

```bash
cd /root && ls -lh *.zip
unzip -l LaLaMoz-main.zip | head        # اختیاری: بررسی سالم بودن آرشیو
```

### نصب
چون هنوز هیچ نسخه‌ای روی سرور نیست، ساده‌ترین راه این است که ZIP را همان‌جا باز کنید و
نصب را از داخل آن اجرا کنید (اسکریپت `from-zip.sh` بعد از اولین نصب در
`/opt/aop/current/deploy/` در دسترس خواهد بود):

```bash
# راه ۱ (ساده‌ترین): ZIP را باز کنید و مستقیم نصب کنید
mkdir -p /root/z && cd /root/z && unzip -oq /root/LaLaMoz-main.zip
cd LaLaMoz-* && sudo bash deploy/install.sh
```

```bash
# راه ۲: از دفعهٔ بعد به‌صورت تک‌فرمانی
sudo bash /opt/aop/current/deploy/from-zip.sh /root/LaLaMoz-main.zip
```

> در راه ۱ همان `install.sh` همهٔ کارها (دیتابیس، `.env`، venv، migrate، Gunicorn، Nginx،
> بکاپ) را انجام می‌دهد و یک کپی کامل در `/opt/aop/releases/<تاریخ>` می‌گذارد؛ داشتن پوشهٔ
> `/root/z` بعد از نصب لازم نیست و می‌توانید پاکش کنید.

### نکات مخصوص گوشی
- **نصب چند دقیقه طول می‌کشد** (`pip install` و `apt-get`) و ممکن است اتصال گوشی قطع شود.
  برای اینکه نصب با قطع‌شدن SSH نمیرد، آن را داخل `tmux` اجرا کنید:
  ```bash
  apt-get install -y tmux
  tmux new -s install
  sudo bash deploy/install.sh        # اگر قطع شد: tmux attach -t install
  ```
- **صفحه‌کلید گوشی:** دستورهای بلند را با `nano` بنویسید یا از paste استفاده کنید؛
  کاراکترهای `«»` و فارسی را داخل دستور نگذارید.
- **مشاهدهٔ لاگ طولانی:** `journalctl -u aop-gunicorn -n 50 --no-pager` (کلید `q` برای خروج).
- **کپی/پیست در Termius:** دکمهٔ کلیپ‌بورد در نوار بالای ترمینال؛ برای `sudo`
  رمز root را یک‌بار وارد کنید.
- **اگر SFTP وصل نشد:** `su -` لازم نیست؛ با همان کاربر root آپلود کنید. اگر باز هم نشد،
  از `scp` روی گوشی با اپ دیگری، یا از `curl -O <لینک>` استفاده کنید.

## ۱-د) «سایت بالا نیست / باگ دارد» → دکتر

از نسخهٔ فعلی، یک اسکریپت تشخیص وجود دارد که خودش علت را پیدا می‌کند و موارد بی‌خطر را
خودش درست می‌کند (هیچ داده‌ای را پاک نمی‌کند):

```bash
sudo bash /opt/aop/current/deploy/doctor.sh --domain lalamoz.ir
# نسخهٔ فعلی: اولین بار از داخل پوشهٔ ZIP هم قابل اجراست
#   cd /root/z/LaLaMoz-* && sudo bash deploy/doctor.sh
```

خروجی برای هر مورد `OK / WARN / FAIL` می‌دهد: سرویس‌ها، `nginx -t`، وجود
`sites-enabled/aop.conf`، تداخل `default_server`، کامل‌بودن فایل‌های فرانت‌اند، دسترسی
`www-data` به فایل‌ها، پاسخ `/` و `/api/v1/health/`، `ALLOWED_HOSTS`، اتصال به PostgreSQL
و تعداد جدول‌ها، فایروال و RAM/دیسک.

پیام‌های رایج و معنی‌شان:

| پیام دکتر | معنی | رفع |
|---|---|---|
| `GET / پاسخی نداد (اتصال بسته شد)` | Nginx بالا نیست یا پورت ۸۰ اشغال/مسدود است | `systemctl restart nginx` + بخش ۹ همین سند |
| `GET / → 403` | مجوز فایل یا `deny` شدن مسیر | `chmod -R a+rX /opt/aop/current` |
| `GET / → 404` | `root` اشتباه | باید `root /opt/aop/current;` باشد (خود `install.sh` می‌نویسد) |
| `GET /api/health → 502` | Gunicorn بالا نیست | `journalctl -u aop-gunicorn -n 60` |
| `GET /api/health → 400` | `ALLOWED_HOSTS` | دکتر خودش IP را اضافه می‌کند |
| `ورود به دیتابیس ناموفق` | مالکیت schema | `sudo -u postgres psql -d aop -c 'ALTER SCHEMA public OWNER TO aop;'` |
| `جدول‌ها ساخته نشده‌اند` | migrate اجرا نشده | `cd /opt/aop/current/backend && sudo -u aop /opt/aop/venv/bin/python manage.py migrate` |

## ۲) تأیید اینکه سایت روی IP بالا آمده

روی سرور:

```bash
curl -s http://127.0.0.1/api/v1/health/
# {"status": "ok", "db": true, "version": "1.0.0", "auth": "required", "ai_proxy": false}

systemctl status aop-gunicorn --no-pager -l | head -12
systemctl is-active nginx postgresql
ss -lntp | grep -E ':80|:8001'      # Nginx روی 80، Gunicorn روی 8001
```

از گوشی/کامپیوتر: `http://SERVER_IP/` → صفحهٔ ورود/ثبت‌نام باید بیاید.
اگر نیامد:

```bash
tail -50 /var/log/nginx/aop.error.log
journalctl -u aop-gunicorn -n 80 --no-pager
```

خطاهای رایج:

| نشانه | علت | راه‌حل |
|---|---|---|
| `502 Bad Gateway` | Gunicorn بالا نیست | `journalctl -u aop-gunicorn -n 50` |
| `DisallowedHost` | `ALLOWED_HOSTS` بدون IP | در `.env` IP را اضافه کنید و `systemctl restart aop-gunicorn` |
| `CSRF verification failed` | `CSRF_TRUSTED_ORIGINS` خالی | `http://SERVER_IP` را اضافه کنید |
| صفحهٔ سفید/۴۰۴ | ریلیز ناقص | `ls /opt/aop/current` و دوباره `install.sh` |

---

### بستن ثبت‌نام عمومی (اختیاری)

اگر می‌خواهی فقط خودت حساب داشته باشی:

```bash
sudo nano /opt/aop/shared/.env      # ALLOW_SIGNUP=false
sudo systemctl restart aop-gunicorn
```

تب «ساخت حساب» در صفحهٔ ورود خودکار پنهان می‌شود و endpoint ثبت‌نام 403 می‌دهد
(`/api/v1/health/` مقدار `registration: false` را برمی‌گرداند).

## ۳) ساخت ادمین و اولین ورود

```bash
sudo -u aop bash -c 'set -a; source /opt/aop/shared/.env; set +a; \
  cd /opt/aop/current/backend && /opt/aop/venv/bin/python manage.py createsuperuser'
```

- `/admin/` برای مدیریت، صفحهٔ اصلی سایت برای ثبت‌نام کاربر عادی.

---

## ۴) دامنه + HTTPS (وقتی دامنه آماده شد)

رکورد `A` دامنه را به IP سرور بدهید، سپس:

```bash
sudo bash /opt/aop/current/deploy/setup-domain.sh example.com you@example.com
# یا بدون www:
sudo bash /opt/aop/current/deploy/setup-domain.sh example.com you@example.com --no-www
# اگر فعلاً فقط IP دارید (HTTP):
sudo bash /opt/aop/current/deploy/setup-domain.sh --ip-only
```

این اسکریپت `ALLOWED_HOSTS`/`CSRF_TRUSTED_ORIGINS`/SSL را ست می‌کند، `server_name` را در
Nginx می‌نویسد، گواهی Let's Encrypt می‌گیرد و HTTP→HTTPS را فعال می‌کند.

---

## ۵) کلید AI (اختیاری، سمت سرور)

```bash
sudo nano /opt/aop/shared/.env
#   AI_PROXY_ENABLED=1
#   AI_UPSTREAM_KEY=...کلید واقعی...
sudo systemctl restart aop-gunicorn
curl -s https://example.com/api/v1/health/    # انتظار: "ai_proxy": true
```

---

## ۶) به‌روزرسانی بعدی

**دستی (امن، با بکاپ و rollback خودکار):**

```bash
# روی کامپیوتر خودتان
git archive --format=tar.gz -o /tmp/lalamoz.tar.gz HEAD
scp /tmp/lalamoz.tar.gz root@SERVER_IP:/opt/aop/incoming/
# روی سرور
sudo bash /opt/aop/current/deploy/update.sh /opt/aop/incoming/lalamoz.tar.gz
```

**خودکار (merge در GitHub = انتشار روی VPS):** یک‌بار روی سرور
`sudo bash /opt/aop/current/deploy/setup-ci-deploy.sh <deploy_key.pub>` و بعد در GitHub
Variable `VPS_DEPLOY_ENABLED=true` + Secretهای `VPS_HOST`, `VPS_USER=aopdeploy`,
`VPS_SSH_KEY`. راهنما: [ci-cd.md](ci-cd.md).

---

## ۷) بکاپ

```bash
sudo bash /opt/aop/current/deploy/backup.sh --tag manual   # فایل در /var/lib/aop/backups
sudo bash /opt/aop/current/deploy/restore.sh <file>       # بازیابی
systemctl list-timers | grep aop-backup                    # تایمر روزانه
```
بکاپ را روی همان دیسک تنها نگذارید؛ یک نسخه با `rsync`/ابری بیرون ببرید.

---

## ۸) ترتیب کاری که «باقی‌مانده»های گزارش شما را می‌بندد

| مورد گزارش شما | با این کار بسته می‌شود |
|---|---|
| دریافت نسخه جدید پروژه از GitHub | مرحلهٔ ۱ (B یا A) |
| ایجاد و پیکربندی دیتابیس | `install.sh` مرحلهٔ ۵ |
| تکمیل معماری Backend / راه‌اندازی APIها | `install.sh` مراحل ۴، ۷، ۸ (بک‌اند کامل است) |
| اتصال Frontend به Backend | خودکار: همان origin، `/api/v1/...` |
| تنظیم Nginx | `install.sh` مرحلهٔ ۹ |
| اتصال دامنه + HTTPS | مرحلهٔ ۴ (`setup-domain.sh`) |
| راه‌اندازی خودکار سرویس‌ها | systemd در مرحلهٔ ۸ (`enable --now`) |
| سیستم بکاپ | تایمر بکاپ مرحلهٔ ۸ + مرحلهٔ ۷ این سند |
| تست امنیت/عملکرد/پایداری | `python3 scripts/audit_security.py` و چک‌لیست [vps-quickstart.md](vps-quickstart.md) بخش ۷ |

---

## ۹) اگر `install.sh` جایی خطا داد

خطا را همین‌جا بفرستید (بدون کلیدها و رمزها). سه خطای رایج و پیش‌گیری‌شده:

- **`Permission denied` در نصب pip** → در نسخهٔ فعلی venv با مالک `aop` ساخته می‌شود
  (باگ قبلی که تست و اصلاح شد).
- **`permission denied for schema public`** → با PostgreSQL 15+ مالکیت schema را بدهید:
  `sudo -u postgres psql -d aop -c 'ALTER SCHEMA public OWNER TO aop;'`
- **`nginx: duplicate default server`** → اگر سایتی از قبل `default_server` دارد:
  `sudo rm -f /etc/nginx/sites-enabled/default` و `sudo nginx -t && sudo systemctl reload nginx`

---

## ۱۰) «ثبت‌نام با آنبوردینگ است» — سیاست حساب در نسخهٔ فعلی

- در رابط کاربری **هیچ مودال ورود/ثبت‌نام و هیچ چیپ/پنل حساب** وجود ندارد.
  `auth-gate.js` و `auth.css` حذف شده‌اند.
- حساب کاربری از مسیر API ساخته/اداره می‌شود (`/api/v1/auth/...`)؛ برای خودتان
  `createsuperuser` و برای کاربر عادی، ساخت حساب از پنل ادمین یا API.
- `account-sync.js` فقط اگر کوکی نشست معتبر از قبل باشد همگام‌سازی را بی‌صدا ادامه
  می‌دهد؛ در غیر این صورت هیچ درخواستی نمی‌فرستد و همه‌چیز محلی می‌ماند
  (`/api/v1/health/` مقدار `auth: "required"` را نشان می‌دهد).
- **نشست بی‌پایان (فعال است):** عمر نشست از env خوانده می‌شود، نه از کد. مقدار
  `SESSION_COOKIE_AGE=315360000` (۱۰ سال) در `/opt/aop/shared/.env` و در قالب `install.sh`
  هست؛ `SESSION_SAVE_EVERY_REQUEST=True` هم انقضا را لغزان می‌کند. هر دیپلوی خودکار مرحلهٔ
  «نشست بی‌پایان» را اجرا می‌کند: مقدار `.env` را ست و **نشست‌های زندهٔ دیتابیس را — حتی
  با `expire_date` چهارده‌روزه — تمدید** می‌کند. بازبینی سریع:
  `curl -s http://127.0.0.1/api/v1/health/ | python3 -m json.tool | grep session_days`
  (باید `3650` باشد). برای برگشت به ۱۴ روز: `SESSION_COOKIE_AGE=1209600` و
  `sudo bash /opt/aop/current/deploy/session-eternal.sh --age 1209600`.
- اگر مرورگر گوشی به هر دلیلی کوکی را از دست داد: `sudo bash /opt/aop/current/deploy/session-eternal.sh
  --adopt <username>` یک نشست تازه می‌سازد و مقدار کوکی را چاپ می‌کند (بدون حدس زدن رمز؛
  در حالت عادی هیچ کوکی چاپ نمی‌شود).
- برای بستن کامل ثبت‌نام عمومی: `ALLOW_SIGNUP=false` در `/opt/aop/shared/.env`.
