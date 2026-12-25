# عیب‌یابی

```bash
# وضعیت سرویس صوت (فقط localhost)
curl -s http://127.0.0.1:8765/info
# لاگ
journalctl -u aop-arman-speech -n 50   # پس از نصب با مجوز اپراتور
# چرخه کامل محلی
cd backend/arman_speech && .venv/bin/python selftest.py
# پر شدن RAM
# → مدل کوچک‌تر: ARMAN_STT_MODEL_DIR=.../faster-whisper-tiny
# 503 از سرویس در UI
# → status/ را ببینید: stt/tts available و engine/error
# تست UI
CHROME_PATH=... NODE_PATH=... node scripts/test_arman_ui.mjs
```

- 404 روی API → حتماً slash انتهایی.
- فایل صوتی400 → هدر معتبر ندارد (مرورگر نباید audio/mp4 بدون ftyp بفرستد).
