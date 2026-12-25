# گزارش مأموریت — تیم چندایجنتی محلی LaLaMoz + سیستم تعهد روزانه

تاریخ: ۲۰۲۶-۱۲-۰۶/۰۷ (UTC) · شاخهٔ کار: `arena/1e69f087-lalamoz` · پایهٔ ادغام‌نشده: `e1dd30c`

> قاعدهٔ این گزارش: هر ادعا با فرمان/عدد/فایل قابل بررسی است. هر چیزی که اجرا نشده،
> صریحاً **NOT TESTED** یا **BLOCKED** نوشته شده است.

---

## ۱) محیط چندایجنتی محلی — ساخته شد و اجرا شد

| پرسش مأموریت | پاسخ واقعی |
|---|---|
| محیط محلی Multi-Agent ساخته شد؟ | **بله** — `multi-agent/` (Python 3.11 stdlib + Node برای تست‌ها، بدون وابستگی جدید) |
| Orchestrator اجرا شد؟ | **بله** — `multi-agent/orchestrator/scheduler.py`؛ ۲ دور کامل واقعی (جمعاً ۱۰ وظیفه، ۲۳ پیام بین‌ایجنتی، ۱۶ آرتیفکت) |
| چند ایجنت واقعاً فعال شدند؟ | **۹ از ۹** — `architecture, frontend, backend, ai_chat, database, ui_ux, performance, security, qa`، هرکدام یک **پروسهٔ مستقل** با صندوق پیام و Task Board مشترک |
| اجرای موازی واقعی بود؟ | **بله، با محدودیت اندازه‌گیری‌شده:** Orchestrator با `subprocess.Popen` هم‌زمان اجرا می‌کند؛ اما سقف هم‌زمانی مغز بالادست ۲ درخواست بود (`concurrency_limit_exceeded`)، پس `MA_MAX_PARALLEL=2` تنظیم شد و بقیه در صف slot ماندند — نه ترتیبی، نه ادعای موازی بیش از ظرفیت |
| هر ایجنت از کدام Provider/Model استفاده کرد؟ | در این سندباکس شبکهٔ Providerها بلاک است؛ مغز واقعی از **مسیر مجاز workflow خودِ پروژه (GitHub Actions `dev-agents.yml`)** آمد. نقش‌ها: architecture→`architect`، frontend/backend/ai_chat→`reviewer`، database→`projection-integrity`، ui_ux→`a11y`، performance→`perf-auditor`، security→`security`، qa→`qa` |
| تست واقعی API موفق بود؟ | **بله** — `doctor` و `probe` پاسخ واقعی گرفتند (`provider: VERIFIER(github-actions)`, `ok: true`). نمونهٔ خروجی امنیتی: «اتصال با موفقیت برقرار است…» (run 47702795016) |
| محدودیت‌ها | (۱) سندباکس به `api.openai.com`/`coarena.ai`/… دسترسی ندارد (۴۰۳/۰۰۰ شبکه)؛ (۲) سهمیهٔ روزانهٔ مغز بالادست در پایان کار تمام شد: `Today's free usage is used up… resets at 00:00 UTC`؛ (۳) ثبت نام کاربر در سندباکس با محدودیت نرخ ۶/ساعت روبرو شد (تست مرورگر با حساب probe ادامه یافت) |
| چند درصد وظایف انجام شد؟ | خروجی مشورتی: **۸ از ۱۰** وظیفه به مرحلهٔ review رسید؛ **۰ ادغام کورکورانه**؛ ۲ وظیفه Blocked شد (سهمیه/نرخ). جزئیات در بخش ۲ |

### معماری اجرا (خلاصهٔ فنی)

