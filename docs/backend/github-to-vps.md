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
| `VPS_HOST` | ✅ درست؛ پین شدن اتصال و اسکن کلیدها با همین آدرس انجام می‌شود |
| `VPS_SSH_KEY` | ✅ درست؛ کلید خصوصیِ ورود به‌عنوان `root` — `SHA256:0IIrWCVyZZhm3e26ZhZ/PrExmzSvNQypS/6ePO6E+TA` |
| `VPS_HOST_FINGERPRINTS` | ✅ درست؛ شامل هر سه اثرانگشت SHA256 کلیدهای میزبان (`Xp1yqIai…` RSA، `oC7K1iWNP…` ECDSA، `afDMeZSrho…` ED25519) |
| `VPS_SSH_PUBLIC` | ⚠️ **با هیچ کلیدی روی سرور مطابقت ندارد** — نه کلید میزبان، نه کلید ورود، نه `/root/lalamoz_github_deploy.pub`، نه `authorized_keys` مربوط به `aopdeploy` |
| `VPS_SSH_FINGERPRINT` | ⚠️ با هیچ کلیدی روی سرور مطابقت ندارد (احتمالاً اثرانگشت همان کلید عمومیِ بالا) |

یعنی فرض اولیهٔ «کلید عمومی دیپلوی است، نه کلید میزبان» تنها نیمی از ماجرا بود: آن کلید
**حتی کلید دیپلوی هم نیست**؛ یک جفت‌کلید قدیمی/بی‌ربط است. چیزی هم خراب نمی‌کند، چون:

1. اثرانگشت درست (`VPS_HOST_FINGERPRINTS`) موجود است،
2. هر دو اسکریپت ابتدا کلیدهای زندهٔ سرور را با `ssh-keyscan` می‌گیرند و اتصال را روی
   همان‌ها پین می‌کنند، و اثرانگشت‌ها فقط **تأیید** می‌شوند.

اصلاح انجام‌شده: منطق اثرانگشت حالا اولین مقدار **غیرتهی و درست** را از میان
`VPS_HOST_FINGERPRINTS` / `VPS_SSH_FINGERPRINT` می‌خواند، چند مقدار (با `,` یا خط جدید)
را می‌پذیرد و اگر **حتی یکی** مطابق باشد پینینگ را موفق می‌داند؛ در غیر این صورت فقط
هشدار می‌دهد و روی کلیدهای تازه‌اسکن‌شده ادامه می‌دهد.

> می‌توانی `VPS_SSH_PUBLIC` و `VPS_SSH_FINGERPRINT` را با خیال راحت از Secrets حذف کنی؛
> هیچ بخشی از پایپ‌لاین به آن‌ها نیاز ندارد.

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
