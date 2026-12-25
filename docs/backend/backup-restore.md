# بکاپ و بازگردانی

## بکاپ خودکار
- `aop-backup.timer` هر روز ۰۳:۳۰ (وقت سرور) `backup.sh` را اجرا می‌کند.
- فرمت: `pg_dump -Fc` (فشرده، سفارشی، قابل restore انتخابی).
- محل: `/var/lib/aop/backups/aop-auto-<timestamp>.dump`
- نگهداری: ۱۴ بکاپ روزانه + ۱۰ بکاپ `predeploy-*`.
- پایش دیسک: اگر مصرف > ۹۰٪ باشد هشدار و exit 1.

```bash
systemctl list-timers aop-backup.timer     # زمان اجرای بعدی
sudo bash /opt/aop/current/deploy/backup.sh # بکاپ دستی
sudo bash /opt/aop/current/deploy/backup.sh --tag before-big-change
```

## بکاپ خارج از سرور (توصیهٔ اکید)
بکاپ روی همان دیسک در برابر خرابی سرور محافظت نمی‌کند. مرتباً کپی بگیرید:
```bash
rsync -avz root@SERVER:/var/lib/aop/backups/ ~/aop-backups/
# یا به فضای ابری/آفلاین
```

## بازگردانی
```bash
sudo bash /opt/aop/current/deploy/restore.sh /var/lib/aop/backups/aop-auto-YYYYmmdd-HHMMSS.dump
```
اسکریپت:
1. تأیید صریح می‌خواهد (تایپ `yes`).
2. `aop-gunicorn` را متوقف می‌کند.
3. `pg_restore --clean --if-exists --no-owner -d aop` — دادهٔ فعلی جایگزین می‌شود.
4. سرویس را شروع و سلامت را چک می‌کند.

> ⚠️ بازگردانی دادهٔ بعد از بکاپ را از بین می‌برد. همیشه اول یک بکاپ تازه از وضعیت فعلی بگیرید.

## بازگردانی انتخابی (یک جدول)
```bash
sudo -u postgres pg_restore -d aop --clean --if-exists -t appstate_quest /path/dump.dump
```

## مهاجرت به سرور جدید
1. روی سرور قدیم: `backup.sh` و کپی dump به بیرون.
2. روی سرور جدید: `install.sh` (دیتابیس خالی می‌سازد).
3. `restore.sh /path/dump.dump` (دادهٔ قدیم جایگزین می‌شود).
4. تنظیم دامنه/SSL و `.env` را منتقل کنید.

## یکپارچگی
- `pg_dump -Fc` سازگار با همان نسخهٔ PostgreSQL است (16). برای ارتقای نسخه، از
  `pg_dumpall` یا dump منطقی و restore روی نسخهٔ جدید استفاده کنید.
- رسانه‌ها (`/var/lib/aop/media`) جدا بکاپ بگیرید: `tar -czf media.tar.gz -C /var/lib/aop media`.