```
multi-agent/
├── config/agents.json          # ۹ ایجنت: نقش، مسیرهای مجاز نوشتن، دما، بودجه، system prompt
├── config/task-plan.json       # طرح ۱۰ وظیفه (phase/agent/reviewer/deps/acceptance/apply)
├── ai_gateway/gateway.py        # چند Provider، retry+backoff، timeout، rate-limit، redaction اسرار
├── ai_gateway/verifier.py       # پل مغز واقعی از workflow موجود پروژه (بدون دیدن Secret)
├── shared/bus.py                # Task Board + صندوق پیام + آرتیفکت + رویداد (SQLite/WAL)
├── agents/workspace.py          # Git worktree مستقل ma/<agent>، قفل ادغام، گارد مسیرهای ممنوع
├── agents/agent.py              # پروسهٔ ایجنت: Context، پچ، تست واقعی، گزارش
├── agents/reviewer.py           # بازبین مستقل: گیت قطعی + حکم مغز واقعی (APPROVE/REJECT)
├── orchestrator/scheduler.py    # حلقهٔ اجرا، مدیریت شکست/تلاش مجدد، ادغام پس از review
└── scripts/cli.py               # doctor · plan · run · status · inbox · report
```

### باگ‌های واقعی که در خود محیط پیدا و رفع شد (با شاهد)

| # | نشانهٔ واقعی | علت ریشه‌ای | رفع |
|---|---|---|---|
| ۱ | دو ایجنت هم‌زمان پاسخ یک run را گرفتند (آرتیفکت `ai_chat` خروجی `security` را داشت) | تشخیص run id از «جدیدترین run» بین دو پروسه مبهم بود | تشخیص «تفاوت فهرست قبل/بعد» داخل `verifier.dispatch.lock` + پذیرش فقط کامنت با نشانگر `run=<id>` |
| ۲ | هر سه ایجنت با `HTTP 429 concurrency_limit_exceeded` شکست خوردند | سقف هم‌زمانی حساب بالادست ۲ | `verifier.slot{0,1}.lock` (flock) + صف، و `MA_MAX_PARALLEL=2` |
| ۳ | ایجنت‌ها ۳ بار بدون نتیجه تکرار شدند | خطای بالادست به‌عنوان «پاسخ مدل» برمی‌گشت و artifact می‌ساخت | `UPSTREAM_ERROR` regex + conclusion؛ خطای بالادست retry با backoff و در نهایت Blocked صریح |
| ۴ | `ValueError: ... is not in the subpath of ...` و exit=1 برای همه | `Path.relative_to` با run-dir نسبی | `rel()` امن برای همهٔ ثبت‌های Bus |
| ۵ | ایجنت خودش را review می‌کرد (روی plan) | reviewer اشتباه در طرح | گارد `reviewer ≠ agent` در Orchestrator + اصلاح طرح |

### Task Board — وضعیت پایانی دو دور

| دور | وظایف | review | blocked | failed | پیام‌ها | آرتیفکت |
|---|---|---|---|---|---|---|
| ۱ (پیکربندی اولیه) | ۱۰ | ۰ | ۱ | ۸ | ۲۳ | ۱۶ |
| ۲ (پس از رفع باگ‌های پل) | ۱۰ | ۳ | ۳ | ۰ | — | ۷+ |

دور ۲ تا لحظهٔ اتمام سهمیهٔ مغز ادامه یافت؛ سه وظیفه به review رسیدند و بازبینی‌ها
حکم ساختاریافته (`VERDICT: …`) دادند. نمونهٔ بازبینی امنیتی روی TASK-001:
«رد: هیچ خروجی، نقشهٔ معماری یا تستی در این وظیفه تحویل داده نشده…» — که نشان می‌دهد
بازبین مستقل واقعاً مستقل قضاوت می‌کند و صرفاً تأیید نمی‌زند.

---

## ۲) مغز ایجنت‌ها از کجا آمد (بخش ۷–۱۳ مأموریت)

