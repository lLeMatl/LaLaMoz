# مستندات API — نسخهٔ ۱

پایه: `/api/v1/` · احراز هویت: **Session Cookie** (HttpOnly, SameSite=Lax) + هدر `X-CSRFToken`
برای همهٔ متدهای ناامن (POST/PUT/PATCH/DELETE). همهٔ درخواست‌ها同源 (same-origin).

## قراردادهای عمومی
- پاسخ خطا: `{"detail": "پیام فارسی", "code": "snake_case", ...}`
- `401` = نشست لازم/منقضی · `403` = CSRF یا دسترسی · `409` = تداخل revision · `429` = محدودیت نرخ
- صفحه‌بندی فهرست‌ها: `?page=N&page_size=M` → `{count, next, previous, results}`
- تاریخ‌ها ISO-8601؛ timestampهای اپ میلی‌ثانیهٔ epoch هستند.

## سلامت و CSRF
| متد | مسیر | شرح |
|---|---|---|
| GET | `/health/` | بدون احراز. `{status, db, version, auth:"required", ai_proxy}`. اگر DB قطع باشد `503`. |
| GET | `/auth/csrf/` | کوکی CSRF می‌نشاند و `{csrf}` برمی‌گرداند. **اولین درخواست کلاینت.** |

## حساب کاربری
| متد | مسیر | بدن | پاسخ |
|---|---|---|---|
| POST | `/auth/register/` | `{username, password, email?, display_name?}` | `201 {user}` + نشست |
| POST | `/auth/login/` | `{username, password}` | `200 {user}` (خطا: `400 bad_credentials`) |
| POST | `/auth/logout/` | — | `200` |
| GET | `/auth/me/` | — | `{user}` |
| PATCH | `/auth/me/` | `{email?, display_name?, phone_number?}` | `{user}` |
| POST | `/auth/password/change/` | `{current_password, new_password}` | `200` (نشست حفظ می‌شود) |
| POST | `/auth/password/reset/` | `{email}` | `200` یکسان (بدون افشای وجود ایمیل) |
| POST | `/auth/password/reset/confirm/` | `{uid, token, new_password}` | `200` |

`user = {username, email, display_name, phone_number, date_joined}`.
نام کاربری یونیکد (فارسی مجاز). رمز: دست‌کم ۸ نویسه، غیرعمومی، غیرعددی.
محدودیت نرخ: login `10/min`، register `6/hour`، reset `5/hour`.

## وضعیت اپ (منبع یگانهٔ حقیقت)
| متد | مسیر | بدن | پاسخ |
|---|---|---|---|
| GET | `/state/` | — | `{revision, updated_at, data}` (اگر خالی: `data:null, revision:0`) |
| PUT | `/state/save/` | `{base_revision, data}` | `200 {revision, updated_at}` |
| GET | `/state/revision/` | — | `{revision, updated_at}` (سبک، برای polling) |

**کنترل هم‌زمانی خوش‌بینانه:** `base_revision` باید برابر revision جاری سرور باشد.
در غیر این صورت `409` با `{revision, updated_at, data, code:"revision_conflict"}` — کلاینت
دادهٔ سرور را با تغییرات محلی merge کرده و دوباره تلاش می‌کند (کلیدهای تغییریافتهٔ محلی برنده).
سقف حجم: ۲ مگابایت، عمق ۱۶. `data` همان ساختار `aop.state.v1` است (profile, quests, goals,
health, mind, chat, settings, economy, …). محدودیت نوشتن: `90/min`.

## مأموریت‌ها (CRUD رابطه‌ای)
| متد | مسیر | شرح |
|---|---|---|
| GET | `/quests/` | فهرست projection. فیلتر: `?status=todo|done|failed&goalId=…` |
| POST | `/quests/create/` | `{title, note?, difficulty?, due?, goalId?, tags?, id?}` → `201 {quest, revision}` |
| GET | `/quests/<id>/` | `{quest}` (id همان شناسهٔ کلاینت) |
| PATCH | `/quests/<id>/` | `{title?, note?, difficulty?, status?, due?, goalId?, tags?}` → `{quest, revision}` |
| DELETE | `/quests/<id>/` | `{revision}` |

`difficulty ∈ {easy, medium, hard, legendary}` · `status ∈ {todo, done, failed}`.
با `status=done` فیلد `doneAt` خودکار ست می‌شود. نوشتن از همان سرویس مشترکِ state انجام
می‌شود (سند + projection در یک تراکنش).

## هدف‌ها
همان الگو: `/goals/`, `/goals/create/`, `/goals/<id>/`.
فیلدها: `{title, why?, horizon? ∈ {short,mid,long}, priority? 1..5, status?}`.

## سلامت و نقشهٔ ذهنی (فقط خواندن projection)
- GET `/health/days/?from=YYYY-MM-DD&to=YYYY-MM-DD`
- GET `/mind/nodes/` · GET `/mind/edges/`

نوشتن این بخش‌ها از طریق `/state/save/` (سند کامل) انجام می‌شود؛ projectionها خودکار بازسازی می‌شوند.

## پروکسی هوش مصنوعی
| متد | مسیر | شرح |
|---|---|---|
| POST | `/ai/chat/completions` | بدنهٔ OpenAI-compatible به بالادست فوروارد می‌شود |
| GET | `/ai/models` | فهرست مدل‌ها |

کلید سرویس **فقط سمت سرور** (env). اگر کاربر کلید شخصی فرستاده باشد همان فوروارد می‌شود.
پاسخ جریانی (SSE) بدون بافر عبور می‌کند. خطاها: `503 ai_proxy_disabled`, `502 ai_upstream_error`,
`504 ai_timeout`. محدودیت: `30/min`. فقط دو مسیر مجاز (ضد SSRF).

## جداسازی کاربران
هر کوئری به `user=request.user` محدود است. کاربر B هرگز دادهٔ کاربر A را نمی‌بیند/تغییر نمی‌دهد
(تست‌های `IsolationTests` و E2E این را تأیید می‌کنند).
