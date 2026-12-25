# QA-BACKLOG — کارهای باقی‌ماندهٔ تست (قبل از ادعای production-ready)

## ۲۰۲۶-۱۲-۱۹ — ادامهٔ همان باگ: ریشهٔ بازمانده، گیتِ بوت index.html (این PR)

**گزارش مالک (پس از #326):** «هنوزم مشکل داره؛ دکمهٔ "ورود و بازیابی اطلاعات"
هیچ کاری نمی‌کند، اطلاعات بازیابی نمی‌شود و دوباره برمی‌گردم تو همون صفحهٔ معرفی.»

**ریشه (بازتولید با سفر واقعی entry→index در jsdom):** فیکسِ epoch در #326
درست بود ولی **کافی نبود** — `index.html` یک **گیتِ بوتِ blocking** بالای صفحه
دارد که پیش از هر کد دیگری (حساب‌همگام‌سازی، epoch) اجرا می‌شود: اگر
`aop.state.v1` نباشد یا آنبوردینگ‌نشده باشد، بی‌صدا `location.replace("./aop-entry.html")`
می‌کند. در مسیر دیالوگ، `AOPSync.start` اگر سندِ سرور `null` باشد (یا pull شکست
خورده باشد) `hydrate({})` می‌کند → state ناتمام → **همان بازگشتِ گزارش‌شده**.
سناریوی سند آنبوردینگ‌شده با هارنس سالم است (به index می‌رسد و می‌ماند)؛
سناریوی `null` در گیتِ بوت bounce می‌خورد — دقیقاً علائم کاربر.

**دامنه:** در handler ورودِ `aop-entry.html`، بین `AOPSync.start` و
`location.replace`، گاردِ بازیابی اضافه شد: همان شرطِ گیتِ بوت
(`settings.onboarded || profile.name`) روی `aop.state.v1` خوانده می‌شود؛ اگر
آنبوردینگ‌شده نبود **ریدایرکت نمی‌شود** و خطای صادقانه در خود دیالوگ نمایش
داده می‌شود («بازیابی انجام نشد؛ … از شروع مسیر وارد شو»). پیامِ خطای دقیقِ
`Error` به‌جای پیام عمومیِ «رمز را بررسی کن» نمایش داده می‌شود (`err.data.detail`
س‌پس `err.message` سپس fallback) و رمز تا تأییدِ بازیابی در فیلد می‌ماند تا
تلاش مجدد بدون تایپِ دوباره باشد. نشانهٔ epoch از #326 سر جای خود است.
هش‌های CSP با `--write-csp` بازتولید شد.

**تست‌های تازه:**
* `scripts/test_returning_login_gates.mjs` — دروازهٔ بوتِ واقعیِ index.html
  (state خالی/ناقص/خراب → bounce؛ آنبوردینگ‌شده → ماندن؛ skip-entry) +
  `ensureOnboardingEpoch` واقعیِ backend-sync (با نشانه → ماندن؛ بدون نشانه →
  bounce به entry + پاک‌شدن state) + قراردادِ گاردِ دیالوگ قبل از ریدایرکت.
* `scripts/test_returning_login_browser.mjs` — e2e با مرورگر واقعی و سرور
  مِک‌شدهٔ `/api/v1`: سناریوی سند آنبوردینگ‌شده باید به index برسد و ۱٫۵ ثانیه
  بماند (state + epoch)؛ سناریوی سند `null` باید خطای «بازیابی انجام نشد» را
  در دیالوگ ببیند، `#returningLogin` باز بماند و هیچ ریدایرکتی رخ ندهد.
  قدمِ نام‌دار در `deploy-pages.yml` با `REQUIRE_BROWSER_TESTS=1`.
* `test_returning_user_pwa.mjs` — assertionهای گارد (خواندن `aop.state.v1` با
  همان شرطِ گیت، throw قبل از `location.replace`، نگه‌داشتن رمز، ترجیح
  `err.message`) + پنجرهٔ assertionِ epoch از 1600 به 2400 باز شد.

**تکمیلِ بعد از e2e مرورگری (یافتهٔ مهم):** اولین اجرای مرورگریِ CI با مِکِ
ترکیبی، زنجیرهٔ کاملِ بازگشت را با breadcrumb هر سند نشان داد: state✅ ولی
**`epoch=null`** روی index → گیتِ epoch در `aop-appearance` state را پاک کرد و
به `aop-entry` فرستاد («state بدون نشانه → پاک‌شدن → برگشت به معرفی») →
entry-restore بازیابی کرد و پوسته سالم شد. ریشهٔ آن حلقهٔ کوچک: **هر مسیری که
state را می‌نویسد و بدون نشانهٔ epoch به پوسته می‌رود** (نه دیالوگ — دیالوگ
در مسابقهٔ تست با entry-restore باخت و وسط کار قطع شد). سخت‌سازی:
* دیالوگ: `pending-local` **بلافاصله بعد از گارد** (پیش از health)؛ بعد به
  epoch سرور ارتقا می‌یابد — قطع شدن health یا بسته شدن صفحه دیگر حلقه نمی‌سازد.
* `restoreExistingAccount` و `entry-restore.js` (v=6→v=7): نوشتن state با
  نشانهٔ `pending-local` قبل از ریدایرکت — همان residual risk شناخته‌شدهٔ #325.
* تست: `test_returning_login_gates.mjs` این سه مسیر را قفل می‌کند؛ e2e با
  pointerdown زودهنگام مسابقهٔ entry-restore را می‌بندد و `aop-appearance.html`
  را مقصدِ مجازِ پوسته می‌پذیرد (دروازهٔ تم برای دستگاهِ تازه طراحیِ عادی است).

**اجراشده و پاس (محلی):** حلقهٔ کاملِ `scripts/test_*.mjs` (119 تست، 0 شکست) ·
`ux.py check` · `audit_security.py` · `update_voice_inventory.py --check` ·
هارنس سفر entry→index با مرحلهٔ ۳ (بارگذاری واقعی index با state برداشته‌شده:
فقط appearance-gate، بدون bounce به entry) — سناریو onboarded → ورود سالم؛
سناریو null → خطای درون‌دیالوگ، بدون ریدایرکت.

## ۲۰۲۶-۱۲-۱۹ — باگ «دکمهٔ ورود و بازیابی اطلاعات هیچ کاری نمی‌کند» (این PR)

**گزارش مالک:** «دکمه "ورود و بازیابی اطلاعات" را که می‌زنم اتفاقی نمی‌افتد و
اطلاعات بازیابی نمی‌شود و وارد صفحهٔ اصلی پلتفرم نمی‌شوم.»

**ریشه:** کاربرِ برگشته روی پروفایل تازه (دستگاه جدید یا localStorage پاک‌شده) از
دیالوگ ورود می‌رود؛ در این مسیر هیچ‌کدام از کلیدهای `aop.onboarding.epoch.v1`
نوشته نمی‌شد (فقط `markOnboardingComplete` در پایان آنبوردینگ آن را می‌نویسد). در
`index.html`، `account-sync` پیش از `me()` صدا می‌زند و `AOPSync.ensureOnboardingEpoch`
با `done=null` وارد شاخهٔ ریست می‌شود که `STALE_LOCAL_KEYS` (شامل `aop.state.v1`) را
پاک می‌کند و کاربر را با `location.replace("./aop-entry.html")` به صفحهٔ خوشامد
برمی‌گرداند — یعنی ورودِ موفق، state کشیده‌شده از سرور پاک می‌شد و کاربر در حلقهٔ
«دکمه هیچ کاری نمی‌کند» می‌ماند. گارد `lsGet(KEY) !== null` هم عملاً مرده بود چون
همان حلقه پیش از بررسی، `KEY` را حذف می‌کند. باگ با هارنس jsdom بازتولید شد
(`ensureOnboardingEpoch` → redirect=true و پاک‌شدن state).

**دامنه:** در handler ورودِ `aop-entry.html`، بین `AOPSync.start` و
`location.replace`، نشانهٔ epoch سرور با `AOPApi.health` نوشته می‌شود
(`aop.onboarding.epoch.v1` + `aop.onboarding.resetEpoch.v1`) و در نبودِ پاسخ سلامت،
`pending-local` (که خودِ `index.html` آن را به epoch سرور تازه می‌کند). هش‌های CSP با
`audit_security.py --write-csp` بازتولید شد و assertion تازه در
`test_returning_user_pwa.mjs` روی همان نوشتن در همان لنگر می‌شود.

**اجراشده و پاس (محلی):** `test_returning_user_pwa` · `test_csp_hashes` ·
`audit_security.py` · `ux.py check` · `update_voice_inventory.py --check` ·
هارنس jsdom (ورود کامل با stub سرور + اثبات bounce قبل/بعد از فیکس).

## ۲۰۲۶-۱۲-۱۸ — حذف کارت «انتخاب‌های تو» از صفحهٔ «دوست داری روی چی کار کنی؟» (این PR)

**گزارش مالک:** «کارت "انتخاب های تو" که اون پایین صفحه "دوست داری روی چی کار
کنی؟" است را حذف کن.» کارت وضعیتِ `.focus-selection-status` (شامل `#focusSelectedCount`)
زیر چیپ‌های حوزه در مرحلهٔ `game-focus` حذف شد: HTML داخل قالب «Screens markup»،
نوشتن `textContent` در `syncFocusSelections`، استایل‌های inline و پنج بلوک در
`growth-radar.css` (سه ریسپانسیو). اعلان sr-only `#focusLiveAnnounce` و منطق
انتخاب/ذخیره `focusAreas` دست‌نخورده ماند. در `test_entry_minigames.mjs` هفده
assertion شمارش به `.focus-chip.selected` count و assertion فاصلهٔ status bar تا
CTA حذف شد؛ هش‌های CSP با `audit_security.py --write-csp` بازتولید شد.

## ۲۰۲۶-۱۲-۱۸ — حذف کامل مودال «نسخهٔ پیش‌انتشار» (این PR)

**گزارش مالک:** «کاملاً مودال هشدار پیش‌انتشار حذف شود؛ دیگر هرگز به کاربر
نشان داده نشود.» مودالِ ورودیِ هر بار (`pre-release-notice.js/css`، API
`AOPPreReleaseNotice`، کلاس‌های `aop-prerelease-dialog/fallback`) از هر دو نقطهٔ
ورود حذف شد.

**دامنه:** `index.html` و `aop-entry.html` (کامنت + لینک CSS + تگ script)،
حذف فایل‌های `assets/js/pre-release-notice.js`، `assets/css/pre-release-notice.css`
و تست اختصاصی `scripts/test_pre_release_notice.mjs`، حذف helper
`dismissNotice` و سه فراخوانی‌اش در `test_appearance_themes_browser.mjs`
(فقط همین تستِ مرورگری با مودال کار داشت)، و بازتولید `voice-inventory.json`
(ورودی «بستن اعلان» که منبعش فایل حذف‌شده بود). پرچم‌های `?skipNotice` /
`?skipPrerelease` هم حذف شدند — نه به‌عنوان workaround، بلکه چون کل مودال رفت.
متادیتای `meta[name="aop-release"]` دست‌نخورده ماند چون `install-prompt.js` و
`platform-updates.js` مستقل از مودال از آن استفاده می‌کنند. ورودی‌های تاریخی
همین لاگ که به مودال اشاره دارند (ردیف‌های قدیمیِ Escape/سنجهٔ ۵/CI) عمداً به‌عنوان
سابقهٔ تاریخی حفظ شدند؛ پرسش بازِ «تصمیم محصول دربارهٔ مودال در تست‌ها» با حذف
کاملِ خودِ مودال بسته شد.

**اجراشده و پاس (محلی):** `ux.py check` · `update_voice_inventory.py --check`
(۱۹۹۳/۳۴/۶۸) · `audit_security.py` · کل باتری ESM (با `package.json` موقت
`type:module`) و CommonJS · `node --check` فایل تغییریافته · sweep کامل مخزن
برای همهٔ شناسه‌ها = صفر ارجاع باقی‌مانده.

## ۲۰۲۶-۱۲-۱۷ — تغییر نام «آینده‌نگری» به «مینی اکسل» (این PR)

**گزارش مالک:** «اسم " آینده نگری " رو بکن " مینی اکسل "». تغییر نامِ نمایشیِ
همان خانهٔ باز جعبهٔ جادویی (صفحهٔ شبکهٔ ستون×سطر) در کل رابط، صوت، تور و مستندات.

**دامنه:** UI/voice فقط — برچسب‌ها و `aria-label`های `magicbox-view.js` (۱۴ مورد،
از جمله راهنما و دکمهٔ «بازگشت به …»)، بازخوردهای `voice-control.js` (۳)، دو
قدم `site-tour.js`، کلیدهای `subroutes` در `voice-commands.js` (دو کلید قدیمیِ
«اینده نگری»/«آینده نگری» در یک کلید «مینی اکسل» ادغام شد — `normalizeVoice`
ZWNJ و ي/ك را یکسان می‌کند؛ «جعبه جادویی و آینده نگری» ← «جعبه جادویی و مینی اکسل»؛
«فیوچرسایت» به‌عنوان مترادف ماند)، یک برچسب داخل باندل `app.js`، کامنت‌های
`app.css`/`magicbox-engine.js`، کمک‌متن Whisper در `backend/arman_speech/service.py`
(لنگر املایی نام برنامه)، و `docs/voice-vocabulary.md`. `game-src`، `aop-entry.html`،
`index-25-1.html`، کلیدهای `aop.state.v1` و منطق بیزینسی بدون تغییر (diff صفر).

**`?v=` (همه با هم):** `app.css` ۱۰۱→۱۰۲ (index + aop-appearance)، `app.js`
۹۷→۹۸ (هر دو ارجاع)، `voice-control.js` ۳۶→۳۷، `voice-commands.js` ۱۲/۱۱→۱۳
(پریلود + سه ایمپورتر + هوک‌های دو تست)، `voice-targets.js` ۱۰/۱۱→۱۲،
`voice-alternatives.js` ۸→۹، `site-tour.js` ۱۶→۱۷، `magicbox-engine.js` ۱۲→۱۳،
`magicbox-view.js` ۱۹→۲۰.

**اجراشده و پاس (محلی):** `ux.py check` (exit 0) ·
`update_voice_inventory.py --check` (۱۹۱۵ اصطلاح / ۳۴ alias بخش / ۶۸ alias فرمان؛
دلتا دقیقاً همان rename است — ۱۶ اصطلاح قدیمی حذف، ۱۴ جدید اضافه) ·
`audit_security.py` (no failures — فقط هش اسکریپت‌های inline را می‌خواند) ·
`node --check` روی هر ۸ فایل JS تغییریافته · کل باتری ESM
(`node scripts/test_*.mjs` با `package.json` موقت `type:module`) و CommonJS:
۰ شکست، و skipها دقیقاً برابر baseline (همان `fullscreen_gate` و `magicbox_ui`
بی‌مرورگر/jsdom) · تست‌های حیاتی CI با اجرای مستقل: `test_voice_commands` ·
`test_voice_alternatives` · `test_voice_targets` · `test_magicbox_route` ·
`test_qa_fixes` · `test_site_tour`.

**اینجا اجرا نشد (نیازمند مرورگر — در CI پوشش داده می‌شود):**
`test_voice_browser` (گفت‌وگوی صوتیِ با نام جدید)، `test_foresight_ai`،
بقیهٔ تست‌های puppeteer، و اسکرین‌شات‌های ۳۹۰×۸۴۴ / ۱۲۸۰×۸۰۰ (DoD #5) —
در این sandbox مرورگری نیست؛ در صورت نیاز مالک می‌تواند قبل/بعد را محلی بگیرد.

## ۲۰۲۶-۱۲-۰۹ — نوار پایین روی چت هوش مصنوعی می‌افتاد (این PR)

**گزارش مالک:** «اون منو پایین گاهی میفته روی اجزای دیگه و اختلال ایجاد میکنه
مثلاً تو چت هوش مصنوعی». علت: پنل چت `bottom: 0` بود و `nav.fixed.bottom-0`
(Tailwind `z-50`) خواهرِ آن و بالاتر از آن نقاشی می‌شد → کادر «درخواستت رو بنویس…»
و دکمهٔ ارسال زیر پنج تب می‌ماندند و اولین لمس به‌جای تایپ، صفحه را عوض می‌کرد.
«گاهی» هم دقیقاً از همین می‌آمد: دسکتاپ نوار ندارد، و با کیبورد باز (`html.aop-kb`)
نوار مخفی می‌شود — پس فقط گوشیِ بدون کیبورد باز می‌دید.

**دامنه:** UI فقط — `app.css` (توکن `--aop-nav-h` + `bottom` پنل چت + padding
`aop-chat-composer`), `appearance.js` (`syncNavHeight`، همان الگوی `syncHeaderHeight`
که از قبل `--aop-header-h` را می‌سنجد), `voice-control.css`/`commitment.css`/`premium.css`
(فاصله‌های سخت‌کدشدهٔ ۶۲/۸۴/۱۳۲px که فرضشان ارتفاع نوار بود), `index.html` و
`aop-appearance.html` (`?v`), و تست جدید `scripts/test_bottom_nav_overlap.mjs`.
`app.js`، `index-25-1.html`، منطق ماموریت/آمار، مسیرها و کلیدهای `aop.state.v1`
بدون تغییر (diff صفر).

**چه چیزی اندازه‌گیری شد (Chromium 158 headless، نه از روی اسکرین‌شات):**
`getBoundingClientRect()` + پیمانهٔ لمس با `document.elementsFromPoint` (تا ترتیب
نقاشیِ واقعی ملاک باشد، نه فرض z-index)، در ۳۲۰×۶۵۳ / ۳۹۰×۸۴۴ / ۴۳۰×۹۳۲ /
۸۴۴×۳۹۰ / ۸۲۰×۱۱۸۰ / ۱۲۸۰×۸۰۰.
- **قبل:** مرکز `textarea.aop-input` و `button.aop-send` ۱۷px (۳۹۰) و ۳۲px (۳۲۰)
  زیر `navTop` بود و نقطهٔ لمس به `button.flex.min-w-[74px]` / `span.text-[12px]`
  (یعنی خود تب‌ها) می‌رسید. نوار در ۳۲۰px به ۷۳px می‌رسید (برچسب‌ها دوخط می‌شوند)
  و در ۳۹۰px ۵۸px — پس هر عدد ثابتی برای «فاصله از نوار» غلط بود.
  لایهٔ زیرنویس صوت (`.vc-toast`) هم تب‌های «بازیکن» و «سلامت» را می‌بلعید.
- **بعد:** `composer.bottom == nav.top` در همهٔ ویوپورت‌های ناوباردار (۷۸۶=۷۸۶،
  ۵۸۰=۵۸۰)، نقطهٔ لمس `TEXTAREA.aop-input`، هیچ تبی مسدود نیست،
  `--aop-nav-h = 58px / 73px / 0px` (دسکتاپ صفر، و با `html.aop-kb` هم صفر).
  ممیزی دوطرفهٔ «نوار روی کنترل» / «لایه روی نوار» روی هشت مسیر
  (home/ai/quests/health/workout/settings/magicbox/player) × چهار ویوپورت:
  قبل ۶ برخورد، بعد ۰.
- **لایه‌های پایین (اندازه‌گیری با stub و `animation:none` تا حالت پایدار)،
  فاصله تا لبهٔ نوار — قبل ← بعد:** `.vc-toast` ۴۲-/ ۵۷-/۴۲-px ← ۱۶+px در
  ۳۹۰/۳۲۰/افقی؛ `.vc-emergency` ۱۱-/px در ۳۲۰ ← ۴+px؛ `.aop-commit-toast`
  ۱۱+ ← ۲۰+px در ۳۲۰؛ `.aop-moment-host` در افقی ۳۴-/px ← ۱۶+px.
  دسکتاپ (نوار مخفی) در همهٔ آن‌ها عدد قبلی‌اش را نگه داشت: ۸۴/۲۴/۱۶/۶۲/۱۳۲px.

**اجراشده و پاس:** `ux.py check` (exit 0، فقط WARNهای موجود) ·
`test_bottom_nav_overlap` (PASS بعد / روی HEADِ قبل با ۲۰ شکست FAIL می‌شود) ·
`test_header_overlap` · `test_chat_runtime` · `test_chat_freeze_guard` ·
`test_voice_browser` · `test_quest_reward` · `test_magicbox_route` ·
`test_magicbox_ui` · `test_navigation_tiles` · `test_player_layout` ·
`test_settings_corners` · `test_entry_layers` · `test_entry_layout` ·
`test_arman_ui` · `test_install_prompt` · `test_animation_cache` ·
`test_week_strip` · `test_water_reward` · `test_stats_viz` · `test_qa_fixes`
(۳۷ pass / ۰ fail) · `test_boot_mount` · `test_workout_animation` ·
`test_css_sanity` · `test_merge_sanity` · `test_layout_cascade` ·
`test_screen_visibility` · `audit_security.py` (no failures) ·
`node --test test_api_client test_backend_sync` (۳۴/۰) ·
اسکرین‌شات قبل/بعد ۳۹۰×۸۴۴ و ۱۲۸۰×۸۰۰ در `visual-shots/` (محلی، gitignore).

**شکست‌های از‌قبل‌موجود (با اجرای موازی روی همین commit تأیید شد؛ به این diff
ربطی ندارند):** `test_compact_cards` («320 home: empty quests too tall»)،
`test_site_tour` (timeout روی `.aop-site-tour-tip`)،
`test_appearance_themes_browser` (assertion رنگ تم — ریسک localStorage که در
بند «شب زغالی» همین فایل ثبت شده). `update_voice_inventory.py --check` هم روی
HEAD خشک است. تست‌های نیازمند Django (`test_commitment_ui`, `test_network_browser`,
`test_updates_browser`) در این سندباکس SKIP/BLOCKED ماندند.

**ریسک باقی‌مانده / کار فیلد:** ۱) تا اولین اندازه‌گیری، قدفا fallback عدد `64px`
در CSS رزرو می‌شود (پنل چت حداکثر چند پیکسل جابه‌جایی می‌بیند). ۲)
`.aop-moment-host` در منظرِ افقی هم به `max(24px, --aop-nav-h + 16px)` رسید؛ چون
`pointer-events: none` است هرگز لمس را نمی‌دزدید و فقط مُهر روی تب‌ها می‌افتاد،
پس این اصلاح «بهبود» است نه رفع باگ لمسی — دسکتاپ (نوار مخفی) همان ۲۴px می‌ماند.
۳) `env(safe-area-inset-bottom)`
واقعی (آیفون نوتش‌دار) و Safari اینجا قابل اندازه‌گیری نیست — باید روی دستگاه
واقعی دیده شود. ۴) ایجنت‌های محلی (`scripts/agents`) به gateway دسترسی ندارند
(سندباکس فقط github/npm/pypi را رها می‌کند) → بازبینی از راه
`gh workflow run dev-agents.yml` (runner با شبکه) انجام شد.

## ۲۰۲۶-۱۲-۰۹ — «شب زغالی» تم پیش‌فرض کل سایت (این PR)

**دامنه:** پالت پیش‌فرض (`appearance.css` `:root`/`data-theme="system"`)،
`app.js` (دو نقطهٔ لهجهٔ inline)، `appearance.js` (ترتیب/پیش‌فرض)، صفحهٔ ورود
(`aop-entry.html` + `onboarding.css`)، `index.html`/`aop-appearance.html`/manifest
(`theme-color`)، و تست‌ها. هیچ کلید `aop.state.v1`، منطق ماموریت/آمار، مسیر یا
بک‌اند تغییر نکرد.

- **اجراشده و پاس:** `python3 scripts/ux.py check` (exit 0، فقط WARNهای موجود)،
  `python3 scripts/audit_security.py` (no failures؛ هش‌های CSP سالم ماندند چون
  اسکریپت inline جدیدی اضافه نشد)، `python3 scripts/update_voice_inventory.py --check`
  (بعد از بازتولید؛ دو متن تغییرکرده)، و کل مجموعهٔ ESM/CJS:
  `test_appearance_themes` (پنج پریست + برابری default↔ninja + ninja کارت اول)،
  `test_system_palette` (۶ تم / ۱۵۰ جفت ≥۴.۵:۱)، `test_appearance_gate`،
  `test_appearance_custom`، `test_css_sanity`، `test_no_conflict_markers`،
  `test_csp_hashes`، `test_stats_viz`، `test_a11y_structure`، `test_brand`.
- **اجرا نشد (این سندباکس):** تست‌های مرورگری (`test_appearance_themes_browser`,
  `test_compact_cards` و بقیهٔ `test_*_browser`) → SKIPPED چون puppeteer/Chromium
  نصب نیست و نصب آن از `googlechromelabs.github.io` مسدود است. اسکرین‌شات
  ۳۹۰×۸۴۴ / ۱۲۸۰×۸۰۰ و بازبینی رنگِ رندرشده باید در CI (که puppeteer اجباری
  نصب می‌کند) یا روی دستگاه واقعی انجام شود — در این PR ادعا نمی‌شود.
- **ریسک باقی‌مانده:** `test_compact_cards` حالا `--accent === #9fc6d8` و
  `body === rgb(11, 13, 16)` را انتظار دارد؛ اگر CI روی شاخه‌ای محیط پاکِ
  `localStorage` نداشته باشد، تمِ ذخیره‌شدهٔ قبلی شکست می‌دهد (رفتار قبلی هم
  همین بود). `test_appearance_themes_browser` در بخش تازه یک `localStorage`
  پاک‌شده را مستقیم صدا می‌زند تا مستقل از ترتیب اجرا باشد.

## ۲۰۲۶-۱۲-۰۹ — پاس PREMIUM (UI/UX) — چه چیزی واقعاً اندازه‌گیری شد

**دامنه:** لایهٔ اجرای `assets/css/premium.css` + تکمیل قرارداد توکن در
`appearance.css` + ادغام رنگ‌های بیرون از APPEARANCE. `app.js`، منطق ماموریت/آمار،
مسیرها، کلیدهای ذخیره‌سازی و `index-25-1.html` دست نخوردند (diff صفر).

- **اجراشده و پاس:** `python3 scripts/ux.py check` (exit 0)، `test_css_sanity`
  (شامل خود `premium.css` که تازه به فهرست اضافه شد)، `test_appearance_themes`،
  `test_appearance_custom`، `test_layout_cascade`، `test_a11y_structure`،
  `test_brand`، `test_desktop_branding`، `test_csp_hashes`، `test_font_files`،
  `test_header_overlap` (۳۹۰/۴۳۰px: بدون بیرون‌زدگی/هم‌پوشانی، ۰ خطای کنسول).
- **اندازه‌گیری مرورگری (Chromium محلی، ۳۹۰×۸۴۴ و ۱۲۸۰×۸۰۰، چهار تم):**
  بدون اسکرول افقی؛ بدون هدف لمسی <۴۴px در صفحات خانه/ماموریت/بازیکن/اهداف؛
  بدون متن <۱۲px؛ `dir=rtl`/`lang=fa`؛ ترتیب ناوبری بدون تغییر؛ فوکوس
  `2px solid var(--accent)` با آفست در هر چهار تم؛ Escape دیالوگ پیش‌انتشار را
  می‌بندد؛ Skip link ۱۲۸×۴۴؛ با `prefers-reduced-motion: reduce` همهٔ
  durationها ≈۱µs. کنتراست جفت‌های جدید روی توکن‌ها: کمترین ۴.۷۷:۱
  (اکسنت روی شست‌وشوی ۱۸٪ در تم «سپیده»).
- **شکستِ از قبل موجود (نه رگرسیون):** `scripts/test_appearance_themes_browser.mjs`
  در سنجهٔ ۵ («دکمهٔ ≡ روی `#/ai` پوشیده نشود») به مودال «نسخهٔ پیش‌انتشار»
  می‌خورد. با `git worktree` روی کامیت پایهٔ `6aaa780` هم دقیقاً همین assert
  شکست می‌خورد. **تصمیم محصول لازم است:** یا تست قبل از سنجهٔ ۵ مودال را ببندد،
  یا اعلان در محیط تست نمایش داده نشود.
- **انجام‌نشده / نیازمند دستگاه واقعی:** QA battery مرورگری میزبان
  (`qa-keyboard2`, `qa-zoom-landscape`, `qa-workout-matrix`) در این محیط موجود
  نبود؛ به‌جایش پروب‌های کیبورد/اورفلو/کنتراست اجرا شد. زوم ۲۰۰٪، صفحهٔ
  سلامت/ورزش روی موبایل واقعی و iOS Safari بررسی نشده‌اند. کروم بدون کدک
  H.264 است، پس ویدئوی پاداش ماموریت فقط از نظر چیدمان دیده شد، نه پخش.
