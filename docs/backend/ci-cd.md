# دیپلوی خودکار از GitHub به VPS (merge = deploy)

هدف: هر تغییری که در GitHub روی `main` مرج شد، **خودکار** روی VPS مستقر شود.
این کار با `.github/workflows/deploy-vps.yml` انجام می‌شود.

```
PR → merge به main ──► GitHub Actions
                        ├─ CI: Django (PostgreSQL) + Node + audit/ux  (باید پاس شود)
                        ├─ ساخت آرشیو ریلیز با شمارهٔ همان commit
                        └─ SSH به سرور → update.sh
                                          ├─ بکاپ دیتابیس (predeploy)
                                          ├─ migrate + collectstatic
                                          ├─ restart سرویس
                                          ├─ بررسی سلامت ۶۰ ثانیه
                                          └─ در شکست: بازگشت خودکار کد (داده سالم می‌ماند)
```

## ۱) آماده‌سازی سرور (یک‌بار)

```bash
# روی سرور، پس از نصب اولیه:
cd /opt/aop/current
sudo bash deploy/setup-ci-deploy.sh              # کاربر aopdeploy + sudoers محدود
# یا با کلید عمومی دیپلوی از همان ابتدا:
sudo bash deploy/setup-ci-deploy.sh /root/id_ed25519.pub
```

این اسکریپت:

- کاربر `aopdeploy` (بدون shell آزاد برای root) می‌سازد؛
- فقط دو فرمان را با `sudo` بدون رمز مجاز می‌کند:
  `bash /opt/aop/current/deploy/update.sh …` و `bash /opt/aop/current/deploy/backup.sh`;
- پوشهٔ `/opt/aop/incoming` را برای آپلود ریلیز آماده می‌کند.

### فقط با گوشی؟ کلید را روی خود سرور بسازید

به‌جای ساخت کلید روی کامپیوتر و `ssh-copy-id`، یک اسکریپت آماده روی سرور این کار را می‌کند:

```bash
cd /opt/aop/current
sudo bash deploy/setup-deploy-key.sh
```

خروجی: مقدارهای آمادهٔ `VPS_DEPLOY_ENABLED`، `VPS_HOST` و `VPS_USER=aopdeploy` را نمایش می‌دهد.
کلید خصوصی در فایل root-only با مجوز `0600` می‌ماند و **هرگز چاپ نمی‌شود**. برای قرار دادن آن در
`VPS_SSH_KEY` از کانال مدیریت محرمانهٔ امن استفاده کنید و مقدار را در لاگ/chat وارد نکنید.
بعد از اولین دیپلوی موفق، کلید را از سرور پاک کنید: `sudo bash deploy/setup-deploy-key.sh --cleanup`
(کلید در GitHub باقی می‌ماند و کار می‌کند).

> اگر workflow با پیام `SSH به … برقرار نشد` متوقف شد، تقریباً همیشه یکی از این سه است:
> Secret `VPS_SSH_KEY` ناقص کپی شده، `VPS_USER` مقدار `root` دارد (باید `aopdeploy` باشد)،
> یا پورت ۲۲ از بیرون به سرور نمی‌رسد.

### یا با کامپیوتر

کلید دیپلوی بسازید (روی ماشین خودتان، نه سرور):

```bash
ssh-keygen -t ed25519 -C "github-actions-lalamoz" -f ~/.ssh/lalamoz_deploy -N ""
# کلید عمومی → سرور (یا همان آرگومان اسکریپت بالا)
ssh-copy-id -i ~/.ssh/lalamoz_deploy.pub aopdeploy@SERVER
# کلید خصوصی → GitHub Secret با نام VPS_SSH_KEY از طریق مدیر محرمانهٔ امن.
# مقدار کلید را با `cat`، در terminal، لاگ CI یا chat چاپ نکنید.
```

## ۱-الف) «merge کردم ولی سایت عوض نشد» — زنجیرهٔ انتشار

انتشار فقط وقتی روی VPS می‌نشیند که **هر چهار حلقه** برقرار باشند:

