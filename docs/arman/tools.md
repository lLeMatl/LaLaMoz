# ابزارها و مجوزها

- سطوح مجوز: READ / ANALYZE / SUGGEST / DRAFT / EXECUTE / CONFIRM — در `apps/arman/models.py` + `services.py`.
- ابزارها فقط به سرویس‌های **واقعی** موجود وصل‌اند (quests/goals/health/mind/commitments/appstate)؛ بدون mock در production.
- عملیات EXECUTE فقط با توکن تأیید: توکن منقضی‌شونده (دقایق)، تک‌مصرفی، متصل به دقیق همان operation؛ کلید idempotency برای ارسال‌های تکراری.
- پاسخ `pending` = `{token, summary, expires_at}`؛ دکمه‌های UI «تأیید می‌کنم/لغو» → `confirm/` یا `cancel/`.
- میانبر صوتی «موز قرمز را بردم»: بدون فراخوانی مغز، مستقیم `ui_action:"commitment-open"` + audit نوع `shortcut`.
- `web.search` با سطح READ: Tavily با جست‌وجوی advanced (حداکثر ۸ نتیجه)، موضوع `general/news` و بازهٔ `day/week/month/year` در صورت تنظیم کلید؛ بدون Tavily از DuckDuckGo Lite و سپس پاسخ آنی/ویکی‌پدیا fallback می‌گیرد.
- پاسخ وب با درخواست دوم از مدل ترکیب می‌شود؛ ادعاهای مهم به نشانگرهای شماره‌دار ارجاع می‌گیرند و فهرست منابع فقط از URLهای HTTPS برگشتی ساخته می‌شود. دادهٔ وب ورودی نامطمئن است و دستورهای درون آن اجرا نمی‌شوند. شکست همهٔ ارائه‌دهنده‌ها صریح اعلام می‌شود.
- برای بهترین کیفیت، `TAVILY_API_KEY` و در صورت نیاز `TAVILY_SEARCH_TIMEOUT` را فقط در env سرور بگذارید؛ کلید در کد/مرورگر/لاگ ذخیره نمی‌شود.
