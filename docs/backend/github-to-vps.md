# مسیر انتشار: از GitHub تا سایت (وضعیت پس از مهاجرت مخزن)

> این سند وضعیت واقعی سرور و مخزن را در **۱۴۰۵/۱۰/۰۴ (2026-12-25)** ثبت می‌کند؛
> هر جا عدد یا SHA آمده، از خروجی زندهٔ سرور گرفته شده است.

## ۱) خلاصهٔ یک‌خطی

```
push / merge روی main ──► تایمر سرور (هر ۱۵ دقیقه) ──► pull-latest.sh ──► update.sh
                                                                          ├─ بکاپ دیتابیس (predeploy)
                                                                          ├─ migrate + collectstatic
                                                                          ├─ restart aop-gunicorn
                                                                          ├─ بررسی سلامت ۶۰ ثانیه
                                                                          └─ در شکست: بازگشت خودکار کد
```

هیچ کلید یا توکنی روی سرور لازم نیست: آرشیو شاخه از `codeload.github.com` عمومی گرفته می‌شود.

## ۲) چیزی که شکسته بود

| نشانه | علت ریشه‌ای | وضعیت |
|---|---|---|
| سایت با تغییرات GitHub به‌روز نمی‌شد | `deploy/pull-latest.sh` پیش‌فرض `REPO="MrOsram/LaLaMoz"` داشت و آن مخزن حذف/منتقل شده است → `curl (22) 404` | ✅ اصلاح شد |
| `aop-pull-latest.timer` هر ۱۵ دقیقه قرمز می‌شد | همان ۴۰۴؛ `deploy-source.env` روی سرور **وجود نداشت** تا مقدار پیش‌فرض را بازنویسی کند | ✅ `deploy-source.env` نوشته شد |
| مخزن GitHub کد کامل نداشت | مخزن از یک اسنپ‌شات قدیمی (۲۵۲ فایل) پر شده بود، در حالی که نسخهٔ زندهٔ سرور ۹۷۹ فایل داشت (۷۳۴ فایل غایب، ۱۲۷ فایل قدیمی) | ✅ کل درخت زنده وارد و merge شد |

اثبات اصلاح (از لاگ اجرای `VPS bootstrap → source`):

```
REPO=lLeMatl/LaLaMoz
BRANCH=main
@@ CODELOAD   http=200
@@ CHECK      ↑ نسخهٔ تازه: 75bb0f3a… (نصب: aae192b8…)
```

## ۳) فایل‌های کلیدی روی سرور

| مسیر | نقش |
|---|---|
| `/opt/aop/shared/deploy-source.env` | `REPO=lLeMatl/LaLaMoz` و `BRANCH=main` — منبعِ حقیقتِ تایمر |
| `/opt/aop/shared/deployed-sha` | SHA کامیتی که همین حالا مستقر است |
| `/opt/aop/shared/update-status.json` | وضعیت اتمیک آخرین به‌روزرسانی (خواندنی برای پنل) |
| `/opt/aop/shared/update.log` | لاگ کامل آخرین دیپلوی |
| `/opt/aop/releases/<ts>/` | ریلیزها؛ `current` به آخری اشاره می‌کند (۵ ریلیز آخر نگه داشته می‌شود) |
| `/opt/aop/incoming/` | آرشیوهای ریلیز |
| `/etc/systemd/system/aop-pull-latest.timer` | تور ایمنی هر ۱۵ دقیقه |

## ۴) دستورهای عملیاتی

```bash
# بررسی وضعیت بدون تغییر چیزی (روی سرور)
sudo bash /opt/aop/current/deploy/pull-latest.sh --status   # JSON وضعیت
sudo bash /opt/aop/current/deploy/pull-latest.sh --check    # SHA تازه در برابر نصب‌شده

# دیپلوی فوری همان main
sudo bash /opt/aop/current/deploy/pull-latest.sh --force

# تغییر مخزن/شاخهٔ منبع
sudo AOP_PULL_REPO=lLeMatl/LaLaMoz bash /opt/aop/current/deploy/setup-auto-pull.sh
```

از سمت GitHub هم می‌توان همین کارها را بدون SSH انجام داد:

| ورک‌فلو | حالت | کار |
|---|---|---|
| **VPS bootstrap (self-update source)** | `status` | فقط گزارش: SHA مستقر، تلاش تایمر، سلامت |
| | `source` | نوشتن `deploy-source.env` + تست دسترسی سرور به `codeload` |
| | `deploy` | `pull-latest.sh --force` + بررسی سلامت |
| **VPS audit (read only)** | — | کلیدها/هشدارها، وضعیت سرویس‌ها، مقایسهٔ sha256 درخت مخزن با سرور |
| **Import LaLaMoz from VPS** | `discover` / `import` | پیدا کردن و آوردن کد از سرور به مخزن |

