# استقرار

- فایل واحد: `deploy/systemd/aop-arman-speech.service` (**فقط فایل در repo — نصب دستی/با مجوز اپراتور، هرگز خودکار**).
- سقف منابع + `ProtectSystem=full` + `NoNewPrivileges`.
- venv جدا: `backend/arman_speech/requirements.txt` → `/opt/aop/shared/arman-venv` (بدون دست زدن به requirements اصلی).
- مدل‌ها در `/opt/aop/shared/arman-models/` (پایدار بین deploy ها).
- **اسکریپت نصب صدا روی VPS** (`backend/arman_speech/install_vps.sh`): دانلود STT (فقط در صورت نبود) + صدای piper فارسی از HuggingFace (شبکه VPS باز است) — در صورت شکست: espeak-ng همچنان فعال و صادقانه گزارش می‌شود.
- gunicorn به سرویس صوت وابسته نیست؛ خطای گفتار = پاسخ متنی + پیام صادقانه.
