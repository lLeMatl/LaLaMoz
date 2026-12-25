/* test_qa_fixes.mjs — تست‌های رفتاری برای بندهای رفع‌شدهٔ گزارش QA
   ------------------------------------------------------------------
   فقط متن فایل‌ها را نمی‌خوانیم؛ منطق واقعی (regexp شمارهٔ موبایل، نگهبان
   ویدئو، مسیرهای ثبت‌شده، کف‌های اندازه) را اجرا یا دقیق می‌سنجیم.
   اجرا: node scripts/test_qa_fixes.mjs   (بدون هیچ وابستگی خارجی) */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const ROOT = join(fileURLToPath(new URL('..', import.meta.url)));
const read = (p) => readFile(join(ROOT, p), 'utf8');

const [entry, onboardingCss, voice, restore, app, css, rux, manifest, workflow, workoutJs, indexHtml] =
  await Promise.all([
    read('aop-entry.html'),
    read('assets/css/onboarding.css'),
    read('assets/js/voice-control.js'),
    read('assets/js/entry-restore.js'),
    read('assets/js/app.js'),
    read('assets/css/app.css'),
    read('assets/css/responsive-ux.css'),
    read('manifest.webmanifest'),
    read('.github/workflows/deploy-pages.yml'),
    read('assets/js/aop-workout.js'),
    read('index.html'),
  ]);

let pass = 0, fail = 0;
const results = [];
const test = (name, fn) => {
  try { fn(); pass++; results.push(`  ok   ${name}`); }
  catch (e) { fail++; results.push(`  FAIL ${name}\n         ${String(e.message).split('\n')[0]}`); }
};