| # | حلقه | نشانهٔ خرابی |
|---|---|---|
| ۱ | Merge روی `main` | PR بسته شده ولی merge نشده |
| ۲ | Variable `VPS_DEPLOY_ENABLED=true` | job «Ship release to VPS» کلاً *skipped* است |
| ۳ | Secretهای `VPS_HOST` + `VPS_USER=aopdeploy` + `VPS_SSH_KEY` | مرحلهٔ «Verify SSH access» شکست می‌خورد (همین وضعیت فعلی) |
| ۴ | کلید عمومی روی سرور در `authorized_keys` کاربر `aopdeploy` | همان مرحله با `Permission denied (publickey)` |

حلقهٔ ۲/۳ یک‌بار در GitHub و حلقهٔ ۴ یک‌بار روی سرور تنظیم می‌شود؛ بعد از آن هر merge
تا حدود ۲ دقیقه خودش منتشر می‌شود (بکاپ → migrate → restart → health → rollback در شکست).

```bash
# روی سرور: ساخت کاربر + کلید (مقدار خصوصی چاپ نمی‌شود)
sudo bash /opt/aop/current/deploy/setup-deploy-key.sh
```

سپس Actions → **Deploy to VPS** → *Run workflow* را یک‌بار دستی بزنید تا زنجیره آزموده شود.

**راه دوم (بدون GitHub، بدون کلید):** روی سرور یک تایمر سیستمی وجود ندارد که خودش کد را
بگیرد (عمدی: سرور به GitHub دسترسی ندارد)، پس تا وقتی کلید تنظیم نشده، انتشار دستی است:

```bash
# ZIP تازه را با SFTP در /root بگذارید، بعد:
sudo bash /opt/aop/current/deploy/from-zip.sh /root/LaLaMoz-main.zip
```

## ۲) تنظیم GitHub (یک‌بار)

`Repository → Settings → Secrets and variables → Actions`

| نوع | نام | مقدار |
|---|---|---|
| Variable | `VPS_DEPLOY_ENABLED` | `true` |
| Variable | `VPS_APP_DIR` *(اختیاری)* | `/opt/aop` |
| Secret | `VPS_HOST` | IP یا دامنهٔ سرور |
| Secret | `VPS_USER` | `aopdeploy` |
| Secret | `VPS_SSH_KEY` | محتوای کامل کلید خصوصی |
| Secret | `VPS_PORT` *(اختیاری)* | `22` اگر پورت دیگری است |
| Secret | `AI_ENV_FILE` | **تنها سیکرت AI**: کل متن master env (کلیدهای gateway/CrowLLM/Kitani/Infercom/Gemini/Groq/AI Horde). فیلتر `deploy/ci/ai_env_filter.py` فقط نام‌های مجاز را به سرور می‌فرستد |

زنجیرهٔ ارائه‌دهندگان (منبع واحد `backend/apps/aiproxy/providers.py`) به‌ترتیب: gateway (`uncensored-strong`) → CrowLLM → Kitani → Infercom → Gemini → Groq → AI Horde. Ahura (`puta`) و Coarena دیگر نه مسیر اصلی‌اند نه fallback؛ دیپلوی آن‌ها را روی سرور پاک می‌کند (`AI_API_KEY`، `AI_BASE_URL`، `AI_MODEL`، `AI_UPSTREAM_*` خالی می‌شوند). سیکرت‌های قدیمی `AI_API_KEY` و `COARENA_API_KEY` را می‌توانید حذف کنید.

درخواست چت
به مسیر `/chat/completions` با متد **POST** ارسال می‌شود. کلیدهای API را فقط در
**Actions Secrets** نگه دارید؛ هیچ مقداری را در Variable یا فایل مخزن نگذارید.
چون workflow از Environment با نام `production` استفاده می‌کند، اگر Secret هم‌نامی
در همان Environment تعریف شده باشد، همان مقدار Environment اعمال می‌شود.

> اگر `VPS_DEPLOY_ENABLED` ست نشود، job دیپلوی **skipped** می‌شود (نه failed): CI سبز می‌ماند
> و هیچ ریلیزی ارسال نمی‌شود. پس می‌توانید همین حالا merge کنید و بعداً فقط Variable/Secretها را بگذارید.

## ۳) آزمایش