- **وضعیت CI (اندازه‌گیری‌شده روی همین PR):** قدم‌های «UX lint»، «Security audit»،
  «Node tests — CommonJS/ESM» و «Browser test — header overlap» سبز شدند؛ فهرست
  فرمان صوتی (`assets/data/voice-inventory.json`) که از قبل stale بود بازتولید شد.
  دو شکست باقی‌مانده **از قبل روی `main` هم هست** و به این تغییر ربط ندارد:
  (۱) «Browser test — magicbox route» در `waitForFunction` برای کلاس `aop-kb`
  تایم‌اوت می‌دهد — همین تست روی کامیت پایهٔ `6aaa780` هم دقیقاً همان‌جا می‌شکند
  (با puppeteer واقعی + کرومیوم محلی بازتولید شد)؛
  (۲) «Backend CI / Skillbox contracts + anonymous-AI E2E» — بک‌اند و skillbox در
  این تغییر دست نخورده‌اند. اجرای آخر `main` (merge #231) هم قرمز است.
  **کار باقی‌ماندهٔ جدا:** ترمیم تستِ `aop-kb` (یا منطق کیبورد موبایل) در یک PR مستقل.
- **ریسک باقی‌مانده:** `display: contents` روی شبکهٔ سه‌ستونهٔ داشبورد در
  ≥۱۰۸۰px؛ در Chromium درست است، اما در مرورگرهای قدیمی‌تر باید تأیید شود
  (زیر ۱۰۸۰px هیچ تغییری نیست، پس افت ایمن است).

## ۲۰۲۶-۱۲-۰۸ — ممیزی کامل زیرساخت برای کلاینت‌های V2Ray/V2Box/Xray (فاز۱ مأموریت VPN)

**دامنه:** فقط‌خواندنی؛ هیچ تغییر زیرساختی اعمال نشد (چون عیب قطعی در لایهٔ شبکه/TLS/DNS
پیدا نشد — مشکلات قبلی در لایهٔ اپ بودند و با #183/#184 رفع شده‌اند).

- **DNS:** `A apex=www=188.212.99.237` (TTL3600)، `AAAA` ندارد (درست، چون IPv6 سرور
  ندارد — `ipv6_global=0`)، `DS` ندارد (DNSSEC امضا نشده — در سطح registrar پارسپک؛
  فعال‌کردن بدون تست مخرب است؛ صرفاً گزارش شد). NS: `dew/sunshine.parspack.net`، SOA
  serial `2026120603`. پاسخ واقعی از `8.8.8.8`، authoritative و **رزولور ملی
  `217.218.155.155` (dci.ir)**. الگوی رفتاری عجیب:3 رزولور ISP ایرانی (پارس‌آنلاین/
  آسیاتک/مخابرات و IROST) از منبع خارجی حتی به‌عنوان اولین query روی `lalamoz.ir`
  timeout می‌دهند ولی `google.com` را جواب می‌دهند — رفتار ویژهٔ دامنه نه rate-limit؛
  ولی چون DCI و کاربر واقعی MCI سالم‌اند، اثر عملی ندارد.
- **TLS/SSL:** TLSv1.2 (`ECDHE-ECDSA-AES256-GCM-SHA384`) ✓ و TLSv1.3
  (`TLS_AES_256_GCM_SHA384`) ✓؛ گواهی LE با SAN `lalamoz.ir,www.lalamoz.ir` تا
  `2027-03-06`؛ redirect `http→https` تک‌پلک301 بدون حلقه؛ chain از runner بررسی شد.
- **HTTP:** همهٔ `200` (HTML/CSS/JS/PNG/health)؛ `--http2` مذاکره را `http/1.1` برمی‌گرداند
  یعنی **HTTP/2 فعال نیست** — اختلالی ایجاد نمی‌کند (کلاینت‌های پروکسی فقط TCP+TLS
  لازم دارند)؛ فعال‌کردن نیاز به دسترسی root به بلوک ssl دارد (فایل سرور برای کاربر
  deploy ناخواناست) → به‌عنوان بهینه‌سازی اختیاری آینده ثبت شد، انجام نشد (ریسک).
- **VPS:** پورت‌های80/443 listening ✓؛ `ipv6_global=0`؛ MTU اصلی1500؛ **ufw نصب است
  ولی `ENABLED=no`** (وضعیت موجود — فعال‌کردن کورانه ریسک قطع SSH دارد؛ فقط توصیه شد)؛
  fail2ban غایب؛ `limit_req`/deny جغرافیایی در nginx نیست؛ `err12h` از journal خواندنی
  نبود/صفر بود (مبهم به‌دلیل مجوز) — سلامت زنده با ماتریس200 اثبات شد.
- **Nginx/Django (از ریپو):** هدرهای امنیتی، gzip، proxy headers با `NUM_PROXIES=1`
  (شناسهٔ VPN-safe)، بدون rate-limit مبتنی بر IP در nginx، کوکی‌ها SameSite=Lax؛
  سهمیت‌های اپ از #183 روی حساب/کوکی.
- **وابستگی‌های خارجی مرورگر:** همهٔ CSS/JS/فونت‌ها محلی‌اند؛ فقط
  `trustseal.enamad.ir` (با fallback خودکار به متن) و `coarena.ai` صرفاً به‌عنوان
  نشانگر بازنویسی در `backend-sync.js` (درخواست واقعی same-origin است؛ حالت کلیدِ
  عمومیِ کاربر مستقیم می‌رود — طراحی موجود).
- **ماتریس تست:** آمریکا (runner): کامل ✓؛ ایران: شواهد غیرمستقیم (POST200 MCI اهواز
  در لاگ امروز) ✓؛ اروپا/خروجی‌های آلمان-فنلاند/کلاینت‌های VLESS-VMess-Trojan-SS:
  **قابل تست نبود** (بدون دسترسی جغرافیایی و بدون کانفیگ مجاز) → نامشخص اعلام شد.
- **ناهنجاری ثبت‌شده:** `systemctl is-active` و `ps aux` از کاربر deploy هر دو
  `inactive/0` می‌دهند در حالی که سرویس‌ها عملاً سرو می‌کنند (احتمال hidepid/مجوز) —
  با ریشهٔ دسترسی قابل رفع است؛ در سلامت زنده خللی ندارد.

## ۲۰۲۶-۱۲-۰۸ — ممیزی لایهٔ شبکه + heartbeat بازیابی account-sync

**ادامهٔ «سایت با فیلترشکن کار نمی‌کند»:** علامت دیگری هم گزارش شده بود — «سایت با VPN و
کانفیگ وصل نمی‌شود» به‌معنای بازنشدن صفحه، نه فقط پیام سهمیه. ریشهٔ سهمیه با PR #183 رفع
شد؛ این دور، **لایهٔ شبکه** با ممیزی چندمسیره بررسی شد (خروجی `diag-arman.yml`):

- DNS واقعی از `8.8.8.8` و از رزولور ملی `217.218.155.155` (ایران) — بدون poison؛
- HTTPS apex/www/direct-IP همگی `200` از خارج؛ گواهی معتبر تا `2027-03-06`؛
- درخواست واقعی ایرانی (موبایل MCI اهواز) امروز با `200` در لاگ سرور؛
- پورت‌های 80/443 باز، fail2ban غایب، هیچ deny/limit بر اساس IP در کانفیگ نیست.

**شکاف باقی‌ماندهٔ کد (رفع شد):** `account-sync.js` بعد از نردبان سه‌تایی (2.5s/7s/20s) برای
همیشه رها می‌کرد؛ قطعی VPN بیش از ~۳۲ ثانیه یعنی چت/همگام‌سازی خاموش تا رفرش دستی. حالا:
(۱) بعد از نردبان، heartbeat هر ۶۰ ثانیه تا موفقیت ادامه دارد؛ (۲) رویداد `online` تایمر
معلق را لغو و بیدرنگ دوباره بررسی می‌کند؛ (۳) گارد در برابر اجرای هم‌زمان detect.
تست تازه: `scripts/test_account_sync.mjs` (۵ سناریو با vm و تایمر ساختگی؛ بدون شبکه) و
اضافه‌شدن به `node --test` در `backend-ci.yml`. `index.html`: `account-sync.js?v=4`.

**باقی‌مانده برای بعد:** چک‌لیست کاربر در `docs/backend/shared-ip-and-vpn.md` (خطای مرورگر
دقیق لازم است)؛ بررسی رزولورهای ISP ایران از داخل ایران (از بیرون فقط rate-limit دیده می‌شود).

## ۲۰۲۶-۱۲-۰۸ — «سایت با فیلترشکن کار نمی‌کند»: سهمیه‌ها به IP بسته بودند، نه به حساب

**علامت گزارش‌شده:** بدون VPN همه‌چیز کار می‌کرد؛ با VPN چت/صدای محلی پیام
«سهمیهٔ روزانهٔ این آدرس اینترنتی به پایان رسیده» می‌داد (بدون اینکه کاربر چیزی فرستاده
باشد) و ورود/ساخت حساب گاهی ۴۲۹ می‌شد.

**ریشه:** همهٔ سهمیه‌ها با `min:<ip>` / `day:<ip>` شمرده می‌شدند و throttleهای ورود/ثبت‌نام
هم فقط با IP کلید می‌خوردند (`login: 10/min` برای کل یک IP، `register: 6/hour` برای کل یک IP).
هر خروجی VPN/NAT یک IP مشترک است، پس سهمیهٔ بقیهٔ کاربران همان خروجی، کاربر تازه‌وارد را
قفل می‌کرد. تشخیص «درخواست تکراری» هم دو کاربر متفاوت با متن یکسان را به هم ۴۲۹ می‌کرد.

**اصلاح:** `quota_identity()` در `apps/aiproxy/ratelimit.py` — `u:<user.pk>` برای کاربر
نشست‌دار و `ip:<ip>` فقط برای ترافیک ناشناس؛ `check_ip`/`check_tts_ip`/`check_stt_ip`/
`check_duplicate` روی همان شناسه. ورود/ثبت‌نام/بازیابی رمز به `_SubjectThrottle`
(IP + حساب) با سقف‌های کلیِ بازتر (`login_ip 120/min`، `register_ip 60/hour`). سهمیهٔ آرمان
به `_AccountScopedThrottle`. `NUM_PROXIES = 1` تا شناسهٔ DRF همان IP واقعیِ nginx باشد، نه
کل رشتهٔ `X-Forwarded-For`؛ `anon` از ۶۰ به ۱۲۰ در دقیقه.

**تست:** `SharedEgressQuotaTests` در `apps.aiproxy.tests` (۴ تست) + ۲ تست در
`apps.accounts.tests.ThrottleTests` — با رفتار قبلی شکست می‌خورند (`429 != 200`) و با
اصلاح پاس می‌شوند. کل سوئیت بک‌اند: **۲۰۴/۲۰۵ پاس**؛ تنها شکست
(`test_race_survives_a_dead_first_key`) روی کامیت پایه هم بدون تغییر همین‌طور شکست می‌خورد
(با `git stash` تأیید شد) و به این تغییر ربطی ندارد.

**تکمیل (همان روز) — «قواعد IP سخت‌گیرانه نباشد، اکثر ایرانی‌ها فیلترشکن دارند»:**
- بازدیدکنندهٔ **ناشناس** هم دیگر به IP بسته نیست: `/api/v1/health/` کوکی `aop_vid`
  (۱۶ بایت تصادفی، HttpOnly، یک‌ساله) می‌نشاند و سهمیه با `v:<id>` شمرده می‌شود. پس چند نفر
  روی یک خروجی VPN سهمیهٔ هم را نمی‌خورند.
- برای اینکه پاک‌کردن کوکی «سهمیهٔ بی‌نهایت» نسازد، **سقفِ شبکه** روی همان IP اضافه شد:
  `AI_IP_MINUTE_LIMIT`=۹۰/دقیقه و `AI_IP_DAILY_LIMIT`=۶۰۰/روز (قابل تنظیم با env، عمداً
  چند برابر سهمیهٔ یک نفر).
- نرخ‌های سمت IP بازتر شدند: `anon` ۱۲۰→۳۰۰ در دقیقه، `login_ip` ۱۲۰→۲۴۰ در دقیقه،
  `register_ip` ۶۰→۱۲۰ در ساعت، `password_reset_ip` ۳۰→۶۰ در ساعت.
- **تست:** ۳ تست تازه (کوکی `/health/`، دو بازدیدکنندهٔ ناشناس روی یک IP، سقف شبکه در برابر
  چرخاندن کوکی) → `SharedEgressQuotaTests` = ۷/۷. کل سوئیت بک‌اند **۲۰۷/۲۰۸** (همان شکست
  قدیمیِ `test_race_survives_a_dead_first_key`).

- **مقاوم‌سازی سمت مرورگر:** `AOPApi.health()` مهلت ۵ ثانیه + یک تلاش مجدد؛
  `account-sync.js` پس از شکست تا سه بار (۲.۵s/۷s/۲۰s) در پس‌زمینه دوباره بررسی می‌کند،
  پس یک بستهٔ گم‌شده دیگر AI/همگام‌سازی را تا رفرش بعدی خاموش نمی‌کند. `?v=` هر سه فایل
  بامپ شد (`api-client` ۴، `account-sync` ۳، `auth-ui` ۴). تست: ۲ تست تازه در
  `scripts/test_api_client.mjs` (۱۳/۱۳ پاس).

**تأیید نشده:** محیط VPN کاربر بازتولید نشد؛ اگر علامت واقعی «صفحه کامل باز نمی‌شود» باشد،
این اصلاح توضیحش نیست (راهنمای `curl` در `docs/backend/shared-ip-and-vpn.md`). مهلت ۴ثانیه‌ای
و بدون‌تلاش‌مجددِ بررسی سلامت در `account-sync.js`/`auth-ui.js` دست‌نخورده مانده و نقطهٔ
بعدی برای شکایت «با VPN کند است» است.

## ۲۰۲۶-۱۲-۰۸ — سیاست قبلیِ ورود (با الحاقیهٔ ۲۰۲۶-۱۲-۱۶ جایگزین شد)

- **سیاست تازه:** برای ورود به سایت باید حساب وجود داشته باشد. «ساخت حساب» همان
  آنبوردینگ است: نام + شمارهٔ موبایل. هیچ فیلد رمز، هیچ کد یک‌بارمصرف و هیچ گام
  تأیید پیامکی در رابط کاربری وجود ندارد (و نباید اضافه شود).
- **بک‌اند:** `POST /api/v1/auth/login-phone/` با `{display_name, phone_number}` —
  شماره به E.164 نرمال می‌شود (`۰۹۱۲…`/`+۹۸…`/`0098…` → `+98912…`). اگر حساب باشد
  همان نشست برمی‌گردد (`200`)، اگر نباشد ساخته می‌شود (`201`)؛ نامِ ناهمخوان `400
  name_mismatch`، شمارهٔ نامعتبر `400`، `ALLOW_SIGNUP=false` → `403 signup_closed`.
  throttle با scope `login`، CSRF الزامی، رمز حساب غیرقابل‌استفاده (ورود با رمز برای
  این حساب معنا ندارد).
- **آنبوردینگ (`aop-entry.html`):** صفحهٔ آخر «حساب تو» شد: نام (الزامی) + شماره
  (الزامی، `inputmode=numeric`) → `AOPApi.loginByPhone` پیش از رفتن به ویدئو/برنامه.
  بدون بک‌اند (میزبان استاتیک/آفلاین) رفتار قبلی محلی حفظ می‌شود.
- **پوستهٔ اصلی (`index.html`):** `auth-ui.js` کارت «ورود به حساب» را فقط با نام و
  شماره نشان می‌دهد و تا برقرارشدن نشست، محتوای پوسته inert است؛ اگر `/health/` در
  دسترس نباشد هیچ‌چیز قفل نمی‌شود. رمز هیچ‌جا در localStorage ذخیره نمی‌شود.
- **تست‌ها:** `apps.accounts` → ۳۴ تست (۷ تست تازه برای `login-phone` + ۵ تست شماره در
  ثبت‌نام) · `node --test scripts/test_no_auth_ui.mjs` → ۵/۵ (سیاست تازه).
  ممیزی: `audit_security.py` بدون خطا؛ هش CSP بازتولید شد.
- **تأیید شده با مرورگر واقعی:** `node scripts/test_account_entry_e2e.mjs` روی Django زنده
  (Chromium 158 بی‌سر) → **۲۶/۲۶ پاس**: مسیر کامل آنبوردینگ تا صفحهٔ حساب، رد شدن نام/شمارهٔ
  خالی و نامعتبر، ساخت حساب با ارقام فارسی، ورود به برنامه، **سه رفرش پیاپی بدون بازگشت به
  آنبوردینگ**، بازیابی سند پس از پاک‌شدن localStorage، باز شدن کارت ورود پس از حذف کوکی نشست
  و برگشت به همان حساب با نام و شماره. (اسکریپت اگر puppeteer/Chromium نبود SKIP می‌شود.)
- **باگِ دیگری که همین مسیر نشان داد و رفع شد:** دکمهٔ «رد کردن» در مرحلهٔ diet مستقیم به
  ویدئو/برنامه می‌رفت و صفحهٔ حساب (الزامی) را دور می‌زد؛ حالا تا حساب آماده نشود به
  صفحهٔ «حساب تو» می‌رود. هم‌چنین `requireSession` فقط روی 401/403 کارت را باز می‌کند
  (خطای شبکه/5xx کاربر را پشت کارت قفل نمی‌کند) و باگ `tabs is not defined` در
  `auth-ui.js` که باز شدن کارت را می‌شکست رفع شد (با اجرای واقعی پیدا شد، نه با خواندن کد).


## ۲۰۲۶-۱۲-۰۸ — باگ: رفرش بعد از آنبوردینگ کاربر را به آنبوردینگ برمی‌گرداند

**علامت:** کاربر آنبوردینگ را کامل می‌کرد، وارد سایت می‌شد و با یک رفرش دوباره به
`aop-entry.html` برمی‌گشت.

**علت (بازتولیدشده با vm + localStorage/AOPApi ماک):** گاردِ `index.html` و
`entry-restore.js` بر `settings.onboarded || profile.name` تکیه می‌کنند، ولی
`account-sync.js → AOPSync.start → pull()` سند سرور را **بی‌قید** روی
`localStorage['aop.state.v1']` می‌نشاند. اگر سند سرور قدیمی‌تر از آنبوردینگ تازه بود
(سند نیمه‌کاره، سرویس‌ورکر/کش، یا سندی که پیش از تکمیل آنبوردینگ نوشته شده بود)،
`onboarded` پاک می‌شد و همان گارد کاربر را به آنبوردینگ برمی‌گرداند. در بازتولید،
`redirect-to-onboarding` بعد از `start()` از `false` به `true` می‌رفت.

**رفع:**
- `assets/js/backend-sync.js`: نگهبان آنبوردینگ در `pull()` — سند «آنبوردینگ‌نشدهٔ»
  سرور روی سند آنبوردینگ‌شدهٔ محلی نمی‌نشیند؛ سند محلی روی سرور می‌نشیند
  (`adoptLocal`، حداکثر ۳ بار برای سد حلقه در برابر کش کهنه). `pull({force:true})`
  رفتار قبلی را حفظ می‌کند و حالت «سرور دادهٔ آنبوردینگ‌شده دارد → سرور مقدم» دست‌نخورده است.
- `aop-entry.html`: `appOnboarded()` هم‌شرط با `index.html` شد (پروفایلِ نام‌دار = راه‌اندازی‌شده).
- `?v=` بانپ: `backend-sync.js` در `index.html` (5→6) و `aop-entry.html` (4→5)؛
  هش CSP اسکریپت inline بازتولید شد (`audit_security.py --write-csp`).

**تست:** ۶ تست تازه در `scripts/test_backend_sync.mjs` (رفرش با سند کهنه، سرور خالی،
سند سالم سرور، pull صریح). اجرا: `node --test scripts/test_backend_sync.mjs` → ۲۲/۲۲ پاس.

**تأیید نشده:** E2E مرورگری واقعی (`scripts/e2e_browser.mjs`) در این سندباکس اجرا نشد
(puppeteer/Chromium در دسترس نیست) — باید روی VPS/دستگاه واقعی تأیید شود.


## ۲۰۲۶-۱۲-۰۴ — بازبرندینگ «LaLaMoz» و حذف لوگو

- نام نمایشی از «-» به **LaLaMoz** تغییر کرد: `<title>` هر دو صفحه، `application-name`،
  `apple-mobile-web-app-title`، `og:title`/`og:site_name`، `description`، `manifest` (name/short_name)،
  برند هدر/سایدبار/اورلی بوت، تیتر «هستهٔ هوش مصنوعی LaLaMoz» و مرحلهٔ ورود/آنبوردینگ.
- **لوگو حذف شد**: فایل `assets/images/aop-mark.png` (و `_unused/`) از ریپو پاک شد؛
  `m2` دیگر چیزی رندر نمی‌کند، لوگوی auth-gate با wordmark متنی جایگزین شد و در
  آنبوردینگ `<div class="brand-word">LaLaMoz</div>` گذاشته شد. قاعدهٔ CSS که نام برند را
  زیر ۴۸۰px پنهان می‌کرد حذف شد (نام، تنها برندِ متنی است).
- نسخه‌ها: `app.css 71→72`، `auth.css 1→2`؛ `voice-inventory.json` بازتولید شد.
- تست تازه: `scripts/test_brand.mjs` (نام، عدم وجود `aop-mark.png` در باندل/فایل، عدم استفاده از «-» به‌عنوان برند).
- ⚠️ آیکون‌های PWA (`icon-*.png`, `apple-touch-icon.png`) دست‌نخورده‌اند؛ صورت رندرنشدهٔ
  لوگو در آن‌ها نیست (آیکون پلتفرم است). اگر بخواهید عوض شوند، فایل‌های PNG را جای‌گزین کنید.


## 🔴 P0 — تست روی دستگاه واقعی (الزامی قبل از انتشار نهایی)

| # | مورد | وضعیت | یادداشت |
|---|------|--------|---------|
| L1a | **Lighthouse آزمایشگاهی** (synthetic) روی هر دو صفحه | ✅ انجام شد ۲۰۲۶-۱۱-۳۰ | اجرای synthetic در سندباکس (سرور استاتیک محلی + Chromium headless، Lighthouse 13.6.0) — **نه** اجرای میدانی روی Pages. `index.html`: Mobile 97 / A11y **100** / BP 96 / SEO 100 · Desktop 100/100/96/100. `aop-entry.html` (پس از رفع paste در OTP): Mobile 99 / **100** / BP **96** (قبل از fix: 85) / 100 · Desktop 100/100/96/100. Deductions باقی‌ماندهٔ BP: خطای console بابت fetch فونت گوگل (egress سندباکس مسدود است؛ روی Pages بارگذاری می‌شود) و `valid-source-maps` (app.js مینیفای‌شده؛ سورس اصلی در ریپو نیست) |
| L1b | **Lighthouse میدانی** (Mobile + Desktop) روی گیت‌هاب‌پیجز پس از deploy | ⏳ باز | از DevTools یا `npx lighthouse` روی URL نهایی (4 بار؛ median). از این سندباکس Pages در دسترس نبود (curl code=000). بازهٔ هدف: Performance ≥90 · A11y =100 · BP ≥95 · SEO ≥90 |
| L2 | **Screen reader واقعی** — iOS VoiceOver (iPhone واقعی) | ⏳ باز | مسیر onboarding: welcome → gender → age wheel (slider semantics) → height/weight/target rulers → diet/pace cards → ثبت ایمیل؛ اعلام خطاها و `aria-pressed` شنیده شود |
| L3 | **Screen reader واقعی** — Android TalkBack | ⏳ باز | همان مسیر؛ تست با TalkBack + Chrome |
| L4 | **Screen reader واقعی** — NVDA یا Narrator (Windows دسکتاپ) | ⏳ باز | داشبورد اصلی + دیالوگ‌ها (trap/Esc/return focus) |
| L5 | **تست لمس واقعی** (نه فقط emulation) — iOS Safari + Android Chrome | ⏳ باز | drag خط‌کش‌ها، scroll چرخ سن، double-tap zoom خاموش، safe-area در ناچ‌ها |

## 🟡 P1 — تأییدهای فنی

| # | مورد | یادداشت |
|---|------|---------|
| F1 | **PageSpeed/CrUX میدانی** پس از merge (چند روز داده) | به‌جای lab فقط |
| F2 | **`?v=` bump برای deploy بعدی** | ✅ انجام شد ۲۰۲۶-۱۱-۳۰ — PR #12 (`?v=4→5`، پوشش T1/T3 که بدون بانپ merge شده بودند) و PR #13 (`?v=5→6` به‌دلیل حذف‌های CSS). نسخهٔ فعلی: `?v=8` در `index.html` و `aop-entry.html` (۲۰۲۶-۱۱-۳۰ — بانپ پیش‌از PR: app.js، app.css، start-choice.css، fullscreen-gate.js، start-choice.js، aop-workout.js، aop-workout-integration.js، index.html، aop-entry.html). قاعده: هر تغییر css/js = بانپ؛ این PRها هم Pages را دوباره دیپلوی کردند |
| F3 | **field LCP/INP/CLS** با دادهٔ میدانی | شاخص‌های واقعی کاربران |
| F4 | **تست با تعداد خطای شبکه** (آفلاین کامل / slow 3G) روی دستگاه واقعی | CDN fontها آفلاین fail می‌شوند؛ رفتار app قابل قبول است ولی باید روی دستگاه تأیید شود |

## 🟢 P2 — بدهی‌های فنی شناخته‌شده (از F-list گزارش تحویل)

| # | مورد | یادداشت |
|---|------|---------|
| T1 | F-11: consolidation کامل breakpoints (600/639/640، 330/339/360) | ✅ انجام شد ۲۰۲۶-۱۱-۳۰ — PR #10. همهٔ سایت‌ها به مرز قانونی منتقل شدند: app.css ×3 (600→640، 639→640)، responsive-ux.css ×2 (600→640)، aop-entry.html (339→360). فونت‌سازی‌شده‌ها / workout.css (already 640) / min-widthها دست نخوردند. تأیید: ۳۰ جفت screenshot قبل/بعد (۱۵ عرض × ۲ صفحه) pixel-identical؛ اسکرول‌پهنا = عرض viewport در همه؛ qa-entry 18/18 · qa-otp-paste 21/21 · zoom/landscape 5/5 · matrix ALL OK |
| T2 | F-14: بازساخت کامپایل‌شدهٔ Tailwind | با یک token-swap موقت نیست؛ نیازمند build repro |
| T3 | F-15: حذف تدریجی ~196 `!important` در لایهٔ سفارشی | 🔄 batch ۱ PR #11 (۲۸ declaration، byte-identical) + **batch ۲ PR #13** (۲۰۲۶-۱۱-۳۰): حذف **۱۶ declarationِ مرده** با اسکنِ declaration-level (duplicateِ !important بعدی که با قبلی identical است، یا plainِ قبلی که زیر !important بعدی identical مرده) — هیچ cascade ای روی declaration زنده عوض نشد؛ ۵ عرض **byte-identical** نسبت به baseline قبل از T3؛ qa-entry 18/18 · workout-matrix 35/35 · final-check 6/6 · matrix ALL OK. نکتهٔ فرآیندی: #13 ابتدا به‌خاطر squashهای قبلی «not mergeable» شد؛ conflictهای index.html/aop-entry.html (هردو فقط ?v) با حفظ v=6 حل شد. ~140 باقی‌مانده: print/reduced-motion/coarse-pointer (عمدی) + خانوادهٔ hero KPI (اثباتاً inert نیست) + .aop-text ۳۳ + .aop-report + .sticky + .btn-primary/ghost (اثبات‌نشده — به batch ۳ موکول شد) |
| T4 | F-13: review of scaleX for the other bars (4 width/height transitions in app.css) | بررسی شد در ۲۰۲۶-۱۱-۳۰؛ **بدون تغییر باقی ماند (عمدی)**: `.aop-meal-progress-fill`، `.aop-meal-macro-bar i` و `.aop-tour-progress span` عرض‌شان را با inline style از bundle مینیفای‌شدهٔ `assets/js/app.js` (خطوط ~۶۶۰٬ ~۶۷۲٬ ~۹۹۹) می‌گیرند — تبدیل به scaleX نیازمند تغییر هماهنگ در آن bundle است که خارج از محدودهٔ مجاز است؛ `.aop-meal-input` (height transition) نوار نیست. ریسک layout-thrash برای این ارتفاع‌های ۳–۵px ناچیز است |
| T5 | **Rotate key** (کلید پیش‌فرض دسکتاپ AI در `app.js`) | تصمیم مالک کلید؛ حادثهٔ افشای ناخواسته در لاگ tool output ثبت شده — هش‌ها تغییر نکرده‌اند |

## 📒 لاگ تغییرات QA

- **۲۰۲۶-۱۲-۰۸ — اعلان «تعهد روزانه» نصفش بیرون از صفحه بود:**
  - *علت اصلی (تقابل CSS، نه مارک‌آپ):* `.aop-commit-toast` هم‌زمان `left:50%` + `transform:translateX(-50%)` داشت **و** `animation: aop-commit-sheet-in … both` که در `@keyframes` خودش `transform` را ست می‌کند. انیمیشن بر declaration عادی اولویت دارد، پس `translateX(-50%)` خنثی می‌شد و لبهٔ **چپ** جعبه روی ۵۰٪ می‌ماند → نیمهٔ راست (متن + دکمهٔ «مشاهده گزارش») بیرون از صفحه. چون `responsive-ux.css` روی `html,body` مقدار `overflow-x: clip` دارد، سرریز اسکرول افقی نمی‌ساخت و در تست‌های عرض‌سنج دیده نمی‌شد.
  - *رفع:* وسط‌چینی افقی از transform برداشته شد و به `inset-inline: 0` + `margin-inline: auto` منتقل شد؛ به‌علاوه `box-sizing: border-box`، `max-width: calc(100vw - 24px)` و `overflow-wrap: anywhere` روی متن. هیچ انیمیشنی دیگر نمی‌تواند وسط‌چینی را بشکند (در LTR/RTL یکسان). منطق، متن و دکمه‌ها دست‌نخورده‌اند.
  - *اندازه‌گیری (Chromium واقعی، `getBoundingClientRect`، پس از پایان انیمیشن):* پیش از رفع در ۳۲۰/۳۶۰/۳۹۰ → لبهٔ چپ روی ۱۶۰/۱۸۰/۱۹۵ و سرریز راست ۱۶۴/۱۸۱/۱۹۴px؛ در ۷۶۸ و ۱۲۸۰ → ۶۶px و ۰ سرریز (فقط در دسکتاپ درست دیده می‌شد، به همین دلیل زودتر لو نرفت). پس از رفع در هر پنج عرض: `centerOffset = 0`، سرریز چپ/راست = ۰، عرض ۲۹۴/۳۳۱/۳۵۹/۴۲۰/۴۲۰ و حاشیهٔ امن ۱۲–۱۶px.
  - *تست:* `scripts/test_commitment_toast.mjs` (تازه، بدون مرورگر) — ممنوعیت `transform`/`left:50%` روی اعلان، الزام `inset-inline:0`+`margin-inline:auto`، سقف عرض، پاکیِ keyframe از `translateX`، و بقای متن/دکمه‌ها. روی CSS قدیم **FAIL** می‌دهد و روی نو **PASS** (رگرسیون واقعاً قفل شد).
  - *نسخه:* `commitment.css v3→4` در `index.html`؛ کل ۶۹ تست `scripts/test_*.mjs` PASS · `ux.py check` بدون خطا · `audit_security.py` بدون خطا.

- **۲۰۲۶-۱۲-۰۶ — رفع قفل کامل سایت هنگام بازکردن Chat:**
  - *علت اصلی:* دیده‌بان `MutationObserver` در `ai-fast-chat.js` روی `document.body` تغییرات فرزند را می‌دید؛ هر callback از `ensure()` دوباره `paint()` را اجرا می‌کرد و `btn.textContent` حتی با متن یکسان فرزند متنی را جایگزین می‌کرد. همین تغییر دوباره callback می‌ساخت و حلقهٔ بی‌پایانِ observer، thread اصلی را هنگام ظاهرشدن کادر چت قفل می‌کرد.
  - *رفع:* `paint()` اکنون متن، `data-mode` و placeholder را فقط در صورت تفاوت می‌نویسد؛ observer پس از افزودن نوار یک بار دیگر اجرا می‌شود و سپس آرام می‌گیرد. رفتار دکمهٔ حالت تغییری نکرد.
  - *تست:* `scripts/test_ai_fast_chat_dom.mjs` observer ساختگی را با DOM حداقلی اجرا می‌کند و ثابت می‌کند صف تغییرات پس از mount کادر تخلیه می‌شود؛ نسخهٔ قبلی از سقف callback عبور می‌کرد.
  - *نسخه:* `ai-fast-chat.js v1→2`.

- **۲۰۲۶-۱۲-۰۶ — لوگو فقط برای PWA؛ هدر فقط wordmark «LaLaMoz»:**
  - *حذف لوگو از رابط:* نشان تصویری در هیچ سطحی از رابط دیده نمی‌شود — نه در هدر (`.aop-logo-mark`)، نه در سرصفحهٔ «دسترسی سریع» (`.aop-qa-logo`)، نه در صفحهٔ ورود/لودینگ (`.wlc-brand .mk`). فقط آیکون‌های PWA باقی ماندند: favicon، `manifest.webmanifest`، `apple-touch-icon`. فایل `logo-mark.png` (که در همین شاخه ساخته شده بود) حذف شد؛ صفحهٔ بوت از قبل لوگو نداشت.
  - *wordmark هدر:* «LaLaMoz» با چاپَک Chakra Petch 700، نویسه‌ها با قاعدهٔ خودِ اسم (camel، نه uppercase)، `18px` دسکتاپ / `15px` زیر ۶۴۰px / `13px` زیر ۳۴۰px، letter-spacing جمع‌وجور (`.03/.02/.015em`) با حاشیهٔ منفی هم‌اندازه (قاعدهٔ `.aop-stat .tech`)، رنگ دومرحله‌ای فیروزه‌ای→طلایی با `background-clip:text` (داخل `@supports` با fallback رنگی) و درخشش ملایم — رنگ‌های برند، بدون تصویر.
  - *کنترل فضا:* نام تنها فرزند قفل، دقیقاً در لبهٔ padding ردیف (۱۰/۲۰/۷px)، وسط‌چینی عمودی با `line-height:1`؛ اندازه‌گیری: 390px → نام `x=10, w=64`؛ 1280px → `x=20, w=78` (ستون محتوا 1052px کنار ریل ۲۲۸px — طراحی خودِ اپ)؛ 320px → `x=7, w=55` با ۱۸px فاصله تا کنترل‌ها؛ `overflowX=0`.
  - *هم‌راستایی نام در ورود:* `.wlc-brand .nm` هم به همان قاعدهٔ اسم (camel + tracking جمع‌وجور) آورده شد تا برند یک‌دست بماند؛ رنگ روشن قبلی روی پس‌زمینهٔ عکسی حفظ شد.
  - *تست:* `test_header_overlap.mjs` **PASS** در ۳۲۰/۳۶۰/۳۹۰/۴۳۰؛ `ux.py check` بدون خطا؛ اسکرین‌شات‌های قبل/بعد در `/tmp/aop-test/shots/` (هدر 390/1280/320/360، سرصفحهٔ دسترسی سریع، صفحهٔ ورود).
  - *نسخه‌ها:* `app.css v79→80`، `quick-access.css v6→7`؛ `aop-entry.html` استایل درون‌خطی.

- **۲۰۲۶-۱۲-۰۶ — قفل برند هدر: لوگو سمت چپ، نام سمت راستِ لوگو، نشان بدون پس‌زمینه:**
  - *نشان شفاف:* `assets/images/logo-mark.png` (۲۵۶px) از `icon-512.png` ساخته شد — صفحهٔ تیرهٔ مربعی و درخشش بنفش پس‌زمینه حذف شدند اما «تای» بنفشِ خودِ روبان (پشت تا) نگه داشته شد. جایگزینی در هدر و سرصفحهٔ «دسترسی سریع» با `content: url(...)` روی `.aop-logo-mark` / `.aop-qa-logo` — **بدون دست زدن به `app.js`**. آیکون‌های پلتفرم (favicon/PWA/apple-touch) دست‌نخورده ماندند.
  - *چیدمان:* لوگو سمت چپ، نام سمت راستِ لوگو (`order:1` روی نشان؛ در RTL سمت چپِ نام می‌نشیند). قفل در لبهٔ چپ هدر (جای قبلی خودش) می‌ماند.
  - *فاصله‌ها:* یک توکن `8px` میان نشان و نام در همهٔ عرض‌ها؛ حاشیهٔ منفی هم‌اندازهٔ `letter-spacing` (همان قاعدهٔ `.aop-stat .tech`) تا فاصله‌ها از لبهٔ جوهر سنجیده شوند، نه از جعبه؛ لبه‌ها با padding خودِ ردیف (۱۰/۲۰px).
  - *کف ۳۲۰px:* پیش از این تغییر، نام از لبهٔ چپ بریده می‌شد («AMOZ») و با چیدمان تازه نشان بریده می‌شد. زیر `340px` قفل جمع می‌شود (نشان `26px`، فاصله `4px`، نام با `ellipsis` در پاکت تاریخی ~۶۲px)؛ برچسب‌های کنترل‌ها — به‌خصوص «فرمان صوتی» — طبق خواستهٔ کاربر دست نخوردند و topbar هم `flex-wrap` نگرفت (قیدهای تست جادویی).
  - *اندازه‌گیری (Chromium واقعی، `getBoundingClientRect`):* 390×844: لوگو `x=10` (لبهٔ padding)، نام `x=48`، گپ `8px`، `overflowX=0`؛ 1280×800: لوگو `x=20`، نام `x=62`، گپ `8px`؛ 320: برند `x=7..71` داخل قاب، ۹.1px تا کنترل‌ها؛ 360: قفل کامل بی‌تغییر.
  - *تست:* `test_header_overlap.mjs` (کروم واقعی) **PASS** در ۳۲۰/۳۶۰/۳۹۰/۴۳۰؛ `ux.py check` بدون خطا؛ اسکرین‌شات قبل/بعد 390×844 و 1280×800 (+۳۲۰/۳۶۰ و سرصفحهٔ دسترسی سریع) در `/tmp/aop-test/shots/`.
  - *نسخه‌ها:* `app.css v78→79`، `quick-access.css v5→6`. تصویر تازه `?v=1` می‌خورد.
  - *خارج از دامنه:* قفل برند صفحهٔ ورود (`.wlc-brand` در `aop-entry.html`) هنوز آیکون پلتفرم را نشان می‌دهد؛ خواستهٔ کاربر «لوگو در هدر» بود.
- **۲۰۲۶-۱۲-۰۶ — پایان سریع‌تر نمایش پاسخ‌های بلند هستهٔ AI:**
  - *علت UI:* هر پاسخ در ۴ نویسه و هر ۱۶ms آشکار می‌شد؛ پاسخ ۱۰۰۰ نویسه‌ای دست‌کم ۲۵۰ نوبت رندر React/Markdown داشت (حدود ۴ ثانیهٔ زمان‌بندی‌شده) و در گوشی کند می‌توانست شبیه هنگ‌کردن باشد.
  - *رفع:* اندازهٔ هر بخش بر اساس طول پاسخ (`max(4, ceil(length / 24))`) تنظیم می‌شود؛ نمایش حداکثر ۲۴ نوبت طول می‌کشد (حدود ۳۸۴ms زمان‌بندی‌شده). کاهش حرکت همچنان افکت را کاملاً رد می‌کند. منطق درخواست AI، داده و state تغییر نکرده است.
  - *تست:* `scripts/test_chat_typing.mjs` سقف رندر و زمان‌بندی را برای پاسخ‌های ۱ تا ۶۰۰۰ نویسه بررسی می‌کند؛ تست مرورگر واقعی در این محیط موجود نیست.
  - *نسخه:* `app.js v87→88` در preload و script صفحه.

- **۲۰۲۶-۱۲-۰۶ — استریم زندهٔ پاسخ (SSE) در چت هسته:** پاسخ دیگر فقط بعد از کامل‌شدن نمایش داده نمی‌شود.
  - *فرانت (`assets/js/ai-fast-chat.js?v=2`):* درخواستِ گفت‌وگو با `stream:true` به بک‌اند (که از قبل SSE را عبور می‌داد)، خواندنِ `data:` های دلتا و نمایش متن در یک نوارِ مستقل «- CORE · LIVE» بالای کادر پیام؛ پاسخ کامل هم مثل قبل به `app.js` تحویل می‌شود تا تایپ/ذخیره دست‌نخورده بماند. رویداد `aop:ai-first-token` برای اندازه‌گیری TTFT. مسیر ابزار استریم نمی‌شود؛ در صورت خطا یا استریم خالی، بی‌صدا به مسیر عادی برمی‌گردد و تا پایان نشست استریم را خاموش می‌کند.
  - *امنیت/پایداری:* هیچ گره‌ای از DOMِ React جابه‌جا نمی‌شود (نوار فقط `appendChild` روی `body` است و با `position:fixed` یا کنار کامپوزر می‌نشیند)؛ سیگنال `AbortController` بیرونی به جریان هم منتقل می‌شود.
  - *تست:* بخش‌های SSE، fallback غیر-SSE، لغو، و پاک‌شدن پیش‌نمایش در `scripts/test_ai_fast_chat.mjs`. `manage.py test apps` = ۹۴ سبز، `csp_hashes`/`audit_security`/`ux.py` بدون خطا.
  - ⚠️ *نیازمند تأیید میدانی:* اینکه نگه‌داشتن اتصال SSE از پشت Nginx/VPS بدون بافر کار کند (هدرهای `X-Accel-Buffering: no` و `Cache-Control: no-cache` از قبل ست می‌شوند) و ظاهر نوار «LIVE» در موبایل.

- **۲۰۲۶-۱۲-۰۶ — سرعت هستهٔ AI و گفت‌وگوی آزاد (بدون ابزار):** هسته همیشه با ابزارها + snapshot کامل کار می‌کرد؛ حتی «سلام» هم کل زنجیرهٔ ابزار را می‌چرخاند.
  - *فرانت (`assets/js/ai-fast-chat.js` تازه، بدون دست‌کاری `app.js`):* طبقه‌بندی پیام پیش از ارسال — سلام/ممنون/خداحافظیِ خالص آنی و محلی (بدون شبکه)؛ گفت‌وگوی آزاد بدون `tools` و با پرامپت کوتاه و سقف ۶۰۰ توکن؛ درخواست کاری با ابزار مثل قبل ولی snapshot سبک‌تر (حذف `shop`/`ranks`/`achievementsLocked`) و تاریخچهٔ کوتاه‌تر. دکمهٔ «حالت: خودکار/گفت‌وگو/ابزار» بالای کادر پیام + دستورهای متنی «حالت چت/ابزار/خودکار». تست: `scripts/test_ai_fast_chat.mjs`.
  - *بک‌اند (`apps/aiproxy/views.py`):* کلاینت httpx ماندگار (keepalive، بدون handshake در هر پیام)؛ مهلت چت `AI_CHAT_TIMEOUT=30s` و سقف تلاش چت (یک دور کلیدها، حداقل ۴)؛ مهلت ابزار `AI_PROXY_TIMEOUT=60s`؛ هدرهای `X-AI-Attempts`/`X-AI-Time-Ms`؛ سهمیهٔ per-IP از ۷ به ۲۰ در دقیقه. تست: `apps/aiproxy/test_fastchat.py` (۴ تست)؛ کل سوئیت `manage.py test apps` = ۹۴ تست سبز.
  - *نسخه‌ها:* `ai-fast-chat.js?v=1` تازه در `index.html`؛ `app.js` دست‌نخورده ماند.
  - ⚠️ *نیازمند تأیید میدانی:* زمان واقعی پاسخ روی VPS/دستگاه واقعی (TTFT قبل/بعد)، ظاهر دکمهٔ حالت در چت موبایل، و اینکه طبقه‌بندی فارسی روی جمله‌های واقعی کاربر درست تشخیص می‌دهد. افکت تایپ پاسخ در `app.js` (۴ کاراکتر/۱۶ms) عمداً دست‌نخورده ماند — اگر کند به نظر رسید، قدم بعدی همین است.

- **۲۰۲۶-۱۲-۰۳ — «گفتن شرح خوراک» و «گفتن شرح فعالیت» با یک کلیک کار می‌کنند:** با بازسازی واقعی ماژول صوتی در DOM (jsdom + موتور گفتار ساختگی) ایراد بازتولید شد:
  - *بازتولید:* با میکروفون خاموش، کلیک اول روی دکمهٔ دیکته فقط میکروفون را روشن می‌کرد و برمی‌گشت؛ دیکته مسلح نمی‌شد. نتیجه: کاربر باید **دو بار** می‌زد و هر چه بین دو کلیک می‌گفت به‌جای نوشتن در کادر، **فرمان سایت** تفسیر می‌شد (در بازسازی، «سیب خوردم» هیچ‌جا نوشته نشد؛ بعد از کلیک دوم «یک بشقاب چلوکباب» درست درج شد).
  - *رفع:* `beginDictation` اول اعتبار کادر را می‌سنجد، سپس دیکته را **مسلح** می‌کند و در همان کلیک میکروفون را روشن می‌کند؛ پیام «میکروفون روشن می‌شود؛ دیکته به‌محض آماده‌شدن شنیدن…»؛ در `onstart` وضعیت تازه می‌شود. اگر تشخیص گفتار در مرورگر نبود یا میکروفون روشن نشد، دیکته فوراً با پیام روشن (`endDictation`) بسته می‌شود و هیچ `dictationTarget` سرگردانی نمی‌ماند.
  - *شاهد:* بازسازی jsdom بعد از رفع: یک کلیک → `dictationTarget=aop-meal-input` + موتور روشن + درج «سیب خوردم» در کادر. مسیر بدون Speech API: پیام «تشخیص گفتار در این مرورگر در دسترس نیست…» و `dictationTarget=""`.
  - *تست:* `test_voice_browser.mjs` (کروم واقعی، CI) فاز تازه گرفت — با میکروفون خاموش، یک کلیک روی هر دو دکمه، درج گفتار در `#aop-meal-input` و `#aop-activity-text`. `test_voice_dictation.mjs` هم سه قید ساختاری را نگه می‌دارد (دیکته پیش از روشن‌کردن میکروفون مسلح شود، در حالت خاموش فقط میکروفون روشن نشود، مسیر بدون موتور پیام روشن بدهد) و روی کدِ قبلی شکست می‌خورد.
  - *نسخه‌ها:* `voice-control.js v23→24`؛ `voice-inventory.json` بازتولید شد.

- **۲۰۲۶-۱۲-۰۳ — بررسی همهٔ «دروازه‌های گیرکردنی» (هم‌خانوادهٔ باگ بنر به‌روزرسانی):** هر شرطی که می‌تواند منتظر بماند و هیچ‌وقت آزاد نشود، تک‌تک بازبینی شد.
  - *سالم (بدون تغییر، با شاهد در کد):* دروازهٔ تمام‌صفحه (پاسخ در همان تب ذخیره می‌شود، دکمهٔ «ادامه بدون تمام‌صفحه»، سقف ۲۴۰×۲۵۰ms)، اسپلش بوت (`setTimeout(onDone,1450)` و مسیر reduced-motion)، ریدایرکت ورود↔خانه (هر دو طرف **همان** شرط `settings.onboarded || profile.name` را می‌سنجند؛ `?fresh=1` فقط با تأیید و انصراف برمی‌گردد)، تور سایت (مهلت ۶ ثانیه برای هر مرحله + دکمهٔ بعدی/رد کردن/فهرست)، پاداش دو ماموریت (watchdog ۱۰ ثانیه + `error`/`ended` + Escape و بازگرداندن inert/overflow)، پیشنهاد نصب (`finally{disabled=false}` و بازگشت به متن راهنما)، پر کردن جعبه با AI (`finally` + دکمهٔ لغو با توکن درخواست)، فرمان صوتی (بعد از ۴ خطا `stop`+راهنمای دستی؛ `stop()` خودش `AOPControlState.voice` را صفر می‌کند)، بَجر LEVEL UP (تایمر ۱۹۵۰ms)، لاگ امنیتی (`MAX_LOG=40`).
  - *ایراد واقعی ۱ — ارسال پیام چت:* `n(!0)` تا `await Ga(...)` بدون `try/finally` بود؛ اگر درخواست reject شود، نشانگر «در حال اجرای ابزارها…» (`anim-blink`) تا ابد می‌ماند و بنر به‌روزرسانی هم (به‌درستی) دیگر آزاد نمی‌شد. حالا `catch` + `finally{n(!1)}`.
  - *ایراد واقعی ۲ — ثبت وعدهٔ غذایی:* `setBusy(true)` در ابتدا و `setBusy(false)` فقط در انتهای خطی؛ هر استثنا در میانه (ذخیره/تست) فرم را در `.is-busy` و دکمه را غیرفعال نگه می‌داشت. حالا کل بدنه در `try` و آزادسازی در `finally`؛ خطا هم پیام می‌گیرد.
  - *ایراد واقعی ۳ — پیشنهاد مسیر مهارت:* همان الگوی `setBusy(true); const o=await Ga(...); setBusy(false)` بدون محافظ؛ حالا `catch`+`finally`.
  - *تست:* `scripts/test_ai_busy_release.mjs` اضافه شد — روی کدِ قبلی شکست می‌خورد («setBusy(false) باید داخل finally باشد») و روی کدِ جدید پاس است.
  - *نسخه‌ها:* `app.js v66→67`؛ `voice-inventory.json` بازتولید شد.

- **۲۰۲۶-۱۲-۰۳ — «نسخهٔ تازه آماده است» دیگر گیر نمی‌کند:** بنر به‌روزرسانی خودکار می‌گفت «پس از پایان ویرایش یا عملیات جاری به‌روز می‌شود» ولی در عمل می‌ماند. سه علت واقعی در `platform-updates.js`:
  - *پیش‌نویسِ پاک‌شده:* `dirty` فقط «افزودن» داشت؛ React وقتی Composer یا هر فیلد کنترل‌شده را با `el.value=''` خالی می‌کند رویداد `input` نمی‌فرستد، پس آن المان تا پایان نشست در مجموعه می‌ماند و به‌روزرسانی هرگز انجام نمی‌شد. حالا هر ورودی در هر بررسی دوباره اعتبارسنجی می‌شود (خالی/جدا‌شده/غیرمتنی → حذف).
  - *`<select>` و چک‌باکس:* هر مقدار انتخابی همیشه non-empty است و مثل پیش‌نویس تلقی می‌شد؛ حالا فقط ویرایشگرهای متنی ردیابی می‌شوند.
  - *صفحهٔ گفت‌وگو:* صرفِ باز بودن چت «عملیات جاری» حساب می‌شد و کل نشست را قفل می‌کرد. حالا فقط پاسخِ در حال تایپ (`.aop-msgs .anim-blink`) یا پیامی که هنوز منتظر جوابش است (آخرین حباب `aop-msg-user`) مانع می‌شود.
  - *دو اصلاح کوچک‌تر:* فوکوسِ جامانده در یک المان داخل دیالوگِ بسته دیگر مانع نمی‌شود (`painted`)، و قفل ضدحلقهٔ بارگذاری (`aop.update.attempt`) پس از رسیدن واقعی به نسخهٔ تازه آزاد می‌شود تا ریلود ناموفق بعداً دوباره تلاش کند.
  - *تست:* `test_platform_updates.mjs` بازنویسی شد (ساعت تزریقی، DOM قابل‌تنظیم) و روی کدِ قدیم در همان سطر «a programmatically cleared draft must not block forever» شکست می‌خورد؛ `test_updates_browser.mjs` سه فاز شد: چتِ تمام‌شده به‌روزرسانی را انجام می‌دهد، پیامِ در انتظار جواب مانع می‌شود و پس از رسیدن جواب ادامه می‌دهد.
  - *نسخه‌ها:* `platform-updates.js v2→3` (هر دو صفحه).

- **۲۰۲۶-۱۲-۰۲ — برچسب «گفت‌وگو» برگشت و دکمهٔ صوتی هم‌اندازه شد:**
  - *متن «گفت‌وگو» حذف شده بود:* در پاک‌سازی قبلی، قاعدهٔ `@media(max-width:420px)` هنوز `display:none` می‌داد و قاعدهٔ بازگرداندن از `min-width:430px` شروع می‌شد؛ در بازهٔ ۳۶۰–۴۲۰ اصلاً برنمی‌گشت و بین ۴۲۰–۴۳۰ هم هیچ‌کدام اعمال نمی‌شد. هر دو قاعده حذف شدند و برچسب حالا **در همهٔ عرض‌ها** دیده می‌شود. اندازه‌گیری: با براکت و فونت ۱۱px، در ۳۶۰px حدود ۵۱px و در ۳۲۰px حدود ۳۲px فضا می‌ماند.
  - *دکمهٔ صوتی اندازهٔ متناسب نداشت:* قاعدهٔ قدیمی‌تر (خط ~۳۰۵۱) بعد از قاعدهٔ یکپارچه می‌آمد و با `height:32px` ثابت و `padding-inline:6px` آن را override می‌کرد. آن بلوک حذف شد و ارتفاع همهٔ کنترل‌های هدر به یک توکن واحد سپرده شد.
  - *توکن ارتفاع:* `header.sticky{--aop-hc:36px}` از قبل بود ولی `≡`، چیپ گفت‌وگو و آمارها عدد ثابت ۳۴px داشتند و دکمهٔ صوتی ۳۲px — یعنی چهار ارتفاع مختلف در یک ردیف. حالا همه از `var(--aop-hc)` می‌خوانند و در گوشی (`@media(max-width:420px)`) توکن روی **۳۲px** ست می‌شود.
  - *اندازهٔ دکمه از محتوایش می‌آید:* `padding-inline:8px` + آیکن `15px` با `flex:0 0 15px` + `gap:5px` + برچسب ۱۱px با `flex:0 0 auto`. آیکن و متن هر دو ضدنفشرده‌شدن گرفته‌اند، پس دکمه هرگز باریک‌تر از محتوایش نمی‌شود. زیر ۳۵۹px: آیکن ۱۳px، پدینگ ۶px، برچسب ۱۰٫۵px.
  - *باگ مستقل پیدا شد — براکت‌های چیپ «گفت‌وگو» خالی رندر می‌شدند:* `(0,S.jsx)("span",{...},"[")` آرگومان موقعیتی را نادیده می‌گیرد (همان نکته‌ای که از قبل در حافظهٔ پروژه بود). هر دو براکت به `children:"["` / `children:"]"` تبدیل شدند. حالا `[ آیکون | گفت‌وگو ]` واقعاً دیده می‌شود.
  - *تست:* `test_magicbox_ui` از ۱۶ به **۱۸** رسید — دو تای تازه: «هر دو برچسب در همهٔ عرض‌ها دیده می‌شوند» (نبود `display:none` + پدینگ منطقی + نسخهٔ زیر ۳۵۹px) و «براکت‌های چیپ رندر می‌شوند» (children صریح، نبود آرگومان موقعیتی).
  - *نسخه‌ها:* `app.css v38`، `app.js v32`. گیت: ۲۱ سبز، `ux.py` پاک، فایل‌های محافظت‌شده دست‌نخورده.

- **۲۰۲۶-۱۲-۰۲ — رفع خرابی هدر در گوشی:**
  - *علت اصلی — شکستن ردیف:* در PR قبلی برای جلوگیری از سرریز، زیر ۴۰۰px `flex-wrap:wrap` روی `.aop-topbar-v2` و روی `.aop-header-controls` گذاشته بودم. نتیجه برعکس شد: با `order:1/2/3` کنترلها و برند به سطرهای جدا افتادند و `justify-content:flex-start` روی کنترلهای شکسته چیدمان RTL را بههم ریخت — همان «روی هم افتاده» که کاربر گزارش کرد. **کل آن بلوک حذف شد.**
  - *`flex-shrink` روی آمارها:* `.aop-stat` (RANK/سکه/XP/LV) هیچ `flex` و `white-space` نداشت، پس `0 1 auto` میشد و با کمشدن فضا فشرده میشد و متن `RANK`/`سکه` میشکست یا بیرون میزد. حالا `flex:0 0 auto; flex-shrink:0; white-space:nowrap` دارد و فرزندانش هم `nowrap` گرفتهاند.
  - *دو برچسب بلند:* اندازهگیری نشان داد «گفتوگو» + «فرمان صوتی» + RANK + سکه + لوگو زیر ~۴۳۰px سرریز میکند. «گفتوگو» تا ۴۳۰px آیکن میماند و «فرمان صوتی» — خواستهٔ صریح کاربر — با متن میماند. از ۴۳۰px هر دو برمیگردند (`@media(min-width:430px)`). قاعدهٔ قدیمی «برچسب گفتوگو در عرض موبایل نیز دیده شود» که تا ۳۲۰px هم برچسب را برمیگرداند، حذف شد.
  - *کاراکتر خراب:* یک `U+FFFD` در کامنت CSS که در نوشتن قبلی جا افتاده بود حذف شد.
  - *اندازهگیری نهایی:* در ۳۶۰px فقط `≡` (32) + گفتوگو آیکن (34) + فرمان صوتی (84) + لوگو و برند (62) + حاشیه و گپ (28) = **۲۴۰px از ۳۶۰px** — ۱۲۰px فضای آزاد. RANK/سکه زیر ۵۲۰px از قبل پنهان بودند و LV/XP زیر ۶۴۰px.
  - *تست:* ادعای قبلی تست که «ردیف باید بشکند» **معکوس** شد؛ حالا تست **نبود** `flex-wrap:wrap` را میسنجد، همراه با `flex-shrink:0`/`white-space:nowrap` روی `.aop-stat` و بازگشت برچسب گفتوگو از ۴۳۰px. `test_magicbox_ui` ۱۶/۱۶.
  - نسخه: `app.css v37`. گیت: ۲۱ سبز، `ux.py` پاک، فایل‌های محافظت‌شده دست‌نخورده.

- **۲۰۲۶-۱۲-۰۲ — رفع سه ابهام گزارش‌شده: دکمهٔ صوتی، ریسپانسیو نوار بالا، عملکرد جعبهٔ جادویی:**
  - *دکمهٔ فرمان صوتی — باگ واقعی پیدا شد:* بعد از اینکه میکروفون روشن می‌شد، `offerTutorial()` با یک تایمر ۶۰۰ms **مودال آموزش را خودش باز می‌کرد** (`vc-tutorial-layer.hidden=false`). این همان «مودال دیگه‌ای باز نشه» بود که با تست DOM بازتولید شد: کلیک ۱ → `listening:true` ولی در ۸۰۰ms بعد `vc-tutorial-layer: true`. تایمر و `offerTutorial` خودکار حذف شدند؛ آموزش فقط با دکمهٔ صریح باز می‌شود.
  - *بازخورد صوتی روی گوشی:* `vc-status` داخل پنل بود و پنل بسته است، پس کاربر هیچ بازخوردی نمی‌دید. یک نوار شناور `vc-toast` (ثابت، بالای نوار پایین، با safe-area) اضافه شد که `feedback()` آن را پر می‌کند. حالا «میکروفون خاموش شد» و پیام‌های مجوز دیده می‌شوند.
  - *ریسپانسیو نوار بالا — سرریز قطعی:* شش کنترل (≡، گفت‌وگو، فرمان صوتی با متن، RANK، سکه، لوگو AOP) در ۳۶۰px حدود ۳۳۲px + فاصله‌ها می‌شوند و `flex-wrap:nowrap` اجازهٔ شکستن نمی‌داد. زیر ۴۰۰px ردیف حالا `flex-wrap:wrap` می‌شود و برند به سطر دوم می‌رود؛ زیر ۴۲۰px همهٔ کنترلها فشرده می‌شوند (گپ ۵px، پدینگ ۶px، فونت ۱۰.۵/۱۱.۵px) ولی **برچسب «فرمان صوتی» پنهان نمی‌شود**.
  - *`overflow-x:hidden` روی body اضافه نشد:* `responsive-ux.css` از قبل `overflow-x:clip` دارد و `hidden` با `position:sticky` هدر تداخل می‌کرد؛ فقط خودِ نوار مهار شد.
  - *آینده‌نگری — دو مشکل عملکردی:* (۱) `.aop-magic-panel-body` هم `overflow-y:auto` داشت و هم padding، و `.aop-fs-page` ارتفاع `100%` از همان می‌گرفت؛ نتیجه دو نوار اسکرول تودرتو و نوار پایین بیرون‌زده. حالا با `.aop-magic-panel:has(.aop-fs-page)` هدر پنل جعبه کنار می‌رود، بدنه padding/overflow خودش را از دست می‌دهد و صفحهٔ آینده‌نگری مستقیم ارتفاع را پر می‌کند. (۲) دو هدر روی هم («MAGIC BOX · جعبهٔ جادویی» و نوار آینده‌نگری) دیگر روی هم نمی‌افتند.
  - *عنوان خانه‌ها با شمارهٔ خانه هم‌راه شد:* `renumber()` اضافه شد. قبلاً بعد از حذف/جابه‌جایی برچسب‌ها می‌ماندند و خانهٔ سوم «زمینهٔ چهار» نشان می‌داد.
  - *«دستور ساعت» کار می‌کند:* `wantsLiveClock` فقط «ساعت لحظه‌ای» را قبول می‌کرد و «دستور ساعت» بی‌جواب می‌ماند. حالا «ساعت»، «ساعت الان»، «ساعت چنده»، «الان ساعت چند است»، «زمان» و «چند ساعت» همه خانهٔ LIVE می‌سازند. تست DOM: `live: ['۰۶:۱۴:۳۹']`.
  - *سقف ۲۰ خانه واقعاً اعمال شد:* `addBlock` قبلاً پیام خطا می‌داد ولی خانه را باز هم اضافه می‌کرد. حالا `MAX_BLOCKS=20` جلوی اضافه‌شدن را می‌گیرد (هم دکمهٔ نوار بالا، هم ته صفحه، هم «افزودن پس از این»). تست: ۲۵ کلیک → ۲۰ خانه + پیام «سقف ۲۰ خانه است».
  - *مقاوم‌سازی تایمر:* `window.setInterval` به `globalThis.setInterval` تغییر کرد تا ماژول در محیط بدون `window` (تست/SSR) کرش نکند. این باگ در هارنس تست، کل `InventoryView` را از طریق `AopBoundary` به صفحهٔ «این بخش نتوانست بارگذاری شود» می‌برد.
  - *بستن جعبه با کلیک بیرون:* از `onClick` روی لایه به `onPointerDown` با شرط `ev.target===ev.currentTarget` تغییر کرد تا کلیک روی دکمه‌های داخلی هرگز لایه را نبندد.
  - *تست:* `test_magicbox_ui` از ۱۰ به ۱۶ رسید — شش تای تازه: نبود مودال خودکار، toast بازخورد، سرریز نوار بالا، `renumber`، «دستور ساعت»+سقف، و صفحهٔ کامل آینده‌نگری روی پنل.
  - *نسخه‌ها:* `app.css v36`، `app.js v31`، `voice-control.js v15`، `voice-control.css v11`، `magicbox-engine.js v4`، `magicbox-view.js v4`.
  - *گیت:* ۲۱ سبز، `ux.py` پاک، فایل‌های محافظت‌شده دست‌نخورده. سفر کامل در jsdom بدون خطای runtime.

- **۲۰۲۶-۱۲-۰۲ — حذف «راهنما» از AOP NAVIGATION:**
  - دکمهٔ `aop-menu-secondary` با متن «راهنما» که `aop:help` را dispatch می‌کرد از `AopMenuHost` حذف شد. پاصفحهٔ منو حالا فقط «آموزش مرحله‌ای» دارد.
  - **عمداً `AopHelpHost` و شنوندهٔ `aop:help` حذف نشدند:** صفحهٔ راهنما از مسیرهای دیگر (فرمان صوتی و غیره) استفاده می‌شود و حذف کامل آن باعث خطای زمان اجرا می‌شد. فقط ورودی منو رفت.
  - `AopTrainingHost` دست‌نخورده و سالم (در تست رندر، باز شدنش تأیید شد).
  - تست تازهٔ «AOP NAVIGATION: «راهنما» حذف شده»: هم نبود دکمه و متن را می‌سنجد، هم ماندن «آموزش مرحله‌ای» و `aop:training` را — تا حذف اشتباهی جلوی آموزش را نگیرد. `test_magicbox_ui` از ۹ به ۱۰ رسید.
  - نسخه: `app.js v29→30`.
  - گیت: ۲۱ سبز، `ux.py` پاک، فایل‌های محافظت‌شده دست‌نخورده.

- **۲۰۲۶-۱۲-۰۲ — جعبهٔ جادویی تمام‌صفحه، فرمان صوتی دوحالته، آینده‌نگری چند-ستونی:**
  - *جعبهٔ جادویی تمام‌صفحه شد:* لایه دیگر `align-items:center` با حاشیهٔ ۳vh نیست؛ `inset:0` با پنل `width:100%;height:100%` و پوشش `env(safe-area-inset-*)`. در تبلت/دسکتاپ (≥۹۰۰px) یک حاشیهٔ ۱۰px و قاب نازک می‌ماند تا حس «قاب» حفظ شود. بورد هم `min-height:100%` گرفت تا صفحه را پر کند، نه اینکه کارتی کوچک وسط بماند.
  - *برچسب «فرمان صوتی» همیشه دیده می‌شود:* قاعدهٔ `@media(max-width:420px)` که `display:none` می‌کرد حذف و به `display:inline` با فونت ۱۱px و آیکن ۱۴px تبدیل شد — همان تصمیمی که قبلاً برای برچسب «گفت‌وگو» گرفته شده بود.
  - *دکمهٔ فرمان صوتی یک کلید دوحالتهٔ خالص شد:* شنوندهٔ `aop:voice-open` قبلاً مودال رضایت‌نامه (`consent.hidden=false`) یا پنل کنترل باز می‌کرد. حالا: یک بار زدن → `start()`، بار بعد → `stop()`. `consent.hidden=true` فقط برای بستن رضایت پیشین و `finishPrompt()` تا دوباره پیشنهاد نشود. `panel.hidden` عمداً دست نمی‌خورد تا هیچ مودالی وسط کار باز نشود.
  - *`showManual` دیگر پنل را باز نمی‌کند:* وقتی `start()` شکست بخورد (مرورگر پشتیبانی نمی‌کند/مجوز نیست) پیام در ناحیهٔ زنده اعلام می‌شود و پنل فقط اگر از قبل باز بوده همان‌جا می‌ماند. قبلاً `panel.hidden=false` بود و با یک کلیک، پنل تمام‌عرض باز می‌شد.
  - *وضعیت دکمه با متن توضیح داده می‌شود:* `title`/`aria-label` حالا «فرمان صوتی روشن است — برای خاموش کردن بزن» یا «... خاموش است — برای روشن کردن بزن» است، نه فقط تغییر رنگ.
  - *آینده‌نگری یک صفحهٔ واقعی شد:* نوار بالا (بازگشت، عنوان، ابزار)، ناحیهٔ اسکرول وسط، نوار پایین (شمارش خانه‌ها، کپی خلاصه، شروع دوباره). `height:100%` و `min-height:0` تا فقط بدنه اسکرول شود.
  - *چند-ستونی شدن:* چهار کلید «۱ / ۲ / ۳ / خودکار». خودکار برای `min-width` ۷۶۰px دو ستون و ۱۲۴۰px سه ستون می‌شود. انتخاب دستی در `aop.magicbox.cols.v1` ذخیره می‌شود و بعد از بازکردن دوباره می‌ماند. زیر ۶۴۰px انتخاب دستی دو/سه‌ستون به یک ستون برمی‌گردد تا خوانا بماند. **شمارهٔ خانه‌ها با تغییر ستون عوض نمی‌شود** چون ترتیب DOM همان ترتیب محتواست.
  - *افزودن خانه از چند مسیر:* «+ خانه» در نوار بالا، «+ افزودن خانهٔ تازه» ته صفحه (همیشه در دید)، «افزودن پس از این» روی هر خانه. فلش ↓ بین هر دو خانه در همهٔ چیدمان‌ها کشیده می‌شود.
  - *آموزش به‌روز شد:* بخش تازهٔ «چند ستون؟» با توضیح چهار کلید و دو نکتهٔ افزودن/جابه‌جایی؛ شمارهٔ بخش‌ها از ۳ به ۹ بازشماری شد.
  - *تست:* `test_magicbox_ui.mjs` از ۶ به ۹ رسید — سه تای تازه: صفحهٔ تمام‌صفحه/نوارها (CSS)، برچسب همیشه‌دیده (نبود قاعدهٔ `display:none`)، و توگل بدون مودال (تحلیل شنوندهٔ `aop:voice-open`). تست رندر واقعی هم اکنون تغییر ستون، ذخیره‌شدنش، و هر سه مسیر افزودن خانه را می‌سنجد.
  - *دو نقص تست که همین مسیر پیدا شد:* (۱) تست رندر، `localStorage` را روی global تنظیم نمی‌کرد و `chooseCols` بی‌صدا شکست می‌خورد — کد هم به `SafeStore()` منتقل شد تا مثل بقیهٔ کلیدها رفتار کند؛ (۲) تست import را از `voice-control.js` حذف می‌کرد و `INTERIM_ENABLED is not defined` می‌داد — با import واقعی ماژول جایگزین شد.
  - *نسخه‌ها:* `app.css v33→34`، `app.js v28→29`، `voice-control.js v13→14`، و ماژول‌های جعبه `v1→v2` (داخل `app.js`).
  - *گیت:* ۲۱ تست سبز، `ux.py check` بدون failure، فایل‌های محافظت‌شده بایت‌به‌بایت بدون تغییر.

- **۲۰۲۶-۱۲-۰۲ — رفع قفل‌شدن اپ پشت دروازهٔ تمام‌صفحه (سایت «بالا نمی‌آمد»):**
  - *علامت:* صفحه روی دروازهٔ «AOP — Arman of Polaris / این پلتفرم در حالت تمام‌صفحه اجرا می‌شود» می‌ماند و با زدن دکمه هم درست نمی‌شد.
  - *علت اصلی (اثبات‌شده با شبیه‌سازی، نه حدس):* `sync()` هیچ حافظه‌ای از «کاربر جواب داده» نداشت و `onFullscreenChange` هنگام ورود به fullscreen مقدار `acceptedFallback` را صفر می‌کرد. نتیجه: یک بار افتادن تمام‌صفحه — که در موبایل با برگشتن به تب، بازشدن کیبورد، چرخش صفحه یا حتی توقف خودکار میکروفون عادی است — دروازه را دوباره باز می‌کرد و از آن به بعد هر `resize`/`pageshow`/`visibilitychange` آن را برمی‌گرداند. عملاً حلقهٔ بی‌پایان.
  - *مسیر دومی که همین باگ را بدتر می‌کرد:* `voice-control.js` هنگام پنهان‌شدن برگه خودش میکروفون را خاموش می‌کند و `aop:voice-control {active:false}` می‌فرستد. دروازه شرط «توقفِ درخواست‌نشده» را فقط وقتی می‌دید که `voiceControlActive` قبلاً `false` بود، پس با میکروفون روشن این شرط هیچ‌وقت برقرار نمی‌شد.
  - *اصلاح:* حافظهٔ عبور در سطح تب (`sessionStorage: aop.fullscreen.passed.v1`) با توابع `hasPassed()`/`rememberPassed()`. همهٔ مسیرهای «جواب داده شد» (ورود موفق به fullscreen، دکمهٔ دوم، رد شدن درخواست) از همین یک مسیر رد می‌شوند. ریست‌شدن هنگام `fullscreenchange` حذف شد. توقف خودکار میکروفون دیگر به‌عنوان پاسخ کاربر تفسیر نمی‌شود.
  - *دکمهٔ دوم:* «ادامه بدون تمام‌صفحه» (`#aop-fullscreen-skip`) همیشه روی دروازه هست تا مرورگری که پیوسته رد می‌کند کاربر را در بن‌بست نگذارد. Tab بین دو دکمه می‌چرخد و Enter روی هرکدام همان را اجرا می‌کند (قبلاً Tab فقط روی دکمهٔ اول قفل بود). استایل در `start-choice.css` با کلاس `.aop-fs-btn-quiet` و همان زبان بصری.
  - *آنچه عوض نشد:* تمام‌صفحه همچنان مسیر اصلی و پیش‌فرض است؛ دروازه در هر بازدید تازه یک بار پرسیده می‌شود. حالت بدون Fullscreen API (iOS) مثل قبل هرگز دروازه را نمی‌بیند.
  - *تست:* `scripts/test_fullscreen_gate.mjs` — ۹ تست (۳ ایستا + ۶ رفتاری با jsdom): حافظهٔ عبور، نبود ریست، نبود تفسیر توقف میکروفون، وجود دکمهٔ دوم و پیمایش کیبورد، و پنج مسیر رفتاری (ورود موفق، افتادن مکرر، چرخهٔ میکروفون، مرورگر ردکننده، نبود API). با برگرداندن دروازهٔ قبلی **۵ تست قرمز می‌شود** — یعنی رگرسیون را واقعاً می‌گیرد.
  - *نسخه‌ها:* `fullscreen-gate.js v19→20` (در `index.html` و `aop-entry.html`)، `start-choice.css v15→16`.
  - *گیت:* ۲۱ تست سبز، `ux.py check` بدون failure، فایل‌های محافظت‌شده بایت‌به‌بایت بدون تغییر.

- **۲۰۲۶-۱۲-۰۱ — دکمهٔ «فرمان صوتی» در هدر، اسکرول فهرست، و جعبهٔ جادویی / آینده‌نگری:**
  - *هدر:* دکمهٔ «گفت‌وگو» دیگر چشمک نمی‌زند — منبع چشمک `ma()` بود که با کلید پیش‌فرض همیشه `true` می‌شد. چشمک به دکمهٔ تازهٔ **«فرمان صوتی»** (`AopVoiceHeaderButton`) منتقل شد که بلافاصله بعد از چیپ گفت‌وگو می‌نشیند، از `window.AOPControlState.voice` + رویداد `aop:voice-control` (و MutationObserver) وضعیت را دنبال می‌کند، `aria-pressed` دارد و کلیکش `aop:voice-open` را dispatch می‌کند (همان مسیری که `voice-control.js` برای بازکردن پنل/رضایت‌نامه گوش می‌دهد). تپش با `@media (prefers-reduced-motion: reduce)` خاموش می‌شود. دو `anim-blink` باقی‌مانده (مکان‌نمای بوت و نشانگر تایپ چت) عمدی و دست‌نخورده‌اند.
  - *فهرست AOP:* پنل دیگر یکپارچه اسکرول نمی‌شود. پنل `display:flex;flex-direction:column;overflow:hidden` شد و فقط `.aop-menu-body` (ناحیهٔ میانی: وضعیت میکروفن، بازخورد، ردیف کنترل صوتی و شبکهٔ بخش‌ها) اسکرول می‌کند؛ `header.aop-menu-head` و `footer.aop-menu-footer` با `flex:0 0 auto` ثابت‌اند. تغییر **در هر دو شیت** `app.css` و `responsive-ux.css` اعمال شد، چون فایل دوم بعد از اولی بار می‌شود و `max-height`/`overscroll` پنل را بازنویسی می‌کند؛ نسخهٔ `html.aop-kb` و شیت پایین `≤640px` هم پوشش داده شده‌اند.
  - *جعبهٔ جادویی:* از «انبار» یک ورودی تازه به شبکهٔ **۲ ستون × ۱۰ سطر** (بیست خانه) باز می‌کند؛ نوزده خانه قفل و فقط **«آینده‌نگری»** باز است.
  - *آینده‌نگری:* زنجیرهٔ عمودی خانه‌ها با فلش `↓` بین هر دو (محتوا ۱ ↓ ۲ ↓ ۳ …). **حالت صریح:** فقط متنی که با «دستور» شروع شود اجرا می‌شود؛ هر چیز دیگر عیناً به‌عنوان محتوا ذخیره می‌شود (دکمهٔ اجرا برای متن دستی غیرفعال است).
  - *فرمول با متن فارسی:* «دستور ضرب محتوای شماره یک در محتوای شماره دو» → `S1 * S2`؛ جمع/تفریق/تقسیم/پرانتز هم پشتیبانی می‌شود. ارجاع به خانه‌ها مثل اکسل با شمارهٔ خانه (`S1..S20`) است و **شمارهٔ خانه‌ها هنگام تبدیل جابه‌جا نمی‌شود** — خانهٔ دستور خودش به خانهٔ نتیجه تبدیل می‌شود، پس `S1..S20` معتبر می‌ماند.
  - *ساعت لحظه‌ای:* «دستور ساعت لحظه‌ای» خانه‌ای از نوع `live` می‌سازد که هر ۳۰ ثانیه به‌روز می‌شود.
  - *امنیت محاسبه:* هیچ متنی اجرا نمی‌شود. فرمول فقط با اعداد، `+ - * /`، پرانتز و `S<n>` معتبر است و با shunting-yard ارزیابی می‌شود (`eval`/`Function` صفر). پاسخ AI فقط در شکل `{blocks:[{type:'text'|'formula'|'live'}]}` پذیرفته می‌شود؛ تقسیم بر صفر و خانهٔ خالی پیام فارسی صادقانه می‌گیرند («تقسیم بر صفر»، «منتظر مقدار یک»).
  - *ترتیب اجرا:* پارسر محلی اول جواب می‌دهد (فوری، بدون انتظار شبکه)؛ دستورهای پیچیده‌تر به AI می‌رسند. اگر AI/شبکه در دسترس نباشد، همان دستور محلی پارس می‌شود و به کاربر هم گفته می‌شود («به‌صورت محلی تبدیل شد»).
  - *داده‌ها:* ماندگاری در کلید مستقل `aop.magicbox.v1`؛ `aop.state.v1` و شِمای اصلی دست نخورده‌اند. ذخیرهٔ خراب یا فرمول ناامن هنگام بازیابی دور ریخته می‌شود و صفحه نمی‌شکند.
  - *آموزش:* صفحهٔ راهنمای درون‌برنامه‌ای با هشت بخش (جعبه چیست، زنجیرهٔ ↓، دو حالت، فرمول فارسی، ساعت لحظه‌ای، اتصال و محاسبه، نقش AI، محدودهٔ امنیت) و شش مثال `دستور`.
  - *ظاهر:* بازاستفاده از توکن‌های موجود پلتفرم (`--accent`, `--accent-rgb`, `--font-tech`, `.btn`, پنل/هدر هم‌زبان فهرست) — بدون پالت یا زبان بصری تازه، RTL و `prefers-reduced-motion`.
  - *دو باگ واقعی که تست رندر گرفت:* (۱) دکمهٔ هدر با الیاس اشتباه React (`S.useState`) نوشته شده بود و کل برنامه را کرش می‌کرد — به `Pa` اصلاح شد؛ (۲) ساختار ورودی انبار با `E.jsxs` و آرگومان‌های موقعیتی children ساخته شده بود که در runtime تولیدی children را دور می‌ریزد و `null.key` می‌داد — به شکل `children` داخل props بازنویسی شد. هر دو فقط با اجرای باندل واقعی در jsdom پیدا شدند، نه با static check.
  - *تست:* `scripts/test_magicbox.mjs` (۱۵ تست موتور: نرمال‌سازی فارسی/«هٔ»، تشخیص دستور، تبدیل گفتاری→فرمول، اعتبارسنجی، ارزیابی، زنجیره، شکل پاسخ AI، ماندگاری، مسیریابی) و `scripts/test_magicbox_ui.mjs` (۶ تست: منابع، CSS هر دو شیت، ترتیب دکمه‌ها، نسخه‌ها، و دو رندر واقعی باندل با jsdom — هدر/فهرست و مسیر انبار→جعبه→آینده‌نگری). مجموع **۲۰ تست سبز**، `ux.py check` بدون failure، فایل‌های محافظت‌شده بایت‌به‌بایت نسبت به `main` بدون تغییر.
  - *نسخه‌ها:* `app.css?v=32→33`، `app.js?v=27→28`.

- **۲۰۲۶-۱۲-۰۱ — جا شدن برچسب‌ها در فیلتر ماموریت و کارت‌های ثبت روزانه (بازمانده از PR #57):**
  - *فیلترها:* ردیف‌های ثابت ۴ و ۶ ستونی (و overrideهای ۲ و ۳ ستونی موبایل در دو فایل) جای خود را به `repeat(auto-fit,minmax(min(100%,220px|190px),1fr))` دادند و `.aop-chip` از `nowrap + ellipsis` به `wrap` تغییر کرد؛ برچسب فارسی دیگر بریده نمی‌شود. حداقل‌ها طوری انتخاب شدند که در ۳۲۰px دو ستون و در دسکتاپ همان ۴/۶ ستون قبلی باشد (۱۲۸۰px: ۵/۶).
  - *ثبت روزانه:* `.aop-daily-checkin` ظرف (`container-type:inline-size`) شد و شبکهٔ کارت‌ها با `@container (min-width:446px)` دو ستونی می‌شود؛ در موبایل تک‌ستون و تمام‌عرض است و قاعدهٔ فشرده‌سازی `max-width:360px` (آیکن ۲۶px و پنهان‌کردن فلش) حذف شد چون دیگر لازم نیست.
  - *باگ خاموش که در همین مسیر پیدا شد:* یک توکن جاماندهٔ `XXX-SKIP` داخل `@media(max-width:640px)` در `app.css` باعث می‌شد مرورگر آن را با قاعدهٔ بعدی یک انتخابگر کند (`XXX-SKIP .aop-quest-actions`) و **پنج قاعدهٔ موبایل** (چیدمان اکشن‌های ماموریت، `minmax` بودن ستون‌ها و عرض ۱۰۰٪ دکمه‌های `div.aop-floor`) در عمل اجرا نشوند. توکن حذف شد.
  - *نکتهٔ مهم دربارهٔ cascade:* نسخهٔ اول تغییر فقط در یکی از سه جای این قواعد بود و چون `#root ...` در `app.css` و `responsive-ux.css` (که بعد از `app.css` لود می‌شود) specificity بالاتری دارد، عملاً بی‌اثر بود؛ هر سه محل هم‌راستا شدند.
  - *سنجش:* دو تست جدید — `test_css_sanity.mjs` (توکن سرگردان و declaration نامعتبر در هر ۶ فایل CSS) و `test_layout_cascade.mjs` (حل واقعی cascade با media query و specificity در ۸ عرض؛ هر دو فایل را لازم دارد) — و هر دو با برگرداندن باگ عمداً قرمز می‌شوند. `ux.py check` بدون failure، مجموع ۱۸ تست سبز.
  - *تأیید نشده:* رندر مرورگر واقعی/دستگاه در این محیط ممکن نبود؛ عرض‌ها با حل عددی cascade و عرض ظرف محاسبه شده‌اند، نه با اسکرین‌شات. بزرگ‌نمایی متن، فونت جایگزین و دستگاه واقعی هنوز میدانی بررسی نشده‌اند.

- **۲۰۲۶-۱۲-۰۱ — سرعت بالا آمدن و سرعت فرمان صوتی:**
  - *بارگذاری اولیه:* KaTeX (~۲۷۰KB) و پخش‌کننده Lottie (~۲۳۶KB) از تگ‌های استاتیک حذف و به‌صورت «فقط در صورت نیاز» بارگذاری می‌شوند. KaTeX با اولین فرمول در پاسخ چت و Lottie با اولین درخواست انیمیشن تمرین (promise مشترک، ضعف‌ها fallback دارند). مجموع JS اولیه از ~۳۸۴KB به ~۲۴۸KB gzip رسید (۳۵٪ کمتر، ۱۳۶KB).
  - *فونت‌ها:* از ۱۴ face وزیرمتن فقط ۶ مورد اعلام می‌شود (۴۰۰/۷۰۰/۸۰۰ × arabic و latin)؛ ۱۵۱KB فونت که هیچ‌وقت استفاده نمی‌شد دیگر درخواست نمی‌شود و arabic قبل از latin می‌آید تا اولین نقاشی فارسی منتظر latin نماند. وزن‌های CSS با faceهای موجود هم‌تراز شدند (۹۰۰→۸۰۰، ۶۰۰→۷۰۰، ۵۰۰→۴۰۰) تا مرورگر وزن مصنوعی نسازد.
  - *ترتیب بارگذاری:* preload برای app.js و aop-workout.js و فونت فارسی ۴۰۰، modulepreload برای زنجیرهٔ ماژول‌های صوتی، و استایل `html,body` + کارت «در حال آماده‌سازی AOP…» به‌صورت inline تا اولین قاب رنگ‌شده بدون FOUC بیاید. اگر باندل تا ۱۰ ثانیه رندر نشود کارت به پیام صادقانه + لینک «بارگذاری مجدد» و «شروع دوبارهٔ هسته» تغییر می‌کند. تگ‌های chat-copy و proxy-privacy و aop-chat-tts-patch سرِ جای خود بازگردانده شدند و گیت تمام‌صفحه به‌صورت blocking (و نه defer) ماند چون `AOP_START_CHOICE_PENDING` را قبل از اسکریپت inline می‌خواند.
  - *فرمان صوتی:* بازراه‌اندازی میکروفون از ۱۵۰ms به ۰ms رسید (صدای ابتدای جملهٔ بعد گم نمی‌شود)، پنجرهٔ ضدتکرار از ۴۰۰ms به ۳۰۰ms آمد (بالاتر از سرعت تکرار انسان)، و interimResult روشن شد اما فقط برای پیش‌نمایش «شنیدم: …/در حال اجرا: …»؛ اجرای فرمان همچنان فقط روی نتیجهٔ final است. دیکته، تأیید عملیات و آموزش دست‌نخورده‌اند. مجموع زنجیرهٔ ماژول صوتی ~۴۵KB (+۱KB به‌خاطر پیش‌نمایش).
  - *سنجش:* `node --check` app.js و aop-workout.js؛ `ux.py check` بدون failure؛ ۱۶ اسکریپت تست سبز از جمله ۵ تست جدید: `test_lazy_markdown.js` (KaTeX یک‌بار، Lottie در تگ استاتیک نیست)، `test_voice_interim.mjs` (پیش‌نمایش چیزی اجرا نمی‌کند)، `test_boot_placeholder.js` (watchdog ۱۰ثانیه‌ای و نبود اسکریپتِ blocking به‌جز گیت)، `test_boot_mount.js` (کارت boot با mount شدن React حذف می‌شود)، `test_markdown_render.js` (رندر واقعی پاسخ با hook جدید در React، fallback فرمول حفظ شده). بررسی دستی با jsdom روی `index.html` واقعی.
  - *تأیید نشده:* اندازه‌گیری میدانی Lighthouse/CrUX پس از deploy در این محیط ممکن نبود (Pages از سندباکس در دسترس نیست؛ Chromium هم موجود نیست). «سرعت رسیدن فرمان صوتی» با میکروفون واقعی و مرورگر واقعی سنجیده نشده — فقط ساختار کد و رفتار بازراه‌اندازی/پیش‌نمایش بررسی شده است. بارگذاری KaTeX/Lottie در مرورگر واقعی و شبکهٔ کند هنوز میدانی تأیید نشده. حذف ۸ فایل فونت استفاده‌نشده انجام **نشد** (فقط اعلام‌شان حذف شد) تا اگر CSS خارج از این ریپو به آن وزن‌ها نیاز داشت، 404 نگیرد.

- **۲۰۲۶-۱۲-۰۱ — پاک‌سازی انبار و مقاوم‌سازی پاسخ AI:**
  - *پاک‌سازی:* در تب «آیتم‌ها» و «دفتر تراکنش» یک چیپ «حذف همه» در سرصفحه و کارت «پاک‌سازی انبار و اقتصاد» (DANGER ZONE) اضافه شد؛ تأیید با تایپ «حذف». سه دامنه: فقط دفتر تراکنش / آیتم‌ها + دفتر (مدال‌های دستاورد و سکه می‌مانند) / همه با دستاوردها و سکه‌ها و اثرهای فعال. ماموریت‌ها، اهداف، مهارت‌ها و سلامت دست‌نخورده می‌مانند. کلید یا شِمای جدیدی به localStorage اضافه نشد؛ تغییر فقط از مسیر `_.update` روی state موجود است.
  - *پاسخ AI:* خطای «Unterminated string in JSON at position N» ناشی از قطع پاسخ مدل بود. حالا پاسخ بریده‌شده ترمیم و در صورت نیاز یک‌بار ادامه گرفته می‌شود؛ متن انگلیسی موتور هرگز به کاربر نشان داده نمی‌شود و پیام فارسی جایگزین است. هر سه نقطهٔ JSON (فعالیت، خوراک، ماموریت ویژه) از همین مسیر می‌گذرند.
  - *سنجش:* `scripts/test_vault_cleanup.js` و `scripts/test_ai_json_repair.js` (جدید) به‌همراه کل مجموعهٔ `scripts/test_*` سبز؛ رندر واقعی React برای تب‌ها/مودال/پنل ماموریت ویژه با شبیه‌سازی N1 (۴ سناریو: پاسخ سالم، بریده با ۲ طبقه، بریده با ۱ طبقه + ادامه، پاسخ غیرقابل‌استفاده). `ux.py check` بدون failure.
  - *تأیید نشده:* مرورگر واقعی/دستگاه در این نوبت در دسترس نبود (Chromium سندباکس موجود نیست)؛ اندازه‌گیری بر اساس رندر React در Node و تحلیل استاتیک است، نه اسکرین‌شات. پاسخ واقعی سرویس AI با سقف توکن سرور نیز باید میدانی بررسی شود.

- **۲۰۲۶-۱۱-۳۰ — پنجرهٔ خودکار اجازهٔ دوربین:** پس از گیت تمام‌صفحه و بسته‌شدن سایر دیالوگ‌ها، پنجره یک بار در هر نشست زبانه نمایش داده می‌شود و تا تأیید صریح کاربر هیچ درخواست دوربین ندارد. در Chromium در ۳۲۰×۵۶۸، ۳۹۰×۸۴۴، ۵۶۸×۳۲۰ و ۱۲۸۰×۸۰۰ دکمه‌ها ۴۴px و در دید بودند؛ رد، Escape، گردش Tab، خطای مجوز و راهنمای Chrome، و عدم نمایش دوباره پس از تصمیم بررسی شد. تأیید با user activation و جریان نمونه به مدل واقعی MediaPipe رسید و stop مسیر را قطع کرد. مجوز واقعی Chrome و دوربین فیزیکی اندروید در این محیط تأیید نشد.

- **۲۰۲۶-۱۱-۳۰ — دسترسی به فعال‌سازی دوربین:** ورودی قبلی در منوی ۳۲۰×۵۶۸ پایین محدودهٔ قابل مشاهده بود؛ دکمهٔ درخواست دوربین و دکمهٔ تنظیمات به بالای منو منتقل شدند. Chromium با گیت واقعی تمام‌صفحه در ۳۲۰×۵۶۸، ۳۹۰×۸۴۴، ۵۶۸×۳۲۰ و ۱۲۸۰×۸۰۰: هر دو کنترل در دید، ارتفاع ۴۴px، بدون سرریز افقی؛ فراخوانی شبیه‌سازی‌شدهٔ دوربین در همان رخداد لمس با user activation و بدون درخواست پیش از لمس ثبت شد. تنظیمات به‌تنهایی دوربین را درخواست نکرد. دوربین فیزیکی و درخواست مجوز واقعی اندروید در این محیط در دسترس نبود.

- **۲۰۲۶-۱۱-۳۰ — بازبینی مجوز دوربین:** در Chromium، با دروازهٔ واقعی تمام‌صفحه و خروج شبیه‌سازی‌شده از آن هنگام دریافت مجوز، پنل فعال ماند و توقف دوربین مسیر را آزاد کرد؛ دروازه خارج از نشست دوربین همچنان بازگشت. وضعیت انتظار مجوز، پنهان‌شدن موقت هنگام درخواست، رد مجوز، محدودیت iframe، بازگشت به درخواست سادهٔ دوربین و خطای بارگذاری مدل با شبیه‌سازی بررسی شدند. مدل محلی با جریان نمونه دوباره اجرا شد و در ۳۲۰، ۳۹۰ و ۱۲۸۰ سرریز افقی دیده نشد؛ دکمه‌های منوی پنل و خود پنل بدون انحنا و حداقل ۴۴px اندازه‌گیری شدند. به‌دلیل نبود دستگاه فیزیکی و محدودیت دریافت دوربین واقعی در Chromium این محیط، رفع مشکل روی اندروید واقعی هنوز تأیید نشده است.

- **۲۰۲۶-۱۱-۳۰ — کنترل دست:** پنل در Chromium headless در ۳۲۰×۵۶۸، ۳۹۰×۸۴۴ و ۱۲۸۰×۸۰۰ اندازه‌گیری شد؛ بدون سرریز افقی. مدل و WASM محلی با جریان دوربین شبیه‌سازی‌شده از تصویر نمونهٔ دست اجرا شد و دست شناسایی شد؛ با ویدیوی نمونه نیز کف باز شناسایی شد. انکار مجوز، لغو راه‌اندازی و پایان track بررسی شدند. با خروجی ساختگی landmark، فعال‌سازی، کلیک، رویدادهای drag، توقف مشت، فرمان اسکرول سفارشی، تغییر بزرگ‌نمایی و توقف اضطراری آزموده شدند؛ این آزمون دقت تشخیص همهٔ ژست‌ها در محیط واقعی را تأیید نمی‌کند. گیت تمام‌صفحه در هارنس دور زده شد؛ دوربین فیزیکی، iOS/Android، نور و فاصله‌های مختلف، عملکرد درازمدت و دسترس‌پذیری صفحه‌خوان همچنان نیازمند آزمون میدانی‌اند. تصویر نمونه و جریان دوربین آزمون در پروژه ذخیره نشده‌اند.

- **۲۰۲۶-۱۱-۳۰ — تمرین و مهارت‌ها:** اندازه‌گیری Chromium در ۳۲۰×۵۶۸، ۳۹۰×۸۴۴، ۱۲۸۰×۸۰۰ و ۵۶۸×۳۲۰؛ در صفحهٔ آماده‌سازی جلسه محتوای اصلی و دکمهٔ شروع در قاب قرار گرفتند و آزمون خروج و شروع اجرا شد. در ارتفاع بسیار کم، اسکرول پشتیبان برای جلوگیری از حذف محتوا باقی است. ۱۳۳ انیمیشن محلی پس از اصلاح نام ویژگی‌های خط‌چین در رندر SVG خودکار ساختار گرافیکی داشتند؛ پخش با تأخیر بارگذاری نیز آزمایش شد، اما کیفیت بصری تک‌تک حرکت‌ها یا دستگاه واقعی بررسی نشده است. گیت تمام‌صفحهٔ اجباری در هارنس دور زده شد. هارنس‌های قدیمی qa-* موجود نبودند؛ آزمون صفحه‌کلید موجود و گیت‌های پروژه اجرا شدند.

- **۲۰۲۶-۱۱-۳۰ — حسابرسی UI/UX آزمایشگاهی:** ۱۳ مسیر برنامه در عرض‌های ۳۲۰، ۳۹۰ و ۱۲۸۰ پیکسل و مراحل ورود در ۳۲۰×۵۶۸، ۳۹۰×۸۴۴ و ۱۲۸۰×۸۰۰ با Chromium headless بررسی شدند؛ آزمون حالت افقی ۵۶۸×۳۲۰ و ۸۴۴×۳۹۰ نیز اجرا شد. برای دسترسی مستقیم به صفحه‌های آزمایش، گیت تمام‌صفحه در هارنس دور زده شد؛ این آزمون جای تأیید رفتار گیت روی دستگاه واقعی نیست. در ۹ مرحلهٔ نمونهٔ ورود و ۱۳ مسیر برنامه، بررسی خودکار axe با برچسب‌های WCAG 2/2.1 A/AA پس از اصلاح، خطایی گزارش نکرد؛ این نتیجه اثبات انطباق کامل نیست. دکمه‌های بدون نام خانه و نقشه، ریل تاریخ سلامت، کنترل‌های خواب/آب ورود و فاصلهٔ فوکوس از نوارهای ثابت اصلاح شدند؛ میان‌برهای ثبت روزانه، انتخاب روز، ثبت خواب و فعالیت و منوی Escape دوباره بررسی شدند. مرحلهٔ `calc` به‌دلیل انتقال خودکار به نتیجه در این آزمون به‌تنهایی ارزیابی نشد. تست واقعی دستگاه و صفحه‌خوان، Lighthouse میدانی، داده‌های بزرگ/وضعیت‌های خطای شبکه و سناریوهای تعاملی خارج از این نمونه همچنان باز هستند؛ هارنس‌های قدیمی `qa-*` در این محیط موجود نبودند.


- **۲۰۲۶-۱۱-۳۰ (فاز ۵–۶ — «بازسازی کامل»)** — رفع‌های این نشست (همه در `arena/0dd8cc60-arman-of-polaris`):
  - **P1 واقعی: گیت تمام‌صفحه پس از `skip` دوباره ظاهر می‌شد.** `sync()` در هر `resize`/`visibilitychange`/`pageshow` بدون چک کردنِ رد‌کردنِ کاربر `display:flex` می‌کرد — یعنی پس از «ادامه بدون تمام‌صفحه» با هر تعویض تب یا تغییر اندازهٔ پنجره برمی‌گشت؛ خروج از fullscreen هم دوباره nag می‌کرد (نقض «تمام‌صفحه اختیاری است»). رفع: فلگ session-level `dismissed` در `fullscreen-gate.js`؛ `sync()` در صورت رد شدن فقط `hide()` می‌کند؛ transition «خروج از fullscreen» معادل ردِ session است. تأیید مرورگری: skip → resize 1024 → resize برگشت → visibilitychange+pageshow → گیت پنهان ماند؛ screenshot کامل صفحهٔ داشبورد بدون گیت.
  - **`#aop-main` wrapper به `index.html` اضافه شد** و `aop-workout-integration.js` حالا همان را hide/show می‌کند (نه `#root`) — مسیر «تمرین» دیگر داشبورد را زیر خود render نمی‌کند؛ تست‌شده در qa-full (۲۱/۲۱: «#aop-main hidden while workout shown» و «leaving route restores #aop-main»).
  - **History در «تمرین»:** سشن partial (کمتر از ۲۵٪ مدت) که finishSession فقط ۱۰ XP می‌دهد، در تاریخچه قبلاً «+۵۰ XP» نشان می‌داد — حالا بر اساس `it.partial` «+۱۰ XP» (tone:line) و مخصوص سشن کامل «+۵۰ XP» (tone:gold). node --check + qa-full پاس.
  - **ENERGY «سلامت»:** `pct` نوار کالری clamp و `kcalTarget` مفقود دیگر `undefined` نمایش نمی‌دهد؛ هدف پروتئین از فرمول inline به `AopMacroTarget()` مشترک منتقل شد (سازگار با کارت وعده‌ها؛ فیبر/کرب/چربی از پیش مشتق از kcalTarget بودند — هیچ مخرج hardcode کرب/چربی/فیبر وجود نداشت). تأیید مرورگری با seed: `420/2200 kcal` · `24/121 g`. نوار «کالری سوزانده‌شده» با مقیاس بصری ثابت ۵۰۰ باقی ماند (برچسب مخرج ندارد و clamp دارد؛ افزودن هدف «کالری سوزی»اختراعی ممنوع بود) — مستند در گزارش.
  - **`--line-deep-rgb` token** تعریف شد و هر ۸ لیترال ad-hoc `rgba(27,39,64,…)` (۷ تای app.css + ۱ start-choice.css) با آن جایگزین شد؛ `.aop-menu-item:focus-visible{outline:none}` حذف شد تا `:focus-visible{outline:2px solid var(--accent)}` عمومی اعمال شود (a11y).
  - **تست‌ها سبز پس از تغییرات:** qa-entry 18/18 · qa-otp-paste 21/21 · qa-keyboard2 20/20 · qa-final-check 6/6 · qa-full 21/21. تست‌هارنس qa-full هم رفع شد (کلیک گام location روی «خانه» به‌جای nth(0)=دکمهٔ خروج یکپارچه‌سازی؛ allowlist درخواست‌های fail‌شده برای sandbox آفلاین — ahura/coarena/Google TTS).
  - **screenshotهای ممیزی:** داشبورد در ۳۲۰/۳۶۰/۷۶۸/۱۰۲۴/۱۲۸۰ و health با داده؛ welcome/gender در هر ۵ عرض — بدون h-scroll، CTAها در دسترس؛ حالت ۳۲۰ px قدیمی page در aop-entry دیده شد — OK.
  - **حداقل فونت ۱۲px کامل شد:** ۱۳ دکلارِیشن `font-size` زیر ۱۲ در `aop-entry.html` (`.62/.68/.7/.72rem` → `.75rem`) و ۸ عدد inline `fontSize` در bundle (`10`، `10.5`، `9`، `11` → `12`؛ لابل‌های SVG نمودارها و ردیف‌های inventory). KaTeX داخلی (نسبت‌های em تایپست ریاضی) دقیقاً دست‌نخورده — خروجی ریاضی نباید scale شود. تأیید مجدد: qa-entry 18/18 · qa-otp-paste 21/21 · qa-full 21/21 · screenshot ۳۲۰px entry (hero/gender) بدون overflow؛ health view بدون به‌هم‌ریختگی برچسب‌های نمودار.
  - **`?v=8`** طبق AGENTS.md برای همهٔ فایل‌های این نشست (جدول F2).
  - **باقی‌مانده (دِبت مستند):** ~169 `!important` خام (۷ از آن‌ها در لایهٔ Tailwind تولیدی + reduced-motion عمداً؛ ~۱۴۵ دستی — نیازمند بازساخت token-محور، batch ۳) · واگرایی `storage` event بین تب‌ها پذیرفته‌شده · `workout.json`/`index-25-1.html` دست‌نخورده · فیلد Lighthouse/CrUX روی Pages در دسترس نبود (curl code=000).

- **۲۰۲۶-۱۱-۳۰** — اجرای آزمایشگاهی Lighthouse (L1a): نتیجهٔ هر دو صفحه در جدول P0 ثبت شد. رفع `paste-preventing-inputs` در OTP ورودی `aop-entry.html` (حذف `preventDefault`؛ توزیع multi-digit از سلول اول باقی ماند — تست Ctrl+V واقعی پاس شد). افزودن `robots.txt` (پاسخ به 404 در لاگ درخواست‌ها). تأیید رگرسیون: qa-entry 18/18، qa-otp-paste 22/22 (هر دو روی http محلی + file://). تا L1b و L2–L5، ادعای نهایی همچنان **ACCEPTED WITH LIMITATIONS** است.

## 📣 وضعیت ادعای نهایی

- **تا اجرای L1b و L2–L5، هیچ «production-ready» یا «Lighthouse 100» ادعا نکنید.**
- ادعای جاری: **ACCEPTED WITH LIMITATIONS** (لابراتوار تمیز؛ میدان تأیید نشده).

## 🧭 روش اجرا (وقتی دستگاه واقعی در دسترس شد)

1. merge → Pages deploy → `curl -I` تأیید سرو `?v=4`
2. Lighthouse CI روی URL نهایی (4 بار؛ median) — اجرای آزمایشگاهی ۲۰۲۶-۱۱-۳۰ انجام و در L1a ثبت شد؛ اجرای میدانی L1b باقی است
3. VoiceOver/TalkBack/NVDA — چک‌لیست مسیرهای P0
4. نتایج را در همین فایل با تاریخ ثبت کنید و این فایل را به‌عنوان منبع حقیقت نسخه ببندید

- کنترل صوتی: عملکرد تشخیص فارسی، تأخیر، قطع میکروفون، خطاهای مجوز و شبکه و تداخل تمام‌صفحه باید روی Chrome اندروید و دستگاه‌های واقعی با میکروفون بررسی شود؛ تست مرورگر با API ساختگی جایگزین آزمون صوت واقعی نیست. پشتیبانی و محل پردازش به مرورگر و سرویس آن بستگی دارد.
- لب‌خوانی فارسی پیاده‌سازی نشده است؛ پیش از هر ادعا به مدل و وزن آموزش‌دیدهٔ فارسی با مجوز روشن، زیرساخت قابل اجرا و ارزیابی دقت و حریم خصوصی نیاز است.
- پنجرهٔ اجازهٔ فرمان صوتی و چیدمان انتخاب روز سلامت و فیلتر مأموریت در Chrome اندروید واقعی و با صفحه‌خوان نیاز به آزمون میدانی دارند؛ آزمون مرورگر شبیه‌سازی‌شده جایگزین آن نیست.
- مجموعهٔ گسترش‌یافتهٔ فرمان صوتی، لهجه‌ها و خطاهای بازشناسی و دسترسی به توقف از منو باید با میکروفون و Chrome اندروید واقعی بررسی شوند؛ تست‌های شبیه‌سازی‌شده دقت گفتار یا مجوزهای واقعی را اثبات نمی‌کنند.
- بازشدن مجوز صوتی در هر ورود و ثبت مأموریت صوتی (از جمله خطای بازشناسی، تلفظ عنوان، تأیید/انصراف و تغییر وضعیت مجوزها) باید روی Chrome اندروید با میکروفون و صفحه‌خوان واقعی آزموده شود. آزمایش شبیه‌سازی‌شده کیفیت تشخیص یا رضایت واقعی را اثبات نمی‌کند.
- فهم اختیاری جمله‌های آزاد با AI نیاز به آزمون میدانی در Chrome اندروید، میکروفون و سرویس واقعی دارد؛ آزمون‌های Chromium با سرویس و تشخیص گفتار ساختگی، دقت مدل و محیط واقعی را اثبات نمی‌کنند. خطا، لغو و خروجی نامعتبر باید در هر سرویس AI بررسی شود.
- نام‌بردن کنترل‌های نمایان و آموزش اولیه باید با صدای واقعی، صفحه‌خوان، Chrome اندروید و مجوز/کنترل‌های بومی دستگاه سنجیده شود. کلیک مصنوعی محدودیت‌های مجوز و انتخاب فایل را دور نمی‌زند؛ آزمون ساختگی کیفیت بازشناسی واقعی را اثبات نمی‌کند.
- دیکتهٔ فارسی در کادرهای خوراک، فعالیت و اعداد، انتخاب فهرست و کنترل گره و اتصال نقشه روی میکروفون واقعی و Chrome اندروید و صفحه‌خوان باید آزموده شوند. آزمون Chromium از API گفتار ساختگی استفاده می‌کند؛ دقت گفتار، مجوز واقعی، وقفه‌های تماس و رفتار بومی دستگاه هنوز اثبات نشده‌اند.

- بررسی برداشت‌های جایگزین گفتار، دقت و تأخیر واقعی و بازگشت سریع شنیدن روی Chrome اندروید، دستگاه‌ها، لهجه‌ها و شرایط شبکهٔ متفاوت هنوز لازم است؛ نتایج ساختگی Chromium دقت موتور تشخیص را اندازه نمی‌گیرند.

- کنترل دست با دوربین از محصول حذف شده است؛ گزارش‌های قبلی این قابلیت در بالا صرفاً تاریخی‌اند و آزمون میدانی آن دیگر موضوع نسخهٔ فعلی نیست. کنترل صوتی همچنان نیازمند آزمون میدانی است.

- تفسیر فرمان صوتی با API هوش مصنوعی حذف شد؛ تشخیص صدا همچنان به سرویس مرورگر وابسته است و ارزیابی میدانی فارسی و مجوزها لازم است.

- مسیر جایگزین تایپی/دیکتهٔ صفحه‌کلید در نبود تشخیص گفتار افزوده شد؛ Firefox واقعی دسکتاپ و اندروید، پشتیبانی زبان فارسی و دیکتهٔ صفحه‌کلید هنوز نیازمند آزمون میدانی‌اند.

### Local voice vocabulary / shared foresight scrolling (2026-12-02)
- Automated: shared column displacement, hidden scrollbars, no document overflow,
  long text, formula/link regression; voice compound navigation and local synonym
  matching with separate write confirmation passed using simulated recognition.
- Field work pending: real Persian microphone recognition on mobile Chrome/Safari,
  screen-reader announcement of ambiguity/confirmation, and device scrolling feel.
  No offline speech-recognition guarantee; browser STT may require its service.

### Mobile keyboard viewport stability (2026-12-02)
- Browser regression simulates both overlay-keyboard (visual viewport only) and
  resizes-content (both viewports) modes. Grid bottom remains in the visible
  viewport, bottom navigation hides during editing, and controls stay >=16px.
- Real iOS/Android software keyboards, selection/caret panning in very long
  editors, rotation while typing, and screen-reader use still need device checks.

### Foresight AI composer and shared selection controls (2026-12-02)
- Automated: mock-provider browser checks cover single/all/range fills, undo,
  malformed/out-of-scope responses, edits during requests, cancellation, grid
  counts, adjustable width/height, and no per-card toolbar duplication.
- UI checked at 390x844 and 1280x800; keyboard overlay and resized viewport
  regression still pass. Width/height preferences use a separate UI-only key.
- Pending: live Coarena response quality/latency and real-device accessibility.
  Responses must cover the entire explicit target set or nothing is applied;
  large requests may need smaller ranges because model output limits still apply.
  Undo is one operation in the current session, disabled after subsequent edits.

### Voice subroutes and installed-app updates (2026-12-02)
- Automated: subroute navigation from another route, static subtle-red listening
  state, release stamping, cache-busted reload preserving route, dirty-field
  deferral, offline failure and reload-loop guard.
- Pending: actual Chrome-installed standalone lifecycle, background suspension,
  CDN propagation and real microphone tests on Android/iOS. Closed apps cannot
  execute update checks; checks resume when opened/foregrounded with internet.

### Compact foresight composer alignment (2026-12-02)
- At 390x844, the default composer measures 184px high, without clipped content.
  Input, scope and submit are 44px; scope/submit share a top edge, and their
  outer edges match the text field. Range controls also align at 1280x800.
- Collapsed native disclosures retain AI privacy text and dimension settings.
  Keyboard viewport, range fills, undo and long-cell-content regressions pass.
- Real-device keyboard and screen-reader disclosure behavior still need field checks.

### Prompt-only foresight and voice routing follow-up (2026-12-02)
- Removed selection/undo strip, scope picker, privacy/dimensions disclosures and
  their dead view code. Target cells, grid counts and display dimensions now come
  from validated AI plans derived from the user prompt; reductions still confirm.
- Browser mock-provider tests cover partial and whole-grid edits, new cells/layout,
  invalid/stale/cancelled replies, and compact mobile/desktop button geometry.
- Voice mock tests now cover parent navigation from foresight, navigation with an
  input focused and low-confidence emergency stop. Actual reported voice bug still
  needs the user's exact utterance/device; no real microphone validation claimed.

### Bounded prompt and recognizer session recovery (2026-12-02)
- Prompt textarea has no manual resize handle and auto-fits from 44px to at most
  80px. Text beyond that scrolls only inside the request editor, not inside cells.
- Mock AI response test checks implicit A1:A10 + matching B1:B10 creation and
  all 20 values (سلام / Hello), with no grid resize field required in the reply.
- Reproduced stale header listening state after stop: fixed stale active-prop OR
  live-state logic. Mock speech tests cover six consecutive silence recoveries,
  fresh recognizer instances, stop during restart, and late callbacks after stop.
- Added bounded transient-error retries plus startup/idle watchdogs; real Chrome
  microphone service, denied permission, mobile backgrounding and network loss
  still require field validation. Live translation quality is not claimed tested.

### Responsive dense foresight grid and prompt formulas (2026-12-02)
- First two columns measured fully within the board at widths 320, 390 and 540px.
  Mobile column width is bounded to half the available viewport; more columns
  remain horizontally reachable. Padding/gaps/cards reduced, touch inputs kept
  at >=44px and editing text at 16px; long cell content still expands vertically.
- Empty-cell placeholders and automatic card titles removed; existing content
  and explicit user labels preserved. Formula-only cells omit an empty editor.
- New UI-only layout preference generation defaults to 240px/44px; the old layout
  preferences are not reused. Core region and user state storage are unchanged.
- Mock AI test creates 10 same-row A*B formulas in C via the main prompt; C10
  changes from 20 to 24 when its A10 input changes. Actual model quality and
  physical-device readability/accessibility still need field checks.

### Magic Box navigation re-entry (2026-12-02)
- Choosing Magic Box in AOP NAVIGATION while foresight is already open now resets
  its internal page to the Magic Box board using the existing board event.
- Browser regression enters foresight, selects the menu destination, verifies the
  board is visible and menu is closed, then re-enters the unchanged foresight grid.

### General table prompts and structural deletion (2026-12-02)
- Prompt guidance supports arbitrary logical table content/analysis and inferred
  dimensions, while retaining the data-only schema and safe formula interpreter.
- `delete.all`, original-address `delete.columns` and `delete.cells` remove actual
  objects, remap dependent references and clean links. Zero-size grids persist;
  users can add a column or ask AI to create a new table after deletion.
- Browser mock verifies cancellation, confirmed delete-all, reload persistence
  and recreation. Engine tests verify selective deletion and invalid targets.
- No arbitrary code execution or external browsing capability was added. Prompt
  injection resistance is defense-in-depth, not a guarantee against all jailbreaks.
  Actual model task quality and real-device confirmation remain field work.

### Global corner preference and Settings cleanup (2026-12-02)
- Removed the AI connection card from the rendered Settings UI; provider/key
  functions and configuration are unchanged.
- Appearance includes default/8/16/24px softness, independently persisted in
  `aop.appearance.corners.v1`. Default removes overrides; invalid storage resets.
  Cards, panels, buttons, badges and inputs use the preference; vector icons and
  circular indicators are excluded. Soft mode removes angular clip paths.
- Browser measured Settings at 390x844 and 1280x800: 16px card/button radii,
  46.59px select height, zero horizontal overflow. Reload/reset/invalid storage
  tests pass. Before/after screenshots captured locally; physical-device and
  screen-reader confirmation remain field work.

### Soft corner frame accents (2026-12-02)
- Hide only the decorative L-shaped `.frame` pseudo-elements for every non-default
  corner preset. Default restores the original accents; other pseudo-elements
  (functional icons/status indicators) remain unchanged.
- Browser checks all three soft presets and restoration at 390/1280px; corner
  geometry, storage and no-overflow checks pass. CSS cache version bumped.

### Slightly quieter animation (2026-12-02)
- Entrances travel 3px rather than 6–10px, with shorter 220–280ms duration.
  Decorative blinking is slower/shallower, sweep runs once, level/selection
  effects have reduced scale/spread. Loading spinners are unchanged.
- Browser verifies normal-motion entrance and reduced-motion duration/iteration
  precedence; 390/1280 geometry/persistence checks still pass. CSS cache bumped.

### Player shortcut cleanup (2026-12-02)
- Removed only the redundant top Skills jump button and its unused CSS.
  The embedded skills section, upgrade logic and legacy Skills route remain.
- Browser measurements at 390/1280px show zero top gap and zero horizontal
  overflow; Skills remains rendered. Physical-device field check not performed.

### Two-quest video reward (2026-12-02)
- One-time reward per browser save after >=2 quests with status `done`, including
  already eligible users. 800ms black fade, then 100ms delay before requesting
  `./VID_20261202_192047_882.mp4` (existing main-branch media, not duplicated).
- No media preload/request before eligibility. Full-viewport black layer with
  video only; no card, caption or controls. Escape exits; background is inert
  and previous focus/scroll lock are restored on exit. Reduced motion respected.
- End/error/autoplay rejection returns to site; 10s no-start/stall watchdog.
  Only a real `playing` event persists completion; failed attempts retry only
  after reload. Actual browser autoplay/audio policy may block playback.
- Browser mocked media lifecycle verifies threshold, delayed lazy creation,
  viewport coverage, end/reload once-only behavior and real 10-second timeout.
  Real video decoding/audio on physical devices not verified locally.

### Chat hook fault and tool boundary (2026-12-02)
- Markdown helper functions no longer call hooks from message/line loops.
  Each rendered reply is a separate component with a stable subscription, fixing
  hook-count changes (#310) on assistant responses, typing, math and chat clearing.
- Model tool calls now require an advertised name and schema-valid typed args
  before execution; existing manual confirmation for financial actions remains.
- Added scoped read_site_section for real data across player, quests, goals,
  projects, health, inventory, achievements, reports, memory, mind and suggestions.
  Arrays paginate; credentials/connection settings are never included.
- Browser mock exercises mission creation, repeated replies with markdown/math,
  unknown/invalid tools and clearing. Real-provider quality and universal
  jailbreak resistance are not guaranteed. No arbitrary code or unrestricted
  browser/storage tools were added.

### Once-only anchored site guide (2026-12-02)
- Existing and new onboarded browser profiles receive a 12-step Persian guide:
  home, player/skills, quests, goals/map, health, workout, inventory/stats, chat,
  Magic Box/foresight, appearance and backup. It navigates pages without writes.
- Versioned local browser marker avoids repeat auto-presentation (skip counts);
  the existing Training menu event replays manually. Restores original route,
  focus and background inert states; Escape/previous/next/skip supported.
- Defers while boot/dialogs/reward/active input are present. Fixed tooltips stay
  within 320/390/1280 viewports; keyboard focus, all steps, once-only reload and
  manual replay tested. Cross-device identity sync and real screen reader are
  not verified; once-only is per browser storage, not server account identity.

### Student test tracker / Excel-like blank SUM (2026-12-02)
- SUM over an empty or text-only range now returns zero as in Excel; AVG of
  an empty range remains undefined. Fixes live remaining percentages when the
  completed-count column is still blank. Zero target totals still report div0,
  rather than inventing a valid percentage.
- Main prompt guidance prioritizes exact summary destinations over global
  start-row instructions, preserves blank future inputs without sample values,
  excludes summary rows from weighted percentage ranges, and requests enough
  grid extent for both cells and formula dependencies. Grade-specific curricula
  must not be invented when the student's grade is missing.
- Engine regression: blank inputs -> undefined, targets only ->100%, partial
  completion ->75%, unequal targets ->50%, full completion ->0%. Browser mock
  replays the user's Persian request and verifies blanks and live 100->75.
  Real-provider interpretation and grade-specific subject accuracy not verified.

### Guided tour visual/anchor revision (2026-12-02)
- Explicit per-step anchors replace the first-heading fallback. Chat marks its
  actual composer, appearance marks corner settings, backup marks its download
  button, and foresight opens/marks the real composer without submitting a prompt.
- Route/target readiness gates Next, with a bounded unavailable-state message;
  no guessed highlight is painted while content is loading. Resize/scroll and
  responsive reflow recenter offscreen targets. The ring follows measured bounds.
- Adaptive top/bottom/left/right placement scores overlap and viewport clipping;
  short landscape layouts allow bounded tooltip scrolling. Added directional
  arrow, branded progress, top dismiss action and consistent bottom navigation.
- All 12 steps measured at 320/390/1280 and 844x390 landscape: <=1px anchor error,
  zero popover/target overlap, all popovers inside viewport. Manual replay,
  Escape/focus containment, once-only behavior retained. Local visual captures
  include chat/foresight/backup; physical screen-reader/device pass outstanding.

### Aligned spreadsheet and visual cleanup (2026-12-02)
- Foresight measures natural card heights and synchronizes each row across all
  columns after edits, viewport/font/layout changes. Formula cards show results
  or errors only, with formula in title; no dependency badges, SVG links or row
  arrows. Stored formulas/links and safe computation remain unchanged.
- Locked Magic Box cells are text-free SVG locks with accessible names, no emoji.
- Removed only the decorative XP glow strip below the global header. Default
  corner preference is now 8px when absent/invalid; valid saved choices remain.
- Scrollbar chrome hidden globally while scrolling/keyboard/touch remain enabled.
- Fullscreen API requests navigationUI:'hide' on authorized entry. Websites cannot
  force OS navigation hiding without browser support/gesture or prevent deliberate
  system swipes; physical Android/iOS behavior remains unverified.
- Browser row-top/height equality tested with formula/div0/long text across three
  columns at 320/390/1280; hidden chrome/default corners/icon-only locks verified.

### Navigation/card tour targets and onboarding video (2026-12-02)
- Tour page introductions for home/player/quests/goals/health target actual bottom
  navigation buttons. They carry stable UI data attributes; bottom navigation is
  temporarily visible during desktop tours and restored on exit. Added a distinct
  whole-card STATS step; backup highlights its whole card. Total: 13 steps.
- All steps measured at 320/390/1280 and 844x390 with exact target bounds and no
  tooltip overlap. Existing once-only/focus/Escape behavior remains.
- Removed registration video's skip-entry button/style/handler. Startup deadline
  is 5000ms, based on actual playing event; error after startup also recovers in
  five seconds. Retry-play remains; successful playback waits for ended (existing
  30s safety ceiling retained). The separate two-quest reward is unchanged.
- Dependency-free VM/fake-clock tests cover 4999/5000ms startup/error, rejected
  autoplay, successful playback and once-only completion. Actual mobile media
  decoding/autoplay still needs device verification.

### Tour polish and event-driven layout (2026-12-02)
- Compact flat panel, clearer title/body/actions, quieter dismiss control and
  explicit page/card/tool badge. Existing precise navigation/card anchors remain.
- Poll only while waiting for a target (bounded six seconds); once found, layout
  follows target ResizeObserver, DOM changes, scroll/resize and animation end.
  Observers/timers are cleaned up on exit and each step change.
- Each step focuses its heading for context instead of the dismiss button;
  ArrowLeft advances, ArrowRight goes back, with declared keyboard shortcuts.
- Browser confirms polling stops after readiness, keyboard navigation, all 13
  step bounds/anchors/no-overlap at 320/390/1280 and 844x390, once-only/manual
  replay and Escape. Physical-device and real screen-reader checks still pending.

### Research-led tour restructuring (2026-12-02)
- Sources and decisions documented in docs/site-tour-design.md (W3C APG and
  Atlassian Spotlight). No new runtime dependencies.
- Entry now offers four independent short paths (4/3/3/3 steps), with no route
  change until choice. Each path ends at the chooser instead of forcing the
  remaining pages; users can return to section choice at any step.
- Rewrote all thirteen explanations as concise target-specific actions. Progress
  and Back/Next are local to each path. Heading/keyboard/close semantics retained;
  focus falls back to main if original trigger no longer exists.
- All target/no-overlap/responsive and once/replay tests pass with explicit group
  boundaries. Real screen-reader and device tests remain unverified.

### Cross-browser responsive tour hardening (2026-12-02)
- Explicit border-box sizing independent of cascade-layer resets; wrapping grid
  header, flexible action buttons and bounded scrolling prevent content escaping
  max-height on short viewports. Separate pointer element avoids clipping arrows
  when the dialog needs internal scrolling. No scrollbar chrome reintroduced.
- Picker, popover and ring share visualViewport offset/size and safe-area bounds;
  listen to viewport pan as well as resize/orientation, font readiness and dialog
  resizing. Offscreen targets hide the pointer and keep a usable bounded dialog
  instead of leaving stale coordinates. Listener references are cleaned up.
- Chromium real layout tests cover existing 13-step mobile/landscape/desktop
  geometry plus simulated 245/270px visual viewport widths, 260/300px heights and
  nonzero offsets/panning. These simulations are NOT Firefox/Safari execution.
  Exact affected browser/device names and real-engine field validation pending.

### Contained walkthrough + optional install invitation (2026-12-02)
- Tour headers/actions and picker labels wrap even with narrow widths; no omitted
  content or horizontal scroll used as a substitute for sizing. All 13-step
  geometry checks now assert inner controls/text fit the dialog horizontally.
- New dependency-free install invitation after 180s of visible-tab usage, paused
  while hidden; carries across reload in sessionStorage. Once per tab session,
  suppressed in standalone mode/after appinstalled, deferred during tour/another
  modal/boot. Native dialog supports Escape, focus containment and return.
- Actual click invokes deferred beforeinstallprompt once; browser/user retain final
  control. Dismissal stays usable; unsupported browsers get explicit menu steps
  (iOS Safari Share/Add to Home Screen), not a false installation success.
- Browser harness checks timer boundary/background pause, blockers, once/session,
  standalone suppression, native-event accept/dismiss mocks, fallback, Escape/
  focus return and contained dialog at 245/320/844/1280 widths. Real OS installation
  cannot be verified headlessly. Existing manifest retained; no offline claims.

### Voice header label order (2026-12-02)
- Voice action now reads visually as Persian label | microphone (label left,
  icon right), using a decorative CSS divider, isolated bidi and explicit order.
  Existing accessible state labels, microphone toggling and calm states unchanged.
- Real Chromium checks at 320/390/1280 assert label before icon, divider and
  button containment. Tour regression and deterministic UX checks pass.

### Target geometry, left microphone and onboarding browser/PWA guidance (2026-12-02)
- Correct explicit visual order to microphone LEFT, separator, Persian label RIGHT.
- Section count has its own row at all widths, not just small CSS breakpoints.
  All 13 real-render bounds/child-fit tests pass, including first path step 4/4.
- Spotlight uses actual target rect with zero guessed padding. Position-only
  movement is tracked via animation frames (ResizeObserver alone misses transforms
  and movement of siblings). Overlay layout only runs when geometry changes;
  loop is cancelled on close. New STATS transform-following regression passes.
- Stable manifest id matches the previous computed start-url identity; categories
  and explicit prefer_related_applications=false added. No offline/cache claims,
  sensitive app responses and user data are not cached by a new service worker.
- Early nonblocking browser guidance on BOTH entry and dashboard for embedded/
  nonpreferred mobile browsers. Android Chrome Intent is a real user-click link,
  with same-site fallback; iOS offers instructions/copy, never fake redirects.
  Clipboard failure exposes a selectable URL. Current browser remains usable.
  UA detection is heuristic, not a capability guarantee; physical handoff untested.
- Browser harness checks Android WebView/iOS embedded guidance, native browser
  suppression, 320px bounds, dismiss and click-link presence; install tests pass.
- Research: https://developer.chrome.com/docs/android/intents (gesture required,
  no timer-forced external apps); https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable
  (manifest installability, platform-specific install paths). iOS fallback copy
  now includes Share/Add to Home Screen and Open as Web App where available.

### Reported unreachable tour panels: steps 3/11/12 (2026-12-02)
- Put tour in browser top layer using manual Popover API when available, with
  existing fixed/z-index fallback. Not subject to application stacking contexts.
- Split dialog into fixed header/actions and a shrinking scrollable content area.
  Do not shrink the whole dialog to a 64px sliver just to avoid a target: at least
  180px available space is required for that placement. When no usable separate
  area exists, explicitly allow bounded overlap and hide pointer instead of
  sacrificing reachable controls. Exact ring geometry remains independently tested.
- Browser regression now HIT-TESTS controls via elementFromPoint, not only panel
  rectangle dimensions. Specifically tests reported steps at 320x360, scrolls
  content to end and verifies close/back/next remain reachable. All 13 steps
  retain bounds, target accuracy and horizontal containment assertions.
- Native browser/device visual viewport behavior still needs field validation.

### Exercise animations missing with warm data / cold player (2026-12-02)
- Reproduced an initialization race: cached animation map initialized the component
  to ready, skipping the only effect that loads the lazy player. No SVG was mounted.
- Always synchronize BOTH runtime and exercise animation data, including when map
  is already cached or exercise changes. A historical player failure no longer
  permanently blocks all attempts for the lifetime of the tab. Player loads have
  a timeout and failed animation loads expose explicit manual retry.
- New real Chromium test preloads animation data without the player and asserts
  actual SVG paths, then blocks player loading, checks retry UI and restores player
  to verify successful recovery. No changes to exercise/program source data.
- User has not yet specified which GIF surface failed; this verifies workout
  animations, not every possible uploaded/third-party animated image.

### Home daily check-in priority (2026-12-02)
- Move the existing DAILY CHECK-IN instance from the lower quest column to the
  first child of the home layout, above briefing and all remaining cards. Keep
  handlers, state and every other card unchanged; no duplicate check-in.
- Browser test asserts check-in is the first home child; responsive tour suite
  and UX checks pass. App/preload cache versions bumped together.

### Home training program library replaces workout dashboard (2026-12-02)
- All non-session workout views now render the existing program library titled
  «برنامه تمرین در خانه». Dashboard AI analysis/consult/focus/history controls no
  longer render; legacy view names resolve to library. Session execution retained.
- Hide separate workout navigation entry; keep route registered for health entry.
  TRAINING PLAN now exposes library entry (and existing session start when active),
  with no focus/history buttons. Existing plans/exercises and user history retained.
- Fixed health-card outer React construction so its children/actions actually
  render. Entry uses shell's base workout hash plus explicit subview state; a full
  subroute hash alone left health mounted. Library offers return to health and
  active-plan session start; selecting plans still uses existing activation logic.
- Browser test enters from health card, verifies title/programs and retired view
  fallbacks; full tour targets updated to library filters. Real-device QA pending.

### Home/player cleanup and compact health forms (2026-12-02)
- DAILY BRIEFING precedes check-in; removed its dynamic mission subtitle (empty
  and nonempty variants). Removed PROGRESS CORE render subtree. Empty TODAY
  QUESTS retains quick-add and compact status instead of large empty-state CTA.
- Player CLASS LOG, XP LEDGER and duplicate XP/renown/coin tiles removed from
  rendering, not stored data. Development branch omitted from compact SKILLS;
  all skill data and other branches retained.
- Quest status/difficulty filter limited to 820px with wrapping adaptive chips.
  Health seven-day picker uses compact 4+3 mobile layout, no removed dates or
  clipped weekday labels, targets >=44px. Nutrition examples moved into a labelled
  disclosure; macro labels wrap; reduced activity spacing, all fields retained.
  TRAINING PLAN action group is centered, wrapping and equal-sized.
- Voice exact mission aliases documented, tested and cache-busted through import
  chain. No permissions or data-writing voice commands added.
- Chromium checks 320/390/1280 for card order/removals, empty quest size, filters,
  calendar count/targets, nutrition disclosure and training controls; existing tour
  and library tests pass. Real microphone, device and screen-reader checks pending.

### Reduced button / nutrition / activity glow (2026-12-02)
- Shared calm-controls stylesheet on dashboard and onboarding reduces button
  shadows to a faint neutral elevation, removes emitted text/filter halos,
  softens primary surfaces and preserves hover feedback and focus-visible outline.
- Nutrition/activity containers use subdued solid backgrounds/borders; icon,
  form and total panels lose glow. Progress amounts and warning colours retained;
  no opacity applied to entire cards or labels. No handlers or dimensions changed.
- Chromium 320/390/1280 tests verify neutral button shadows/no text/filter glow,
  retained keyboard outline and quiet hover. Compact card and full tour/library
  tests pass, as does UX check. Physical-device perception remains unverified.

### System / Shadow theme rollout (2026-12-02)
- Shared system-shadow.css on dashboard and entry: navy surfaces, icy-blue
  interaction, restrained violet skill/growth accents, gold reward and soft
  success/danger tokens. Existing accent option keys remain; their swatches now
  use the new softer palette. No storage migration, handlers or layout changes.
- Solid primary/neutral secondary/danger/reward buttons, quiet hover and visible
  keyboard focus; health stays neutral with readable values. Inputs use stronger
  control borders than decorative card edges. Existing corner preference retained.
- Browser-computed default accent/background, responsive compact-card checks,
  neutral hover/focus and all13 tour/library tests pass. Palette unit checks cover
  explicitly defined text pairs >=4.5:1 and input/primary/focus borders >=3:1;
  this is not certification of every legacy/transparent/dynamic UI combination.
- Chrome/PWA theme metadata matches navy surface. No fabricated psychological
  promise: palette is a design hypothesis, not evidence of improved retention.
  Real-device, colour-vision and screen-reader evaluation remain field work.

### Backend removal (2026-12-02)
- Removed support/registration APIs, Worker adapter, D1 schema/binding, Telegram
  forwarding and Turnstile UI. Onboarding returns to device-local profile storage.
- Removed backend-only tests/build/docs; GitHub Pages static publishing retained.
- Cloudflare account resources and existing D1 records are NOT deleted by source
  removal. Owner must disable the old Worker/deploy integration and remove unused
  DB/secrets in Cloudflare. Previously installed/cached pages may remain stale.
- UX lint, regenerated voice inventory check and all remaining scripts/test_*.js
  and scripts/test_*.mjs returned zero locally (browser-enabled where supported).
- Real device and screen-reader checks remain outstanding.

### Request optimization (2026-12-02)
- Public release-check coalescing (60s), stable ETag-friendly URL, cross-tab Web
  Locks, storage fallback, bounded failure backoff; safe-update guards retained.
- Lazy animation map, shared in-flight core retry, and pre-aborted AI POST guard.
- Deterministic lifecycle comparison: 100 -> 60 release GETs in explicit four-session
  scenario, not production telemetry. Browser slow-network fixture: plan browsing
  map 1 -> 0; ten animation consumers still share one load, offline reuse works.
- Full future-backend budget is hypothetical, not implemented API/sync/auth: see
  docs/reports/request-optimization.md. Worker/D1 account resources unchanged.
- Pending field work: production HAR/cache headers, real mobile weak network,
  assistive technology, API proxy/auth and credential migration for a future server.

### Persistent workout animation cache (2026-12-02)
- Public Lottie map persisted in path-scoped IndexedDB with content-hash version,
  bounded storage waits, commit-aware writes and graceful network fallback.
- Real Chromium + full bundled map with HTTP cache disabled: initial map GET 1,
  reload 0 additional, browser-process restart/same profile 0 additional; stale
  version fetches fresh data and denied storage retains playback fallback.
- Network-browser, core-request dedupe, lazy runtime and SVG/retry animation tests
  pass. Pending: mobile Chrome storage eviction/private-mode/device coverage.

### Two-column navigation tiles (2026-12-02)
- Scoped the hamburger dialog to two square columns at every viewport; SVG icons,
  centered Persian/Latin labels, current-page border and visible keyboard focus.
- Restored the existing workout destination to this menu (no duplicate entry);
  retained merged sections, voice controls, footer, close/focus trap and routes.
- RTL arrows now move by two cards vertically and one horizontally; Home/End work.
- Browser geometry before: 1 column at 320/390, 9 at 1280. After: 2 columns and
  10 cards at all three widths; card edges 128/162/251px respectively. No label
  clipping or horizontal document overflow. Last card scrolls fully into view.
- Browser route/close tests and all remaining JS/MJS test commands exit zero;
  existing jsdom-unavailable skips remain. UX and voice inventory checks pass.
- Before/after screenshots local in .tmp-shots/navigation. Real-device and screen
  reader evaluation remains outstanding; no request/storage/backend changes.

### Bodyweight section name (2026-12-02)
- Renamed the existing home-training section to «ورزش با وزن بدن» across navigation,
  health entry cards, workout title and tour. Route/workout behavior unchanged.
- New exact voice section alias added; old spoken label remains a compatible alias.
  Dependent module URLs bumped; inventory regenerated. Voice, navigation/tour and
  UX checks pass; physical-device checks remain outstanding.

### Pop-up / redirect hardening (2026-12-03)
- Added a meta Content-Security-Policy (hash-based inline scripts) and a first-party
  `assets/js/security-guard.js` on both pages; see `docs/reports/security-hardening.md`.
- Verified here: static audit (`scripts/audit_security.py`), 16 guard policy scenarios
  (`node scripts/test_security_guard.js`), `ux.py check`, full CJS/ESM suites, release
  stamping, and an independent Node-vs-Python match of all 9 CSP hashes.
- **Verified in CI (run 47172245103):** `Browser test — pop-ups, redirects, injection`
  passed with Chromium via Puppeteer, together with the five pre-existing browser tests
  under the new CSP; the Pages deploy succeeded. Locally it still skips (no Chromium:
  `libnss3.so` missing, no root to install it).
- During the first CI run the zero-delay meta-refresh probe navigated and destroyed the
  execution context; the probe now uses a 60 s delay and the race is documented as a
  browser-level limitation (see report §7.9).
- Still open for real devices: PWA install + standalone launch under the CSP, cloud-TTS
  fallback audio, onboarding video autoplay, and the “open in Chrome” intent on Android.
- Known limitation: GitHub Pages cannot send `frame-ancestors` / `X-Frame-Options`, so
  clickjacking protection is unavailable until the hosting changes.

### رگرسیون aop-main-fs-active و شکست‌های مرورگری CI (2026-12-05)
- **ریشهٔ شکست `test_magicbox_route` در CI:** PR #58 id داخلی `<main>` را به
  `aop-main-content` تغییر داد ولی `magicbox-view.js` همچنان
  `closest("main#aop-main")` می‌زد → کلاس `aop-main-fs-active` هیچ‌وقت اعمال
  نمی‌شد → قاعدهٔ clamp در `app.css` شل می‌شد → main به‌اندازهٔ کامل بالا می‌آمد
  و سرریز افقی 54px در 390×844 می‌داد. رفع شد (+ قواعد کیبورد-مد
  `responsive-ux.css` که با تفکیک id فقط wrapper را می‌گرفت، و skip-link که به
  div بیرونی می‌رسید نه main؛ bump `app.js?v=80` و `responsive-ux.css?v=22`).
- **دروازهٔ NO_KEY:** ارسال AI بدون کلید (`sessionStorage aop.coarena.key.v2`
  یا پروکسی لاگین‌شده) قبل از fetch پرتاب می‌شود — این قرارداد از ابتدا بوده و
  تست‌های foresight/chat باید هم آن را assert کنند (فاز دروازه با شمارشگر
  صفر) و هم برای جریان mock کلید تستی بدهند.
- **CSP و addScriptTag:** متا-CSP صفحه تزریق ابزار تست را بلاک می‌کرد
  (animation/network/workout) → `setBypassCSP(true)` فقط در تست‌ها؛ خودِ سیاست
  با `test_csp_hashes` و `audit_security.py` دست‌نخورده است.
- **تست‌های کهنه:** navigation_tiles برای Quick Access (PR #50) بازنویسی شد؛
  player_layout تب مهارت‌ها (PR #57) را فعال می‌کند؛ install_prompt loader
  پشتیبان درست داشت ولی فقط `/tmp` را می‌گرفت → در CI همیشه SKIP.
- **CI دروغ سبز:** در `deploy-pages.yml` شکستِ نصب puppeteer فقط `ready=0`
  می‌زد و۶ تست مرورگری SKIP می‌شدند بدون قرمز شدن (ران 47485187342 با ۱دقیقه
  و ۴۲ثانیه برای ۶ اجرای واقعی ناممکن بود). حالا نصب + chrome-headless-shell
  اجباری، خروجی SKIPPED = شکست، و ۱۴ تست مرورگری در CI اجرا می‌شوند.
- راستی‌آزمایی محلی (Chromium 158): ESM 49/49، backend 71، CJS 8/8،
  ux/audit/csp/a11y/css سبز. محدودیت: Chrome 131 خودِ runner گیت‌هاب اینجا
  در دسترس نیست؛ اولین اجرای CI پس از merge پاسخ نهایی است.
- **CI قرمز روی `main` (پیش از این PR):** بعد از merge شدن #231 (اعلان
  «نسخهٔ پیش‌انتشار») و #233، خودِ `main` هم قرمز است: قدم «Browser test —
  magicbox route» و «Skillbox contracts + anonymous-AI E2E» (که همان
  `test_voice_browser`/`site-e2e` را اجرا می‌کند) با puppeteer واقعی هم شکست
  می‌خورند. بازتولید شد: `test_magicbox_route` روی `6aaa780` هم همان‌جا
  تایم‌اوت می‌دهد، و `test_auth_ui` / `test_site_tour` / `test_compact_cards`
  روی `main` هم می‌شکنند (`auth_ui` با `dialog[open]` جدید، `compact_cards` با
  «320 home: empty quests too tall»). **کار باقی‌ماندهٔ جدا:** ترمیم آن سه تست
  و منطق `aop-kb` در PR مستقل — در این PR فقط اعلان طوری اصلاح شد که
  `?skip-entry` آن را کامل رد کند تا تست‌های مرورگری دیگر با مودال جدید
  قفل نشوند.

## ۲۰۲۶-۱۲-۰۹ — تم‌های سامورایی و نینجا (PR #235، merge `4df8501`)

- APPEARANCE از ۳ پریست به ۵ رسید: `samurai` («کاغذ و مهر»، روشن، `#F3EDE1` /
  مهر شنگرفی `#A3312A`) و `ninja` («شب زغالی»، تیره، `#0B0D10` / فولاد کاتانا
  `#9FC6D8`). هر دو روی همان قرارداد توکن، همان کارت انتخاب تم، همان کلید ذخیره‌سازی.
- کنتراست اندازه‌گیری‌شده با Chromium (۱۲۸۰×۹۰۰ روی توکن‌ها): samurai
  ink/mute/faint/accent/on-accent = ۱۶.۱۷ / ۷.۲۶ / ۵.۳۹ / ۶.۴۸ / ۶.۹۳ و ninja =
  ۱۴.۸۳ / ۹.۳۴ / ۶.۱۷ / ۹.۵۴ / ۱۰.۵۲ — همه ≥ ۴.۵:۱. `--danger` سامورایی به
  کریمسون تیره‌تر رفت تا از اکسنت قرمز جدا شود.
- سطح کارت‌ها هم متناسب شد: الیاف کاغذ + خط مهر (سامورایی)، لبهٔ تیغه + گوشهٔ
  ۶px + هالهٔ دکمهٔ اصلی (نینجا).
- **باگ واقعی که این PR لو داد:** هنگام cherry-pick، دو هانک `index.html` با
  نشانه‌های تعارض (`<<<<<<<` / `=======`) کامیت شده بود؛ «=======» به‌عنوان متن
  در فلو می‌نشست و صفحه را ۱۴۷px بلندتر می‌کرد، پس assert «بدون سرریز عمودی» در
  `test_magicbox_route` می‌افتاد. با diff ارتفاع صفحه بین `b7d54d2` (۲۳۱۰px) و
  شاخه (۲۴۵۷px) و سپس حذف هر فایل مشکوک، ریشه پیدا و رفع شد. گارد تازه:
  `scripts/test_no_conflict_markers.mjs` (در گلوپ CI خودکار اجرا می‌شود).
- وضعیت نهایی: Static checks ✅ (UI/UX ۲m۴۴s)، Backend CI ✅، Deploy to VPS ✅
  (`Ship release to VPS` روی `4df8501`).
- باقی‌مانده (از دور قبل): چهار قابلیت پیاده‌نشده (بازخورد تکمیل ماموریت، ویدیوی
  پاداش، اسپارک‌لاین، هیت‌مپ آمار) و شناسایی تنها هدف <۴۴px در `#/stats`.

## ۲۰۲۶-۱۲-۰۹ — تحلیل شخصی و مُهر تکمیل ماموریت (PR #239)

- **کارت «تحلیل شخصی»** (`stats-viz.js` + `stats-viz.css`): اسپارک‌لاین ۱۴ روزه و
  نقشهٔ ۱۲ هفته‌ای از دادهٔ واقعی `aop.state.v1`، فقط‌خواندنی. اگر داده نباشد
  «هنوز داده‌ای نیست»؛ هیچ عدد ساختگی. ۸۴ خانه هیت‌مپ، رنگ از توکن‌های APPEARANCE،
  بدون سرریز افقی در ۳۶۰/۳۹۰/۱۲۸۰.
- **بازخورد تکمیل ماموریت** (`quest-moment.js`): مُهر + عنوان + XP روی قلاب
  عمومی `AopQuestReward.update`؛ ویدیوهای پاداش موجود اولویت دارند؛ `aria-live`
  polite؛ بستن ۴۴px؛ در hydration ساکت تا رگبار پیام رخ ندهد.
- **رفع تنها هدف <۴۴px در `#/stats`**: چیپ بازهٔ «۷ روز» با عرض ۴۳px → ≥۴۴px
  (اسکوپ `#aop-main button.num`). بازبینی خودکار: تنها مورد باقی‌مانده skip-link
  نامرئی ۱×۱ است.
- دو تست قرارداد تازه (`test_stats_viz`, `test_quest_moment`) + بازتولید فهرست
  فرمان صوتی (قدم UX lint در CI به همین دلیل یک بار قرمز شد).
- وضعیت: Static checks ✅ (UI/UX ۲m۴۶s)، Backend CI ✅، Deploy to VPS ✅.
- نکتهٔ باز: کارت تحلیل زیر شبکهٔ KPI می‌نشیند؛ انتقال به بالای تب آمار در
  صورت درخواست، تغییر یک خطی است.

## ۲۰۲۶-۱۲-۰۹ — جای‌گذاری کارت تحلیل + اسکرین‌شات‌های تازه (PR #241)

- کارت «تحلیل شخصی» از پایین صفحهٔ آمار به **بالای تب** منتقل شد (بلافاصله زیر تب‌ها،
  `vizTop=155` در ۳۹۰ و ۱۲۸۰)؛ قبلاً زیر شبکهٔ KPI و کارت «نرخ تکمیل» می‌نشست.
- نقشهٔ ۱۲ هفته‌ای به‌جای ۱۱px ثابت، ستون‌های کشسان با سقف ۲۶۸px و خانه‌های مربعی
  راست‌چین شد (RTL: قدیمی‌تر راست، امروز چپ) و راهنمای متنی گویا گرفت.
- اسکرین‌شات‌های تازه در `docs/design/premium-pass/`: `390x844-stats-after`،
  `1280x800-stats-after` و چهار نمای تم (`home-samurai`, `home-ninja` در ۳۹۰ و ۱۲۸۰)
  — اسکرین‌شات `390x844-stats-after` قبلی کهنه بود و بازسازی شد.
- بازبینی: `overflowX=0` در هر دو اندازه، تنها هدف <۴۴px همان skip-link نامرئی،
  `test_stats_viz`/`test_quest_moment`/`ux.py`/`inventory --check` سبز.

## ۲۰۲۶-۱۲-۰۹ — ممیزی عمومی هندسه/دسترس‌پذیری (ادامهٔ کار نوار پایین)

پس از ادغام PR #247، همین روش اندازه‌گیری (Chromium واقعی) به همهٔ مسیرها تعمیم داده شد:
اسکریپت موقت `tmp/audit/scan.mjs` (۱۳ مسیر × ۵ ویوپورت ۳۲۰/۳۹۰/۸۴۴-افقی/۸۲۰/۱۲۸۰) با
قانون‌های «هدف لمس < ۴۴»، «متن < ۱۲px»، «برخورد لمس»، «گیرکردن زیر هدر چسبان»،
«بیرون‌زدگی از ویوپورت»، «اسکرول افقی» و «نام دسترس‌پذیری».

شمارشِ خط‌یاب درخت ادغام‌شده (قبل) → بعد از اصلاح: هدف‌لمس ۱۱۳ → ۱۶، متن‌ریز ۱۹۲ → ۰،
بی‌نام ۸۰ → ۰، بیرون‌زدگی ۰ → ۰، اسکرول‌افقی ۰ → ۰، برخوردلمس ۱۱۲ → ۴۵.

کاذب‌ها اول حذف شدند، نه اینکه «اصلاح» بشوند — و این مهم‌ترین بخش کار بود:
* محتوای `<details>` بسته در چیدمان می‌ماند و صفحه‌های `#/skills` و `#/quests` را پر از
  «تداخل لمس» جعلی می‌کرد (۱۸ + …). با `closest('details:not([open])')` از خط‌یاب بیرون رفت.
* `input`های ۲۴×۲۴ داخل `<label>`های ۴۴px (گزینشگر نمودار هفتگی، کلیدهای صدا) هدف کوچک
  نداشتند؛ هدفِ واقعی همان برچسب است. خط‌یاب حالا کادر `label` را می‌خواند.
* فرزندان خودِ `header.sticky` / `.aop-topbar` به‌عنوان «زیر هدر گیر کرده» شمرده می‌شدند
  (۱۱۶۲ مورد!). با حذف آن‌ها عدد به ۹۰۳ رسید؛ آن ۹۰۳ هم حالت میانیِ اسکرول است، نه گیرکردن.
* متن ۱۰–۱۱px در ماکت کوچکِ تم (`span.acv-*`) تزئینی است؛ خط‌یاب آن را از «متن‌ریز» جدا کرد.

اصلاح‌های واقعی و اندازه‌گیری‌شده:
* `appearance.css`: ۱۱٫۵px و ۱۰٫۵px در جدول کنتراست/برچسب‌ها/یادداشت‌ها (`th`, `td.aop-custom-td-hex`,
  `span.aop-custom-ratio`, `.aop-custom-label`, `.aop-custom-note`, `.aop-custom-live`,
  `.aop-custom-start`, `.aop-custom-starts-label`, `.aop-appearance-card-desc`) به ۱۲px؛ ستونِ
  گردیِ رنگ در موبایل ۳۲px→۴۰px و طول فیلد hex ۹۲/۸۴px حفظ شد (بدون سرریز در ۳۲۰px).
* `stats-viz.css`: `.aop-viz-head .tech` و `.aop-viz-legend` از ۱۱px به ۱۲px.
* هدف لمس: ارتفاع `input.aop-custom-hex` ۳۰→۳۸ (و `min-height:44px` روی صفحهٔ لمسی)،
  `input.aop-custom-chip` ۳۴×۲۸→`width:100%`×۳۸ (`min-height:44px` روی لمسی)،
  `.aop-custom-start` `min-height:36px`/۴۴ روی لمسی، و چیپ‌های فیلتر مأموریت که در
  تبلت ۸۴۴/۸۲۰ ۴۰px بودند به ۴۴px (قاعده در `premium.css` گذاشته شد چون آخرین شیتِ
  cascade وگرنه چیپ را به ۴۰px برمی‌گرداند).
* `app.css`: `html { scroll-padding-block-start: calc(var(--aop-header-h,64px) + 10px);
  scroll-padding-block-end: calc(var(--aop-nav-h,0px) + env(safe-area-inset-bottom,0px) + 12px) }`.
  این برادرِ پایینِ همان باگ PR #247 است: تمرکز/لنگر، کنترل را زیر نوارِ چسبان پارک می‌کرد.
  در Chromium مقدار محاسبه‌شده `scroll-padding-top: 74px` دیده شد (هدر ۶۵px).

چه چیزی تأیید شد: `python3 scripts/ux.py check` → «CHECK: no failures» (یک WARN از
`workout.css` که از قبل بود)؛ `scripts/test_bottom_nav_overlap.mjs` → PASS (۶ ویوپورت)؛
بumpها: `app.css?v=101`, `appearance.css?v=9`, `stats-viz.css?v=4`, `premium.css?v=4`.

چه چیزی تأیید **نشد** (صریح):
* ۴۵ «برخورد لمس» باقی‌مانده همگی حالتِ میانیِ اسکرول‌اند: عنصرِ رویی دیده می‌شود و لمس
  را هم می‌گیرد؛ یعنی کاربر چیزی را که نمی‌بیند لمس نمی‌کند. هیچ‌کدام بازتولیدِ باگ
  آهنگرِ PR #247 نیست و اصلاح نشد.
* رفتار واقعی `env(safe-area-inset-bottom)` و Safari در دستگاه بریده‌دار/ناچ این جا
  قابل اندازه‌گیری نیست.
* `test_compact_cards`, `test_site_tour`, `test_appearance_themes_browser` روی درخت
  دست‌نخوردهٔ `main` هم دقیقاً همین‌طور شکست می‌خورند (از قبل خراب).
* `input.aop-custom-chip` حالا در Chromium **۴۰×۴۴** اندازه‌گیری می‌شود (قاعدهٔ
  `min-height:44px` اعمال شد؛ ارتفاع قبلی ۲۸px بود). عرض ۴۰px هنوز یک واحد با آستانهٔ
  ۴۴ فاصله دارد و خط‌یاب سخت‌گیر آن را گزارش می‌کند؛ ستونِ grid را بیشتر از این باز
  نمی‌کنم چون در ۳۲۰px، فیلد hex (۷۸px) می‌شکند. باقی‌ماندهٔ شمارشِ ۲ ویوپورت: ۸ مورد
  از همین نوع، هیچ‌کدام متن‌ریز یا بی‌نام نیست.

## ۲۰۲۶-۱۲-۰۹ — پیمانه‌های رابط به CI وصل شد (این PR)

پس از #248، ممیزی را به یک تستِ ماندگار تبدیل کردم: `scripts/test_ui_metrics.mjs`
(۱۳ مسیر × ۴ ویوپورت = 52 حالت) با پنج قاعدهٔ هدفِ لمس، متن ≥۱۲px، نامِ دسترس‌پذیری،
متنِ بریده، و «رسیدنِ کنترل از زیر نوارها» + بیرون‌زدگی افقی. در `deploy-pages.yml`
به‌عنوان گامِ مرورگری جدید (با الگوی `tee` + annotation + شکستِ SKIP) اجرا می‌شود.

**نتیجهٔ نهایی روی درخت: هر شش شمارش صفر** (touch/tiny/name/clipped/unreachable/offRight)،
پیش‌تر در #248: 113/192/80/—/—/0.

سه باگِ جدی در *خودِ پروب‌ها* پیدا و اصلاح شد — بدون این‌ها عددِ «صفر» بی‌معنی بود:
1. فرمول blending معکوس (`f + (b-f)·α` به‌جای `b + (f-b)·α`) → هر متنِ بی‌alpha روی
   رنگِ پس‌زمینه‌اش می‌نشست و ۵۲ «کنتراست پایین» جعلی می‌ساخت (ratio ۱٫۸ برای متن
   #08110F روی #9FC6D8 که واقعاً ≈۱۰٫۷ است).
2. پارس‌نکردنِ `color(srgb .63 .78 .85 / .8)` (خروجی Tailwind v4) → سیاه تلقیه شدن
   و کنتراست ۱٫۰۸ برای `span.tech`ها.
3. نادیده‌گرفتنِ `background-image` و `opacity` اجداد → ۸۸۲ مورد باید از شمارش
   عددی خارج شوند («با چشم سنجیده می‌شود»)، نه اینکه ایراد گزارش شوند.

بعد از اصلاح: **کنتراست زیر WCAG = ۰** در تم تیرهٔ پیش‌فرض (۵۲ حالت، تنها استثنای
عددی `span.aop-brand-name` با `background-clip:text` است که چشمی در اسکرین‌شات‌ها
دیده می‌شود). متن بریده‌شدهٔ افقی/عمودی هم صفر شد؛ یعنی هیچ `ellipsis`ی بخشی از
پیام کاربر را پنهان نمی‌کند.

**قاعدهٔ reachable که اول بی‌ارزش بود:** نسخهٔ مبتنی بر `elementFromPoint` بعد از
`scrollIntoView({block:'center'})` روی درخت سالم صفر می‌داد و منفی‌آزمونِ من
(`header.sticky{height:520px}`) هم صفر داد — چون هدر نیمه‌شفاف است و عنصرِ زیرش
در `elementsFromPoint` باقی می‌ماند. با بازنویسی به **هندسهٔ اسکرول** (بازهٔ
`bottom-navTop … top-headerBottom` در برابر مجموعِ فضای اسکرولِ ریشه + لایه‌های
اسکرول‌شدنی اجداد) همان منفی‌آزمونِ بازسازی‌شدهٔ باگِ PR #247 → `unreachable: 44`
و `rc=1`، و درخت سالم → صفر. این قاعده حالا واقعاً چیزی را قفل می‌کند.

اصلاحِ باقی‌ماندهٔ #248: ستونِ قلمِ رنگ در ویرایشگرِ تمِ سفارشی `40px → 44px`
(و hex `92px → 88px` / در موبایل `78px → 74px` تا ۳۲۰px نشکند)؛ اندازهٔ اندازه‌گیری‌شده
حالا **۴۴×۴۴**. `appearance.css?v=10`.

تأییدشده: `ux.py check` بدون خطا؛ `test_bottom_nav_overlap.mjs` PASS؛
`test_ui_metrics.mjs` PASS ×۲ (پایداری) و FAIL در دو منفی‌آزمون (متن ۱۱٫۵px،
nav 560px) — یعنی هم حساس است هم بی‌سر‌وصدا.


**یک «ایراد» که باگ نبود (تا کسی بعداً سراغش نرود):** در اسکرین‌شات `#/settings` یک
نوار روشن کل باندِ هدر را پوشانده بود و `elementFromPoint` روی دکمهٔ منو/Chat/فرمان
صوتی همان را برمی‌گرداند. اندازه‌گیری مستقیم نشان داد دو لایهٔ مودالِ مشروع‌اند:
`div.aop-fs-gate.is-open` = `position:fixed; inset:0; 390×844; background
rgba(11,13,16,.94); z-index:80` با دو دکمهٔ خودش، و یک شیت `fixed inset-0 z-[80]
flex items-end` بعد از بستنِ آن. پوشاندنِ هدر در حالت مودال، طراحی است نه ایراد؛
به همین دلیل `test_ui_metrics.mjs` فرزندان `header`/`nav` را از قاعدهٔ reachable
خارج می‌کند (و پروب `chrome-band.mjs` با همان خروجی: صفر کنترلِ هدر/نوارِ پوشیده
توسط لایهٔ بیرونی، در ۶۵ حالت).

تأیید**نشده** (صریح): کنتراستِ لایه‌های گرادیانی/نیمه‌شفاف عددی سنجیده نشد (۸۸۲ گروه؛
با چشم/اسکرین‌شات)؛ `env(safe-area-inset-bottom)` و Safari؛ گام‌های نیازمند Django در
این سندباکس SKIP می‌شوند؛ آستانهٔ ۴۴ برای `input[type=color]` با بزرگ‌کردنِ ستون حل شد
نه با `min-height` (که روی آن اعمال نمی‌شود).

## ۲۰۲۶-۱۲-۰۹ — ممیزی boot-performance (ادامهٔ همان زنجیره، این PR)

### اول: اصلاحِ خودِ ابزار، بعد عدد
`scripts/perf_boot_probe.mjs` (که در این PR به ریپو اضافه شد) **در نسخهٔ اول هیچ‌وقت `setViewport` صدا نمی‌زد**. یعنی تمام اعدادِ «موبایل
۳۹۰×۸۴۴» که در راندِ قبل از آن گرفتم در واقع در **۸۰۰×۶۰۰ دسکتاپ** گرفته شده بودند
(درست‌شدنِ این باگ، CLS را از ۰٫۳۷۳ به **۰** در موبایل برد — یعنی آن عدد اصلاً مالِ
موبایل نبود). دو باگِ دیگرِ همان harness هم قبلاً سه عددِ جعلی ساخته بود: `sleep`
اختیاری ۴۵۰ms در حلقهٔ مسیر (که «۴۶۴ms» برای هر مسیر می‌داد؛ واقعی ۱–۲۷ms) و
جمع‌زدنِ `selfTime` به‌جای `hitCount × interval` در پروفایلر (که «۰ms» می‌داد).

### چه چیزی واقعاً عوض شد (دروازهٔ warm-up مدیا)
`assets/js/media-preload.js?v=3` دو شرط تازه گرفت، و هر دو با **شمارِ درخواست‌های
واقعیِ Chromium** در همان harness سنجیده شدند (شبکه با `Network.emulateNetworkConditions`):

| حالت | قِبل | الآن |
|---|---|---|
| 4G، تب دیده‌شده | ۴ فایل (۳ ویدئو + موسیقی) | ۴ فایل (بدون تغییر) |
| تب **پنهان** در boot | ۴ فایل ≈ ۸٫۶MB بی‌مصرف | **۰ فایل**؛ بعد از visible شدن، همان لیست کامل |
| 3G (rtt 400ms / 1.6Mbps) | ۴ فایل | **۱ فایل** (فقط `S.opus`؛ ۵٫۳MB ویدئو رد) |
| 4G ولی `downlink < 2` | ۴ فایل | **۱ فایل** |
| 2G | فقط عکس‌ها | فقط عکس‌ها (قاعدهٔ قبلی، دست‌نخورده) |

منطقِ «downlink»: ویدئو گران‌ترین آیتم لیست است (`WATER.mp4` ≈ 2.0MB،
`VID_20261202_192047_882.mp4` ≈ 2.9MB، `VID_20261201_113305_613.mp4` ≈ 0.4MB) در برابر
۸۸KB عکس؛ پس روی لینکِ تنگ، کل ویدئو رد و بقیه نگه داشته می‌شود. `AopMediaPreload`
(API، ترتیب، `force-cache`، `priority:'low'`، فلگ‌های `localStorage` و قفلِ «فقط یک
آیتم هم‌زمان») دست‌نخورده است. `scripts/test_media_preload.mjs` با ۳ حالتِ تازه گسترش
یافت و **منفی‌آزمون** شد: با کدِ قِبل روی `hidden tab must not download any media`
می‌شکند (rc≠0)، با کد جدید PASS.

### دو بهینه‌سازی که اندازه‌گیری **ردشان کرد** (ثبت می‌شود تا دوباره انجام نشوند)
۱. **`<link rel=preload>` برای سه وجهِ فونت** (`vazirmatn-arabic-700`,
`vazirmatn-latin-400`, `chakra-petch-latin-700`): در مقایسهٔ A/B روی همان صفحه،
FCP **۲۴۳۶ms با preload در برابر ۲۳۰۴ms بدون آن**، پایانِ آخرین فونت ۲۷۳۴ms در برابر
۲۱۰۱ms، و یک `layout-shift` ۰٫۰۰۳ که فقط در حالت preload دیده می‌شد. سودی نداشت، پس
پس گرفته شد.
۲. **تبدیل `display:none` به `visibility:hidden` برای فوتر در حالت‌های تمام‌صفحه**
(`enamad.css`): صبرِ بازگشتِ فوتر بعد از بستن چت با toggle مستقیمِ کلاس
`aop-chat-open` سنجیده شد → **CLS = ۰ در هر دو حالت**. یعنی آن شش قاعده در مسیرِ
bootِ واقعی هیچ جابه‌جایی‌ای نمی‌سازند؛ پس تغییر هم لازم نبود و برگشت.

### باز مانده (صریح: علتش را پیدا نکردم، پس چیزی را «درست» نکردم)
در **۸۰۰×۶۰۰ غیرلمسی**، دقیقاً یک shift بزرگ هست:
`0.372 @ 3.4–4.8s — FOOTER.aop-trust-footer → rect از [0,0,800,223] به [0,0,0,0]`
(`docH` ثابت ۲۲۰۰، `y=0`، `n=1`). در ۳۹۰×۸۴۴ موبایل همین سناریو **CLS صفر** است.
کدِ مخفی‌سازی‌کننده پیدا نشد: تنها قواعد `display:none` روی `footer` داخل
`@media print` هستند (`app.css:1087`) و قواعدِ immersive خودِ `enamad.css` (که با
toggle مستقیم، صفر داد)؛ هیچ JS ای هم `aop-trust-footer` را انتخاب یا حذف نمی‌کند
(`grep` روی همهٔ `assets/js/*.js` + اینلاین‌های `index.html` = صفر). instrumentِ
رویدادِ harness (`ev=0`) بالا نیامد، پس «حذف از DOM» در برابر «rect تهی در
headless-shell» هنوز متمایز نشده. برای ریشه‌یابی به trace واقعی DevTools روی مرورگر
دسکتاپ نیاز است — نه یک حدسِ CSS.

### اندازه‌های دیگر که در این راند گرفته شد (برای تصمیم‌های بعدی)
- boot در ۳۹۰×۸۴۴: **۹۱ درخواست / ۹٫۸MB** که ۸٫۶MB آن warm-up مدیا است؛ FCP بین
  ۲٫۴ تا ۵٫۰s و LCP بین ۵٫۹ تا ۹٫۸s در همهٔ اجرا **ناپایدار** است (سرور تک‌رشته‌ایِ
  خود harness با ۹٫۸MB) — به همین دلیل **هیچ تغییری بر پایهٔ «زمان» در این PR نکردم**؛
  فقط تغییراتی که با *شمارِ درخواست* قابل‌تکرار بودند.
- **بدون استفاده در boot:** CSS ۳۵۱KB (`app.css` ۱۶۳KB/۶۴٪، `workout.css` ۵۱KB/۹۵٪)،
  JS ۷۶۱KB (`app.js` ۲۸۰KB/۵۰٪، `aop-workout.js` ۱۲۶KB/۹۴٪). عمداً دست نزدم:
  قراردادِ ریپو «بدون build» است و شکستنِ CSS/JS به تکه‌ها بدون یک عددِ زمانِ قابل‌اتکا،
  ریسکِ صحتِ نمایشی دارد نه سودِ اثبات‌شده.
- CPU self-time در boot فقط ≈۶۰ms کل (`app.js` ۳۵ms، `visual-viewport.js` ۱۵ms،
  `appearance.js` ۱۰ms) → پس TBT بالا **ساختهٔ اسکریپت نیست**؛ با شبکه هم‌بسته است.
- تعویض مسیر SPA: `quests=2ms workout=27ms health=1ms stats=18ms settings=7ms ai=3ms` →
  سالم، نیازمند بهینه‌سازی نیست.

### ابزارِ اندازه‌گیری هم commit شد
`scripts/perf_boot_probe.mjs` (۲۶۹ خط، بدون وابستگیِ جدید: `CHROME_PATH` →
`@sparticuz/chromium` → `puppeteer` و اگر هیچ‌کدام نبود `SKIPPED` با rc=0) پنج تلهٔ
اندازه‌گیری را در سرِ خودش مستند می‌کند: viewport، `hitCount × interval` به‌جای
`selfTime`، `stopCSSCoverage`/`stopJSCoverage`، `Performance.enable`، و ممنوعیت
`sleep` داخل حلقهٔ سنجش. اجرای راستی‌آزمایی: `ONLY_APP=1 node scripts/perf_boot_probe.mjs`
→ `### app: 91 درخواست / 9790KB · TTFB 8ms · FCP 600ms · DCL 1553ms · load 1585ms · CLS 0`
در ۳۹۰×۸۴۴. خروجی JSON به `tmp/perf/` (مسیرِ ignore شده) نوشته می‌شود.

### تأییدشده در این PR
`python3 scripts/ux.py check` بدون خطا؛ `test_media_preload.mjs` PASS + منفی‌آزمون؛
`test_ui_metrics.mjs` PASS (۵۲ حالت، همهٔ شمارنده‌ها صفر)؛ `test_bottom_nav_overlap.mjs`
PASS؛ `test_request_budget.mjs` / `test_entry_fixes.mjs` / `test_entry_layers.mjs` /
`test_a11y_structure.mjs` PASS؛ `node --check assets/js/media-preload.js`؛
اسکرین‌شات **قبل/بعد در ۳۹۰×۸۴۴ و ۱۲۸۰×۸۰۰ بایت‌به‌بایت یکسان** (sha256 یکی) →
این تغییر هیچ سطحِ بصری ندارد.

**تأیید نشد** (صریح): `Save-Data` را CDP نمی‌تواند روی `navigator.connection.saveData`
بگذارد، پس شاخهٔ Save-Data با همان کد قبلی فقط بازبینی شد، اندازه‌گیری نشد؛ تست‌های
نیازمند Django (`test_network_browser`, `test_updates_browser`, `test_commitment_ui`)
SKIP؛ Safari/iOS و `env(safe-area-inset-bottom)`؛ `test_boot_mount.js` و
`test_boot_placeholder.js` به دلیل نبودن jsdom/react SKIP شدند.

## ۲۰۲۶-۱۲-۰۹ — سه باگِ اندازه‌گیری‌شده: CLSِ بوت، ریسِ «تب مخفی»، تست‌های کرکرده‌ای که هیچ‌وقت اجرا نمی‌شدند (این PR)

پس از #250 چهار تست مرورگری به درایورِ واقعی وصل شدند (puppeteer + Chromium). سه‌تایشان
یا هیچ‌وقت اجرا نشده بودند یا روی چیزی قرمز بودند که معلوم نشد باگِ اپ است یا باگِ تست.
اول اجرا، بعد تشخیص، بعدfix — به‌همراه منفی‌آزمون برای هر دوی باگ‌های واقعی.

### ۱) تست‌هایی که «قرمز» بودند ولی اجرا نمی‌شدند
- `scripts/test_appearance_themes_browser.mjs`: پیمانهٔ پنج پرینتِ تم (`ninja/sage/navy/
  dawn/samurai`). دو مشکلِ جدا داشت:
  ۱. **هرگز اجرا نمی‌شد** — شرطِ «puppeteer نصب است؟» را می‌پرسید و در نبودش *crash*
      می‌کرد نه SKIP؛ راه‌اندازی حالا `CHROME_PATH → @sparticuz → puppeteer → SKIPPED rc=0`
      است و در CI هم قدمِ نام‌دار خودش را دارد.
  ۲. قرمزیِ باقی‌مانده **تست‌طرف** بود: یک `getComputedStyle` تنها، ۳۵۰ms بعد از
      `AopAppearance.apply()`. `.btn-primary` روی `background-color` ترنزیشن `.18s` دارد
      و رندرِ دوبارهٔ React آن را عقب می‌اندازد. سنجشِ زمان‌بندی (`tmp/audit/btntime.mjs`):
      `+0ms = rgb(119,150,165)` (میان‌قدار) → `+100ms…2000ms = rgb(159,198,216)` (درست).
      سنجشِ CDP (`tmp/audit/btn.mjs`) هم قاعدهٔ برنده را نشان داد:
      `appearance.css:684 html[data-theme]:not([data-theme="system"]):not(#\#) .btn-primary
      { background: var(--primary-fill) !important }` بر `system-shadow.css:39`؛ و برای
      `system` همان `--shell-btn-primary:#22303a`. جمعاً: تم‌ها سالم‌اند، تست باید «صبر کند
      تا رنگ بایستد» (سه نمونهٔ پیاپیِ یکسان، سقف ۳ ثانیه) — حالا می‌کند. **سه ران PASS.**
- `scripts/test_onboarding_flow.mjs`: فقط `index.html` را بعد از ویدئو می‌پذیرفت؛ از PR #235
  یک بین‌وجه (`aop-appearance.html`) وسط است. حالا `#apgGo` را کلیک می‌کند و
  `aop.appearance.onboarded.v1 === '1'` را می‌سنجد. **PASS** — بدون هیچ تغییری در
  `aop-entry.html` (مسیردهی درست بود؛ کورکورانیِ تست بود).

### ۲) CLSِ واقعیِ بوت: فوترِ اعتماد داخل ویوپورت نقاشی می‌شد (باگِ اپ)
`index.html` فوترِ اعتماد را *بعد از* `#root` در markupِ استاتیک دارد. تا لحظهٔ mount
قدِ `#root` صفر است، پس فوتر در `top:0` یعنی داخل صفحهٔ دید می‌نشیند و بعد به ۲۰۰۸px
پرتاب می‌شود. `scripts/perf_boot_probe.mjs` (۳۹۰×۸۴۴، شبکهٔ تراتل‌شده) همین یک حرکت را
`0.307` می‌داد = **۹۷٪ِ CLSِ بوت**، و فقط وقتی «پارسِ بدنه» از «exec شدن app.js» جلو می‌زد
(پس ناپایدار). نمونه‌برِ `tmp/audit/bootgeom.mjs` علت را مستقیم نشان داد: در t=198ms
`rootH=0` ولی `footTop=0`.

**اصلاح:** `assets/css/skeleton-loading.css` → `#root:has(#aop-boot) { min-height:100vh;
min-height:100dvh; }` و `skeleton-loading.css?v=1→2`. انتخابِ `:has()` تصادفی نیست: همان
شرطی است که خودِ `skeleton-loading.js:appMounted()` چک می‌کند (نبودِ `.aop-boot` داخل
`#root`)، پس به‌محضِ mount قاعده می‌میرد و فاز `aop-skel-cards` (که بعد از mount روشن
می‌شود) را لمس نمی‌کند. مقایسهٔ عملیِ چهار فرمول‌بندی (`tmp/audit/hasrule.mjs`: none /
class / class+:has / :has) هندسهٔ پس از mount را در ۳۹۰ و ۱۲۸۰ **یکی** داد (`rootH 2050/1153`,
`footerTop 2050/1153`, `docH 2310/1316`) — یعنی این انتخاب احتیاطی است، نه یک تفاوتِ
اندازه‌گیری‌شده؛ `:has()` در همین پروژه مجاز است (`app.css:78/788/1086`).

**گارد:** `scripts/test_boot_footer_shift.mjs` — ریس را با تأخیرِ عمدی ۱٫۲s روی `app.js`
مجبُری می‌کند و قاب‌ها را نمونه‌برداری می‌کند. قفل‌ها بر «منبع»ند نه بر عددِ کل، چون عددِ کل
به فونت/سرعتِ ماشین حساس است (دیالوگِ تمام‌صفحه خودش ~۰٫۰۱۹ جابه‌جایی مشروع می‌سازد):

| | حداقل topِ فوتر در فاز اسکلتن | قاب‌های داخل ویوپورت | CLS | shiftِ تکی با منبع FOOTER |
|---|---|---|---|---|
| با اصلاح (۳ ران) | ۸۴۴ | **۰/۱۴–۱۵** | ۰٫۰۱۹ | ندارد |
| بدون قاعده (۲ ران) | ۰ | **۱۴/۱۵** | ۰٫۳۲۶ | `0.3069@1465ms` |

قدمِ CI: هر دو گارد **بعد از** «Install Puppeteer + chrome-headless-shell (mandatory)»
نهاد شده‌اند (نه قبل از آن) تا اگر مرورگر نبود، SKIPPED = قرمز، همان قراردادِ
`test_updates_browser`؛ قبلاً این تست‌ها فقط در حلقهٔ «Node tests — ESM» بودند و بی‌صدا
no-op می‌شدند. در این ران با `CHROME_PATH=/tmp/chromium` (نصبِ خودم در سندباکس) اجرا شده‌اند.

### ۳) ریسِ «تب مخفی» در `platform-updates.js`: تازه‌سازیِ بی‌صدا گم می‌شد (باگِ اپ)
`test_updates_browser.mjs` روی HEAD در ۱ از ۴ ران و روی این درخت در ۳ از ۴ ران می‌سوخت
(همان سطر، همان پیام) — پس ناپایداری مالِ خودِ اپ بود، نه این تغییرات. bisectِ فایل‌ها اول
«`aop-appearance.html` مقصر است» را نشان داد که با تکرارِ ران‌ها باطل شد (فقط bumpِ `?v=` است)
— درس: bisectِ تک‌ران روی تستِ ناپایدار جعلی است.

علتِ واقعی، بازتولیدِ قطعیِ `scripts/test_hidden_update_race.mjs`:
اگر تب **همین حالا که یک `check()` در حال fetch است** مخفی شود، هر دو مسیر بی‌اثرند —
`backgroundCheck()` با `if(checking…) return` زودتر برمی‌گردد، و انتهای همان `check()`
`apply()` را **بدون force** صدا می‌زند که خطِ اولش `if(!force && document.hidden) return`
است. `pending` ثبت می‌شود ولی هیچ‌کس apply نمی‌کند (`setInterval(apply,4000)` هم force ندارد)
→ تا دیدِ دوبارهٔ کاربر با همان بیلدِ کهنه می‌مانیم و تازه‌سازی با **پرشِ قابل‌مشاهده**
می‌آید؛ دقیقاً همان چیزی که طراحیِ «تازه‌سازی آفلاینِ بی‌صدا» قول نمی‌داد.

**اصلاح:** دو انتها به `apply(document.hidden)` تبدیل شد — انتهای `check()` و انتهای
`backgroundCheck()`؛ یعنی «اگر در میانهٔ این بررسی مخفی بودیم، همان پاسخ را آفلاین اعمال
کن». چیزی که `apply()` را نگه می‌دارد دست‌نخورده ماند: هنوز `idle()`/`safe()` (پیش‌نویس
نجوشیده، چتِ در-flight، دیالوگ باز، گفتارِ فعال) و هنوز سدِ چرخهٔ reload.
`platform-updates.js?v=10→11` در `index.html` و `aop-entry.html`.

| | ناوبری با `?_aop_release=` در ۸ ثانیه | نتیجه |
|---|---|---|
| با اصلاح (۴ ران) | می‌آید | ۴/۴ PASS |
| بدون اصلاح (۳ ران) | نمی‌آید (`pending` پر، URL بی‌پارامتر) | ۳/۳ FAIL |

`test_platform_updates.mjs` هم PASS است (همهٔ قفل‌های بی‌خطر‌بودنِ refresh سرِ جایشان).
**باقی‌ماندۀ `test_updates_browser.mjs` (P2، حل‌نشده در این PR):** نرخ‌های اندازه‌گیری‌شده در
همین سندباکس، روی همان سطرِ آخرِ بلوکِ تبِ مخفی («سندِ تازه نسخهٔ ۲ را ندارد»): HEADِ
دست‌نخورده ۱ FAIL/۴ ران · این درخت پس از دو اصلاح ۳ FAIL/۱۰ ران. تفاوتِ آماری معنادار
نیست، پس عدد را «بهتر شد» جا نمی‌زنیم. دو چیزِ *قطعی* درست شد: (۱) ریسِ
`apply(document.hidden)` که با تستِ قطعی بسته شد، (۲) خودِ نحوۀ انتظار در تست —
`page.waitForFunction` اگر وسطِ poll ناوبری بیاید context را از دست می‌دهد و شرط در سندِ
تازه سنجیده نمی‌شود (اثبات با `tmp/audit/ubprobe.mjs`: بعد از timeout، `window.AOPRelease`
مالِ سندِ در حالِ پارس بود، یعنی صفحه جابه‌جا شده بود؛ با هلپرِ چرخشی همان شرط از
۳ FAIL/۴ ران به ۳ FAIL/۱۰ رسید). سطرِ باقی‌مانده این است: «ناوبری با پارامتر انجام شد،
ولی سندِ تازه متای درست را ندارد» و علتش مشخص نشده — برای «باگِ اپ» جا زدنش به سنجشِ
دیگری نیاز است (نامزد‌ها: کشِ سند توسط Chromium روی همان URLِ پارامتردار، یا `r=` در
fixture که با هر `boot()` عوض می‌شود). تا آن سنجش، دست نمی‌خوریم و همین‌جا ثبت است.

### ۴) شکستِ CI در #252 و علتِ واقعی‌اش: تستِ *تک‌شاخه* بودن، نه کدِ اپ

`test_onboarding_flow.mjs` در CI قرمز شد (`page.waitForFunction: Timeout …` در
`finishVideo`). اول سقف را ۱۵s→۴۵s بردم و diagnostic اضافه کردم؛ diagnostic در
annotationِ CI گفت `hasVideo:false, activeScreen:null, visibility:visible` — یعنی
سندِ entry دیگر جایش نبود. علتِ کامل: در Chromiumِ CI فایل
`VID_20261201_113305_613.mp4` decode نمی‌شود، و `aop-entry.html` برای همین حالت
**قانونِ مستند** دارد: «خطا یا نشروعِ پخش → حداکثر ۵ ثانیه بعد ورود خودکار»
(`armDoneAutoEnter`). پس اپ درست کار می‌کرد و تست منتظر پخشِ ویدئویی بود که
هرگز نمی‌چرخد. درمان، «بزرگ‌تر کردنِ سقف» نبود (۴۵ ثانیه هم همان‌جا می‌سوخت):

* `finishVideo` دو شاخه شد: **(A) playing** — همان assertهای قبلیِ کامل
  (1024×576، duration>8، advance، قفلِ دکمهٔ ورود تا پایان)، و **(B) non-playing** —
  که قراردادِ مستند را *اثبات* می‌کند: ردپای `doneAt → leftAt` در sessionStorage
  (چون سند عوض می‌شود، هر پرس‌وجویِ زنده‌ای دیر است) باید ~۵ ثانیه باشد،
  نه بیشتر و نه آن‌قدر زود که کاربر پیام را نبیند.
* اندازه‌گیری‌شده با `BREAK_VIDEO=1` (بدنهٔ عمداًخراب به‌جای mp4): `leftAt-doneAt =
  4990ms` و `4999ms` در دو ران → قانونِ ۵ ثانیه حالا گارد دارد، نه ادعا.
* `BREAK_VIDEO=1` همان چیزی است که CI را *قابل‌تقلید* می‌کند: در سندباکس من هم
  شاخهٔ B اجرا و سنجیده می‌شود (قبلاً هیچ‌جا سنجیده نمی‌شد).
* شاخهٔ B بی‌صدا از A رد نمی‌شود: نامِ شاخه و ردپا در لاگ چاپ می‌شود
  (`onboarding video branch = …`)، و اگر مرورگر MediaError داد ولی پیامِ
  دسترس‌پذیری نیامده بود، تست قرمز است.

### ۵) تله‌های اندازه‌گیریِ این راند (که یک‌بار نزدیکِ کارِ الکی ماندم)
- **۲۱٫۸٪ اختلافِ پیکسل در ۱۲۸۰ که وجود نداشت.** مقایسهٔ «اسکرین‌شاتِ رانِ A با رانِ B» در
  این ماشین ناپایدار است (اسکرول/انیمیشنِ حالت‌دار). A/Bِ *هم‌زمان* در یک پروسه
  (`tmp/audit/pixwhy.mjs`: دو سرور، یکی فایل‌های HEAD از حافظه، یکی درختِ فعلی) →
  **۳۹۰: ۰٫۰۰۰٪ و ۱۲۸۰: ۰٫۰۰۳٪ (۱۴۲ پیکسل آنتی‌الیسینگ)**. اسکرین‌شات‌ها در
  `qa-shots/2026-12-09-boot/{before,after}-{390,1280}.png`.
- **«فونتِ سندباکس» را باطل کردم.** این ادعا در همین فایل نوشته شده بود (به‌استدلالِ
  `fc-list` → ۰ قلم). در سندباکسِ تازه، با همان فایل‌ها و `puppeteer@23`، دو قرمز
  *برگشتند*: `test_compact_cards.mjs` → `320 home: empty quests too tall` و
  `test_site_tour.mjs` → `Waiting for selector '.aop-site-tour-tip' failed: 2000ms`؛
  و `test_appearance_themes_browser.mjs` که با همین استدلال قرمز دانسته شده بود،
  آنجا **PASS** شد. پس علتِ محلی بودنِ آن دو، فونت نبود؛ *نوعِ درایور و حالتِ
  نصبِ آن* بود (این سه تست `require('puppeteer')` کامل را می‌خواهند؛ با
  `puppeteer-core`+`@sparticuz` پیامِ «puppeteer not installed» می‌دهند و rc=0
  برمی‌گردانند، یعنی بی‌صدا SKIP). این سه‌نکته را با هم ثبت می‌کنم:
  ۱) قرمز‌های *بازتولیدشدنیِ از-قبل-موجود* که هنوز حل نشده‌اند: `compact_cards`
  (ارتفاعِ حالتِ خالیِ مأموریت‌ها در ۳۲۰px) و `site_tour` (نوکِ راهنما ظاهر نمی‌شود)
  — این‌ها دو یافتگیِ واقعی‌اند و PR بعدیِ همین زنجیره‌اند؛
  ۲) «SKIP با rc=0» در حلقهٔ ESMِ CI یعنی این تست‌ها آنجا هم ممکن است بی‌صدا
  اجرا نشوند — همان بیماریِ #249 که فقط برای چهار تستِ نام‌دار درست شد؛
  ۳) هیچ ادعای تایپوگرافیک/ارتفاعی از این سندباکس در این PR استفاده نشد.- تستِ `while (firstChecks < 1)` بی‌سقف، اسکریپت را ۲۵ دقیقه معلق کرد (اولین
  `release.json` می‌تواند با `requestIdleCallback` دیر بیفتد). نسخهٔ نهایی سقف دارد و
  ریس را از «درخواستِ in-flightِ سرور» می‌گیرد (`/__state`)، نه از شمارشِ پاسخ‌ها.
- حلقهٔ صبرِ داخل `evaluate` نمی‌تواند به ثابت‌های node (`NEW`) دست بزند: تابع
  serialize می‌شود؛ `meta.content === NEW` همیشه `ReferenceError` می‌داد و تستِ درست را
  قرمز می‌کرد. داخلِ صفحه `'b'.repeat(40)` نوشته شد.

### تأییدشده در این PR
`python3 scripts/ux.py check` → بدون خطا. مرورگری (۳۹۰×۸۴۴، Chromium واقعی):
`test_boot_footer_shift` ۳/۳ PASS + منفی‌آزمون ۲/۲ FAIL · `test_hidden_update_race` ۴/۴ PASS +
منفی‌آزمون ۳/۳ FAIL · `test_appearance_themes_browser` ۳/۳ PASS · `test_onboarding_flow` PASS ·
`test_entry_layout` PASS (۱۰۲ حالت صفحه/ویوپورت) · `test_entry_ruler` PASS ·
`test_ui_metrics` PASS (۵۲ حالت) · `test_bottom_nav_overlap` · `test_media_preload` ·
`test_request_budget` · `test_entry_fixes` · `test_entry_layers` · `test_a11y_structure` ·
`test_network_browser` PASS · باتری کاملِ `scripts/test_*.{mjs,js}` (۹۴ فایل) اجرا شد؛
قرمزهای باقی‌مانده: `test_compact_cards` و `test_site_tour` (بازتولیدشدنی روی HEAD،
با درایورِ درست — بخشِ ۵ و ۶ همین شماره) و `test_updates_browser` (۳ FAIL/۱۰ ران).
هیچ‌کدام به این تغییرات نسبت داده نشد. بعد از عوض‌شدنِ سندباکس (حذفِ node_modules و
/tmp) همه با `playwright-core + puppeteer@23 + @sparticuz/chromium` دوباره اجرا شد:
`onboarding_flow` در **هر دو شاخه** PASS، `appearance_themes` PASS، `ui_metrics` PASS،
`boot_footer_shift` PASS (14/15 قاب، top=844، CLS 0.019)، `hidden_update_race` PASS.
`node --check` روی `platform-updates.js` و هر دو تستِ تازه؛ ۶ بلوکِ inlineِ `aop-entry.html`
پارس می‌شوند. هشِ نواحیِ محافظت‌شده: `workout-core.js = 76445bee457128a5` و هشِ تجمعیِ
۸ شاردِ `workout-lottie = 98fa4bee29c96ea7` در HEAD و کاربنچاق یکسان؛ `index-25-1.html` و
`assets/data/workout.json` اصلاً در کاربنچاق نیستند (صفر دیف ✓).
قدمِ CIِ نام‌دار برای هر دو گاردِ تازه اضافه شد تا «نبودِ مرورگر» قرمز شود، نه بی‌صدا SKIP.

### ۶) cache-busting در تستِ آنبوردینگ (و یک ادعایِ گم‌شده که درست شد)
* `scripts/test_onboarding_flow.mjs` یک `url()` اضافه کرد که به هر بازدیدِ
  `aop-entry.html` (چهار مسیر) پارامترِ `v=<timestamp-pid>` می‌چسباند، **با حفظِ
  هاش**: `/aop-entry.html?v=…#step=goal&demo=1` (نسخهٔ نخستینِ این تابع هاش را
  می‌شکست و با نمونه‌گیریِ رشته‌ای اصلاح شد). همان context چند بار به همان صفحه
  می‌رود، پس این مطمئن می‌شود هر بار buildِ همین checkout خوانده می‌شود.
* **تذکرِ صداقت**: در دورِ قبل همین‌جا نوشته بودم «`v_stamp` از ۳ رقم به ۸ رقم
  رسید و در تستِ آنبوردینگ اعمال شد». آن ادعا در کامیت‌های PR **#وجود نداشت**
  (`git show 98f83fe:scripts/test_onboarding_flow.mjs | grep -c v_stamp` → ۰) و
  از متنِ بک‌لاگ هم بیرون افتاد، چون بلوکِ ۲)/۳) را با replaceِ متنی بازنویسی
  کردم و آن دو bullet (همین و «۴۱۵۶۳ بایت CSSِ بلااستفاده») در متنِ تازه گم شد.
  round-tripِ همین ادعا باید زنجیره‌اش را در فایلِ **کامیت‌شده** می‌گشت، نه در
  working tree. این بار همان کار واقعاً پیاده و تست شد.

### ۷) merge با #251 (اسکلتِ لودینگ) — سازگاریِ سنجیده‌شده
`origin/main` بین‌وقت PR #251 را گرفت (اسکلتِ لودینگ: `skeleton-loading.css`
بازچینش شد و `?v=1 → ?v=2` برای CSS و JS هر دو bump شد). بعد از merge:
* قانونِ رزقدِ بوت (`#root:has(#aop-boot)`) **سالم ماند** و `test_boot_footer_shift`
  PASS شد → دو کار روی یک فایلِ CSS تضادِ رفتاری نساخت.
* `test_skeleton_browser` OK، `test_hidden_update_race` PASS، `test_ui_metrics` PASS
  (۵۲ حالت)، `test_bottom_nav_overlap` PASS، `test_entry_layout` PASS،
  `test_onboarding_flow` در هر دو شاخه PASS.
* `test_skeleton_loading.mjs` → **`SKIPPED (jsdom … not available: MODULE_NOT_FOUND)`
  با rc=0**. همان بیماریِ همیشگی: تستی که درایور/کتابخانه ندارد بی‌صدا سبز می‌شود.
  در CI با `npm i -D jsdom` اجرا می‌شود؛ در سندباکسِ بدون jsdom نه. برای همین
  rc=0 را «PASS» نخوانده‌ام.

### ۸) دومینو بعدی در CI: `test_entry_layout` (همین ریشه، حالا حل)
بعد از سبزشدنِ قدمِ onboarding در CI (run 48449118008، قدم 29 ✓؛ و در run
48454474151 هم ✓), ران روی قدمِ بعدی قرمز شد:
`FAIL 1280x800 done: Error: page.evaluate: Execution context was destroyed,
most likely because of a navigation.`
علت دقیقاً همان چیزی است که در بخشِ ۴) سنجیدیم: `test_entry_layout` صفحهٔ `done`
را با هاکِ QA (`#step=done&demo=1`) باز می‌کند، ویدئو در Chromiumِ CI decode
نمی‌شود، و قانونِ مستندِ «ورودِ خودکار تا ۵ ثانیه» وسطِ ماتریسِ ۱۰۲ حالتي سند را
عوض می‌کند. محلی این را نمی‌دیدیم چون ویدئو آنجا پخش می‌شود و تایمر در
`aop-entry.html:2549` لغو می‌شود.

