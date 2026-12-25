# LaLaMoz

> نام نمایشیِ پلتفرم **LaLaMoz** است (پیش‌تر «-»، «Aldera» و پیش‌تر از آن «AOP — Arman of Polaris»).
> **لوگو حذف شده است**: هیچ تصویر نشانه‌ای در رابط کاربری نیست و برند فقط با نام متنی «LaLaMoz»
> (و در ورود/آنبوردینگ با تیتر متنی) نمایش داده می‌شود. آیکون‌های PWA (نصب روی صفحهٔ اصلی)
> جدا از لوگوی برند هستند و دست‌نخورده ماندند. شناسه‌های داخلی عمداً بدون تغییر مانده‌اند (`window.AOP*`، کلاس‌های `.aop-*`، فایل‌های `assets/js/aop-*.js`، کلیدهای ذخیره‌سازی `aop.state.v1`/`aop.booted`، تگ‌های `(از ورود AOP)` ) تا پروفایل‌های ذخیره‌شده، مسیرها و تست‌های موجود نشکنند.

فرانت‌اند همچنان بدون build است و از ریشهٔ ریپو سرو می‌شود (`index.html` نقطهٔ ورود)،
اما پروژه اکنون یک **بک‌اند Django + PostgreSQL** دارد و به‌صورت وب‌اپلیکیشن داینامیک
چندکاربره اجرا می‌شود (احراز هویت، ذخیرهٔ دائمی دادهٔ هر کاربر، API واقعی).
اگر بک‌اند در دسترس نباشد (مثلاً GitHub Pages)، اپ مثل قبل محلی کار می‌کند.

The frontend is still build-free, but the project now ships a **Django + PostgreSQL backend**
and runs as a multi-user dynamic web app (auth, per-user persistent data, real APIs).
Without a reachable backend (e.g. GitHub Pages) the app falls back to local-only mode.

## بک‌اند / Backend (Django 5.2 + DRF + PostgreSQL)

```bash
cd backend
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
# توسعه با SQLite (سریع):
python manage.py migrate && python manage.py runserver 0.0.0.0:8000
# یا PostgreSQL واقعی در سندباکس: python dev_db.py  (نیازمند requirements-dev.txt)
```

- معماری: `AppState` (سند JSON هر کاربر با revision) + جدول‌های رابطه‌ای Projection
  (`Quest`, `Goal`, `HealthDay`, `MindNode`, `MindEdge`) + CRUD مستقل.
- فرانت‌اند بدون تغییر منطق تجاری، از طریق `assets/js/api-client.js` + `backend-sync.js` +
  `account-sync.js` به API وصل می‌شود (Session + CSRF). مودال ورود/ثبت‌نام وجود ندارد؛
  ثبت‌نام همان آنبوردینگ است و همگام‌سازی بی‌صدا انجام می‌شود.
- طراحی و محتوا: **[docs/design/](docs/design/)** —
  [پرامپت موتور تمدن](docs/design/civilization-engine-prompt.md) (بازی بازتاب زندگی واقعی).
- مستندات کامل: **[docs/backend/](docs/backend/)** —
  [API](docs/backend/api.md) · [نصب Ubuntu 24.04](docs/backend/install-ubuntu-24.04.md) ·
  [دامنه/SSL](docs/backend/domain-ssl.md) · [استقرار/CI-CD](docs/backend/deployment.md) ·
  [بکاپ/Restore](docs/backend/backup-restore.md) · [امنیت](docs/backend/security.md) ·
  [گزارش تست](docs/backend/test-report.md) · [موارد ناتمام](docs/backend/unfinished.md) ·
  **[راه‌اندازی VPS + دامنه](docs/backend/vps-quickstart.md)**
- استقرار VPS: `sudo bash deploy/install.sh` · دامنه/SSL: `deploy/setup-domain.sh` ·
  آماده‌سازی دیپلوی خودکار: `deploy/setup-ci-deploy.sh` ·
  **merge به `main` = انتشار خودکار روی VPS** (`.github/workflows/deploy-vps.yml`) —
  راهنما: [docs/backend/ci-cd.md](docs/backend/ci-cd.md).

