# ایجنت‌های محلی LaLaMoz (`scripts/agents/`)

یک CLI چند-ایجنتیِ **فقط-stdlib** (بدون هیچ وابستگی جدیدی) که از ارائه‌دهندهٔ
OpenAI-compatible اصلی پروژه استفاده می‌کند:

- پایهٔ پیش‌فرض: `https://crowllm.com/v1`
- مدل پیش‌فرض: `nemotron-3-ultra-550b-a55b-uncensored:free`
- کلید از `AGENT_API_KEY` یا `CROWLLM_API_KEY` خوانده می‌شود (هر دو از Secret `AI_ENV_FILE`).
- سازگار با OpenAI `chat/completions`

## نقش‌ها (۲۱ ایجنت)

| نقش | نام | کار |
|---|---|---|
| `planner` | برنامه‌ریز | وظیفه → نقشهٔ اجرایی (بدون کد) |
| `builder` | پیاده‌ساز | نقشه/وظیفه → diff کدِ مینیمال |
| `reviewer` | ریویور مستقل | diff → یافته‌های `[P0\|P1\|P2]` بر اساس DoD |
| `qa` | گزارش‌گر تست | لاگ/خروجی دستور → گزارش صادقانه |
| `tester` | تست‌نویس | تغییرات → فایل تست آمادهٔ اجرا (بدون وابستگی جدید) |
| `security` | امنیت‌کار | نقد امنیتی: کلید، CSRF، scope کوئری، CSP |
| `architect` | معمار | تحلیل ساختاری + پیشنهادهای اولویت‌دار |
| `researcher` | پژوهشگر | پرسش کد → پاسخ با استناد به منابع داده‌شده |
| `docs` | مستندساز | تغییرات → متن آمادهٔ درج در مستندات |
| `visual-auditor` | بازرس بصری/هندسه | `visual-shots/report.json` → یافته‌های چیدمان `[P0\|P1\|P2]` |
| `a11y` | دسترس‌پذیری (WCAG) | نقد WCAG 2.2 AA: فوکوس، ARIA، هدف لمسی، حرکت |
| `sync-auditor` | بازرس لایهٔ sync | مرز مسئولیت api-client/backend-sync/account-sync |
| `api-contract` | بازرس قرارداد API | مسیر/متد/خطا/CSRF/مالکیت درخواست از منابع داده‌شده |
| `projection-integrity` | بازرس projection | بازسازی projection فقط از `AppState.data` در همان transaction |
| `release-readiness` | آمادگی انتشار | جمع‌بندی شواهد تست + `?v` + فایل‌های محافظت‌شده + بررسی‌نشده‌ها |
| `perf-auditor` | بازرس کارایی | لاگ/عدد → latency، حجم بایت، رگرسیون کارایی |
| `i18n-auditor` | بازرس فارسی/RTL | یکدستی متن، اعداد، نیم‌فاصله، پیام‌های ۴۲۹ |
| `data-auditor` | بازرس داده/مهاجرت | ایمنی migration، بکاپ، یکتایی کلیدها |
| `cost-auditor` | بازرس هزینه/سهمیه | سقف‌های AI، بودجهٔ تلاش، ریسک تخلیهٔ اعتبار |
| `observability` | پایش‌پذیری/لاگ | دیده‌شدن خطا/دیپلوی/سهمیه توسط اپراتور |
| `dependency-auditor` | بازرس وابستگی‌ها | پین، بدهی فنی؛ بدون پیشنهاد وابستگی جدید |

هر system-prompt، قوانین سخت `AGENTS.md` را همراه خودش دارد؛ پس مدل upstream
هم در جریان قرارداد پروژه است. **ایجنتِ سیشن (اورکستریتور)** این‌ها را به
ترتیب لازم dispatch می‌کند، خروجی را اعمال و تست واقعی را خودش اجرا می‌کند.

## بررسی بصری محلی (مرورگر واقعی بدون نصب سیستمی)

```bash
# یک‌بار نصب (dev فقط؛ node_modules در .gitignore است، package.json/lock لمس نمی‌شود)
npm install --no-save --no-audit --no-fund puppeteer-core@23 @sparticuz/chromium

# رندر واقعی ۱۷ صفحه × ۳ viewport + اندازه‌گیری هندسه + اسکرین‌شات
node scripts/visual_check.mjs                 # همه
node scripts/visual_check.mjs --viewports 390x844 --screens gender,done
```

خروجی: `visual-shots/<W>x<H>__<screen>.png` و `visual-shots/report.json`
(overflow، هدف لمسی <44px، متن <12px، زیرعنوان پنهان، تعادل فضای آزاد،
مرکز بودن ویدئو، خطاهای console). exit code یعنی نقض سخت داریم؛ PNGها را
انسان/ایجنت سیشن چشمی بازبینی می‌کند (`visual-auditor` فقط report.json را می‌بیند).
پیش‌نیاز: `@sparticuz/chromium` روی سیستم‌های غیر-AmazonLinux به کتابخانه‌های
`al2023.tar.br` نیاز دارد — اسکریپت خودش extract می‌کند.

## پیکربندی کلید (هرگز چاپ نمی‌شود)