* **اصلاح (کد اپ)**: هاکِ QAِ موجود یک پارامترِ صریح گرفت — `#…&demo=1&qaHold=1`
  → `armDoneAutoEnter()` زودبرمی‌گردد و تایمری آرم نمی‌کند. دروازهٔ آن همان
  `AOP_LOCAL_DEMO` است (localhost / 127.0.0.1 / [::1] / file) پس در پروداکشن
  بی‌اثر است. تابع به‌جای خواندنِ ثابتِ `AOP_LOCAL_DEMO` خودِ host را دوباره
  می‌خواند، تا اگر پیش از تعریفِ آن ثابت صدا زده شود به TDZ نیفتد.
* **اصلاح (تست)**: ماتریسِ چیدمان با `qaHold=1` می‌رود، و دو assert جدید در انتهای
  همان تست اضافه شد که خودِ قانون را هم می‌پاید (ویدئو با `page.route` عمداً خراب
  سرو می‌شود تا شرطِ CI بازتولید شود):
  · با `qaHold=1` → هیچ ناوبری‌ای در ۶.۵ ثانیه نباید بیفتد ✓
  · بدون `qaHold` → ناوبری باید بین ۳.۵ تا ۷ ثانیه بعد از رسیدن به `done` بیفتد؛
    اندازه‌گیری‌شده **5109ms** و **5288ms** در دو ران ✓