## پنل مدیریت / Admin panel

نشانی: `https://<دامنه>/admin/` (روی سرور اصلی: <https://lalamoz.ir/admin/>). فقط خواندنی است و فقط
آمار تجمیعی نشان می‌دهد: شماره‌های ثبت‌شده، ثبت‌نام روزانه، کاربران فعال، مأموریت‌ها، وضعیت و سهمیهٔ
هوش مصنوعی. نام، شماره و نوشتهٔ کاربران عمداً در آن نیست (`backend/apps/core/admin_stats.py`).
دسترسی در `deploy/nginx/aop.conf` به یک IP محدود است؛ از هر IP دیگری پاسخ ۴۰۳ می‌آید.
با هر تغییر `backend/apps/core/static/admin_panel/panel.css` عدد `?v=` را در
`backend/templates/admin/base_site.html` بالا ببرید.

## ساختار / Structure

```
index.html              صفحهٔ اصلی (start-choice → اپلیکیشن)
aop-entry.html          ورود و آنبوردینگ اولیه
index-25-1.html         نسخهٔ قدیمیٔ monolithic — استفاده نمی‌شود، فقط نگه داشته شده
assets/css|js|data|images
assets/fonts            فونت‌های self-hosted: vazirmatn، chakra-petch، katex
assets/data/workout-core.js  دادهٔ برنامهٔ تمرین (تنها نسخهٔ ارسالی؛ دوقلوهای .json حذف شدند)
```

## تیم ایجنت محلی / Local agent team

برای route خودکار promptها به specialistها، اجرای skillها و ابزارهای allowlist‌شده،
و صف پایدار محلی:

```bash
python3 multi-agent/scripts/cli.py doctor
python3 multi-agent/scripts/cli.py assist --task "بررسی و بهبود ..." --plan-only
python3 multi-agent/scripts/cli.py assist --task "بررسی و بهبود ..."             # advisory پیش‌فرض
python3 multi-agent/scripts/cli.py service install                             # Linux systemd --user
python3 multi-agent/scripts/cli.py submit --task "یک prompt برای تیم محلی"
```

پیکربندی و API محلی، اتصال Ahura، skill/tool catalog و محدودیت‌های امن در
**[multi-agent/README.md](multi-agent/README.md)** توضیح داده شده‌اند. اعمال patch باید
با `--apply` صریحاً خواسته شود؛ GitHub PR/merge خودکار نیست.

## اجرای محلی / Local check

```bash
python3 -m http.server 8000
# → http://localhost:8000/
```

## استقرار استاتیک (اختیاری) / Static deploy

استقرار اصلی روی VPS است. این مخزن **عمومی** است و به‌صورت پیش‌فرض چیزی روی GitHub Pages
منتشر نمی‌شود: workflow `.github/workflows/deploy-pages.yml` فقط تست‌های فرانت‌اند را
اجرا می‌کند و job دیپلوی `skipped` است. اگر خواستید نسخهٔ استاتیک (بدون بک‌اند) هم منتشر شود:
`Settings → Variables → Actions → DEPLOY_PAGES=true` و `Pages → Source: GitHub Actions`.
همهٔ مسیرها relative هستند (`./assets/…`) و `.nojekyll` هم موجود است.

## استقرار روی VPS با دامنه / Deploy to a VPS with a domain

مخزن **عمومی** است؛ نصب روی VPS برای میزبانی اختصاصی طراحی شده است.

```bash
# روی سرور (Ubuntu 24.04): نصب کامل روی IP با HTTP
sudo bash deploy/install.sh
# پس از تنظیم رکورد DNS: دامنه + HTTPS + کوکی امن + HSTS در یک فرمان
sudo bash deploy/setup-domain.sh example.com you@example.com
# فقط IP (بدون HTTPS):
sudo bash deploy/setup-domain.sh --ip-only
```

چک‌لیست گام‌به‌گام: **[docs/backend/vps-quickstart.md](docs/backend/vps-quickstart.md)** ·
نسخهٔ کوتاه برای سروری که Ubuntuاش آماده است: **[deploy-now.md](docs/backend/deploy-now.md)**
(انتقال کد، ادمین، کلید AI، به‌روزرسانی بدون قطعی، بکاپ، پذیرش پس از انتشار).

**دیپلوی خودکار (merge = deploy):** یک‌بار `sudo bash deploy/setup-ci-deploy.sh` روی سرور،
سپس ۳ Secret و ۱ Variable در GitHub — از آن پس هر merge به `main` خودکار روی VPS می‌رود:
[docs/backend/ci-cd.md](docs/backend/ci-cd.md).

**بروزرسانی خودکار VPS از GitHub (pull-based، بدون توکن):** سیستمی مستقل که سرور خودش
آخرین کد را از شاخهٔ `main` می‌گیرد و بدون قطعی نصب می‌کند — با وب‌هوک GitHub (HMAC) و
تایمر ایمنی ۱۵ دقیقه‌ای (تریگرها: وب‌هوک، تایمر، یا اجرای دستی روی سرور؛ دکمه‌ای در پنل
مدیریت ندارد). یک‌بار راه‌اندازی: `sudo bash deploy/setup-auto-pull.sh`. راهنما:
[docs/backend/self-update.md](docs/backend/self-update.md).

## ⚠️ نکتهٔ امنیتی / Security

هیچ کلید API‌ای در باندل فرانت‌اند نیست. کلید `coa_…` که پیش‌تر در `assets/js/app.js`
جاسازی شده بود **حذف شده است** و کلید سرویس فقط در `AI_UPSTREAM_KEY` سمت سرور می‌ماند
(پروکسی هم‌دامنه: `/api/v1/ai/*`). کاربر می‌تواند اختیاراً کلید شخصی خودش را در
`sessionStorage` همان نشست بگذارد (`assets/js/ai-key-store.js`).
> اگر آن کلید قدیمی جایی منتشر شده، در پنل سرویس **revoke/rotate** کنید.
جزئیات: [docs/backend/security.md](docs/backend/security.md).

### سیاست امنیتی صفحه / Page security policy

هر دو صفحه (`index.html` و `aop-entry.html`) یک `Content-Security-Policy` به‌صورت meta دارند و
اولین اسکریپت هر صفحه `./assets/js/security-guard.js` است. این نگهبان بازشدن پنجره/تب بیرونی،
جابه‌جایی به دامنهٔ دیگر، تزریق iframe/script خارجی، `<base>`، `meta refresh` و ثبت
service worker بیرونی را مسدود می‌کند؛ مسیرهای داخلی، ریدایرکت آنبوردینگ، بارگذاری به‌روزرسانی،
دانلودهای blob و راهنمای «بازکردن در Chrome» دست‌نخورده می‌مانند. متن سیاست، فهرست دامنه‌های مجاز،
ریسک‌های باقی‌مانده و محدودیت‌های GitHub Pages در
[docs/reports/security-hardening.md](docs/reports/security-hardening.md) آمده است.

اگر متن یک اسکریپت inline در دو صفحه تغییر کند، هش CSP باید بازتولید شود وگرنه همهٔ اسکریپت‌های
inline مسدود می‌شوند:

```bash
python3 scripts/audit_security.py --write-csp   # بازتولید هش‌ها
python3 scripts/audit_security.py               # بررسی (در CI هم اجرا می‌شود)
node scripts/test_security_guard.js             # آزمون سیاست
```

### کنترل با فرمان صوتی فارسی
پس از ورود، پنجرهٔ توضیح و اجازهٔ فرمان صوتی پس از سایر پنجره‌ها در هر ورود یا بارگذاری صفحه نشان داده می‌شود؛ همچنین از فهرست بخش‌ها می‌توانید «کنترل با فرمان صوتی» را باز کنید. تنها پس از انتخاب دکمهٔ فعال‌سازی درخواست میکروفون آغاز می‌شود. فرمان‌های پشتیبانی‌شده داخل پنل فهرست شده‌اند؛ دکمهٔ توقف و عبارت «توقف شنیدن» شنیدن را قطع می‌کنند. با پنهان‌شدن برگه نیز شنیدن قطع می‌شود. تشخیص گفتار وابسته به پشتیبانی مرورگر، مجوز، فارسی و گاهی اینترنت است؛ Chrome و برخی مرورگرها ممکن است صدا را برای پردازش به سرویس خود ارسال کنند. در صورت مسدود بودن مجوز، آن را در تنظیمات مرورگر و دستگاه بررسی کنید. این قابلیت از Web Speech API استفاده می‌کند، نه لب‌خوانی؛ مدل آماده و تأییدشدهٔ لب‌خوانی فارسی در این نسخه وجود ندارد.

فرمان صوتی عبارت‌های متداول فارسی برای رفتن به بخش‌ها، جابه‌جایی صفحه، انتخاب امروز و دیروز در سلامت، و فیلتر وضعیت مأموریت‌ها را می‌شناسد؛ فهرست در تنظیمات فرمان صوتی است. برای پیشگیری از خطا، هنگامی که کادر ورودی یا پنجرهٔ گفتگو فعال است دستورات عادی اجرا نمی‌شوند؛ فرمان‌های مربوط به همان پیش‌نویس صوتی استثنا هستند؛ توقف میکروفون همچنان ممکن است. تفسیر فرمان‌های پشتیبانی‌شده در خود سایت انجام می‌شود و به API هوش مصنوعی نیازی ندارد؛ تشخیص صدای مرورگر ممکن است به اینترنت نیاز داشته باشد. جمله‌های خارج از الگوها تضمین نمی‌شوند. برای ثبت ماموریت، جمله‌هایی مثل «برو به بخش ماموریت برام یه ماموریت جدید ثبت کن» پیش‌نویس را باز می‌کنند. در آن می‌توان با گفتن «عنوان مطالعه»، «توضیح نیم ساعت مطالعه»، «سختی آسان» و «مهلت فردا» فیلدها را پر کرد؛ پس از بازبینی، دکمهٔ ساخت یا عبارت دقیق «تأیید ثبت ماموریت» آن را ثبت می‌کند. «انصراف از ماموریت» پیش‌نویس را می‌بندد؛ زمان و متن تشخیص‌داده‌شده خودکار تفسیر یا تأیید نمی‌شوند. دقت به مرورگر و شرایط صدا وابسته است.

پس از فعال‌سازی، پنل‌ها بسته می‌شوند و دکمهٔ شناور روی محتوا نمی‌ماند. وضعیت و دکمه‌های توقف در منوی بخش‌ها هستند؛ تنظیمات صوت نیز از همان منو باز می‌شود. برای توقف فوری میکروفون می‌توانید «توقف شنیدن» بگویید یا از Ctrl+Shift+M استفاده کنید.

اگر تشخیص گفتار مرورگر در دسترس نباشد یا خطا دهد، در پنل صوتی می‌توان فرمان را نوشت؛ در صورت پشتیبانی صفحه‌کلید دستگاه، دیکتهٔ همان صفحه‌کلید هم قابل استفاده است. این جایگزین میکروفون سایت را روشن نمی‌کند و قوانین تأیید عملیات حساس همچنان برقرارند. Firefox دسکتاپ از نسخهٔ ۱۶۰ قابلیت تشخیص گفتار روی دستگاه دارد، اما پشتیبانی فارسی و رفتار واقعی آن در این پروژه هنوز آزموده نشده است؛ Firefox اندروید طبق مستندات Mozilla از این تشخیص پشتیبانی نمی‌کند.

### انتخاب کنترل‌های صفحه با صدا
پس از فعال‌سازی، نام خوانای دکمه، پیوند، زبانه یا کادر بخش باز را بگویید؛ مثلاً در سلامت «ثبت خوراک» یا «دکمه ثبت خوراک را بزن». کادرهای نوشتن انتخاب می‌شوند تا کاربر مقدار را وارد کند. کنترل‌های پنهان، غیرفعال و محتوای پشت پنجرهٔ باز انتخاب نمی‌شوند. اگر نام چند گزینه یکسان باشد فهرست انتخاب ظاهر می‌شود؛ می‌توانید شمارهٔ گزینه را بگویید. عملیات ناشناخته یا بالقوه تغییردهنده پیش از کلیک تأیید جداگانه می‌خواهند. این کلیک‌ها مصنوعی‌اند و برای بعضی مجوزها، انتخاب فایل، بازشدن منوی بومی و عملیات نیازمند لمس واقعی مرورگر کافی نیستند. متن معمولی که دکمه، پیوند یا کنترل نباشد کلیک‌پذیر نمی‌شود.

در اولین فعال‌سازی میکروفون، آموزش اولیه و آزمون بی‌خطر «آزمایش فرمان» نمایش داده می‌شود؛ آزمون فقط شنیده‌شدن را بررسی می‌کند و اطلاعاتی ثبت نمی‌کند. از تنظیمات صوتی می‌توان آموزش را دوباره باز کرد. وضعیت پایان یا رد آموزش فقط در مرورگر ذخیره می‌شود؛ فعال‌سازی میکروفون همچنان در هر ورود نیاز به انتخاب کاربر دارد.

برای فرمان‌های جابه‌جایی، اگر برداشت اول شناخته نشود، برداشت‌های بسیار مشابه و با اطمینان بالای مرورگر نیز بررسی می‌شوند؛ عملیات حساس، تأییدها و دیکته از این جایگزین استفاده نمی‌کنند. فرمان پس از نتیجهٔ نهایی اجرا می‌شود. شنیدن پیوسته می‌ماند و فرمان یکسان پس از ۰٫۴ ثانیه دوباره پذیرفته می‌شود؛ نتیجهٔ تکراری زودتر از آن نادیده گرفته می‌شود. زمان تشخیص واقعی به مرورگر، شبکه، میکروفون و محیط بستگی دارد.

### گفت‌وگوی صوتی پیوسته (حس چت‌جی‌پی‌تی، همچنان محلی و خصوصی)

دکمهٔ «گفت‌وگوی صوتی» (در نوار دکمه‌های پنل صوتی) یک حالت گفت‌وگوی روان باز می‌کند که روی همان زیرساختِ
خودمیزبان می‌چرخد ولی زنجیره را جریانی می‌کند تا حسِ پاسخ‌گوییِ سریع و طبیعی چت‌جی‌پی‌تی را بدهد:

- **تشخیص (STT)** همچنان با همان سرویس Whisper خودمیزبان روی VPS انجام می‌شود؛ صدا از سرور خارج نمی‌شود.
- **پاسخ مدل جریانی** است (`/api/v1/ai/chat/completions` با `stream:true`)؛ متن هم‌زمان با تولد خوانده می‌شود.
- **صدای آرمان جمله‌به‌جمله و با هم‌پوشانی پخش می‌شود**: به‌محض تکمیل هر جمله، همان‌جا سنتز و پخش
  می‌شود؛ یعنی صدا در حینِ تولیدِ بقیهٔ جواب پخش می‌شود (کلیدِ کم‌شدنِ زمان درک).
- **قطع مکالمه (barge-in)**: در حین پخش، اگر دوباره صحبت کنی، پخش قطع و جریان مدل لغو و بلافاصله گوش
  دادن به ورودی جدید آغاز می‌شود — دقیقاً مثل یک گفت‌وگوی واقعی.
- عبارات «توقف شنیدن»، «بس کن» یا «پایان گفتگو» گفت‌وگو را می‌بندند.

هم‌زمان فقط یک میکروفون فعال است: شروع گفت‌وگوی صوتی، فرمان صوتیِ معمولی را متوقف می‌کند.

**جریان جزئی (partial) آزمایشی — پیش‌فرض خاموش.** برای نمایش متنِ زندهٔ گفتار در حین صحبت (پیش از پایان
جمله)، سرویس صدای سمت سرور را می‌توان با پرچم زیر به یک WebSocket جریانی مجهز کرد. این مسیر کاملاً اختیاری
است و وقتی فعال نباشد، کلاینت خودبه‌خود به همان ترنسکریپت دسته‌ایِ عادی بازمی‌گردد:

```bash
# روی سرور (در کنار سرویس صدای موجود، روی پورت ۸۷۶۶):
ARMAN_STT_WS=1 pip install websockets   # فقط هنگام فعال‌سازی لازم است
ARMAN_STT_WS=1 python service.py
```

سپس در سمت کلاینت (مثلاً در یک اسکریپت بارگذاری یا تنظیمات):

```js
window.AOPVoiceConverseConfig = { streamingStt: true };
```

پروکسی Nginx برای مسیر `wss://…/api/v1/ai/transcribe/ws` در `deploy/nginx/aop.conf` آماده است؛ اگر سرویس
WS اجرا نشده باشد، اتصال رد می‌شود و کلاینت بی‌اثر به حالت دسته‌ای بازمی‌گردد.


### دیکته و نقشهٔ ذهنی
برای شرح خوراک یا فعالیت از دکمهٔ «گفتن شرح» کنار کادر استفاده کنید؛ پس از فعال‌کردن میکروفون، متن را بگویید و برای پایان دکمه یا عبارت «پایان دیکته» را استفاده کنید. برای کادرهای نوشتاری دیگر، ابتدا کادر را انتخاب و «شروع دیکته» بگویید. در حالت دیکته، گفتار به همان کادر افزوده می‌شود و به‌جز فرمان‌های توقف، دستور سایت تلقی نمی‌شود؛ پس از پایان، متن را بررسی کنید. دیکته هنگام خروج از کادر یا برگه متوقف می‌شود و خودکار ثبت یا ارسال فرم انجام نمی‌دهد. کادرهای رمز و اطلاعات حساس پشتیبانی نمی‌شوند. در کادر عددی فقط رقم‌های شناسایی‌شده پذیرفته می‌شوند. تشخیص گفتار مرورگر ممکن است صوت را به سرویس خود بفرستد؛ پیش‌نویس خوراک طبق رفتار موجود برنامه در مرورگر ذخیره می‌شود.

برای فهرست‌های انتخابی، پس از انتخاب فهرست بگویید «گزینه» و نام گزینه؛ تغییر پس از تأیید اعمال می‌شود. در نقشهٔ ذهنی می‌توانید «گره» و نام گره را بگویید و انتخاب را تأیید کنید؛ سپس از دکمه‌های اتصال و «انتقال گره به بالا/پایین/چپ/راست» با فرمان صوتی استفاده کنید. اسکرول فرمان صوتی نرم است و در صورت فعال‌بودن کاهش حرکت، بدون انیمیشن انجام می‌شود. همچنان متن غیرتعاملی، کنترل‌های بومی نیازمند لمس واقعی و تشخیص همهٔ عبارت‌ها تضمین نمی‌شوند.

## Backend, hosting and local profile

The project now has a custom Django + PostgreSQL backend (see `backend/` and
`docs/backend/`). On a server deployment, registration/login is real and every
user's app state is stored per-account in PostgreSQL; the onboarding profile is
part of that synced state. LocalStorage remains only as an offline cache / transient
UI settings. When no backend is reachable (GitHub Pages or offline), the app keeps
its previous local-only behavior and says so — it does not silently lose data.

Legacy server-side support tickets, Telegram forwarding, Turnstile, and D1
registration collection remain removed. Existing external AI/browser services are
unchanged; AI traffic can be routed through the same-origin server proxy.

GitHub Pages remains the supported publishing workflow. Removing repository code
does not delete previously deployed Cloudflare Workers, D1 records, or account
secrets. Disable the old Worker/Git integration and delete the unused resources
in Cloudflare separately if they are no longer wanted.

## Request budget and network audit

See [request optimization report](docs/reports/request-optimization.md) for measured
client changes and network-budget notes. Run `python3 scripts/audit_network.py --write`
to regenerate the credential-free static network inventory. The live web app uses
Django + PostgreSQL for account-backed synchronization; GitHub Pages and offline use
remain local-only fallbacks.

Public workout animation data is also kept in versioned IndexedDB across Chrome
restarts; see [animation cache behavior and limits](docs/workout-animation-cache.md).
