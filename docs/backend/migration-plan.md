# برنامهٔ مهاجرت: از سایت استاتیک به وب‌اپلیکیشن داینامیک

تاریخ: ۲۰۲۵-۱۲-۰۴ · مقصد: VPS Ubuntu 24.04 LTS · 2 vCPU / 4GB RAM / 60GB SSD · تهران THR-DC16

## ۱) موجودی کامل وضعیت فعلی (Audit)

### صفحات
| فایل | نقش | وضعیت داده |
|---|---|---|
| `index.html` | داشبورد اصلی (اپ React باندل‌شده در `app.js`) | همهٔ داده‌ها در `localStorage["aop.state.v1"]` |
| `aop-entry.html` | آنبوردینگ (نام، تلفن، جنسیت، قد/وزن/سن، هدف، رژیم، فعالیت…) | پیش‌نویس در `aop_onboarding_v1`؛ نتیجهٔ نهایی با `syncToApp()` در همان `aop.state.v1` نوشته می‌شود |
| `index-25-1.html` | نسخهٔ قدیمی — **دست‌نخورده می‌ماند** (فایل ممنوعه طبق AGENTS.md) | — |

### ساختار state (منبع یگانهٔ حقیقت در فرانت‌اند)
`aop.state.v1` شامل: `profile`, `economy` (xp/coins/ledgers), `attributes`, `classState`,
`quests[]`, `goals[]`, `dungeons[]`, `skills{}`, `achievements[]`, `inventory[]`,
`health{date→{water,sleep,meals[],workouts[]}}`, `mind{nodes[],edges[]}`, `memory`,
`suggestions`, `reports`, `chat[]`, `pending`, `buffs`, `levelUps`, `settings`.

- ذخیره‌سازی: `AopPersistNow()` (دی‌بانس ۲۲ms) + `pagehide/beforeunload` + همگام‌سازی بین تب‌ها با رویداد `storage`.
- API عمومیِ store: `window.AOP.store = {get, subscribe, update, reset}`.
- کلیدهای کمکی: `aop.booted`, `aop.update.attempt`, `aop.browser-guidance.dismissed`,
  `aop.appearance.corners.v1`, `aop.week.metrics.v1` (کش/تنظیمات موقت — مجاز در localStorage)،
  `aop.coarena.key.v2` در **sessionStorage** (کلید AI واردشده توسط خود کاربر).

### ارتباطات شبکه‌ای فعلی
- AI: `fetch("https://coarena.ai/api/v1/models")` و `fetch(.../chat/completions)` — غیرجریانی، با `Authorization: Bearer`.
- ترجمهٔ صوتی: `translate.google.com` (مستقل از دادهٔ کاربر).
- هیچ بک‌اند اختصاصی وجود ندارد؛ ثبت‌نام/ورود واقعی وجود ندارد (آنبوردینگ فقط پروفایل محلی است).

### فرم‌ها و قابلیت‌های وابسته به دادهٔ ماندگار
آنبوردینگ، مأموریت‌ها (CRUD)، پروژه/اهداف، سیاه‌چال‌ها، مهارت‌ها، سلامت (آب/خواب/خوراک/تمرین)،
نقشهٔ ذهنی، حافظهٔ AI، چت، تنظیمات ماژول‌ها/اهداف سلامت، اقتصاد XP — **همه** در state سند.

## ۲) معماری مقصد

```
مرورگر (Vanilla JS فعلی + لایهٔ API جدید)
        │  same-origin /api/v1/*  (Session Cookie + CSRF)
        ▼
Nginx ── فایل‌های استاتیک فرانت (repo root) با کش/ gzip
   └── proxy → Gunicorn (gthread, 3 worker × 4 thread) → Django 5.2 + DRF
                                   └── PostgreSQL 16 (unix socket)
```

- **بدون Redis/Celery** در فاز فعلی (نیاز واقعی نیست؛ throttle/session روی DB/حافظهٔ محلی).
- بودجهٔ RAM: Gunicorn ≈ ۵۵۰MB، PostgreSQL ≈ ۷۰۰MB (shared_buffers=512MB)، Nginx ≈ ۳۰MB، سیستم ≈ ۴۰۰MB → حاشیهٔ امن ~۲GB.

