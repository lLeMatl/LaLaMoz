# گزارش تست‌ها — اجرای واقعی

تاریخ اجرا: ۲۰۲۵-۱۲-۰۴ · محیط: Debian 12 sandbox، Python 3.11، Node 22،
**PostgreSQL 16.2 واقعی** (pgserver)، Chromium واقعی (puppeteer-core + @sparticuz/chromium).
سرور: Django runserver روی `0.0.0.0:8000` با `SERVE_FRONTEND=1` (فرانت + API同源).

> همهٔ نتایج زیر از اجرای واقعی به‌دست آمده‌اند؛ هیچ تستی بدون اجرا «موفق» اعلام نشده.

## ۱) تست‌های بک‌اند (Django) — `manage.py test apps` روی PostgreSQL واقعی
**۴۸ تست، همه OK.**
- `accounts` (۱۷): ثبت‌نام/ورود/خروج، یوزرنیم فارسی، تکراری، رمز ضعیف، ایمیل تکراری،
  پروفایل، پرچم‌های کوکی، تغییر رمز، بازیابی کامل رمز (ایمیل→توکن→تأیید→ورود، توکن یک‌بارمصرف)،
  عدم افشای ایمیل، توکن بد، CSRF اجباری روی login/register/state، throttle ورود (429).
- `appstate` (۲۲): state خالی/roundtrip، نیاز به احراز، تداخل revision (409)، اعتبارسنجی
  (NaN/ساختار/سقف)، rollback اتمی تراکنش، ساخت projectionها، عدم بازسازی بخش تغییریافته،
  فیلترها، CRUD مأموریت/هدف، **جداسازی کامل کاربران**.
- `aiproxy` (۱۰): نیاز به احراز، غیرفعال→503، تزریق کلید سرور، فوروارد کلید کاربر، models،
  عبور خطای بالادست (429)، timeout→504، بالادست نامرتبط→502، **جریان SSE**، JSON بد→400.
  (بالادست: HTTP mock واقعی روی localhost.)
- `core` (۴): health بدون احراز + db، سرو فرانت، مسدودسازی مسیرهای حساس/traversal.

## ۲) تست‌های واحد فرانت‌اند (Node) — ۱۹ تست، همه pass
- `test_api_client.mjs` (۸):同源 بودن، بوت‌استرپ CSRF، 401→رویداد انقضا، حذف درخواست تکراری،
  retry امن GET (نه POST)، تازه‌سازی CSRF در 403، پیام خطای فارسی، رویداد offline/online.
- `test_backend_sync.mjs` (۱۱): هش پایدار (مستقل از ترتیب کلید)، merge، تشخیص دادهٔ معنادار،
  hydration+رویداد storage، push با base_revision، عدم push تکراری، merge در 409،
  import-choice/importLocal، startFresh، **پروکسی AI و حذف کلید جاسازی‌شده**، stop+پاک‌سازی.

## ۳) E2E سطح API — `scripts/e2e_backend.py` روی سرور زنده
**۳۲ بررسی، همه ✅.** شامل: health، سرو فرانت، مسدودسازی مسیر حساس، 401/403، ثبت‌نام،
ذخیره/بازیابی state، projectionها، CRUD مأموریت، 409، خروج/ورود، **ماندگاری داده پس از
logout/login**، جداسازی کاربر دوم، تغییر رمز، پاسخ پروکسی AI.

## ۴) E2E مرورگر واقعی — `scripts/e2e_browser.mjs` (Chromium)
**۱۵ بررسی، همه ✅.**
- ثبت‌نام از دروازهٔ UI (کلیک واقعی روی تب/فرم)
- فعال‌شدن sync پس از ثبت‌نام
- نوشتن localStorage → push خودکار به سرور (revision ≥ 1)
- ریلود → هدایت به index + بوت باندل (`window.AOP.store`) + hydration از سرور
- خروج → بازگشت دروازه + پاک‌سازی محلی (حریم خصوصی)
- ورود مجدد → بازیابی دادهٔ سرور
- کاربر دوم در context جدا → state خالی + عدم دسترسی به مأموریت کاربر اول
- بدون خطای صفحهٔ غیرمنتظره
اسکرین‌شات‌ها: `docs/backend/screenshots/` (آنبوردینگ موبایل ۳۹۰×۸۴۴، اپ دسکتاپ ۱۲۸۰×۸۰۰).