* **منفی‌کنترل**: با حذفِ سطرِ گارد، هر دو assert قرمز شدند (`heldReached=true`
  ولی آدرس عوض شده) — و نسخهٔ نخستِ تست همان‌جا با `TimeoutError` خام می‌مرد؛
  به‌همین دلیل هر دو `waitForFunction` به `.catch` تبدیل شدند تا پیامک‌دار شکست
  بدهند نه crash.
* نکتهٔ ساعت: `armedAt` باید بعد از رسیدن به `done` گرفته شود، نه قبل از `goto` —
  در یکی از ران‌ها رسیدن به `done` ~۲۵ ثانیه طول کشید و عددِ «۵ ثانیه» بی‌معنا شد.

### ۹) نزدِ شکستنِ پروداکشن: CSP و `bypassCSP: true` (اشتباهِ همین PR، گرفته‌شده)
افزودنِ `qaHold` به اسکریپت inline در `aop-entry.html` محتوای آن `<script>` را عوض
کرد، ولی hashِ اعلام‌شده در متای CSP سرِ جای قدیمی ماند. **اگر همان‌طور می‌ماند،
در پروداکشن کلِ اسکریپتِ راه‌اندازیِ صفحهٔ ورود مسدود می‌شد و صفحه می‌مرد** — و
هیچ تستِ مرورژی نمی‌توانست بگیردش، چون همه‌شان `bypassCSP: true` دارند. تنها چیزی
که گرفتش قدمِ اولِ CI بود: `Security audit (CSP hashes, pop-up/redirect policy)`
در ۱۱ ثانیه، با پیامی که expected/found را می‌داد (run 48464624387).