`Actions → Deploy to VPS → Run workflow` (workflow_dispatch) و لاگ را ببینید.
بعد از موفقیت، سایت: `https://DOMAIN/api/v1/health/` (باید `status":"ok"` بدهد).

## ۳-الف) ری‌استارت امن سرویس‌های VPS

خطای `Unit gunicorn.service not found` به این دلیل است که نام واحد systemd در این پروژه
`aop-gunicorn.service` است؛ سرویس عمومی‌ای با نام `gunicorn.service` نصب نشده است.
برای جلوگیری از اشتباه و بررسی واقعی سلامت برنامه، از اسکریپت خود پروژه استفاده کنید:

```bash
sudo bash /opt/aop/current/deploy/restart-vps.sh
```

این اسکریپت در صورت نیاز فایل واحد صحیح Gunicorn را از ریپو نصب/به‌روزرسانی می‌کند،
پیکربندی Nginx را با `nginx -t` اعتبارسنجی می‌کند، سرویس `aop-gunicorn.service` را
ری‌استارت و Nginx را reload می‌کند؛ سپس تا ۶۰ ثانیه بررسی می‌کند که API سلامت با
`status=ok` و `db=true` پاسخ دهد. برای دیدن فرمان‌های مورد اجرا بدون تغییر سیستم:

```bash
sudo bash /opt/aop/current/deploy/restart-vps.sh --dry-run
```

از `systemctl restart gunicorn.service` استفاده نکنید؛ نام صحیح
`systemctl restart aop-gunicorn.service` است.

## ۴) از این پس

- merge به `main` → ریلیز خودکار (بدون کار دستی).
- PR بسته‌شدهٔ merge‌شده → همان مسیر (رویداد `pull_request.closed` با `merged == true`).
- اگر CI شکست بخورد، چیزی روی سرور تغییر نمی‌کند.
- اگر بررسی سلامت سرور شکست بخورد، `update.sh` خودش کد را به ریلیز قبلی برمی‌گرداند
  و migration را دست نمی‌زند؛ بکاپ `predeploy-…` برای بازیابی دستی موجود است.

## ۵) عیب‌یابی

| نشانه | علت رایج | راه‌حل |
|---|---|---|
| `VPS_DEPLOY_ENABLED is not 'true'` | Variable ست نشده | بخش ۲ |
| `Missing secrets: …` | Secret خالی/غلط | نام‌ها را دقیقاً مثل جدول بگذارید |
| `Permission denied (publickey)` | کلید عمومی در `authorized_keys` نیست | `sudo bash deploy/setup-ci-deploy.sh key.pub` |
| `sudo: a password is required` | کاربر اشتباه (`VPS_USER`) | باید `aopdeploy` باشد |
| `Host key verification failed` | DNS/IP یا کلید میزبان عوض شده | `VPS_HOST` را درست کنید و `VPS_HOST_FINGERPRINTS` یا `VPS_SSH_HOST_KEY` را با کلید میزبان جدید به‌روز کنید؛ keyscan به‌تنهایی پذیرفته نمی‌شود |
| health check failed + rollback | کد/متغیر محیط ناقص | لاگ `journalctl -u aop-gunicorn -n 100`؛ بکاپ `predeploy-…` |

## ۶) نکته دربارهٔ Pages و تست‌های مرورگری

- `deploy-pages.yml` به‌طور پیش‌فرض **منتشر نمی‌کند** (job دیپلوی skipped): فقط تست‌های
  فرانت‌اند/Puppeteer را روی هر push و PR اجرا می‌کند. برای انتشار استاتیک اختیاری:
  `Settings → Variables → Actions → DEPLOY_PAGES=true` و `Pages → Source: GitHub Actions`.
- لاگ تست‌های مرورگری روی این ریپو قابل دانلود نیست؛ هر تست خروجی‌اش را در
  `/tmp/browser-logs` می‌ریزد و در صورت شکست artifact با نام `browser-test-logs` آپلود می‌شود.
- `Deploy to VPS` تا وقتی `VPS_DEPLOY_ENABLED=true` نشده skipped می‌ماند؛
  پس merge‌ها از همان ابتدا سبز هستند و با ست‌کردن Secretها بدون تغییر کد فعال می‌شود.

