# API — `/api/v1/arman/` (همه با slash انتهایی)

| متد | مسیر | بدنه | پاسخ موفق |
|-----|------|------|-----------|
| GET/POST | `session/` | — / `{session_id}` | `{session_id}` |
| POST | `message/` | `{text, session_id?}` + هدر `Idempotency-Key` (اختیاری) | `{reply, session_id, message_id, action?, pending?, ui_action, transcript?, duplicate?}` |
| POST | `audio/` | multipart `audio` + `session_id?` | مثل message (+transcript) |
| POST | `confirm/` | `{token}` | `{done, result}` |
| POST | `cancel/` | `{token}` | `{cancelled}` |
| GET | `history/?session_id=` | — | `{session_id, messages:[{role,text,kind,message_id}]}` |
| DELETE | `history/` | `{session_id}` | 204 |
| GET | `status/` | — | `{available, brain:{…}, speech:{…}, permission}` |
| POST | `speech/` | `{message_id}` | WAV (`audio/wav`) |

**کدها:** 400 (empty_text/text_too_long/bad_audio_format/bad_length) · 404 · 409 (already_done/expired/cancelled) · 413 (audio_too_large) · 422 (empty_transcript) · 429 · 502 (stt_failed/bad_model_output) · 503 (brain_unavailable/stt_unavailable/speech_busy).

**Idempotency-Key:** `^[A-Za-z0-9._-]{8,64}$` → تکرار همان کلید = پاسخ ذخیره‌شده با `duplicate:true`.
