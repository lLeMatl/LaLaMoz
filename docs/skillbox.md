# skillbox — محیط محلی مهارت‌ها

یک ابزار **بدون وابستگی جدید** (فقط Node استاندارد) برای اجرای «مهارت‌ها» (Skills)
روی ریپازیتوری‌های مختلف، با یک CLI و یک رابط وب محلی — همان الگوی «مرورگر محلی»،
تعمیم‌یافته.

## شروع سریع

```bash
node scripts/skillbox/run.mjs list                     # فهرست مهارت‌ها
node scripts/skillbox/run.mjs run repo-health --repo . # اجرا روی ریپوی جاری
node scripts/skillbox/bootstrap.mjs --repair           # آماده‌سازی chromium/al2023
node scripts/skillbox/serve.mjs                        # رابط وب محلی: http://127.0.0.1:4173
```

## معماری

| فایل | نقش |
| --- | --- |
| `scripts/skillbox/skills.mjs` | کشف و اعتبارسنجی `skill.json` |
| `scripts/skillbox/run.mjs` | CLI: `list` · `run` · `scaffold` |
| `scripts/skillbox/serve.mjs` | UI محلی (SSE برای لاگ زنده، loopback-only، cookie `HttpOnly/SameSite=Strict`) |
| `scripts/skillbox/bootstrap.mjs` | بررسی/ترمیم محیط اجرا (chromium، کتابخانه‌ها) |
| `scripts/skills/<name>/` | مهارت‌های داخلی (built-in) |
| `<repo>/.skills/<name>/` | مهارت‌های هر ریپو (روی هم‌نامِ built-in می‌نشیند) |

### قرارداد `skill.json`

```json
{
  "name": "run-tests",
  "title": "اجرای تست‌های ریپو",
  "description": "…",
  "version": 1,
  "entry": "run.mjs",
  "accepts": ["--only <substring>", "--json"],
  "needs": ["node"]
}
```

- `name`: فقط `[a-z0-9-]` و یکتا.
- `entry`: نسبت به پوشهٔ خود مهارت.
- محیط اجرا: `SKILL_NAME`، `SKILL_REPO` (مسیر مطلق)، `SKILLBOX_ROOT`.

### قواعد ریپوی میزبان

مهارت‌ها **فقط می‌خوانند**؛ تنها استثنا `scaffold` است که صریحاً فراخوانی می‌شود و
فقط در `<repo>/.skills/` می‌نویسد. هیچ نصب وابستگی داخل ریپو انجام نمی‌شود
(نصب‌های محیطی در `/tmp` یا `node_modules` ازپیش‌موجود).

## مهارت‌های داخلی (نسخهٔ ۱)

| مهارت | چه می‌کند | خروجی |
| --- | --- | --- |
| `run-tests` | تشخیص الگوی تست (`run_tests.sh` ← `npm test` ← `node --test` ← Django) | کد خروج + `pass/fail` |
| `visual-audit` | اجرای `visual_check.mjs` ریپو (در نبودِ آن: SKIP مؤدبانه) | گزارش هندسه/اسکرین‌شات |
| `onboarding-debug` | ۵ ایجنت تخصصی دیباگ فرانت آنبوردینگ (متن/RTL، کف CSS، جریان/Skip، هندسهٔ fitScreen و عدم برخورد در کرومیوم محلی) | گزارش چند-ایجنتی + JSON |
| `repo-health` | git، فایل‌های بزرگ، TODO، الگوی احتمالی نشت کلید (بدون چاپ مقدار) | گزارش + `--strict` |
| `release-notes` | commitهای اخیر → پیش‌نویس فارسی گروه‌بندی‌شده | markdown |
| `site-e2e` | زنجیرهٔ کامل: مآmock AI + Django (sqlite موقت) + سرور استاتیک/پراکسی + مرورگر | ۹ assertion از «ناشناس بدون کلید، AI وصل است» |
| `context-budget` | کپسول شواهد خروجی‌های بلند/تکراری (شکست‌ها عینی؛ اصل در `.skills/capsules/`) | کپسول + آمار بایت + بازیابی `--retrieve <sha>` |

### site-e2e — الگوی راستی‌آزمایی «AI برای همه»

این مهارت همان ادعای محصول را بدون شبکهٔ بیرونی اثبات می‌کند:

1. مآmock بالادستی AI روی یک پورت محلی (بدون کلید واقعی).
2. Django با `settings.test`، `DATABASE_URL` موقت و `DJANGO_CSRF_TRUSTED_ORIGINS`
   پورت صفحه (وگرنه CSRF=403).
3. سرور استاتیک که `/api/*` را به Django پروکسی می‌کند (هم‌نشینی Origin).
4. مرورگر بدون هیچ کلیدی: `aiProxy=true` ← چیپ «متصل» ← ارسال چت ← پاسخ مآmock.

## افزودن مهارت جدید

```bash
node scripts/skillbox/run.mjs scaffold my-skill --title «عنوان» --repo .
# .skills/my-skill/{skill.json,run.mjs} را ویرایش کن؛ از SKILL_REPO بخوان، بنویس فقط در خروجی
node scripts/skillbox/run.mjs run my-skill --repo .
```

قرارداد در `scripts/test_skillbox.mjs` تست می‌شود (در CI: Backend CI + حلقهٔ ESM
تست‌های `scripts/test_*.mjs` در deploy-pages).

## ریسک‌های شناخته‌شده

- skillbox UI فقط روی loopback bind می‌شود؛ API نیازمند cookie امن SameSite و Origin همان میزبان است. برای دسترسی از LAN عمداً proxy عمومی ارائه نشده است.
- `site-e2e` به `python3` + وابستگی‌های Django و chromium نیاز دارد؛ در نبودشان
  پیام واضح می‌دهد (کد ۱)، نه crash.
- `/tmp` بین نوبت‌ها پاک می‌شود → `bootstrap.mjs --repair` را قبل اجرا اجرا کن.