> به‌روزرسانی سیاست محصول: مودال ورود/ثبت‌نام و چیپ حساب حذف شدند؛ «ثبت‌نام» همان
> آنبوردینگ است و همگام‌سازی با `account-sync.js` بی‌صدا انجام می‌شود. اسکرین‌شات قدیمی
> دروازهٔ ورود به همین دلیل از مستندات حذف شد.

## ۵) ماندگاری پس از Restart سرور
سرور متوقف و دوباره شروع شد؛ ورود با کاربر E2E قبلی:
`state survived restart: True (revision 4)`, `quests survived: True`, `health survived: True`.
داده در PostgreSQL باقی ماند (نه در حافظهٔ فرایند).

## ۶) تست‌های موجود repo (بدون رگرسیون)
- `audit_security.py`: **no failures** (هش‌های CSP دست‌نخورده؛ دو navigation sink جدید
  در `auth-gate.js` در NAV_ALLOW مستند شد).
- `ux.py check`: **no failures**.
- باتری CommonJS (۸ فایل): همه pass/SKIP (موارد SKIP نیازمند react/jsdom نصب‌نشده — همان رفتار CI).
- باتری ESM (۴۱ فایل): همه `# fail 0`.
- `audit_network.py --write`: inventory بازتولید شد (فقط متادیتا؛ کلید/URL محرمانه ندارد).

## آنچه در این محیط قابل اجرا نبود (شفاف)
- تست روی **خود VPS تهران**: دسترسی SSH از این سندباکس به سرور شما ممکن نیست (شبکه محدود).
  اسکریپت‌های install/update/backup روی Ubuntu 24.04 واقعی آزمایش نشده‌اند؛ منطق و syntax
  بررسی شده (`bash -n`). باید روی سرور اجرا و تأیید شوند.
- پروکسی AI علیه **بالادست واقعی coarena.ai**: از سندباکس در دسترس نیست؛ با mock واقعی
  تست شد. روی سرور باید با کلید واقعی یک‌بار آزمایش شود.
- تست بار/استرس واقعی و Lighthouse میدانی روی دستگاه واقعی: انجام نشده (`unfinished.md`).
- گواهی SSL واقعی: نیاز به دامنه دارد؛ راهنما آماده است.

## ۲۰۲۶-۱۲-۰۴ — پس از پاک‌سازی «آماده‌سازی VPS»

| بررسی | نتیجه |
|---|---|
| `python3 scripts/audit_security.py` | ✅ no failures |
| `python3 scripts/ux.py check` | ✅ no failures (همان WARNهای قبلی) |
| `python3 scripts/update_voice_inventory.py --check` | ✅ تازه‌سازی شد و همگام است |
| Node CJS (`scripts/test_*.js`) | ✅ همه پاس |
| Node ESM (`scripts/test_*.mjs`) | ✅ همه پاس (۱۲ تست همگام‌سازی، شامل رگرسیون «بدون کلید در باندل») |
| Django `manage.py check` + `makemigrations --check` | ✅ بدون تغییر مدل |
| `manage.py test apps` | ✅ ۴۸ تست OK |
| `bash -n deploy/*.sh` | ✅ سینتکس سالم |

> تست مرورگری (Puppeteer) در این محیط اجرا نشد: دانلود Chromium در سندباکس مسدود است.
> آزمون دستی دود: Django dev server صفحات `index.html`/`aop-entry.html`، `ai-key-store.js`،
> `workout-core.js` را ۲۰۰ و فایل حذف‌شدهٔ `workout-core.json` را ۴۰۴ برگرداند.