## ۱-ب) «SSH درست شد ولی Update شکست می‌خورد»

از این نسخه، `update.sh` همه‌چیز را در `/opt/aop/shared/update.log` می‌نویسد و
workflow هم انتهای همان لاگ را در خروجی مرحله می‌چاپد (لاگ کامل Actions روی این
ریپو قابل دانلود نیست، پس این تنها راه دیدن علت است).

```bash
# روی سرور، هر وقت دیپلوی شکست خورد:
sudo tail -80 /opt/aop/shared/update.log
```

علت‌های رایج و کاری که خودکار انجام می‌شود:

| خط لاگ | معنی | وضعیت |
|---|---|---|
| `permission denied for schema public` | PostgreSQL 15+ و مالکیت اسکیما | `install.sh` جدید خودش `ALTER SCHEMA public OWNER TO aop` می‌زند؛ برای سرور فعلی یک‌بار دستی بزنید |
| `pip install` با `Permission denied` | venv مالک root | `install.sh` جدید مالک را درست می‌کند |
| `⚠️ هشدار: دیسک ۹۰٪ پر است` | هشدار نگهداری | قبلاً دیپلوی را می‌کشت؛ حالا فقط هشدار است |
| `health` بعد از ۶۰ ثانیه پاسخ نداد | کد جدید بالا نیامد | rollback خودکار به ریلیز قبل + لاگ |

یک‌بار روی سرور (برای رفع مالکیت اسکیما روی نصب فعلی):

```bash
sudo -u postgres psql -d aop -c 'ALTER SCHEMA public OWNER TO aop;'
sudo -u postgres psql -d aop -c 'GRANT ALL ON SCHEMA public TO aop;'
```

## ۱-ج) انتشار خودکار اکنون کار می‌کند (تأیید واقعی)

اجرای `47409799591` روی `main` تمام مراحل را سبز گذراند:
`Verify SSH` → `Upload release` → `Update` (symlink → restart → health ok) → `Summary`.

مسیرهایی که این را ممکن کردند (و چرا لازم بودند):

- `update.sh --skip-backup`: بکاپ پیش‌دیپلوی از بیرون و با قاعدهٔ مجاز sudoers گرفته می‌شود.
- خودبوت‌استرپ: `backup.sh` داخل ریلیز، نسخهٔ سالم `update.sh`/`backup.sh` را روی
  `/opt/aop/current/deploy` می‌نشاند (نسخهٔ قدیمی آرگومان ناشناخته را «آرشیو پیدا نشد» می‌خواند
  و اصلاح‌ها را هرگز نمی‌پذیرفت).
- بدون `sudo` تودرتو: اسکریپت‌ها با root کار می‌کنند و تنزل کاربر (`sudo -u`) در دسترسی
  دیپلوی رمز می‌خواهد.
- `chmod -R a+rX` روی هر ریلیز تا `www-data` فایل‌ها را بخواند.
- پاک‌سازی ریلیزهای قدیمی با `set +e` تا شکست نگه‌داری، دیپلوی سالم را «ناموفق» اعلام نکند.
- در صورت شکست: `deploy/ci/publish_deploy_log.py` لاگ سرور را در issue با لیبل
  `deploy-failure` می‌گذارد (لاگ اکشن‌ها روی این ریپو قابل دانلود نیست).

## ۲) اسرار و متغیرها: دیپلوی + هوش مصنوعی

> ⚠️ **بخش منسوخ (legacy):** این راهنما مربوط به Ahura/Coarena است و جایگزین شده است. مسیر فعلی فقط سیکرت `AI_ENV_FILE` است (بخش بالا).

**بله، می‌توان کلیدهای AI را از GitHub Secrets/Variables داد** — بدون SSH دستی و بدون
اینکه کلید هرگز در گیت یا فرانت‌اند بیاید. مسیر:

```
GitHub → Settings → Secrets and variables → Actions
  Secrets:    AI_UPSTREAM_KEY            ← کلید واقعی (هرگز در ریپو نیست)
  Variables:  AI_UPSTREAM_BASE=https://coarena.ai/api/v1
              AI_PROXY_ENABLED=1
```

