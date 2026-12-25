# بروزرسانی خودکار VPS از GitHub (pull-based، بدون توکن)

سرور خودش آخرین کد را از شاخهٔ `main` (مخزن عمومی `MrOsram/LaLaMoz`) می‌گیرد و بدون
قطعی نصب می‌کند. هیچ توکن/کلیدی روی سرور لازم نیست: آرشیو شاخه از `codeload.github.com`
بدون احراز هویت دانلود می‌شود و سرور فقط خروجی به GitHub وصل می‌شود.

این سیستم مکملِ دیپلوی SSH-based (`setup-ci-deploy.sh` + `deploy-vps.yml`) است، نه
جایگزین آن. هر دو به همان مسیر امنِ `update.sh` ختم می‌شوند
(بکاپ → migrate → restart → health → rollback کد در شکست).

## اجزا

| فایل | نقش |
|---|---|
| `deploy/pull-latest.sh` | هسته: دریافت SHA → مقایسه با نسخهٔ نصب‌شده → دانلود → مهر نسخه → اجرای `update.sh` → دروازهٔ سلامت. |
| `deploy/setup-auto-pull.sh` | نصب‌کنندهٔ idempotent: اسکریپت‌ها، یونیت‌های systemd، secret وب‌هوک، پوشهٔ درخواست‌ها. |
| `deploy/systemd/aop-pull-latest.path` | با ساخته‌شدن فایل درخواست (`update.request`) سرویس را تریگر می‌کند. |
| `deploy/systemd/aop-pull-latest.service` | اجرای یک‌بارهٔ `pull-latest.sh --from-request` (با root). |
| `deploy/systemd/aop-pull-latest.timer` | تور ایمنی: هر ۱۵ دقیقه نسخه را بررسی می‌کند (idempotent). |
| `deploy/systemd/aop-deploy-webhook.service` | گیرندهٔ وب‌هوک GitHub (HMAC) روی `127.0.0.1:8766`. |
| `deploy/webhook-receiver.py` | تأیید امضای GitHub و لمس فایل درخواست (فقط loopback). |
| `deploy/nginx/aop.conf` | `location = /.well-known/aop-deploy` → پروکسی به گیرنده. |
| `deploy/update.sh` (تابع `install_pull_tooling`) | مکانیزم بروزرسانی خودش را با کد هم‌گام می‌کند (self-upgrading). |

## چرا ایمن است

- **بدون کلید روی سرور:** دانلود از مخزن عمومی با codeload انجام می‌شود؛ سرور هیچ
  دسترسی ورودی یا secret برای GitHub ندارد.
- **وب‌هوک HMAC:** گیرنده فقط درخواست‌هایی را می‌پذیرد که امضای `X-Hub-Signature-256`
  (SHA-256 بدنه با secret سرور) با هدر مطابقت داشته باشد؛ فقط رویداد `push` روی شاخهٔ
  هدف معتبر است. secret در `/opt/aop/shared/webhook-secret` (mode 600) نگه داری می‌شود.
- **جداسازی امتیاز:** پنل/وب‌هوک فقط یک فایل خالی لمس می‌کنند؛ اجرای واقعی (که root
  می‌خواهد) توسط `pull-latest.sh` انجام می‌شود. گیرنده با کاربر بی‌امتیاز `aop` اجرا می‌شود.
- **قفل انحصاری:** `pull-latest.sh` با `flock` هم‌زمانی را مدیریت می‌کند؛ دو تریگر هم‌زمان
  دیپلوی دوبل راه نمی‌اندازند (دومی منتظر یا نادیده گرفته می‌شود).
- **idempotent:** اگر SHA شاخه با نسخهٔ نصب‌شده یکی باشد (مگر `--force`) کاری انجام
  نمی‌شود؛ تایمر ۱۵ دقیقه‌ای بی‌خطر است.
- **بازگشت خودکار:** اگر سلامت پس از دیپلوی تأیید نشود، `update.sh` کد را به نسخهٔ قبل
  برمی‌گرداند.

## راه‌اندازی (یک‌بار، روی سرور)

```bash
# پس از نصب پایه (install.sh) و ست‌شدن .env:
sudo bash /opt/aop/current/deploy/setup-auto-pull.sh
```

خروجی شامل **Secret وب‌هوک** است. آن را در GitHub وارد کنید:

```
Repository → Settings → Webhooks → Add webhook
  Payload URL : https://<domain>/.well-known/aop-deploy
  Content type: application/json
  Secret      : <مقدار چاپ‌شده توسط setup-auto-pull.sh>
  SSL verification: فعال
  Events      : فقط «push»
```

از آن پس هر merge به `main` → وب‌هوک → دیپلوی خودکار (معمولاً زیر ۲ دقیقه، بدون قطعی).

## بروزرسانیِ خودِ سیستم (self-upgrading)

`deploy/update.sh` تابع `install_pull_tooling` دارد که هنگام هر دیپلوی، اسکریپت‌های
`pull-latest.sh` / `setup-auto-pull.sh` / `webhook-receiver.py` و یونیت‌های systemd را از
ریلیز تازه روی مسیرهای canonical نصب می‌کند. پس بهبودهای این سیستم نیز با همان merge به
`main` خودبه‌خود روی سرور می‌رسند — نیازی به اجرای دستیِ setup نیست.

## دستورهای مفید (عیب‌یابی)

```bash
sudo bash /opt/aop/current/deploy/pull-latest.sh --status   # وضعیت آخرین اجرا (JSON)
sudo bash /opt/aop/current/deploy/pull-latest.sh --check    # فقط بررسی نسخه (بدون دیپلوی)
sudo bash /opt/aop/current/deploy/pull-latest.sh --force    # دیپلوی اجباری
sudo bash /opt/aop/current/deploy/pull-latest.sh --dry-run  # تا پیش از اجرای update.sh
sudo journalctl -u aop-deploy-webhook -f                     # لاگ گیرندهٔ وب‌هوک
sudo journalctl -u aop-pull-latest -f                        # لاگ سرویس دیپلوی
tail -f /opt/aop/shared/update.log                          # لاگ کامل دیپلوی
cat /opt/aop/shared/update-status.json                      # وضعیت اتمیک (برای پنل)
```

## تست‌های مرتبط

- `${REPO}/scripts/test_updates_browser.mjs` — رفتار کلاینت پس از انتشار (platform-updates).
- مستندات کلاینت: [docs/platform-updates.md](../platform-updates.md).

## عیب‌یابی سریع

| علامت | علت احتمالی | رفع |
|---|---|---|
| وب‌هوک 403 می‌دهد | secret نامطابق | secret در گیرنده (`webhook-secret`) و GitHub یکسان باشد؛ `systemctl restart aop-deploy-webhook`. |
| دیپلوی اجرا نمی‌شود | خروجی به GitHub بسته | `curl -fsI https://codeload.github.com/MrOsram/LaLaMoz/tar.gz/refs/heads/main`. |
| تایمر کار نمی‌کند | واحد فعال نیست | `systemctl enable --now aop-pull-latest.timer`. |
| دکمهٔ پنل بی‌اثر | درخواست ساخته نمی‌شود | لاگ گیرنده/سرویس را چک کنید؛ دسترسی `/opt/aop/shared/requests` مالک `aop` باشد. |
