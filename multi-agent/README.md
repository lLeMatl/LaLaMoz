# multi-agent — تیم و محیط محلیِ چندایجنتی LaLaMoz

Runtime مستقل برای اجرای واقعی تیم‌های کمکی، مهارت‌های پروژه، ابزارهای محدودشده و صف prompt محلی. فقط Python 3.11 stdlib + Node برای skillها و تست‌های پروژه لازم است؛ dependency جدیدی اضافه نشده است. Task Board، queue، پروفایل‌های ساخته‌شده و آرتیفکت‌ها خارج از Git و در `~/.local/share/lalamoz-agent/` یا مسیر `MA_RUN_DIR` می‌مانند.

## شروع سریع

```bash
# یک prompt را route کن، agentهای مناسب را خودکار بساز/بازیابی کن، skill/tool را انتخاب کن و اجرا کن
python3 multi-agent/scripts/cli.py assist --task "بررسی و اصلاح ..."

# فقط ساخت plan؛ هیچ مدل یا تغییر فایلی اجرا نمی‌شود
python3 multi-agent/scripts/cli.py assist --task "..." --plan-only

# اعمال patch را فقط با درخواست صریح فعال کن؛ بازبینی و تست همچنان اجباری‌اند
python3 multi-agent/scripts/cli.py assist --task "..." --apply

python3 multi-agent/scripts/cli.py doctor
python3 multi-agent/scripts/cli.py agents   # 9 نقش پایه + 21 نقش توسعه + پروفایل‌های auto-generated
python3 multi-agent/scripts/cli.py tools    # 12 خانوادهٔ ابزار و وضعیت واقعی اتصال
python3 multi-agent/scripts/cli.py status
python3 multi-agent/scripts/cli.py report
```

`assist` حداکثر چهار specialist برای هر درخواست انتخاب می‌کند، پروفایل‌های reusable را در runtime می‌سازد، حداکثر سه skill داخلی مرتبط را فعال می‌کند و فقط ابزارهای allowlist شده را به مدل نشان می‌دهد. انتخاب deterministic است تا خروجی مدل نتواند permission یا مسیر نوشتن بسازد. prompt قبل از ارسال به مدل یا ذخیره در plan/صف محلی از credentialهای پیکربندی‌شده و الگوهای رایج کلید، token، password و Bearer پاک‌سازی می‌شود. اگر API key/شبکه در دسترس نباشد task به‌صراحت `BLOCKED` می‌شود؛ mock هیچ‌وقت به‌جای پاسخ واقعی گزارش نمی‌شود.

## Provider و کلید

مسیر اصلی همان تنظیمات backend پروژه است:

- URL: `https://crowllm.com/v1` (زنجیرهٔ کامل در `ai_gateway/gateway.py`)
- Model: `uncensored-strong`
- کلید: از `AI_ENV_FILE` (GitHub Secret) یا محیط محلی

`AI_BASE_URL` و `AI_MODEL` فقط برای override صریح محیط‌اند. Coarena و providerهای دیگر fallback اختیاری‌اند. برای پژوهش وب، `TAVILY_API_KEY` لازم است؛ تا آن زمان `web_search` در ابزارهای قابل اجرا نشان داده نمی‌شود. کلید در فایل پروژه ذخیره نمی‌شود؛ gateway فقط نام/مدل/وجود کلید و fingerprint کوتاه را گزارش می‌کند (نه مقدار)، و خروجی‌ها را پیش از ذخیره‌سازی redact می‌کند.

```bash
export AI_API_KEY='...'
python3 multi-agent/scripts/cli.py doctor
```

در سرویس systemd، متغیرها را فقط در `~/.config/lalamoz-agent/agent.env` با دسترسی کاربر قرار دهید و permission فایل را `600` نگه دارید. هیچ Secret را در `config/*.json`، prompt، لاگ یا Git نگذارید.

## Agent factory و گردش کار

- `agents.json` شامل ۹ نقش اصلی است؛ نقش‌های `scripts/agents/roles.py` هم در runtime به‌صورت خودکار بار می‌شوند (۲۱ نقش planner/builder/reviewer/QA/security/research/docs/i18n/API و غیره).
- router برای هر prompt حداکثر ۴ specialization انتخاب می‌کند. پروفایل جدید نام/تخصص عمومی دارد و با نقش والد و write scope همان نقش محدود می‌شود؛ متن prompt داخل پروفایل ذخیره نمی‌شود.
- Task Board به‌صورت SQLite با صف، وضعیت، وابستگی، پیام، گزارش و آرتیفکت پایدار است. هر worker در Git worktree جدا اجرا می‌شود.
- پیش‌فرض `apply=0` است. برای پیشنهاد، هیچ patch روی checkout اصلی اعمال نمی‌شود. `--apply` فقط اجازهٔ تغییر در write scope نقش اصلی را می‌دهد؛ تست و reviewer مستقل لازم‌اند. GitHub PR/merge یا عملیات برگشت‌ناپذیر خودکار نمی‌شود.
- دریافت محتوای repo/web/skill/tool دادهٔ نامطمئن است و هیچ‌وقت مجوز اجرایی نیست. خروجی ابزار عمومی و dynamic code execution وجود ندارد.