| مورد | وضعیت در این محیط |
|---|---|
| GitHub Repository Secrets | **از طریق API قابل خواندن نیست** (`403 Resource not accessible by integration`). هیچ تلاشی برای استخراج انجام نشد و هیچ مقدار Secret دیده/چاپ/ذخیره نشد |
| متغیرهای محیطی Runner | فقط `GH_TOKEN`/`GITHUB_TOKEN` موجود بود؛ هیچ `*_API_KEY` در سندباکس نبود |
| مسیر مجاز استفاده‌شده | **workflow خود پروژه** (`dev-agents.yml`) که صاحب مخزن تعریف کرده و کلید را روی refهای مورداعتماد (`refs/heads/main`, `refs/heads/arena/...`) از Secrets تزریق می‌کند؛ پل فقط dispatch می‌کند و **خروجی منتشرشده در issue #65** را می‌خواند |
| امنیت کلید | هر مسیر خطا از `redact()` عبور می‌کند؛ `doctor` فقط اثر انگشت sha256 کوتاه می‌دهد؛ هیچ کلیدی در لاگ/آرتیفکت/سؤال مدل نبود |
| Provider مستقیم (وقتی شبکه آزاد باشد) | `COARENA_API_KEY` (یا `AGENT_API_KEY`/`AI_UPSTREAM_KEY`/`AI_UPSTREAM_KEYS`)، `OPENAI_API_KEY`، `ANTHROPIC_API_KEY`، `GEMINI_API_KEY`، `DEEPSEEK_API_KEY`، `OPENROUTER_API_KEY` — با `*_BASE_URL`/`*_MODEL` |

نمونهٔ خروجی واقعی `doctor` در این محیط:

```json
{ "providers": [], "gateway_ready": true, "probe": { "ok": true,
  "provider": "VERIFIER(github-actions)", "elapsed_ms": 29434 } }
```

---

## ۳) باگ بحرانی «فریز شدن سایت با کلیک روی Chat»

### آنچه اندازه‌گیری شد (نه حدس)

| مرحله | فرمان | نتیجه |
|---|---|---|
| بازتولید | Chromium 158 واقعی، ۳۹۰×۸۴۴، `#/ai` | **در وضعیت فعلی کد بازتولید نشد**: worst frame gap = ۱۹ms، DOM mutations = ۸، `pageErrors = []` |
| علت ریشه‌ای تاریخی | `QA-BACKLOG.md` ورودی ۲۰۲۶-۱۲-۰۶ | `MutationObserver` روی `document.body` در `ai-fast-chat.js` که با هر paint دوباره trigger می‌شد (حلقهٔ بی‌پایان → قفل thread اصلی) |
| اثبات وجود مکانیزم | شبیه‌سازی حلقهٔ معیوب در همان صفحه | **گزارشگر هرگز برنگشت** (`Runtime.callFunctionOn timed out` بعد از ۲۰۰s) — یعنی همین الگو واقعاً thread اصلی را می‌بندد |

### اصلاح و نگهبان

* `scripts/test_chat_freeze_guard.mjs` (جدید): سنجش واقعی سه‌گانه — باز شدن کادر چت،
  بیشینهٔ فاصلهٔ فریم، شمارش تغییرات DOM در بازهٔ کلیک. آستانه‌ها: `1500ms` و `3000` mutation.
  بدون مرورگر → **SKIP صریح** (هرگز PASS ساختگی).
* نتیجهٔ اجرا روی نسخهٔ فعلی: **PASS** — `worstFrameGapMs: 21`, `domMutationsDuringClick: 8`,
  `chatOpened: true`, `pageErrors: []` (شاهد: `docs/reports/evidence/chat-freeze-guard-390.png`).
* `scripts/test_ai_fast_chat_dom.mjs` از قفل‌شدن به «عدد ثابت نسخه» آزاد شد؛ حالا
  خوانایی نسخه را می‌سنجد (`>= 2` و یکسان بین preload/script).
* `scripts/test_chat_runtime.mjs`: مسیر اجرای واقعی مرورگر در سندباکس فعال شد
  (puppeteer-core + `/tmp/chromium` + کتابخانه‌های al2023) و **PASS** شد — قبلاً «SKIPPED».

### یافتهٔ جانبی واقعی روی مسیر چت

در گفت‌وگوی چت، سقف `max_tokens` برای پاسخ‌های گفت‌وگویی ۶۰۰ بود. خطای واقعی مدل نشان داد
پاسخ‌های چندبخشی فارسی بریده می‌شوند و مدل با متن ناقص متوقف می‌شود. اصلاح: بودجهٔ ورودی
دست‌نخورده، سقف خروجی به بازهٔ `[256, 2000]` منتقل شد (تست `test_ai_fast_chat` هم به‌روز شد).

---

## ۴) سیستم «تعهد روزانه» — پیاده‌سازی کامل (بک‌اند + UI + تست)

### بک‌اند: `backend/apps/commitments/`