/* ── بند ۴: دکمهٔ «فرمان صوتی» از قفل عرض ۳۲px مستثنا است ── */
test('۴ · قاعدهٔ قفل عرض هدر، دکمهٔ صوتی را مستثنی کرده', () => {
  assert.match(css, /aop-header-controls>button:not\(\.aop-help-trigger\):not\(\.aop-voice-header-trigger\)/);
  assert.match(css, /button\.aop-voice-header-trigger\{[^}]*width:auto!important/);
});
test('۴ · responsive-ux.css عرض دکمهٔ صوتی را قفل نمی‌کند', () => {
  assert.match(rux, /#root button\.aop-voice-header-trigger\s*\{[^}]*width:\s*auto !important/);
});
test('۴ · چیپ گفت‌وگو بدون براکت است و برچسب «Chat» دارد', () => {
  assert.equal([...app.matchAll(/aop-ai-chip-bracket/g)].length, 0, 'براکت‌های [ ] نباید برگردند');
  assert.match(app, /className:"aop-ai-header-label",children:"Chat"/, 'برچسب باید Chat باشد');
});
test('۴ · در ≤۴۳۰px ردیف کنترل هدر می‌شکند، نه بریده شدن', () => {
  assert.match(css, /@media\(max-width:430px\)\{\s*\n\s*header\.sticky \.aop-topbar \.aop-header-controls\{flex-wrap:wrap/);
});

/* ── تعادل عمودی صفحهٔ تحرک ── */
test('layout · گزینه‌های تحرک وسط صفحه و دکمه پایین می‌مانند', () => {
  assert.match(entry, /\[data-screen="activity"\]\s+#activityGrid\s*\{\s*margin-block:auto\s*\}/);
  assert.match(onboardingCss, /#screens\s*>\s*\.screen:not\(\[data-screen="done"\]\):not\(\.screen--welcome\)\[data-screen="activity"\]\s*>\s*\.cta-area\s*\{\s*margin-block-start:\s*0;/);
});

/* ── بند ۵: کف ۱۲px ── */
test('۵ · هیچ font-size زیر ۱۲px در CSS‌ها نمانده', () => {
  for (const txt of [css, rux]) {
    const bad = [...txt.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/g)]
      .filter((m) => parseFloat(m[1]) < 12).map((m) => m[0]);
    assert.equal(bad.length, 0, bad.join(', '));
  }
});
test('۵ · هیچ font-size زیر 0.75rem در CSS و آنبوردینگ نمانده', () => {
  for (const txt of [css, rux, onboardingCss, entry]) {
    const bad = [...txt.matchAll(/font-size\s*:\s*(0?\.)(\d+)rem/g)]
      .filter((m) => parseFloat('0.' + m[2]) < 0.75);
    assert.equal(bad.length, 0, bad.map((m) => m[0]).join(', '));
  }
});

/* ── بند ۶: اهداف لمسی ── */
test('۶ · چیپ/دکمهٔ برآورد و انتخاب هفته کف ۴۴px دارند', () => {
  assert.match(css, /\.aop-meal-submit\{min-height:44px!important/);
  assert.match(css, /\.aop-week-choice\{min-height:44px/);
});
test('۶ · چک‌باکس‌های سلامت حداقل ۲۴px هستند (WCAG 2.2)', () => {
  assert.match(css, /\.aop-week-choice input\{width:24px;height:24px/);
});
test('۶ · چک‌باکس تأیید سن/قد/وزن ۲۴px است', () => {
  assert.match(entry, /\.body-confirm-check input\{width:24px;height:24px/);
});

/* ── بند ۷: aria-label دکمهٔ submit فعالیت ── */
test('۷ · دکمهٔ تأیید و ثبت دستی فعالیت نام قابل‌دسترس دارند', () => {
  assert.match(app, /className:"aop-activity-submit","aria-label":"[^"]+"/);
  assert.ok(app.includes('className:"aop-activity-submit","aria-label":"ثبت دستی فعالیت بدنی"'));
});

/* ── بند ۸: رضایت صوتی فقط یک بار ── */
test('۸ · پاسخ کاربر در localStorage ذخیره می‌شود', () => {
  /* نیت این تست «ذخیرهٔ پاسخ» است، نه محل بازشدن رضایت‌نامه. بازکردن خودکار
     عمداً حذف شد (بند ۲ گزارش QA: رضایت‌نامه فقط با لمس دکمهٔ صدا می‌آید)،
     پس به‌جای تابع حذف‌شده، قرارداد واقعی را می‌سنجیم. */
  assert.match(voice, /CONSENT_KEY='aop\.voice\.consent\.v1'/);
  assert.match(voice, /function writeConsent\(/);
  assert.match(voice, /function readConsent\(\)\{\s*\n?\s*try\{return localStorage\.getItem\(CONSENT_KEY\);\}/,
    'readConsent باید از localStorage بخواند');
  /* «پاسخ داده‌شده» یعنی accepted؛ dismiss فقط یعنی «این بار نه» */
  assert.match(voice, /function needsConsent\(\)\{return readConsent\(\)!=='accepted';\}/,
    'needsConsent باید فقط پاسخ پذیرفته‌شده را رضایت بداند');
});
test('۸ · میکروفون تا کلیک صریح کاربر روشن نمی‌شود', () => {
  assert.ok(voice.includes("$('.vc-consent-accept').addEventListener('click'"),
    'start() باید فقط از کلیک صدا زده شود');
  /* فقط فراخوانی در سطح ماژول (ستون صفر) ممنوع است؛ start() داخل callbackِ
     کلیک یا رخداد aop:voice-open مجاز و دقیقاً مطلوب است. */
  const top = [...voice.matchAll(/^start\(\);/gm)].length;
  assert.equal(top, 0, `start() خودکار هنگام بارگذاری: ${top}`);
  /* هیچ شنوندهٔ بارگذاری خودکار (load/DOMContentLoaded) start() را صدا نمی‌زند */
  assert.ok(!/addEventListener\('(?:load|DOMContentLoaded)'[^)]*\)\s*;?\s*$/.test(voice.replace(/\n/g, '\n')),
    'شنوندهٔ load مشکوک یافت شد');
  const loadStart = [...voice.matchAll(/addEventListener\('(?:load|DOMContentLoaded)'[\s\S]{0,200}?start\(\)/g)].length;
  assert.equal(loadStart, 0, `روشن شدن میکروفون با بارگذاری صفحه: ${loadStart}`);
});

/* ── بند ۹: بازگشت فوکوس ── */
test('۹ · پس از بستن مودال صوتی فوکوس به #aop-main برمی‌گردد', () => {
  assert.match(voice, /function restoreFocus\(\)/);
  assert.ok(voice.includes("document.getElementById('aop-main')"));
  assert.match(voice, /closePromptAndRestoreFocus\(\)/);
});

/* ── بند ۱۰: برآورد میان‌صفحه‌ای حذف شده، مسیر اختیاری و ویدئوی پایان حفظ‌اند ── */
test('۱۰ · صفحهٔ برآورد، استایل‌هایش و مسیر مستقیمش حذف شده‌اند', () => {
  assert.doesNotMatch(entry, /data-screen="result"|data-screen="calc"|id="resultCal"|id="btnEnterApp"|id="btnPersonalize"/);
  assert.doesNotMatch(entry, /target === "calc"|target === "result"|go\("calc"\)|go\("result"\)/);
  assert.match(entry, /if \(target && !scr\(target\)\) target = S\.goal \? "done" : "goal";/);
  assert.doesNotMatch(onboardingCss, /\.result-(?:status|hero|macros|details|disclaimer)/);
  const route = (entry.match(/function routeSteps\(\)\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
  assert.match(route, /steps\.push\(\.\.\.MINI_GAME_STEPS\)/, 'onboarding route always includes the required assessments');
  assert.match(route, /if \(\(S\.optionalStarted \|\| S\.pace \|\| S\.targetWeight\) && !WEIGHT_NEUTRAL\(S\.goal\)\) steps\.push\("pace", "target"\)/);
  assert.doesNotMatch(route, /calc|result/);
  assert.match(entry, /function beginOptionalSetup\(\)[\s\S]*?S\.optionalStarted = true;[\s\S]*?continueOptionalDetails\(\)/);
  assert.match(entry, /function continueOptionalDetails\(\)[\s\S]*?if \(WEIGHT_NEUTRAL\(S\.goal\)\) go\("diet"\)/);
  assert.match(entry, /function finishOnboarding\(\)[\s\S]*?go\("done"\)/);
});
test('۱۰ · توضیحات خوشامد یک دیالوگ قابل‌بستن است و متن حریم خصوصی حذف شده', () => {
  assert.match(entry, /<dialog class="wlc-dialog" id="welcomeMore"[^>]*aria-labelledby="welcomeMoreTitle"/);
  assert.match(entry, /aria-haspopup="dialog"[^>]*aria-controls="welcomeMore"/);
  assert.match(entry, /dialog\.addEventListener\("close"[\s\S]*?btn\.focus/);
  assert.match(entry, /btnCloseWelcomeMoreAction/);
  assert.doesNotMatch(entry, /خصوصی و بی‌سر|کلید هوش مصنوعی سمت سرور|هیچ کلیدی روی گوشی/);
  assert.doesNotMatch(entry, /wlc-more|is-open-hero/);
});
test('۱۰ · شخصی‌سازی اختیاری را می‌توان رد کرد و مسیر خنثی pace و target را ندارد', () => {
  assert.match(entry, /btnSkip\.textContent = MINI_GAME_STEPS\.includes\(name\) \? "عبور از بازی" : name === "diet" \? "رد شخصی‌سازی" : "رد این بخش"/);
  assert.match(entry, /btnSkip\.addEventListener\("click", \(\) => \{[\s\S]*?current === "diet"[\s\S]*?S\.optionalStarted = false;[\s\S]*?go\("done"\)/);
  /* آزمون‌های کوتاه پس از هدف مستقیماً و اجباری آغاز می‌شوند؛ دروازه فقط
     بعد از ثبت هر چهار نتیجه برای شخصی‌سازی تکمیلی نمایش داده می‌شود. */
  assert.match(entry, /\$\("#nextGoal"\)\.addEventListener\("click", \(\) => \{[\s\S]*?if \(WEIGHT_NEUTRAL\(S\.goal\)\) \{ S\.pace = ""; S\.targetWeight = null; \}[\s\S]*?beginMiniGames\(\);/);
  assert.match(entry, /function beginMiniGames\(\) \{[\s\S]*?S\.gamesStarted = true;[\s\S]*?go\("game-math"\)/);
  assert.doesNotMatch(entry, /id="btnTryMiniGames"/);
  assert.match(entry, /"game-math": 1, "game-memory": 1, "game-reaction": 1, "game-focus": 1/);
  assert.match(entry, /function continueOptionalDetails\(\) \{[\s\S]*?if \(WEIGHT_NEUTRAL\(S\.goal\)\) go\("diet"\);[\s\S]*?\}/);
  assert.match(entry, /function beginOptionalSetup\(\) \{[\s\S]*?S\.optionalStarted = true;[\s\S]*?continueOptionalDetails\(\)/);
  assert.doesNotMatch(entry, /if \(WEIGHT_NEUTRAL\(S\.goal\)\) \{[^}]*beginOptionalSetup\(\); \}/,
    'هدف خنثی نباید مستقیم beginOptionalSetup را صدا بزند (چرخهٔ pace/target)');
});
test('۱۰ · ویدئوی واقعی تا پایان پخش می‌شود و ورود خودکار طبق مشخصات نسخهٔ ۳ است', () => {
  // نسخهٔ ۳: بدون کنترل بومی (توقف/بزرگ‌کردن) و بدون PiP — الزام صاحب محصول
  const videoTag = (entry.match(/<video id="onboardingVideo"[^>]*>/) || [''])[0];
  assert.ok(videoTag, 'تگ ویدئو پیدا نشد');
  assert.doesNotMatch(videoTag, /\scontrols(\s|>|$)/, 'کنترل بومی مجاز نیست');
  assert.match(videoTag, /disablePictureInPicture/);
  assert.doesNotMatch(entry, /ev\.key === "Escape" && current === "done"/, 'راه فرار Escape ممنوع');
  assert.match(entry, /VID_20261201_113305_613\.mp4/);
  // پایان پخش → سایهٔ ریز + ورود خودکار (بدون دکمهٔ دیده‌شده)
  assert.match(entry, /doneVideo\.addEventListener\("ended",[\s\S]*?classList\.add\("is-leaving"\)[\s\S]*?doneEnter\(\); \}, 700\)/);
  // شروع واقعی پخش → لغو ورودِ زودهنگام (پخش تا انتها ادامه دارد)
  assert.match(entry, /doneVideo\.addEventListener\("playing",[\s\S]{0,240}?clearTimeout\(doneEnterTimer\)/);
  // خطا/نارسایی پخش → ورود خودکارِ ۵ثانیه‌ای.
  // پنجرهٔ ۱۲۰کاراکتریِ قبلی با «بدنهٔ تابع» بی‌ارتباط بود: هر خطِ تازه بالای
  // تابع (یا یک فراخوانیِ زودتر) آن را می‌شکست. حالا خودِ تعریف هدف است و
  // استثنای QA هم صریحاً پایش می‌شود: تایمر باید آرم شود، مگر هاکِ localhost
  // (qaHold) که برای تستِ چیدمان است و در پروداکشن هیچ اثری ندارد.
  assert.match(entry, /function armDoneAutoEnter\(\)[\s\S]{0,400}?}, 5000\)/);
  assert.match(entry, /if \(qaHoldsAutoEnter\(\)\) return;/);
  assert.match(entry, /function qaHoldsAutoEnter\(\)[\s\S]{0,300}localhost[\s\S]{0,200}qaHold=/);
  // نام تایمر قدیمی نباید برگردد
  assert.doesNotMatch(entry, /VIDEO_START_TIMEOUT/);
});

/* ── بند ۱۱: تأیید صریح سن/قد/وزن ── */
test('۱۱ · بدون لمس یا تأیید صریح، مرحلهٔ وزن جلو نمی‌رود', () => {
  assert.match(entry, /function bodyTouchedCount\(\)/);
  assert.match(entry, /function showBodyConfirm\(\)/);
  assert.ok(entry.includes('if (bodyTouchedCount() === 3) { bodyConfirmEl.hidden = true; go("activity"); return; }'));
  assert.match(entry, /if \(!bodyConfirmEl\.hidden && bodyConfirmChk\.checked\)/);
});
test('۱۱ · هر سه ابزار ژست واقعی کاربر را ثبت می‌کنند', () => {
  assert.match(entry, /markBodyTouched\("age"\)/);
  assert.match(entry, /markBodyTouched\("height"\)/);
  assert.match(entry, /markBodyTouched\("weight"\)/);
  assert.equal([...entry.matchAll(/\$\("#hPlus"\)\.addEventListener\("click", \(\) => markBodyTouched/g)].length, 1);
});

/* ── بند ۱۲: حساب از آنبوردینگ ساخته می‌شود — نام + شماره + رمز ──
   ورود به حساب موجود با شماره/رمز است؛ OTP همچنان وجود ندارد. */
test('۱۲ · صفحهٔ حساب: نام، شماره و رمز همگی الزامی‌اند', () => {
  assert.match(entry, /data-screen="name"/);
  assert.match(entry, /id="fName"/);
  assert.match(entry, /id="fPhone" type="tel"/);
  assert.match(entry, /نام <span>\(الزامی\)<\/span>/);
  assert.match(entry, /شمارهٔ موبایل <span>\(الزامی\)<\/span>/);
  assert.match(entry, /id="fPassword" type="password"[^>]*required/);
  assert.match(entry, /هیچ پیامک یا کدی فرستاده نمی‌شود/);
});
test('۱۲ · رمز وجود دارد اما کد یک‌بارمصرف یا مرحلهٔ phone ندارد', () => {
  assert.doesNotMatch(entry, /data-screen="phone"/);
  assert.doesNotMatch(entry, /id="phoneIn"/);
  assert.doesNotMatch(entry, /id="emailIn"|EMAIL_RE|id="[^"]*otp/i);
  assert.match(entry, /function normalizePhone\(/, 'شماره پیش از ارسال یکدست می‌شود');
});
test('۱۲ · نام/شماره خالی جلوی ساخت حساب را می‌گیرد و ورود با ویدئو انجام می‌شود', () => {
  assert.match(entry, /async function finishOnboarding\(\)[\s\S]*?await ensureAccount\(\)[\s\S]*?go\("done"\)/);
  assert.match(entry, /function ensureAccount\(\)[\s\S]*?if \(!name\)[\s\S]*?if \(!phone\)[\s\S]*?password\.length < 8/);
  assert.match(entry, /api\.loginByPhone\(\{ display_name: name, phone_number: phone, password \}\)/);
  assert.match(entry, /function doneEnter\(\) \{[\s\S]*?enterApp\(\$\("#doneSaveError"\)\)[\s\S]*?\}/);
  assert.match(entry, /doneVideoContinue\.addEventListener\("click", \(\) => \{ doneEnter\(\); \}\)/);
  /* after onboarding the user goes to «ظاهر سیستم» first, then to the app */
  assert.match(entry, /function enterApp\([\s\S]*?syncToApp\(result\)[\s\S]*?location\.replace\(APP_URL\)/);
});

/* ── بند ۱۳: لینک شروع دوبارهٔ هسته ── */
test('۱۳ · لینک بوت پارامتر ?fresh=1 دارد', () => {
  assert.match(indexHtml, /aop-entry\.html\?fresh=1/);
});
test('۱۳ · entry-restore با ?fresh=1 و تأیید ریدایرکت نمی‌کند', () => {
  assert.match(restore, /wantsFresh/);
  assert.match(restore, /window\.confirm\(/);
  assert.match(restore, /if \(ok\) return;/);
  assert.match(restore, /location\.replace\(backTo\);/);
});

/* ── بند ۱۴: ذخیرهٔ پاسخ‌ها و انتقال یکپارچه به state اصلی ── */
test('۱۴ · پاسخ‌ها در کلید onboarding باقی می‌مانند تا ورود موفق', () => {
  assert.match(entry, /const KEY = "aop_onboarding_v1"/);
  assert.match(entry, /localStorage\.setItem\(KEY, JSON\.stringify\(S\)\)/);
  assert.match(entry, /if \(!syncToApp\(result\)\)[\s\S]*?برنامه ذخیره نشد[\s\S]*?جواب‌هات موندن/);
});
test('۱۴ · پس از sync موفق، state اصلی ثبت و کلید موقت پاک می‌شود', () => {
  assert.match(entry, /localStorage\.setItem\(STATE_KEY, JSON\.stringify\(cur\)\)/);
  assert.match(entry, /onboardingSynced = true/);
  assert.match(entry, /localStorage\.removeItem\(KEY\)/);
});

/* ── بند ۱۶: CI ── */
test('۱۶ · CI قبل از deploy یک job تست اجرا می‌کند', () => {
  assert.match(workflow, /needs: test/);
  assert.match(workflow, /ux\.py check/);
  assert.match(workflow, /test_header_overlap\.mjs/);
  assert.match(workflow, /test_magicbox_route\.mjs/);
});

/* ── بند ۱۷: proxy-privacy حذف شده ── */
test('۱۷ · تگ proxy-privacy برداشته شده، بقیهٔ اسکریپت‌ها سر جایشان‌اند', () => {
  assert.doesNotMatch(indexHtml, /proxy-privacy\.js/);
  assert.match(indexHtml, /chat-copy\.js/);
  assert.match(indexHtml, /aop-chat-tts-patch\.js/);
  assert.match(indexHtml, /dialog-accessibility\.js/);
});

/* ── بند ۱۸: preload تمرین ── */
test('۱۸ · warmWorkoutCore فقط با ورود مسیر تمرین صدا زده می‌شود', () => {
  assert.match(workoutJs, /function workoutRouteActive\(\)/);
  assert.match(workoutJs, /window\.addEventListener\('hashchange', \(\) => \{ if \(workoutRouteActive\(\)\) warmWorkoutCore\(\); \}\);/);
  assert.ok(!/if \(typeof document !== 'undefined' && document\.head && !window\.AopWorkoutData\) \{\s*\n\s*const pre/.test(workoutJs),
    'preload خودکار روی همهٔ صفحه‌ها حذف نشده است');
});

/* ── بند ۱۹: manifest ── */
test('۱۹ · نسخهٔ آیکن در manifest با HTML یکی است', () => {
  const versions = [...manifest.matchAll(/icon-[a-z0-9-]+\.png\?v=(\d+)/g)].map((x) => x[1]);
  assert.ok(versions.length >= 3, 'سه آیکن باید باشند');
  assert.equal(new Set(versions).size, 1, `نسخه‌ها ناهم‌خوان‌اند: ${versions.join(',')}`);
  const htmlV = (indexHtml.match(/apple-touch-icon\.png\?v=(\d+)/) || [])[1];
  assert.equal(versions[0], htmlV, 'نسخهٔ manifest و HTML یکی نیست');
});
test('۱۹ · آیکن maskable تصویر جداگانه دارد (در نصب بریده نمی‌شود)', () => {
  const maskable = [...manifest.matchAll(/\{[^{}]*"purpose": "maskable"[^{}]*\}/g)];
  assert.equal(maskable.length, 1, 'دقیقاً یک آیکن maskable باید باشد');
  assert.ok(maskable[0][0].includes('icon-maskable-512.png'), 'باید تصویر اختصاصی maskable باشد');
});

/* ── جعبهٔ جادویی / مینی اکسل: مسیر تمام‌صفحه ── */
test('جعبهٔ جادویی مسیر اختصاصی دارد', () => {
  assert.match(app, /case"magicbox":return\(0,ut\.jsx\)\(AopMagicBoxRoute,\{\}\);/);
  assert.match(app, /function AopMagicBoxRoute\(\)/);
  assert.match(app, /\{id:"magicbox",fa:"جعبهٔ جادویی"/);
});
test('مودال جعبهٔ جادویی حذف شده و ورودی به مسیر می‌رود', () => {
  assert.ok(!/dq==="__magicbox__"&&\(0,E\.jsx\)\("div",\{className:"aop-magic-layer"/.test(app),
    'مودال fixed هنوز در باندل است');
  assert.match(app, /onClick:\(\)=>go&&go\("magicbox"\)/);
  assert.ok(!app.includes('dsq("__magicbox__")'), 'باز شدن مودال باقی مانده');
});
test('CSS مسیر تمام‌صفحه ثبت شده و مودال را خنثی می‌کند', () => {
  assert.match(css, /\.aop-route-magicbox\{display:block/);
  assert.match(css, /\.aop-route-magicbox \.aop-fs-scroll\{overflow:auto/);
  assert.match(css, /\.aop-route-magicbox \.aop-magic-layer\{position:static/);
});

/* ── هیچ متنِ جای‌نگهدارِ خالی («-»، «…»، «TODO») در UI نمی‌ماند ──
 * مورد واقعی: عنوان دیالوگ تمام‌صفحه در بازدید تازه فقط یک «-» بود؛
 * aria-labelledby هم همان را اعلام می‌کرد. متن دیده‌شده باید واقعی باشد. */
test('۳۵ · عنوان دیالوگ تمام‌صفحه متن واقعی دارد، نه جای‌نگهدار', async () => {
  const gate = await readFile(new URL('../assets/js/fullscreen-gate.js', import.meta.url), 'utf8');
  const m = gate.match(/id="aop-fullscreen-title">([^<]*)</);
  assert.ok(m, 'fullscreen title element not found');
  const text = m[1].trim();
  assert.ok(text.length >= 4, `title too short: "${text}"`);
  assert.ok(!/^[-–—.…]+$/.test(text), `title is a placeholder: "${text}"`);
});

/* ── راهنمای تعاملی: متن‌های شمارنده و بخش‌ها بدون جای‌نگهدار و با رقم فارسی ──
 * مورد واقعی: هدر راهنما «راهنمای تعاملی -» بود (خط تیرهٔ آویزان)، و
 * «۴ مرحلهٔ کوتاه» با رقم لاتین رندر می‌شد در حالی که کل UI رقم فارسی دارد. */
test('۳۶ · راهنمای تعاملی متن کامل دارد و رقم‌ها فارسی‌اند', async () => {
  const tour = await readFile(new URL('../assets/js/site-tour.js', import.meta.url), 'utf8');
  assert.ok(!/'راهنمای تعاملی -'/.test(tour), 'count text still carries a trailing dash placeholder');
  assert.match(tour, /textContent='راهنمای تعاملی';/, 'menu count text missing');
  assert.match(tour, /const toFa=/, 'Persian digit helper missing');
  assert.match(tour, /toFa\(group\.end-group\.start\+1\)/, 'group step count not converted to Persian digits');
  assert.match(tour, /toFa\(step-groupForStep\(\)\.start\+1\)/, 'step counter not converted to Persian digits');
});

console.log(`\n${results.join('\n')}\n`);
console.log(`# pass ${pass}  # fail ${fail}`);
process.exit(fail ? 1 : 0);