* اصلاح: hashِ اعلامی با خودِ تابع‌های `scripts/audit_security.py` دوباره محاسبه و
  جایگزین شد (`p1kuR… → ZheV3…`)؛ `python3 scripts/audit_security.py` → `no failures`.
* گاردِ دائمی: `test_entry_layout` یک context **بدونِ bypass** اضافه کرد که دو چیز
  را می‌پاید: اسکریپت inline واقعاً اجرا شده (۱۸ صفحه، `.screen.active`) و هیچ
  `securitypolicyviolation`/خطای کنسولِ CSP نبوده.
* **منفی‌کنترل**: با برگرداندنِ hashِ قدیمی، هر دو assert قرمز شدند و پیامِ مرورگر
  صریح بود: «Executing inline script violates … directive 'script-src'». پس این
  گارد ادعایی نیست که هیچ‌وقت نخوردنِ آن را ندیده‌ایم.
* قاعدهٔ کاری که از این به بعد رعایت می‌شود: **هر ویرایشِ inline script در
  `index.html`/`aop-entry.html` باید با `python3 scripts/audit_security.py` قبل از
  push چک شود** (محلی، نه در CI؛ CI فقط دیرترِ همان را می‌گوید).

### ۱۰) قرمزِ بعدی CI (run 48465286251، قدم ۸): regexِ شکنندهٔ تستِ قرارداد
`Node tests — ESM` در ۴۰ ثانیه قرمز شد و مقصر `scripts/test_qa_fixes.mjs` بندِ ۱۰
بود. علت ربطی به رفتار نداشت: `assert.match(entry, /armDoneAutoEnter[\s\S]{0,120}?}, 5000\)/)`
فاصلهٔ **متنِ فایل** تا `}, 5000)` را می‌شمرد، نه بدنهٔ تابع را؛ افزودنِ ۱۲ خط
(توابع/کامنتِ `qaHold`) بالای همان تابع، پنجره را رد کرد. یعنی یک تستِ قرارداد
که باید «۵ ثانیه» را می‌پاید، به ترتیبِ خطوط و تعداد کاراکتر حساس بود.

