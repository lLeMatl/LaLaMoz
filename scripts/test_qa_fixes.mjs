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

const [entry, voice, restore, app, css, rux, manifest, workflow, workoutJs, indexHtml] =
  await Promise.all([
    read('aop-entry.html'),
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

/* ── بند ۵: کف ۱۲px ── */
test('۵ · هیچ font-size زیر ۱۲px در CSS‌ها نمانده', () => {
  for (const txt of [css, rux]) {
    const bad = [...txt.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/g)]
      .filter((m) => parseFloat(m[1]) < 12).map((m) => m[0]);
    assert.equal(bad.length, 0, bad.join(', '));
  }
});
test('۵ · هیچ font-size زیر 0.75rem در CSS و آنبوردینگ نمانده', () => {
  for (const txt of [css, rux, entry]) {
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
  assert.match(voice, /CONSENT_KEY='aop\.voice\.consent\.v1'/);
  assert.match(voice, /function writeConsent\(/);
  assert.match(voice, /if\(readConsent\(\)\)\{promptDone=true;return;\}/);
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

/* ── بند ۱۰: ویدئوی پایانی ── */
test('۱۰ · ویدئو نگهبان خودکار دارد (بدون گیر افتادن)', () => {
  assert.match(entry, /VIDEO_START_TIMEOUT\s*=\s*\d+/);
  assert.match(entry, /function armVideoWatchdog\(\)/);
  assert.match(entry, /if \(!playing\) finishOnboardingVideo\(\)/);
});
test('۱۰ · رد کردن حذف شده و نگهبان پنج ثانیه است', () => {
  assert.ok(!entry.includes('id="doneVideoSkip"'));
  assert.ok(!entry.includes('done-video-skip'));
  assert.ok(/VIDEO_START_TIMEOUT\s*=\s*5000/.test(entry));
});
test('۱۰ · پخش ویدئو همچنان اولویت است (نگهبان فقط در شکست)', () => {
  assert.match(entry, /onboardingVideo\.addEventListener\("playing"/);
  assert.match(entry, /const playRequest = onboardingVideo\.play\(\)/);
  assert.ok(Number(entry.match(/VIDEO_START_TIMEOUT\s*=\s*(\d+)/)[1]) >= 2500,
    'مهلت پخش نباید پخش موفق را بکشد');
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

/* ── بند ۱۲: شمارهٔ موبایل به‌جای ایمیل ── */
test('۱۲ · فرم ثبت‌نام فیلد شماره دارد و کد تأیید نمی‌خواهد', () => {
  assert.match(entry, /id="phoneIn" type="tel" inputmode="tel"/);
  assert.doesNotMatch(entry, /id="emailIn"/);
  assert.doesNotMatch(entry, /EMAIL_RE/);
});
test('۱۲ · الگوی شمارهٔ موبایل درست escape شده (نه \\\\d)', () => {
  assert.ok(entry.includes('const PHONE_RE = /^09\\d{9}$/'),
    'الگو باید /^09\\d{9}$/ باشد؛ \\\\d یعنی هیچ شماره‌ای قبول نمی‌شود');
});
test('۱۲ · منطق normalizePhone با چند ورودی درست کار می‌کند', () => {
  const m = entry.match(/function normalizePhone\(raw\) \{[\s\S]*?\n\}/);
  assert.ok(m, 'normalizePhone پیدا نشد');
  const fn = new Function(`${m[0].replace('function normalizePhone', 'return function normalizePhone')};`)();
  assert.equal(fn('09123456789'), '09123456789');
  assert.equal(fn('+989123456789'), '09123456789');
  assert.equal(fn('989123456789'), '09123456789');
  assert.equal(fn('0912 345 6789'), '09123456789');
  assert.equal(fn('0912-345-6789'), '09123456789');
  const reM = [...entry.matchAll(/const PHONE_RE = (\/\^09\\d\{9\}\$\/)/g)][0];
  assert.ok(reM, 'PHONE_RE استخراج نشد');
  const RE = eval(reM[1]);
  assert.ok(RE.test(fn('09123456789')), 'شمارهٔ معتبر باید بپذیرفته شود');
  assert.ok(!RE.test(fn('02112345678')), 'خط ثابت نباید پذیرفته شود');
  assert.ok(!RE.test(fn('09123456')), 'شمارهٔ ناقص نباید پذیرفته شود');
});
test('۱۲ · شماره در پروفایل اپ ذخیره می‌شود', () => {
  assert.match(entry, /phone: S\.phone \|\| prevProfile\.phone \|\| ""/);
  assert.match(entry, /S\.phone = tel;/);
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

/* ── بند ۱۴: کپی‌های یتیم ── */
test('۱۴ · پس از sync موفق، aop.profile و aop_onboarding_v1 پاک می‌شوند', () => {
  assert.match(entry, /localStorage\.removeItem\("aop\.profile"\)/);
  assert.match(entry, /localStorage\.removeItem\(KEY\)/);
  assert.match(entry, /onboardingSynced = true/);
});
test('۱۴ · در sync ناموفق کپی نگه داشته می‌شود (داده از بین نمی‌رود)', () => {
  assert.match(entry, /localStorage\.setItem\("aop\.profile", JSON\.stringify\(\{ profile: S, plan: R \}\)\)/);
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

/* ── جعبهٔ جادویی / آینده‌نگری: مسیر تمام‌صفحه ── */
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

console.log(`\n${results.join('\n')}\n`);
console.log(`# pass ${pass}  # fail ${fail}`);
process.exit(fail ? 1 : 0);
