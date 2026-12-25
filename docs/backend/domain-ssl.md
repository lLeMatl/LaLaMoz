# اتصال دامنه و SSL (Let's Encrypt)

## ۱) رکورد DNS
در پنل دامنه، رکورد A بسازید:
```
type: A   name: @    value: SERVER_IP   ttl: 300
type: A   name: www  value: SERVER_IP   ttl: 300
```
انتشار DNS ممکن است چند دقیقه تا چند ساعت طول بکشد. بررسی: `dig +short example.com`.

## ۲) تنظیم ALLOWED_HOSTS و CSRF
در `/opt/aop/shared/.env`:
```
DJANGO_ALLOWED_HOSTS=example.com,www.example.com,SERVER_IP
DJANGO_CSRF_TRUSTED_ORIGINS=https://example.com,https://www.example.com
```
`sudo systemctl restart aop-gunicorn`.

## ۳) دریافت گواهی با certbot
```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d example.com -d www.example.com --redirect -m you@example.com --agree-tos
```
certbot به‌صورت خودکار:
- گواهی می‌گیرد و در Nginx نصب می‌کند.
- HTTP → HTTPS ریدایرکت می‌کند.
- تایمر تمدید خودکار می‌سازد (`systemctl list-timers | grep certbot`).

> نکته برای سرور تهران: Let's Encrypt معمولاً در دسترس است. اگر ACME چالش خورد،
> از DNS-01 استفاده کنید: `certbot certonly --manual --preferred-challenges dns -d example.com`.

## ۴) روشن‌کردن تنظیمات امن جنگو
در `.env`:
```
DJANGO_SSL=1
DJANGO_SECURE_SSL_REDIRECT=1
```
`sudo systemctl restart aop-gunicorn`. این‌ها فعال می‌کنند:
- `SESSION_COOKIE_SECURE` و `CSRF_COOKIE_SECURE` (کوکی فقط روی HTTPS)
- `SECURE_SSL_REDIRECT`, HSTS (یک‌ساله، includeSubDomains، preload)
- `SECURE_PROXY_SSL_HEADER` (اعتماد به `X-Forwarded-Proto` از Nginx)

## ۵) تأیید
```bash
curl -fsS https://example.com/api/v1/health/
curl -I https://example.com/ | grep -i strict-transport   # HSTS
```
مرورگر: قفل سبز، ورود/ثبت‌نام کار می‌کند، کوکی‌ها Secure هستند.

## نکات امنیتی
- CSP از `<meta>` خود صفحه اعمال می‌شود؛ **هدر CSP جدا اضافه نکنید** (با meta تداخل می‌کند).
- Nginx هدرهای `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY` را می‌فرستد.
- مسیرهای `backend/`, `deploy/`, `docs/`, `scripts/`, فایل‌های `.md/.py/.sh/.env` توسط Nginx مسدودند.
- اگر فقط IP دارید (بدون دامنه)، `DJANGO_SSL=0` بماند؛ کوکی‌ها روی HTTP کار می‌کنند ولی
  برای production واقعی دامنه + HTTPS اکیداً توصیه می‌شود.