* اصلاح: assert به تعریفِ تابع قفل شد — `/function armDoneAutoEnter\(\)[\s\S]{0,400}?}, 5000\)/`
  — و استثنای QA **صریحاً** اضافه شد: `if (qaHoldsAutoEnter()) return;` باید باشد و
  تابعش باید host-gated باشد (`localhost … qaHold=`). پس اگر روزی گارد حذف شود یا
  هاک در پروداکشن اثر کند، همین بند قرمز می‌شود؛ نه اینکه شل شده باشد.
* **منفی‌کنترل**: با حذفِ سطرِ گارد، بندِ ۱۰ دوباره قرمز شد (`# pass 36 # fail 1`)؛
  با گارد `# pass 37 # fail 0`.
* قاعدهٔ کاری (به‌جای «فقط تستِ مرورژ»): قبل از push این سه تا اجرا شوند —
  `python3 scripts/audit_security.py`، `python3 scripts/ux.py check`، و حلقهٔ
  **ایستای** `.mjs` (۶۷ فایلی که درایور لازم ندارند؛ با `package.json` موقتِ
  `"type":"module"` همان‌طور که CI می‌سازد) که سه‌تا together کمتر از ۴۰ ثانیه
  طول می‌کشند و تقریباً همهٔ تست‌هایِ قرارداد را پوشش می‌دهند. قرمزهای CIِ این PR
  یکی‌یکی از همین‌جاها بود، نه از تست‌های کندِ مرورژ.