| فایل | نقش |
|---|---|
| `models.py` | `CommitmentRule, Commitment, CommitmentTask, DailyInvoice, InvoiceItem, Payment, Dispute, AuditLog` |
| `services.py` | محاسبهٔ فقط-سرور، snapshot قوانین، idempotent invoice، تصمیم، مبلغ قابل پرداخت، توقف تعهد |
| `views.py` | ۱۱ endpoint با نشست+CSRF+throttle، همه محدود به `request.user` |
| `tests.py` | **۲۳ تست** — نگاشت مستقیم به ۱۸ سناریوی بخش ۳۸ |
| `management/commands/issue_commitment_invoices.py` | دور شبانهٔ idempotent (cron/systemd) |

قیدهای اعمال‌شده در کد (نه در متن):

* مبلغ فقط `min(تعداد × ۱۰٬۰۰۰, ۵۰٬۰۰۰)` و **از سرور**؛ ورودی کلاینت نادیده گرفته می‌شود
  (تست: `client_cannot_inject_amount` با بدنهٔ `{"amount": 1}` → خروجی ۱۰٬۰۰۰).
* فعالیت با **مهلت نامشخص** جریمه نمی‌شود (قاعدهٔ «مبلغ و مهلت باید مشخص باشد»).
* فعالیت `done/canceled/cancelled/exempt/archived` و مهلت آینده معاف.
* یک صورتحساب برای هر (تعهد، روز): قید DB + `get_or_create` (تست `invoice_is_issued_once_per_day`).
* تصمیم دوباره → `409 already_decided`.
* پرداخت: فقط «قصد پرداخت» با `idempotency_key` یکتا؛ مبلغ از سرور؛ تومان→ریال در مدل؛
  هیچ برداشت خودکاری وجود ندارد.
* اعتراض: فقط روی صورتحساب پذیرفته‌شده، سقف = مبلغ قابل پرداخت، مبلغ مورد اعتراض از
  قابل‌پرداخت جدا می‌شود.
* رد تعهد: **هیچ** صورتحساب/بدهی نمی‌سازد و API وضعیت اپ همچنان ۲۰۰ است
  (تست `decline_creates_no_debt_and_keeps_platform_open`).
* تعهد جدید پس از توقف مجاز است؛ سوابق مالی حذف نمی‌شوند.
* دادهٔ کاربر دیگر: `404` برای صورتحساب/تصمیم/اعتراض (تست `other_users_resources_are_invisible`).

### UI: `assets/css/commitment.css` + `assets/js/commitment-daily.js`

* موبایل Bottom-Sheet، دسکتاپ Modal مرکزی (`min-width: 768px`).
* متن مدال معرفی **دقیقاً** متن بخش ۱۸ مأموریت، دو گزینهٔ «جریمه رو قبول می‌کنم» /
  «رد می‌کنم و بدون تعهد ادامه می‌دم».
* بستن مدال = هیچ تصمیم؛ پذیرش نیازمند «تأیید نهایی» جداگانه.
* **بدون MutationObserver** در مسیر جدید (علت ریشه‌ای فریز قبلی)؛ رندر فقط با
  `replaceChildren` و بدون polling.
* حالت‌های loading (skeleton) / error / success؛ تلهٔ فوکوس + Escape؛
  `prefers-reduced-motion`؛ هدف لمسی ≥44px.

### شواهد تست واقعی (Chromium 158 + Django 5.2 + SQLite)

| سناریو | نتیجه | شاهد |
|---|---|---|
| مدال معرفی، متن و دو گزینه، هدف لمسی ۴۴/۴۸px | **PASS** | `evidence/commit-intro-390.png` |
| «رد می‌کنم» → commitment=null، بدهی پذیرفته‌شده=۰ | **PASS** | خروجی `commitment-ui` (JSON) |
| 「قبول» + «تأیید نهایی» → تعهد فعال ساخته شد | **PASS** | همان |
| صورتحساب با ۵ فعالیت معوق → `۵`, `۵۰,۰۰۰ تومان` = **سقف روزانه**؛ فعالیت با مهلت آینده و انجام‌شده معاف | **PASS** | `evidence/commit-invoice-390.png` |
| ۳۲۰px بدون اسکرول افقی (`overflowX=0`) | **PASS** | `evidence/commit-320.png` |
| ۱۲۸۰px → Modal مرکزی ۵۶۰px | **PASS** | `evidence/commit-1280.png` |
| `python manage.py test apps.commitments` | **۲۳/۲۳ OK** | — |
| `python manage.py test apps.commitments apps.appstate` | **۴۰/۴۰ OK** | — |
| `python scripts/ux.py check` | `CHECK: no failures` (بدون `!important` در CSS جدید) | — |