هر دیپلوی روی `main` این‌ها را از طریق SSH در `/opt/aop/shared/.env` می‌نویسد
(`deploy/write-env.sh`)، آن را اعتبارسنجی می‌کند و سرویس را ری‌استارت می‌کند.

قواعد امنیتی که رعایت می‌شود:

- کلید **فقط** در `.env` با مالک `root:root` و مجوز `640`؛ کاربر `aopdeploy` و Nginx
  نمی‌توانند بخوانندش.
- کلید داخل آرشیو ریلیز نمی‌رود (`.gitignore` + ساخت tarball از `git archive`).
- اگر secret خالی باشد، مقدار فعلی سرور **پاک نمی‌شود**؛ فقط کلیدهای موجود به‌روز می‌شوند.
- در لاگ‌ها فقط *نام* کلید چاپ می‌شود؛ «مقدار» و «طول» هرگز.
- وضعیت واقعی با `curl /api/v1/health/` → فیلد `ai_proxy` تأیید می‌شود و همان در
  annotation دیپلوی هم می‌آید: `ai_proxy=[true|false]`.

### صورت‌وضعیت خودکار (`deploy-inventory`)

هر دیپلوی یک issue با برچسب `deploy-inventory` می‌سازد/به‌روز می‌کند که نشان می‌دهد
کدام secret/variable تنظیم است و کدام غایب — فقط نام‌ها، بدون هیچ مقدار. برای «چه چیزی
جا افتاده؟» همین issue کافی است.

### نوشتن دستی روی سرور (از گوشی، در Termius)

```
sudo bash /opt/aop/current/deploy/write-env.sh --stdin --restart
# خط اول را تایپ کنید:  AI_UPSTREAM_KEY=sk-...
# (Ctrl+D) — کلید در تاریخچهٔ شل نمی‌ماند
```

یا بدون تعامل:

```
printf 'AI_PROXY_ENABLED=1\nAI_UPSTREAM_BASE=https://coarena.ai/api/v1\n' | sudo bash /opt/aop/current/deploy/write-env.sh --stdin --restart
```

### هشدارها

- کلید در `Repository secrets` **نمی‌تواند** به فرانت‌اند برسد؛ فقط رانرهای Actions
  می‌بینند و آن هم فقط برای اسکریپت همین استور.
- اگر مخزن `Public` شود، Actions روی forkها اجرا نمی‌شوند و secretها هم منتقل نمی‌شوند؛
  ولی هرگز کلید را در `env:` سطح workflow که به `pull_request` وابسته است قرار ندهید.
  این workflow فقط روی `push` به `main` و `workflow_dispatch` اجرا می‌شود.
- کلید قدیمی coarena را که قبلاً در کد بود، باطل کنید.

## ۳) ۹ کلید هوش مصنوعی: استخر با پشتیبانی متقابل (failover)

کلیدها در `Repository secrets → AI_UPSTREAM_KEYS` به‌صورت **با کاما جدا** قرار می‌گیرند:

```
AI_UPSTREAM_KEYS = sk-coarena-aaa...,sk-coarena-bbb...,…   (۹ کلید)
```

هر دیپلوی این خط را در `.env` می‌نویسد و `aop-gunicorn` را ری‌استارت می‌کند.
سپس هر درخواست AI این مسیر را می‌رود:

1. **چرخش نوبتی** بین کلیدهای سالم، تا سهمیه‌ها یک‌نواخت مصرف شوند.
2. اگر یک کلید `401/402/403/429` یا `5xx` بدهد → آن کلید **سرد** می‌شود
   (cooldown نمایی: ۳۰s، ۶۰s، ۱۲۰s … تا ۱۰ دقیقه) و **همان مدل** با کلید بعدی امتحان
   می‌شود. کاربر هیچ چیزی نمی‌بیند.
3. اگر مدل ناموجود/غیرمجاز باشد (`400/404/422`) → همان کلید با **مدل بعدی** امتحان می‌شود.
4. اگر همهٔ کلیدها جواب ندهند: پاسخ `503` با کد `ai_all_keys_failed` (یعنی «چند لحظه بعد
   امتحان کن»)، نه `429` خام.