ترتیب جست‌وجو: `AGENT_API_KEY` (override محلی) ← `AI_API_KEY` (کلید اصلی Ahura) ← `AI_UPSTREAM_KEY` ← `COARENA_API_KEY` (کلیدهای پشتیبان legacy)،
سپس فایل‌های `.env` ریشهٔ ریپو، `backend/.env`، `scripts/agents/.env`
(همه gitignored). متغیر `AGENT_ENV_FILE` یک فایل دیگر اضافه می‌کند و
`AGENT_NO_ENV_FILES=1` بارگذاری dotenv را کاملاً غیرفعال می‌کند.

> قانون `AGENTS.md`: مقدار کلید را هرگز در چت/لاگ/diff چاپ نکنید — حتی اگر
> کلید عمومی/رایگان باشد. تمام مسیرهای خطای این کلاینت ماسک می‌شوند
> (`Bearer ***`).

## دستورها

```bash
python3 scripts/agents/run.py roles               # فهرست نقش‌ها
python3 scripts/agents/run.py doctor              # شبکه + کلید، بدون چاپ کلید
python3 scripts/agents/run.py run --role planner --task "اضافه‌کردن دکمهٔ X"
python3 scripts/agents/run.py run --role reviewer --include AGENTS.md --file change.diff
git diff | python3 scripts/agents/run.py run --role reviewer --stdin
python3 scripts/agents/test_agents.py -v          # تست‌ها (mock محلی، آفلاین)
```

## اجرای واقعی از طریق GitHub Actions (مغز ایجنت‌ها)

اجرای واقعی از طریق runnerهای GitHub Actions با Secret مخزن `AI_ENV_FILE` به
CrowLLM (`https://crowllm.com/v1`) متصل می‌شود. Secret فقط در env همان
stepِ مورداعتماد قرار می‌گیرد؛ در ref نامورداعتماد تزریق نمی‌شود و هرگز چاپ یا
در فایل‌ها ذخیره نمی‌شود (GitHub لاگ‌ها را نیز mask می‌کند):

```bash
gh workflow run dev-agents.yml -f role=researcher -f task="سؤال دربارهٔ کد"
gh workflow run dev-agents.yml -f role=reviewer   -f task="نقد" -f include=AGENTS.md
gh issue view 65 --comments     # خروجی هر اجرا اینجا ثبت می‌شود
```

ورودی‌ها: `role` · `task` · `ref` (checkout شاخه/تگ دلخواه) · `include`
(چند فایل جداشده با کاما) · `mock` (اجرای آفلاین بدون کلید).

قواعد امنیتی workflow (برگرفته از دو دور ریویوی نقش `security`):

- trust فقط با **تطابق کامل** `main` یا پیشوند `arena/` (با اسلش) —
  `main-attacker` trusted نیست؛ کلید secret فقط روی این refها به env راه
  می‌یابد؛ refِ دیگر = اجرا بدون کلید **و بدون publish** (توکن `issues: write`
  هرگز در اختیار گامِ نامورداعتماد قرار نمی‌گیرد).
- `persist-credentials: false` روی checkout؛ `include` فقط فایل داخل مخزن
  (containment در `run.py`؛ cwd فقط وقتی داخل مخزن باشد)؛ `base` فقط
  `https://crowllm.com` (یا loopback برای تست)، وگرنه `AGENT_ALLOW_CUSTOM_BASE=1`؛
  userinfo در URL ممنوع؛ پاسخِ **موفق** مدل هم پیش از چاپ با کلید ماسک
  می‌شود؛ خروجی مدل پیش از لاگ از فرمان‌های workflow خنثی می‌شود؛ مقصد
  کامنت، issue #65 پین‌شده.

پرچم‌های `run`:

- `--dry-run` — چاپ درخواست JSON با `Authorization` ماسک‌شده؛ بدون فراخوانی.
- `--mock` — پاسخِ برچسب‌خوردهٔ `[MOCK]` بدون شبکه (تست لولهٔ انتقال).
- `--json` — خروجی ساختاریافته برای زنجیره‌کردن اسکریپت‌ها.
- `--include FILE` — پیوستِ زمینه (تکرارپذیر، سقف ۱۲۰هزار کاراکتر برای هر فایل).
- `--model` / `--base-url` / `--max-tokens` / `--timeout`.

کدهای خروج: `0` موفق · `2` مصرف نادرست · `3` کلید نیست · `4` شبکه · `5` خطا/پاسخ upstream.

## محدودیت شبکهٔ سندباکس (صادقانه)

محیط توسعه ممکن است دسترسی خروجی به Ahura را محدود کند؛ بنابراین تست‌های این
مخزن از mock/HTTP محلی استفاده می‌کنند و به API واقعی وابسته نیستند.

- **تست محلی**: `python3 scripts/agents/test_agents.py -v`.
- **اجرای واقعی**: GitHub Actions با Secret `AI_API_KEY`؛ برای اجرای CLI محلی
  نیز همان نام env یا فایل `.env` gitignored را به‌کار ببرید. `doctor` فقط
  وضعیت وجود کلید را بررسی می‌کند و مقدارش را نشان نمی‌دهد.

## قرارداد مسئولیت

خروجی مدلِ upstream فقط **مشورتی** است؛ ایجنتِ سیشن مسئول هر ادعایی است:
تست واقعی باید خودش اجرا شود (`ux.py check`، باطری QA، hash فایل‌های
محافظت‌شده) و چیزی که اجرا نشده «بررسی‌نشده» گزارش می‌شود. حالت `--mock`
هرگز به‌عنوان پاسخ واقعی مدل ارائه نمی‌شود.
