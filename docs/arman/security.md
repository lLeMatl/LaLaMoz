# امنیت

- **کلیدها:** فقط env/سرور؛ هیچ کلیدی در JS/HTML/log/git. خروجی مدل هرگز execute نمی‌شود.
- **CSRF:** کوکی `csrftoken` + هدر `X-CSRFToken` روی همه POST/DELETE (درون `@api_view` با `SessionAuthentication`).
- **Throttle:** scope اختصاصی `arman` روی message/audio/speech (config/settings/base.py).
- **حجم:** `ARMAN_MAX_AUDIO_BYTES` (پیش‌فرض 2MB) — قبل از هر پردازش.
- **magic bytes:** RIFF/EBML/OggS/ftyp — فایل بدون هدر معتبر = 400.
- **تزریق:** گفتار کاربر و خروجی مدل «غیرقابل اعتماد»‌اند؛ در prompt فقط به‌صورت داده (با مرزهای JSON)؛ ابزارها فقط لیست سفید داخلی.
- **نشست:** شناسه نشست سمت سرور؛ کلاینت فقط نگه می‌دارد؛ تاریخچه متعلق به همان نشست.
- **گفتار:** سرویس فقط `127.0.0.1` + هدر `Content-Type` اجباری؛ بدون پورت باز.
- **audit:** رویدادهای `shortcut/message/tool.pending/tool.execute/confirm/cancel/error`.