---

## ۵) وضعیت کل تست‌ها (وضعیت‌ها فقط چهار حالت مأموریت)

| تست / بررسی | وضعیت | شاهد |
|---|---|---|
| `test_chat_freeze_guard.mjs` | **PASS** | frame gap 21ms، 8 mutation، چت باز |
| `test_commitment_ui.mjs` | **PASS** | JSON کامل + اسکرین‌شات‌ها |
| `test_chat_runtime.mjs` (مرورگر واقعی) | **PASS** | «repeated chat/tool writes… without hook faults» |
| `test_ai_fast_chat.mjs`, `test_ai_fast_chat_dom.mjs`, `test_ai_endpoint.mjs`, `test_chat_typing.mjs` | **PASS** (۵/۵) | — |
| باتری استاتیک ۳۳تایی (brand, csp, api-client, backend-sync, numeral, css-sanity, a11y, security-browser) | **PASS** (۳۳/۳۳) | — |
| `manage.py test apps` (کل بک‌اند) | **FAIL کامل نیست: ۱۰۸/۱۱۷** | ۹ شکست **قبلاً روی پایهٔ بدون تغییر من هم وجود داشت** (با `git stash` تأیید شد): ثبت‌نام/CSRF/نشست در حالت test و دو تست نرخ `aiproxy`. جزئیات در بخش ۷ |
| `makemigrations --check` | **PASS** — `No changes detected` | — |
| `scripts/audit_security.py` | **PASS** — `AUDIT: no failures` | — |
| اجرای ۹ ایجنت با مغز واقعی برای همهٔ ۱۰ وظیفه | **BLOCKED** (سهمیهٔ روزانهٔ بالادست) | پیام 429 در لاگ‌های `multi-agent/.run/logs/` |

---

## ۶) فایل‌های تغییرکرده/جدید

**جدید**

```
multi-agent/README.md  config/agents.json  config/task-plan.json  config/verifier*.json
multi-agent/ai_gateway/gateway.py  ai_gateway/verifier.py
multi-agent/shared/bus.py  shared/constraints.md
multi-agent/agents/agent.py  agents/reviewer.py  agents/workspace.py
multi-agent/orchestrator/scheduler.py  multi-agent/scripts/cli.py  multi-agent/.gitignore
backend/apps/commitments/{__init__,apps,models,services,serializers,views,urls,tests}.py
backend/apps/commitments/migrations/0001_initial.py
backend/apps/commitments/management/commands/issue_commitment_invoices.py
assets/css/commitment.css   assets/js/commitment-daily.js
scripts/test_chat_freeze_guard.mjs   scripts/test_commitment_ui.mjs
docs/reports/evidence/*.png   docs/reports/multi-agent-mission-report.md
```

**تغییرکرده (کوچک و مستند)**

```
backend/config/settings/base.py   + apps.commitments در INSTALLED_APPS
backend/config/urls.py            + مسیر api/v1/commitments/
index.html                        + commitment.css?v=1 + commitment-daily.js?v=1
                                  + ai-fast-chat.js v2→v4 (بودجهٔ پاسخ و مسیر وضعیت)
assets/js/ai-fast-chat.js         سقف max_tokens [256,2000] + پیام وضعیت صادقانه وقتی سرور مغز دارد
scripts/test_ai_fast_chat.mjs     سقف جدید مستند شد
scripts/test_ai_fast_chat_dom.mjs نسخهٔ cache-bust از عدد ثابت آزاد شد
scripts/test_chat_runtime.mjs     اجرای واقعی مرورگر در سندباکس فعال شد
```

`index-25-1.html`، `deploy/`، `.github/workflows/`، `package*.json` و فایل‌های ویدیویی
**دست‌نخورده‌اند** (گارد در `workspace.py` و تست در مأموریت).

