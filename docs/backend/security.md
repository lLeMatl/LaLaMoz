# مدل امنیتی

## احراز هویت و نشست
- **Session Authentication** (کوکی `sessionid`): HttpOnly، SameSite=Lax، Secure روی HTTPS.
- نشست در PostgreSQL (`django_session`) → پس از restart سرور باقی می‌ماند.
- انقضای لغزان ۱۴ روزه (`SESSION_SAVE_EVERY_REQUEST`).
- ورود: `authenticate` + `login` → چرخش کلید نشست (ضد session fixation).
- تغییر رمز: `update_session_auth_hash` نشست فعلی را حفظ، بقیه را باطل می‌کند.
- بازیابی رمز: توکن یک‌بارمصرف جنگو (۲ ساعت)، پاسخ یکسان بدون افشای وجود ایمیل.

## CSRF
- همهٔ متدهای ناامن (حتی برای کاربر ناشناس: login/register) به `X-CSRFToken` نیاز دارند.
- `CsrfSessionAuthentication` (سفارشی) CSRF را برای ناشناس‌ها هم اجبار می‌کند → ضد Login-CSRF.
- کلاینت اول `GET /auth/csrf/` می‌زند؛ پس از login توکن تازه می‌گیرد (چرخش کوکی).
- `CSRF_COOKIE_HTTPONLY=False` (JS باید بخواند)، SameSite=Lax، Secure روی HTTPS.
- `CSRF_TRUSTED_ORIGINS` باید دامنهٔ HTTPS را شامل شود.

## جداسازی دادهٔ کاربران
- هر کوئری به `user=request.user` محدود؛ هیچ endpoint پارامتر user نمی‌پذیرد.
- `AppState` یک‌به‌یک با کاربر؛ projectionها FK به کاربر + UniqueConstraint(user, client_id).
- تست‌های `IsolationTests` + E2E مرورگر: کاربر B دادهٔ A را نمی‌بیند/تغییر نمی‌دهد (404).

## محدودیت نرخ (Throttling)
login `10/min` · register `6/hour` · password_reset `5/hour` · state_write `90/min` · ai `30/min` ·
anon `60/min` · user `240/min`. کش LocMem هر worker (برای استقرار چندنودی در آینده Redis).

## کلیدهای AI
- کلید سرویس فقط در env سرور (`AI_UPSTREAM_KEY`)؛ هرگز در فرانت‌اند/ریپو.
- پروکسی فقط دو مسیر مجاز دارد (ضد SSRF)؛ بدنه ≤ 1MB؛ timeout پیکربندی‌پذیر.
- کلید شخصی کاربر (اگر در sessionStorage باشد) فوروارد می‌شود؛ در حالت پروکسی هدر
  `Authorization` کلاینت حذف و کلید سرور جایگزین می‌شود.
- **باندل بدون کلید:** کلید `coa_…` که در `assets/js/app.js` جاسازی شده بود حذف شد.
  کلید شخصی فقط در `sessionStorage` همان نشست (فایل `assets/js/ai-key-store.js`) و هیچ کلیدی
  در HTML/JS نیست. اگر کلید قدیمی جایی منتشر شده، در پنل سرویس revoke/rotate شود.

## امنیت فرانت‌اند (حفظ‌شده از نسخهٔ استاتیک)
- CSP meta با هش اسکریپت‌های inline؛ `security-guard.js` اولین اسکریپت هر صفحه.
- اورلی ورود بالاترین لایه است و اورلی‌های اپ را تا زمان ورود غیرفعال می‌کند.
- مسیرهای حساس ریپو توسط Nginx مسدود (`backend/`, `deploy/`, `docs/`, `.env`, `.git`, …).
- در حالت توسعه، `serve_frontend` فقط allowlist (assets/, html, manifest, mp4) را سرو می‌کند
  و path traversal را می‌بندد.

## هدرها و TLS
- Nginx: `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`.
- جنگو (prod): HSTS یک‌ساله، `SECURE_SSL_REDIRECT`, `SECURE_PROXY_SSL_HEADER`.
- **هدر CSP جدا اضافه نشود** — با CSP meta تداخل می‌کند (هر دو اعمال می‌شوند و سخت‌گیرانه‌تر برنده).

## اعتبارسنجی ورودی
- state: شیء JSON، ≤ 2MB، عمق ≤ 16، بدون NaN/Infinity، سقف اندازهٔ collectionها.
- CRUD: serializerهای DRF با ChoiceField/MaxLength؛ عنوان خالی رد می‌شود.
- رمز: validators جنگو (طول، شباهت به کاربر، عمومی‌نبودن، عددی‌نبودن).

## لاگ و پایش
- لاگ چرخشی فایل (۱۰MB × ۵) + journald. کوئری‌های کند > 500ms در PostgreSQL لاگ می‌شوند.
- `backup.sh` مصرف دیسک را پایش می‌کند (> ۹۰٪ هشدار).
- `/api/v1/health/` برای uptime monitoring و rollback خودکار.

## آنچه عمداً انجام نشده (فاز فعلی)
- 2FA، قفل حساب پس از N شکست (django-axes)، rate-limit توزیع‌شده با Redis،
  ایمیل تأیید اجباری، CSP nonce-based. همگی در `unfinished.md` با دلیل.