### ۱۱) دو قرمزِ «بازتولیدشدنی» که در این مرحله حل شدند
**الف) `test_site_tour.mjs` — باگِ واقعیِ اپ + تستِ کهنه (هر دو لازم بود)**
* اپ: `blocked()` در `assets/js/site-tour.js` گیتِ تمام‌صفحه را با
  `#aop-fullscreen-gate:not([hidden])` می‌شناخت، ولی `fullscreen-gate.js:113`
  بستنِ گیت را با `classList.remove('is-open')` انجام می‌دهد و هرگز `hidden`
  تنظیم نمی‌کند (`start-choice.css:58/62` با `display:none/flex` کار می‌کند).
  پس از اولین ساخته‌شدنِ گیت، آن شرط **همیشه** true بود: کاربری که «ادامه بدون
  تمام‌صفحه» را می‌زند هرگز پرسشِ راهنما را نمی‌دید. نشانهٔ درست `.is-open` است
  (هم‌راستا با `install-prompt.js` که همان جا با `getClientRects()` می‌سنجد).
  `site-tour.js?v=15 → ?v=16`.
* تست: تور طبقِ بندِ ۲ گزارش QA خودش باز نمی‌شود؛ اول پرسشِ «راهنمای کوتاه را
  ببینم؟» می‌آید و با «بله» شروع می‌شود (`data-ask`). تست هیچ‌وقت `[data-ask="yes"]`
  را نزده بود، پس `.aop-site-tour-tip` تا ابد ظاهر نمی‌شد و خطا در waited-for
  selector گم می‌شد. الان پرسش جواب داده می‌شود و همهٔ ۱۳ گام/۴ ویوپورت PASS شد.