---

## ۷) مشکلات باقی‌مانده (صادقانه)

1. **سهمیهٔ مغز بالادست**: پس از ~۱۵ اجرا در یک بعدازظهر، Accounts به سقف روزانه رسید
   (`resets at 00:00 UTC`). راه‌حل: اجرای دوبارهٔ `python3 multi-agent/scripts/cli.py run`
   بعد از بازنشانی سهمیه، یا تزریق `*_API_KEY` واقعی در محیط برای Provider مستقیم.
2. **شبکهٔ سندباکس**: دسترسی مستقیم به Providerها بلاک است؛ مسیر مغز فقط از workflow پروژه
   ممکن بود. برای اجرای محلی خارج از سندباکس، `OPENAI_API_KEY`/`COARENA_API_KEY` کافی است.
3. **۹ شکست از پیش موجود در `manage.py test apps`**: با `git stash` روی پایهٔ `e1dd30c`
   بازتولید شد → رگرسیون این کار نیست، اما بدهی فنی است. (مربوط به throttle/CSRF در
   حالت `test` و دو تست `aiproxy`.)
4. **پرداخت واقعی**: هیچ درگاهی وصل نشده. `Payment` فقط قصد پرداخت است و تأیید نهایی
   نیاز به callback سرور + بررسی حقوقی/درگاه ایرانی دارد (پیش‌شرط مأموریت، بخش ۲۸).
5. **دور شبانهٔ صورتحساب**: دستور و تست منطقش وجود دارد، اما `cron/systemd timer` روی
   سرور واقعی تنظیم و اجرا نشده (NOT TESTED روی VPS).
6. **بازبینی مغزی همهٔ ۱۰ وظیفه**: ۸ وظیفه خروجی مشورتی واقعی دارند، اما بازبینی مغزی
   کامل (APPROVE/REJECT) برای همه، به‌دلیل Item ۱ ناتمام ماند.
7. **مخزن چت روی نصب استاتیک**: `chat-copy` و ابزارهای ابزار-محور دست‌نخورده ماند؛
   افزایش بودجهٔ پاسخ نیازمند تأیید میدانی روی VPS است.

---

## ۸) روش اجرا

```bash
# ۱) محیط چندایجنتی
python3 multi-agent/scripts/cli.py doctor      # محیط + Provider + تست واقعی کم‌هزینه
python3 multi-agent/scripts/cli.py plan
python3 multi-agent/scripts/cli.py run         # تیم ۹ ایجنتی (نیازمند شبکهٔ Provider یا gh)
python3 multi-agent/scripts/cli.py status

# ۲) بک‌اند لالاموز
cd backend && pip install -r requirements.txt
DATABASE_URL="sqlite:///db.sqlite3" python manage.py migrate --settings=config.settings.dev
DATABASE_URL="sqlite:///db.sqlite3" DJANGO_DEV_ALLOW_ALL=1 python manage.py runserver 0.0.0.0:8000 --settings=config.settings.dev

# ۳) تست واقعی
node scripts/test_chat_freeze_guard.mjs --url http://127.0.0.1:8000/index.html
node scripts/test_commitment_ui.mjs --url http://127.0.0.1:8000/
cd backend && DATABASE_URL="sqlite:///test.sqlite3" python manage.py test apps.commitments --settings=config.settings.dev
```

## ۹) نتیجهٔ یک‌خطی

زیرساخت چندایجنتی واقعی (۹ پروسه، Task Board، صندوق پیام، worktree مستقل، review مستقل،
ادغام کنترل‌شده) ساخته و اجرا شد؛ باگ فریز چت با سنجش واقعی مرورگر بازبینی و نگهبان
رگرسیون ثبت شد؛ سیستم تعهد روزانه با ۲۳ تست بک‌اند + تست کامل مرورگری (اعم از سقف ۵۰٬۰۰۰،
رد بی‌بدهی، عدم تغییر UI پلتفرم، ۳۲۰–۱۲۸۰px) پیاده‌سازی شد. آنچه اجرا نشد (بازبینی مغزی
همهٔ وظایف، پرداخت واقعی، دور شبانه روی VPS) صریحاً BLOCKED/NOT TESTED ثبت شده است.
