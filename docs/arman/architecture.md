# معماری

```
مرورگر (arman.js) ──REST/CSRF──▶ Django  apps.arman  (session/message/audio/confirm/cancel/history/status/speech)
                                     │
                     ┌───────────────┼──────────────────────────┐
                     ▼               ▼                          ▼
              Coarena API      ابزارهای واقعی             سرویس گفتار محلی
           (مغز، فقط شبکه)   (quests/goals/health/       (backend/arman_speech،
                              mind/commitments/…          فقط 127.0.0.1:8765)
                              از طریق سرویس‌های موجود)      STT: Whisper-Base Persian Q8 / whisper.cpp
                                                          TTS: piper(fa) → espeak-ng(fa)
```

**پل‌های ورود (بدون کاشی جداگانه)**
- چت اصلی هسته: `ai-fast-chat.js` پیام‌های `isCoreChat` را اول به `/api/v1/arman/message/` می‌فرستد (پاسخ با شکل chat.completions برمی‌گردد، سربرگ `X-AI-Source: arman`)؛ هر شکستی → بی‌صدا مسیر قدیمی (P0).
- فرمان صوتی: عبارتِ ناشناخته در `voice-control.js` به‌جای «فرمان شناخته نشد» → `askArman()`؛ پاسخ در وضعیت صوتی + باز شدن پنل برای pending.

**تصمیم‌های کلیدی**
- بدون LLM روی VPS؛ مغز فقط Coarena (`AI_UPSTREAM_BASE`، کلید فقط env/سرور).
- گفتار در پروسه جدا (systemd `aop-arman-speech`) — gunicorn را سنگین نمی‌کند.
- سقف منابع سرویس صوت (`MemoryMax=1200M`, `CPUQuota=150%`, `Nice=10`) تا سایت اصلی هرگز آسیب نبیند.
- خروجی مدل هرگز مستقیم اجرا نمی‌شود: فقط از `services.py` با اعتبارسنجی سمت سرور.
- مسیرهای API همه با `/` انتهایی (catch-all فرانت‌اند جلوتر می‌زند).