* **منفی‌کنترل**: با برگرداندنِ نشانهٔ `.is-open`، تست روی
  `.aop-tour-ask [data-ask="yes"]` می‌میرد (۲۰ ثانیه) → پس اصلاحِ اپ تزئینی نبود.
* **عوارضِ جانبیِ اصلاحِ اپ (مهم)**: تور بعد از این اصلاح در جریان‌هایی هم اجرا
  می‌شود که قبلاً هرگز اجرا نمی‌شد؛ `test_appearance_themes_browser` به‌خاطرِ
  لایهٔ خودشِ تور روی دکمهٔ ≡ قرمز شد. حلِ همان مسیرِ ۱۴ تستِ همسایه: کلیدِ
  `aop.site-tour.v1 = 'seen'` در init (این تست دربارهٔ تم‌هاست، نه راهنما).

**ب) `test_compact_cards.mjs` — سقفِ کهنه + آرتیفکتِ هارنس**
* `320 home: empty quests too tall` دو معنا داشت: «وجود ندارد» و «بلند است»؛
  تفکیک شد. عددِ واقعی با درایور (حالتِ خالی، `quests: []`):
  **۳۲۰ → 332px · ۳۹۰ → 311px · ۱۲۸۰ → 288px** (هدر 63/42/42 + جداکننده 21 +
  پنل 246). پنلِ «از همین‌جا شروع کن» از کامیتِ `e80712d` («fix(ux): … empty
  dashboard …») عمدی است، ولی سقفِ ۲60px از `84824f0` (خروجِ اولیه) مانده بود.
  سقف‌ها به ۳۶۰/۳۴۰/۳۲۰ (اندازه + ~۲۵px حاشیه) رفت و **حضورِ همان پنل** هم
  assert شد تا اگر حالتِ خالیِ قدیمی بی‌صدا برگردد، تست بفهمد.
* `Quiet styles removed keyboard focus` آرتیفکتِ هارنس بود: حلقهٔ فوکوس سراسری
  روی `:focus-visible` است و `page.focus()` مدالیتهٔ صفحه‌کلید نمی‌دهد. با یک
  Tabِ واقعی، روی عنصرِ فوکوس‌شده `outline: solid 2px` دیده شد. تست حالا Tab
  می‌زند و همان را می‌پاید.
* **پرسشِ بازِ همین تست (حل‌نشده، صادقانه)**: در جریانِ تست، دکمهٔ
  `.aop-training-actions` فوکوس نمی‌گیرد و `document.activeElement` یک `<a>`
  می‌ماند؛ در سندباکسِ تمیز همان عنصر `same=true / focus-visible=true /
  outline=solid` می‌دهد. یعنی یا حالتِ میانیِ تست مقصر است یا یک باگِ شرطی.
  ادعا موقتاً به «حلقهٔ فوکوسِ صفحه‌کلیدی وجود دارد» محدود شد تا قرمزِ
  گمراه‌کننده نسازیم؛ ریشه‌یابی‌اش جدا لازم است.

### ۱۲) قرمزِ تازه‌ای که از زیرِ «SKIP» بیرون آمد: `test_auth_ui.mjs`
با درایورِ درست (puppeteer) rc=1 می‌شود، و **روی کدِ قبلیِ تور هم** قرمز است —
پس کارِ این PR نیست: `TypeError: Cannot read properties of null
(reading 'getBoundingClientRect')` از `scripts/test_auth_ui.mjs:87` (helperِ
`rect(el)` فرض می‌کند عنصر پیدا شده؛ یکی از سلکتورهای کارتِ احراز هویت در این
ساخت null برمی‌گرداند). قبلاً در CI/سندباکس‌های بی‌درایور با rc=0 «SKIP» می‌شد و
هیچ‌کس نمی‌دیدش. حل‌نشده در این PR.

### ۱۳) قرمزِ آخرین قدمِ CI: `npm install --no-save` بستهٔ درایورِ قبلی را حذف می‌کند
در رانِ 48471403624 برای اولین بار همهٔ قدم‌ها تا ۳۱ سبز شدند و فقط قدم ۳۲ قرمز شد:
`appearance themes: SKIPPED (puppeteer not installed)`. علت در workflow بود، نه تست:
قدمِ ۲۵ `npm install --no-save --no-audit --no-fund playwright@1.49.1` را اجرا می‌کند
و در مخزنی که **package.json ندارد** هر چیزی که قبلاً با `--no-save` نصب شده
«extraneous» حساب می‌شود و حذف می‌گردد — یعنی puppeteerِ قدمِ ۷ دقیقاً پیش از
تست‌های Puppeteer-محور ناپدید می‌شد.
* **بازتولیدِ محلی (عددِ خودِ npm)**: `npm install --no-save playwright@1.49.1` →
  `added 1 package, and removed 105 packages` و بعد `import('puppeteer')` می‌شکند؛
  با `npm install --no-save puppeteer@23 playwright@1.49.1` → `added 103 packages`
  و **هر دو** resolve می‌شوند.
* اصلاح: هر دو درایور در یک دستور نصب می‌شوند و بی‌درنگ با
  `node --input-type=module -e "await import('puppeteer')"` (و playwright) بررسی
  می‌شوند؛ یعنی اگر باز هم pruning رخ دهد، قدمِ نصب قرمز می‌شود نه تستِ ۲۰ دقیقه‌ایِ
  آخر. (در سندباکسِ من دانلودِ Chrome توسط puppeteer به‌دلیلِ فیلترِ دامنه لازم نیست:
  `PUPPETEER_SKIP_DOWNLOAD=1` + `CHROME_PATH`؛ در CI همان قدمِ ۷
  `npx puppeteer browsers install chrome-headless-shell` را دارد.)
* همان تکرارِ درسِ #249 با یک ظاهرِ تازه: «سبز/قرمزِ بی‌صدا» می‌تواند از حذفِ
  بسته هم بیاید، پس **resolve کردنِ درایور** را باید مستقیم تست کرد، نه `npm ls`.

### ۱۴) نتیجهٔ نهاییِ CIِ این PR
run 48478925029 (head `08f9ccf`): **UI/UX, layout and logic tests = pass** (۵۰ دقیقه و ۵۱ ثانیه،
همهٔ ۳۳ قدم) و **Django tests on real PostgreSQL = pass** (۱m40s) · mergeable=MERGEABLE،
mergeStateStatus=CLEAN. مسیرِ قرمزها این‌طور عقب رفت: onboarding (علتِ اصلی:
decode نشدنِ ویدئو در Chromiumِ CI + انتظارِ تک‌شاخهٔ تست) → entry layout (همان
ناوبریِ ۵ ثانیه‌ای، با qaHold) → CSP hash (اشتباهِ خودم، با گاردِ زنده) → بند ۱۰ٔ
qa_fixes (regex شکننده) → appearance themes (حذفِ پنهانیِ puppeteer در قدم ۲۵).
هر پنج تا با منفی‌کنترل یا عددِ اندازه‌گیری‌شده در همین شماره مستند شده‌اند.

### ۱۵) کارِ باقی‌ماندهٔ همین زنجیره (یافتگی‌های بازتولیدشدنی، حل‌نشده در این PR)
* ~~`test_compact_cards.mjs` → `320 home: empty quests too tall`~~ **حل شد** (بخشِ ۱۱-ب).
* ~~`test_site_tour.mjs` → نوکِ راهنما ظاهر نمی‌شود~~ **حل شد** (بخشِ ۱۱-الف: باگِ
  گیتِ تور در اپ + جواب‌ندادنِ پرسش در تست).
* `test_auth_ui.mjs` → `TypeError … getBoundingClientRect` از خطِ ۸۷ (بخشِ ۱۲).
* هر دو در حلقهٔ «Node tests — ESM» هستند، پس در CI اگر SKIP شوند بی‌صدا سبز است؛
  قدمِ نام‌دار ندارند. (همان بیماریِ #249، برای همین دو تا هنوز درست نشده.)
* به‌روز‌رسانیِ CI: قرمزها یکی‌یکی عقب رفتند — onboarding ✓، entry layout ✓
  (qaHold)، appearance themes ✓ محلی، و در رانِ 48471403624 **همهٔ قدم‌ها تا ۳۱ سبز**
  بودند و قرمز فقط به حذفِ پنهانیِ puppeteer (بخشِ ۱۳) بود که با نصبِ هم‌زمانِ هر
  دو درایور حل شد.

**تأیید نشد** (صریح): اثرِ این دو اصلاح روی **دستگاه واقعی** (خصوصاً `:has()` در Safari قدیمی
تر از ۱۵.4 — در آن حالت قاعده کلاً drop می‌شود و فوتر دوباره جهش می‌کند؛ با `@supports
not selector(:has(*))` پوشش داده نشده چون اندازه‌گیریِ آن در دسترس نبود)؛ `dvh` در
Androidِ قدیمی؛ Safari/iOS و real `visibilitychange` (با `Object.defineProperty` شبیه‌سازی
شد، پس `document.hidden`ِ خود Chromium در حالتِ کمینه‌شدهٔ واقعی آزموده نشد)؛ تست‌های
نیازمند Django؛ باقی‌ماندۀ flakes همان `test_updates_browser`.

## الحاقیهٔ ۲۰۲۶-۱۲-۱۶ — رمز برای حساب تلفنی

این الحاقیه سیاست قدیمی بخش ۱۲ را به‌روز می‌کند: ورود/ساخت حساب اکنون با نام، شماره و
رمز است. اگر شماره قبلاً حساب داشته باشد، رمز باید با یکی از حساب‌های همان شماره جور شود؛
در صورت تطبیق، همان حساب وارد می‌شود و نام نمایشی‌اش به ورودی جدید تغییر می‌کند. رمز نادرست
نام را تغییر نمی‌دهد و حساب تازه نمی‌سازد. حساب‌های قدیمیِ بدون رمز می‌توانند یک‌بار با همان
نام قبلی رمز قوی تعیین کنند؛ پس از آن می‌توانند با رمز، نام را تغییر دهند. رمز در مرورگر
ذخیره نمی‌شود.
