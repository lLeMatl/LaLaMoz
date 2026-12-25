# تست‌ها (همه واقعی، بدون ادعای ساختگی)

| مجموعه | دستور | نتیجه اندازه‌گیری‌شده |
|--------|-------|------------------------|
| بک‌اند | `DJANGO_SETTINGS_MODULE=config.settings.test manage.py test apps` | OK (28 تست ARMAN + 28 تعهد + سایر) |
| UI آرمان | `node scripts/test_arman_ui.mjs` | **21/21** (شامل P4 واقعی: متن → پنل تعهد) |
| دسترسی سریع | `node scripts/test_navigation_tiles.mjs` | PASS (10 کاشی در320/390/1280) |
| ESM کامل | حلقه `scripts/test_*.mjs` | **58/58** |
| JS کامل | حلقه `scripts/test_*.js` | **8/8** |
| صوت | `backend/arman_speech/selftest.py` | PASS (چرخه کامل) |
| مهاجرت | `makemigrations --check` | No changes detected |
| امنیت | `scripts/audit_security.py` | no failures |
| انبار صوتی | `update_voice_inventory.py --check` | مطابقت |

نکته تست: صفحه با `?skip-entry` (دروازه آنبوردینگ) باز می‌شود؛ `page.type` در puppeteer فاصله فارسی را می‌بلعد → مقداردهی مستقیم value.
