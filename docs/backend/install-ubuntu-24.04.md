# نصب روی Ubuntu 24.04 LTS (VPS تهران — 2 vCPU / 4GB / 60GB SSD)

## پیش‌نیاز
- VPS تازه با Ubuntu 24.04 و دسترسی root (یا کاربر با sudo).
- پورت‌های 80 و 443 باز (فایروال/پنل提供商).
- domen یا IP برای دسترسی.

## نصب یک‌باره (سه روش)

### روش الف — از آرشیو ریلیز (پیشنهادی برای سرور تهران)
سرور تهران ممکن است به GitHub دسترسی مستقیم نداشته باشد؛ آرشیو را از بیرون منتقل کنید:
```bash
# روی ماشین خودتان (یا از GitHub Actions artifact):
git archive --format=tar.gz -o aop-release.tar.gz HEAD
scp aop-release.tar.gz root@SERVER_IP:/root/

# روی سرور:
ssh root@SERVER_IP
tar -xzf aop-release.tar.gz -C /root/aop-src --one-top-level 2>/dev/null || (mkdir -p /root/aop-src && tar -xzf aop-release.tar.gz -C /root/aop-src)
sudo bash /root/aop-src/deploy/install.sh /root/aop-release.tar.gz
```

### روش ب — از کلون ریپو (اگر سرور به GitHub دسترسی دارد)
```bash
sudo bash deploy/install.sh https://github.com/armannia125-ship-it/Arman-Of-Polaris-.git
```

### روش ج — از روی همین چکاوت
```bash
sudo bash deploy/install.sh
```

اسکریپت این کارها را انجام می‌دهد (ایده‌مپوتنت — اجرای دوباره داده را پاک نمی‌کند):
1. نصب `python3-venv`, `postgresql`, `nginx`, `curl`, `rsync`, `openssl`
2. ساخت کاربر سیستمی `aop` و مسیرهای `/opt/aop`, `/var/lib/aop`, `/var/log/aop`
3. ریلیز اولیه در `/opt/aop/releases/<timestamp>` + symlink `current`
4. venv مشترک `/opt/aop/venv` + نصب requirements
5. ساخت نقش و دیتابیس `aop` در PostgreSQL با رمز تصادفی
6. تولید `/opt/aop/shared/.env` (SECRET_KEY و رمز DB تصادفی؛ `chmod 640 root:aop`)
7. `migrate` + `collectstatic`
8. نصب و فعال‌سازی `aop-gunicorn.service` و `aop-backup.timer`
9. پیکربندی Nginx (`/etc/nginx/sites-available/aop.conf`)
10. تنظیم PostgreSQL برای 4GB RAM (`conf.d/aop-tuning.conf`)
11. بررسی سلامت `http://127.0.0.1/api/v1/health/`

## ساخت ادمین
```bash
sudo -u aop bash -c 'set -a; source /opt/aop/shared/.env; set +a; \
  cd /opt/aop/current/backend && /opt/aop/venv/bin/python manage.py createsuperuser'
```
یا هنگام نصب با env: `DJANGO_SUPERUSER_USERNAME=... DJANGO_SUPERUSER_PASSWORD=... sudo -E bash deploy/install.sh`.
ادمین: `http://SERVER/admin/`.

## تنظیم دامنه و HTTPS
بعد از نصب، `docs/backend/domain-ssl.md` را دنبال کنید (رکورد A، certbot، روشن‌کردن `DJANGO_SSL`).

## فعال‌سازی پروکسی هوش مصنوعی (اختیاری)
در `/opt/aop/shared/.env`:
```
AI_PROXY_ENABLED=1
AI_UPSTREAM_KEY=<کلید سرویس — فقط اینجا>
```
سپس `sudo systemctl restart aop-gunicorn`. کلید هرگز به فرانت‌اند نمی‌رود.

## تأیید نصب
```bash
curl -fsS http://127.0.0.1/api/v1/health/        # {"status":"ok","db":true,...}
systemctl status aop-gunicorn --no-pager
systemctl list-timers aop-backup.timer
sudo -u postgres psql -c '\l' | grep aop
```

## مسیرهای مهم
| مسیر | نقش |
|---|---|
| `/opt/aop/current` | ریلیز فعال (symlink) |
| `/opt/aop/shared/.env` | تنظیمات محیط (خارج از git) |
| `/opt/aop/shared/static` | استاتیک جنگو (ادمین/DRF) |
| `/opt/aop/venv` | محیط پایتون مشترک |
| `/var/lib/aop/backups` | بکاپ‌های دیتابیس |
| `/var/lib/aop/media` | رسانهٔ آپلودی |
| `/var/log/aop/django.log` | لاگ چرخشی (۱۰MB × ۵) |

## مصرف منابع (بودجهٔ 4GB)
- Gunicorn: ۳ worker × ۴ thread (gthread) ≈ ۵۵۰MB، سقف systemd `MemoryMax=1500M`
- PostgreSQL: `shared_buffers=512MB`, `effective_cache_size=2GB`, `max_connections=40`
- Nginx: ~۳۰MB · سیستم: ~۴۰۰MB → حاشیهٔ امن ~۱.۵GB
- **بدون Redis/Celery** در فاز فعلی (نیاز واقعی نیست).

## عیب‌یابی
```bash
journalctl -u aop-gunicorn -n 100 --no-pager
tail -n 50 /var/log/aop/django.log
sudo nginx -t && tail -n 30 /var/log/nginx/aop.error.log
sudo -u postgres pg_isready
```
- `502 Bad Gateway`: gunicorn بالا نیست → `systemctl restart aop-gunicorn`
- `400 Bad Request` روی دامنه: `DJANGO_ALLOWED_HOSTS` را در `.env` تنظیم کنید.
- خطای CSRF روی HTTPS: `DJANGO_CSRF_TRUSTED_ORIGINS=https://دامنه` را ست کنید.