## ۵) دربارهٔ کلیدها و Secretها (نتیجهٔ دیباگ)

همهٔ ادعاهای این جدول با اجرای زندهٔ `VPS audit` و مقایسهٔ اثرانگشت‌ها روی خود سرور تأیید شده‌اند:

| Secret | وضعیت واقعی |
|---|---|
| `VPS_HOST` | ✅ درست؛ میزبان و پورت برای اسکن و اتصال یکسان هستند |
| `VPS_SSH_KEY` | ✅ درست؛ کلید خصوصیِ ورود به‌عنوان `root` — `SHA256:0IIrWCVyZZhm3e26ZhZ/PrExmzSvNQypS/6ePO6E+TA` |
| `VPS_HOST_FINGERPRINTS` | ✅ درست؛ شامل هر سه اثرانگشت SHA256 کلیدهای میزبان (`Xp1yqIai…` RSA، `oC7K1iWNP…` ECDSA، `afDMeZSrho…` ED25519) |
| `VPS_SSH_PUBLIC` | ❌ دیگر برای پینینگ استفاده نمی‌شود؛ مقدار قدیمی با هیچ کلید میزبان/ورودی مطابقت ندارد |
| `VPS_SSH_FINGERPRINT` | ⚠️ نام قدیمی اثر انگشت؛ فقط زمانی پذیرفته می‌شود که با یکی از کلیدهای میزبان اسکن‌شده مطابقت داشته باشد. مقدار فعلی با هیچ کلید میزبان مطابقت ندارد |

برای اتصال امن، یکی از این دو Secret ترجیحی لازم است (نام‌های قدیمی اثر انگشت نیز به‌عنوان
alias پذیرفته می‌شوند، به شرط مطابقت با کلید میزبان):

- `VPS_HOST_FINGERPRINTS`: چند اثرانگشت SHA256 میزبان، جدا با کاما یا خط جدید؛
- `VPS_SSH_HOST_KEY`: یک کلید عمومی خام OpenSSH از **کلید میزبان** (نه کلید خصوصی و نه
  کلید عمومی ورود).

`VPS_SSH_FINGERPRINT`، `VPS_FINGERPRINT` و `VPS_SSH_HOST_FINGERPRINT` تنها aliasهای
سازگاری هستند؛ هیچ‌کدام trust-on-first-use را فعال نمی‌کنند.

`ssh-keyscan` فقط برای مشاهدهٔ کلید زنده استفاده می‌شود. اگر هیچ کلید اسکن‌شده با
فینگرفینگ تنظیم‌شده مطابقت نداشته باشد، یا کلید عمومی تنظیم‌شده معتبر نباشد، اتصال
متوقف می‌شود؛ fallback به trust-on-first-use وجود ندارد. فقط کلیدهای matching در
`known_hosts` نوشته می‌شوند و `StrictHostKeyChecking=yes` باقی می‌ماند.

> `VPS_SSH_PUBLIC` و `VPS_SSH_PUBKEY` دیگر لازم نیستند و می‌توانید آن‌ها را از Secrets حذف کنید.

## ۶) عیب‌یابی سریع

| نشانه | بررسی |
|---|---|
| سایت به‌روز نمی‌شود | `--check` را ببین؛ اگر «دریافت SHA ناموفق» داد، خروجی سرور به `api.github.com` بسته است |
| `curl: (22) 404` | `deploy-source.env` غلط است یا مخزن خصوصی شده |
| دیپلوی نیمه‌کاره | `update.sh` خودش کد را برمی‌گرداند؛ بکاپ `predeploy-<ts>` با `deploy/restore.sh` |
| تایمر مرده | `systemctl status aop-pull-latest.timer` و `systemctl list-timers | grep aop` |

## ۷) کار باقی‌مانده (اختیاری)

- `deploy-vps.yml` (دیپلوی فوری از خود Actions، بدون انتظار ۱۵ دقیقه) تا وقتی این‌ها ست نشوند
  عمداً خاموش است: Variable `VPS_DEPLOY_ENABLED=true` و Secret `VPS_USER=aopdeploy`
  (یا `root`) و Secret `AI_API_KEY`. توکن فعلی عامل اجازهٔ نوشتن Secret/Variable ندارد،
  پس این سه مورد باید دستی اضافه شوند.
- `deploy-pages.yml` هم منتشر نمی‌کند تا `DEPLOY_PAGES=true` ست شود.