### چرا «State Document + Projection»؟
منطق تجاری اپ (الگوریتم‌های تمرین، XP، ناوبری…) طبق قرارداد پروژه نباید بازنویسی شود.
بنابراین:
1. **`AppState`**: سند JSON کامل هر کاربر در PostgreSQL با `revision` (کنترل هم‌زمانی خوش‌بینانه).
   کل اپ بدون تغییر منطق، چندکاربره و ماندگار می‌شود.
2. **جداول رابطه‌ای Projection**: `Quest`, `Goal`, `HealthDay`, `MindNode`, `MindEdge` با
   FK/Index/Constraint که در همان تراکنشِ ذخیره از سند ساخته می‌شوند → APIهای REST مستقل،
   گزارش‌گیری، ادمین و توسعهٔ آینده.
3. **APIهای CRUD مستقل** (`/quests`, `/goals`) از همان سرویس مشترک استفاده می‌کنند (بدون منطق تکراری).

## ۳) لایهٔ اتصال فرانت‌اند (بدون فریم‌ورک جدید)

| فایل جدید | مسئولیت |
|---|---|
| `assets/js/api-client.js` | کلاینت مرکزی: CSRF، نشست، تایم‌اوت، retry امن، حذف درخواست تکراری، رویدادهای offline/auth-expired |
| `assets/js/backend-sync.js` | رهگیری نوشتن `aop.state.v1` → push دی‌بانس‌شده؛ pull در بوت/بازگشت به تب؛ merge در تداخل revision؛ رهگیری fetch هوش مصنوعی → پروکسی同源 |
| `assets/js/auth-gate.js` + `assets/css/auth.css` | دروازهٔ ورود/ثبت‌نام/بازیابی رمز، پنل حساب، خروج، وضعیت همگام‌سازی — فارسی RTL مطابق تم فعلی |

- `app.js` و منطق تجاری **تغییر نمی‌کنند**؛ hydration از مسیر رسمی خود اپ (رویداد `storage` / `AOP.store`) انجام می‌شود.
- کلیدهای AI: **هیچ کلیدی در باندل نیست** (کلید جاسازی‌شده حذف شد). با فعال‌بودن پروکسی،
  ترافیک AI به `/api/v1/ai/*` می‌رود، هدر Authorization کلاینت حذف و کلید سرور از env اضافه می‌شود.
  کلید شخصی اختیاری کاربر در `sessionStorage` می‌ماند (`assets/js/ai-key-store.js`).
  چرخش کلید قدیمی در پنل سرویس = اقدام مالک (در `unfinished.md`).
- میزبانی GitHub Pages/آفلاین: اگر `/api/v1/health/` در دسترس نباشد، اپ مثل قبل محلی کار می‌کند (حالت اعلام‌شده، نه پنهان).

## ۴) احراز هویت و امنیت
Session Authentication (کوکی HttpOnly + SameSite=Lax + Secure در production) + CSRF header.
ثبت‌نام/ورود/خروج، تغییر رمز، بازیابی رمز با ایمیل (توکن جنگو)، throttle روی login/register/AI،
جداسازی کامل دادهٔ کاربران (هر کوئری `user=request.user`)، بدون کلید محرمانه در فرانت.

## ۵) استقرار
`deploy/install.sh` (نصب یک‌باره)، `deploy/update.sh` (ریلیز + بکاپ قبل از migrate + rollback کد)،
`backup.sh`/`restore.sh` + systemd timer، GitHub Actions: `backend-ci.yml` (تست با PostgreSQL واقعی)
و `deploy-vps.yml` (push-based: بیلد در GitHub و ارسال با SSH به سرور — مناسب سرور تهران که ممکن است به GitHub دسترسی مستقیم نداشته باشد).

## ۶) ترتیب اجرا
1. بک‌اند (accounts/appstate/aiproxy/core) + migrationها + تست‌ها ←
2. لایهٔ فرانت + دروازهٔ ورود ←
3. فایل‌های استقرار + CI/CD ←
4. تست واقعی (PostgreSQL واقعی در سندباکس + E2E سطح API + تست‌های موجود repo) ←
5. گزارش تست و فهرست موارد ناتمام.