5. کلید شخصی کاربر (هدر `Authorization`) همیشه بر استخر سرور مقدم است و در صورت خطا
   پاسخ خودش بی‌دست‌کاری برگردانده می‌شود.

### انتخاب مدل

| متغیر | معنی | نمونه |
|---|---|---|
| `AI_PREFERRED_MODEL` | مدل ترجیحی | `gpt-6-luna` |
| `AI_MODEL_FALLBACKS` | زنجیرهٔ جایگزین دستی (کاما). **خالی = زنجیرهٔ رسمی** | `claude-opus-5-5,gemini-4-argon,nova-lite` |
| `AI_MODEL_STRICT` | `1` = مدل کلاینت هرگز عوض نشود | `0` |

زنجیرهٔ پیش‌فرض (وقتی `AI_MODEL_FALLBACKS` خالی است) دو سطحی است و در
`backend/apps/aiproxy/keys.py` ثبت شده:

- **اولویت ۱:** `gpt-6-luna` (تنها مدل اول)
- **اولویت ۲:** فهرست کامل ۳۲ مدل Coarena، **به همان ترتیبی که صاحب محصول خواسته**:
  `claude-fable-5, claude-fable-5-1, claude-fable-5-2, claude-haiku-5-5, claude-opus-5-5,
  claude-sonnet-5-5, deepseek-v4-1-flash-1017, ergo-1-0, gemini-3-8-flash, gemini-4-argon,
  gemini-4-carbon, glm-5-3-flash, gpt-6-1-sol, gpt-6-1-terra, gpt-6-2-astra, gpt-6-2-sol,
  gpt-6-astra, grok-4-7, hy4, kimi-k2-5, kimi-k3, kimi-k3-1-pro, mimo-v2-6-pro,
  minimax-m3-1-flash, ministral-3-14b, ministral-3-3b, ministral-3-8b, mistral-large-3,
  nova-2-lite, nova-lite, nova-pro, qwen3-8-2-4t-a95b`

تست `test_priority_two_is_exactly_the_requested_order` تضمین می‌کند این ترتیب ذره‌ای عوض نشود.

در هر درخواست **کل زنجیره** (۳۳ مدل) × کلیدهای گرم امتحان می‌شود؛ پیش‌فرض
`AI_MAX_MODEL_TRIES=0` یعنی بدون سقف. اگر پاسخ سریع‌تر می‌خواهید
`AI_MAX_MODEL_TRIES=3` بگذارید (سقف مدل‌های امتحان‌شده). `/api/v1/health/` → `ai_models.chain` همین زنجیره را
نشان می‌دهد.

اگر کلاینت مدلی بخواهد که در دسترس نیست، به ترتیب ترجیحی بعدی می‌رود.

### دیدن وضعیت

```
curl -s http://127.0.0.1/api/v1/health/ | python3 -m json.tool
```

```json
"ai_proxy": true,
"ai_keys": {"total": 9, "ready": 9, "items": [{"index": 0, "last4": "a1b2", "fails": 0, "cooldown_s": 0, "ready": true}, …]}
```

- `total` = تعداد کلیدهای استخر، `ready` = چندتا همین حالا گرم‌اند.
- `last4` فقط ۴ کاراکتر آخر است؛ **کلید کامل هرگز جایی چاپ نمی‌شود.**
- همین اعداد در annotation دیپلوی هم می‌آیند: `ai_keys=[9/9]`.

### نکته‌های عملی

- تعداد تلاش‌ها خودکار = تعداد کلیدها (`AI_MAX_ATTEMPTS` برای سقف دستی).
- `AI_UPSTREAM_KEYS_FILE=/path/keys.txt` هم پشتیبانی می‌شود (هر خط یک کلید) — برای وقتی
  نمی‌خواهید ۹ کلید را در یک خط بچسبانید.
- چون هر worker گنیکورن وضعیت خودش را دارد، cooldown بین workerها مشترک نیست؛ رفتار
  در بدترین حالت «یک تلاش اضافه» است، نه خطا.
- اگر فقط یک کلید تنظیم کنید، رفتار قبلی عیناً حفظ می‌شود (پاسخ خطای بالادست دست‌نخورده).