## Skills و ابزارهای اجرایی

مهارت‌های داخلی از `scripts/skills/*/skill.json` انتخاب می‌شوند و از `scripts/skillbox/` اجرا می‌شوند. ابزارهای فعالِ local runtime:

- `repo_tree`, `repo_search`, `repo_read_file` — خواندن workspace، با containment و منع فایل‌های credential.
- `run_tests` — فقط چک‌های ثابت و از پیش تعریف‌شده؛ shell آزاد نیست.
- `run_skill` — فقط skillهای built-in و نام‌برده‌شده در allowlist.
- `fetch_url` — HTTPS عمومی، بدون localhost/IP خصوصی/پورت سفارشی، با محدودیت نوع/حجم.
- `web_search` — Tavily فقط در صورت وجود `TAVILY_API_KEY`.
- `tool_health` — وضعیت واقعی هر قابلیت.

`tools` تمام ۱۲ خانوادهٔ Api/Aroman را فهرست می‌کند (agents, protocol, browser, search, code, docs, memory, UI, eval, security, media, workflow). مواردی مانند MCP، کنترل tab مرورگر، GitHub write/merge، تولید رسانه و document packages در catalog باقی‌اند ولی تا نصب provider/extension/اجازهٔ جداگانه **غیرفعال** هستند؛ UI یا agent ادعای اجرای آن‌ها نمی‌کند. Memory کاربر نیز بدون درخواست روشن خودکار ذخیره نمی‌شود.

```bash
python3 multi-agent/scripts/cli.py tools
python3 multi-agent/scripts/cli.py assist --task "..." --plan-only
python3 -m unittest discover -s multi-agent/tests -v
node scripts/test_skillbox.mjs
```

## Runtime محلیِ همیشه‌روشن

برای Linux با `systemd --user`، daemon روی loopback می‌ماند، queue را در SQLite نگه می‌دارد و پس از crash با systemd دوباره بالا می‌آید. برای اجرای سرویس پیش از login پس از reboot، اگر سیستم اجازه می‌دهد `loginctl enable-linger "$USER"` را هم فعال کنید:

```bash
python3 multi-agent/scripts/cli.py service install
# فایل اختیاری providerها را در ~/.config/lalamoz-agent/agent.env تنظیم کن؛ Secret را چاپ/commit نکن
python3 multi-agent/scripts/cli.py submit --task "بررسی این تغییر"
python3 multi-agent/scripts/cli.py submit --task "درخواست تغییر" --apply
```

برای کلاینت‌های محلی، API فقط روی `127.0.0.1:8765` گوش می‌دهد؛ Bearer token تصادفی با permission `600` در `~/.config/lalamoz-agent/daemon.token` ساخته می‌شود. CORS خاموش است، bind عمومی رد می‌شود و taskهای queued بعد از restart بازیابی می‌شوند. `apply` در API فقط وقتی تغییر می‌کند که فرستنده صریحاً `true` بدهد. حذف unit، queue و داده‌ها را پاک نمی‌کند:

```bash
python3 multi-agent/scripts/cli.py service uninstall
```

سرویس، ورودی prompt را از کلاینت local می‌گیرد؛ Arena.ai به‌طور پیش‌فرض به `localhost` رایانهٔ شما دسترسی ندارد. برای promptهایی که در این repo به ایجنت توسعه می‌دهید، قرارداد `AGENTS.md` از agent محلی برای plan/review استفاده می‌کند، اما اجرای مستقیم خودکار روی سیستم شما فقط وقتی ممکن است که همین daemon یا CLI را آنجا نصب و فراخوانی کنید.

## دکمه‌ها و قابلیت‌های قدیمی

```bash
python3 multi-agent/scripts/cli.py plan
python3 multi-agent/scripts/cli.py run --mock      # فقط تست زیرساخت؛ برچسب MOCK دارد
python3 multi-agent/scripts/cli.py inbox security
python3 multi-agent/scripts/cli.py status
python3 multi-agent/scripts/cli.py report
```

تغییرات اعمال‌شده توسط orchestrator بعد از review و تست، در همان شاخهٔ session می‌مانند؛ merge به `main` فقط از طریق PR و تأیید انسانی انجام می‌شود.
