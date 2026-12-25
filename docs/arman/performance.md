# سنجه‌های اندازه‌گیری‌شده و ادعاهای مدل

اعداد زیر مربوط به faster-whisper-small در sandbox هستند و به مدل فارسی جدید تعمیم داده نمی‌شوند. VPS پس از نصب مدل تازه باید جداگانه اندازه‌گیری شود.

| سنجه | مقدار |
|------|-------|
| مدل baseline | faster-whisper-small CT2 — `model.bin` 248,203,797 B + سه فایل json |
| بارگذاری baseline (داغ) | 0.5s (log سرویس) |
| STT baseline | صدای 5.46s → متن در 5.40s (~1.0x realtime، 2 thread) |
| TTS espeak-ng | WAV 240,930 B در 0.03s |
| RSS baseline | 568,408 KB (~555MB) — سقف systemd فعلی 1200M |
| صف | سقف 4، هم‌زمانی 1 |

مدل هدف برای VPS چهارگیگابایتی/دو‌هسته‌ای: `C1Tech/whisper_base_persian` در قالب whisper.cpp GGML Q8. نسخهٔ تبدیل‌شدهٔ عمومی 81,768,602 بایت (~78 MiB)، SHA-256 `a8bcb0746be5c9741ba8d1c87c89cccb6fa1452e7878275071f5165a7c43f4a7` و مجوز اعلام‌شده Apache-2.0 است. installer از GitHub Release و سپس mirror پین‌شدهٔ Hugging Face می‌گیرد و اندازه/hash را کنترل می‌کند. Runtime از باینری wheel پین‌شدهٔ `pywhispercpp==1.5.1` استفاده می‌کند، زبان فارسی را ثابت می‌کند، حداکثر دو thread و beam-size 5 می‌گذارد؛ اگر بارگذاری این مدل شکست بخورد، faster-whisper-small محلی می‌ماند.

این انتخاب عمداً از مدل 814MB large-v3-turbo-int8 به مدل کوچک‌تر تغییر کرد تا با دو هسته و سقف 1200M سرویس سازگارتر باشد. عددهای leaderboard/مدل‌های دیگر با benchmark واقعی LaLaMoz قابل‌قیاس نیستند؛ هنوز WER، latency و RSS همین فایل روی VPS اندازه‌گیری نشده‌اند. تا زمانی که probe زنده مدل را در `/info` نشان ندهد، نباید ادعای نصب/کارکرد قطعی کرد.

**منابع:** [کارت مدل اصلی](https://huggingface.co/C1Tech/whisper_base_persian) · [قالب GGML و hash](https://huggingface.co/armantee/whisper-base-persian-ggml) · [نسخهٔ Release و checksum](https://github.com/Aryasaa/readalong-models/releases/tag/speech-models-v1)
