/**
 * مشخصات ویدئوی پایانی آنبوردینگ (نسخهٔ ۳ — الزام جاری صاحب محصول):
 *  - صفحهٔ کاملاً سیاه، ویدئوی وسط‌چین، بدون هیچ متن/دکمه‌ای حین پخش.
 *  - اجباری: بدون کنترل‌های بومی (توقف/جابه‌جایی/بزرگ‌کردن)، بدون Escape،
 *    بدون dblclick/fullscreen/PiP؛ توقفِ خارجی هم دوباره پخش می‌شود.
 *  - فول‌اسکرین واقعی هرگز شرط/امکان نیست (AGENTS.md) — فقط مسیرهای بزرگ‌کردن بسته‌اند.
 *  - خطا یا نشروع پخش → ورود خودکارِ حداکثر ۵ ثانیه بعد؛ پخش واقعی → تا انتها.
 *  - پایان → سایهٔ ریز fade → ورود خودکار؛ خطای ذخیره → تنها آن لحظه دکمهٔ پشتیبان.
 * (نسخهٔ ۲ کنترل‌های بومی و Escape را الزام می‌کرد؛ این نسخه جایگزین همان است.)
 */
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const source = readFileSync("aop-entry.html", "utf8");

test("صفحهٔ ویدئو: سیاه، تمام‌صفحه، بدون هیچ سر/فریم/دکمه/متنی", () => {
  // هیچ سرصفحه، تیتر دیده‌شده، فریم تزئینی، دکمهٔ retry یا وضعیت دیده‌شده نباید وجود داشته باشد
  assert.doesNotMatch(source, /id="btnRetryDoneVideo"/);
  assert.doesNotMatch(source, /done-video-frame/);
  assert.doesNotMatch(source, /class="done-head"/);
  assert.doesNotMatch(source, /done-kicker/);
  assert.doesNotMatch(source, /done-video-actions/);
  assert.doesNotMatch(source, /پخش خودکار شروع نشد/);
  assert.doesNotMatch(source, /تلاش دوباره برای پخش/);
  // وضعیت فقط برای صفحه‌خوان
  assert.match(source, /<p class="sr-only" id="doneVideoStatus" role="status" aria-live="polite">/);
  // h1 فقط sr-only می‌ماند
  assert.match(source, /<h1 id="doneTitle" class="sr-only">/);
  assert.doesNotMatch(source, /<header class="done-head">/);
  // ویدئوی mp4 بدون کنترل بومی (بدون توقف/جابه‌جایی/بزرگ‌کردن) و بدون PiP
  const videoTag = (source.match(/<video id="onboardingVideo"[^>]*>/) || [""])[0];
  assert.ok(videoTag, "تگ ویدئو پیدا نشد");
  assert.doesNotMatch(videoTag, /\scontrols(\s|>|$)/, "کنترل بومی مجاز نیست");
  assert.match(videoTag, /disablePictureInPicture/);
  assert.match(source, /src="\.\/VID_20261201_113305_613\.mp4"/);
  assert.match(source, /playsinline/);
  // پنل پشتیبان فقط برای خطای ذخیره (hidden تا خطا)
  assert.match(source, /id="doneFallback" hidden/);
  assert.match(source, /id="btnContinueAfterVideo"/);
});

test("CSS: صفحهٔ مشکی تمام‌صفحه + ویدئوی متمرکز با fade شروع/پایان", () => {
  assert.match(
    source,
    /section\.screen\[data-screen="done"\]\{position:fixed;inset:0;[^}]*background:#000/
  );
  assert.match(
    source,
    /\.done-wrap\{[^}]*display:flex;align-items:center;justify-content:center[^}]*background:#000/
  );
  // سایهٔ ریز: opacity صفر → ۱ هنگام شروع و ۱ → ۰ هنگام پایان
  assert.match(source, /\.done-video\{[^}]*opacity:0;transition:opacity \.9s ease/);
  assert.match(source, /\.done-video\.is-visible\{opacity:1\}/);
  assert.match(source, /\.done-video\.is-leaving\{opacity:0;transition:opacity \.7s ease\}/);
  // احترام به prefers-reduced-motion (rule سراسری)
  assert.match(
    source,
    /@media\(prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{[^}]*transition-duration:\.01ms!important/
  );
  // ویدئو لبه‌به‌لبهٔ مشکی، بدون گردی/حاشیه
  assert.match(source, /\.done-video\{[^}]*object-fit:contain;background:#000/);
});

test("JS: ورود خودکار ۵ ثانیه فقط برای خطا/نارسایی پخش", () => {
  // تایمر ۵ ثانیه‌ای در لحظهٔ ورود/تلاش پخش
  assert.match(source, /function armDoneAutoEnter\(\) \{[\s\S]*?setTimeout\(\(\) => \{ if \(current === "done"\) doneEnter\(\); \}, 5000\)/);
  assert.match(source, /function startDoneVideo\(\) \{[\s\S]{0,140}?doneVideo\.controls = false;[\s\S]{0,80}?armDoneAutoEnter\(\);/);
  // شروع واقعی پخش → لغو ورود خودکار
  assert.match(
    source,
    /doneVideo\.addEventListener\("playing", \(\) => \{[\s\S]{0,200}?clearTimeout\(doneEnterTimer\)/
  );
  // خطا → دوبارهٔ ۵ ثانیه
  assert.match(
    source,
    /doneVideo\.addEventListener\("error", \(\) => \{[\s\S]{0,300}?armDoneAutoEnter\(\);/
  );
  // پایان پخش → سایهٔ ریز + ورود خودکار بدون هیچ دکمه‌ای
  assert.match(
    source,
    /doneVideo\.addEventListener\("ended", \(\) => \{[\s\S]{0,300}?classList\.add\("is-leaving"\)[\s\S]{0,300}?doneEnter\(\); \}, 700\)/
  );
  // ورود خودکار فقط از همین دو مسیرِ تایمر (نه setTimeout مستقیم روی enterApp در جای دیگر)
  assert.equal(
    (source.match(/setTimeout\(\(\) => \{ if \(current === "done"\) doneEnter\(\); \}, 5000\)/g) || []).length,
    1,
    "دقیقاً یک تایمر ۵ثانیه‌ایِ ورود خودکار باید وجود داشته باشد"
  );
  // بدون راه فرار با Escape (ویدئو اجباری است)
  assert.doesNotMatch(source, /ev\.key === "Escape" && current === "done"/);
  // سایهٔ ریز شروع روی همان رویداد playing
  assert.match(source, /requestAnimationFrame\(\(\) => doneVideo\.classList\.add\("is-visible"\)\)/);
  // hook و مقصد ورود دست‌نخورده
  assert.match(source, /enterHooks\.done = enterDoneScreen;/);
  /* finishOnboarding اکنون اول حساب (نام + شماره + رمز) را می‌سازد و بعد به «done» می‌رود. */
  assert.match(source, /async function finishOnboarding\(\) \{[\s\S]{0,200}?await ensureAccount\(\)[\s\S]{0,200}?go\("done"\);/);
});

test("بدون توقف/بزرگ‌کردن: نگهبان‌های اجباریِ پخش", () => {
  // دفاع لایهٔ دوم در شروع پخش
  assert.match(source, /function startDoneVideo\(\) \{\s*doneVideo\.controls = false;/);
  // دابل‌کلیک → بدون بزرگ‌کردن
  assert.match(source, /doneVideo\.addEventListener\("dblclick", \(ev\) => \{ ev\.preventDefault\(\); \}\)/);
  // مسیرهای fullscreen/bigger شدن ویدئو بی‌اثر شده‌اند
  assert.match(source, /\["requestFullscreen", "webkitRequestFullscreen", "webkitEnterFullscreen", "webkitEnterFullScreen"\]\.forEach/);
  // پرچم «پخش واقعی» روی playing و پاک‌سازی هنگام ورود مجدد
  assert.match(source, /doneVideo\.dataset\.started = "1";/);
  assert.match(source, /delete doneVideo\.dataset\.started;/);
  // توقفِ خارجی → ادامهٔ اجباری؛ شکست → ورود خودکار ≤۵ثانیه
  assert.match(
    source,
    /doneVideo\.addEventListener\("pause", \(\) => \{[\s\S]{0,200}?doneVideo\.ended \|\| !doneVideo\.dataset\.started[\s\S]{0,300}?armDoneAutoEnter\(\)/
  );
  // هیچ تایمر/مسیر دیگری برای ورود اضافه نشده (تک‌تایمر بودن در تست بالا)
});

test("ورود: خطای ذخیره → تنها آن‌وقت پنل پشتیبان دیده می‌شود", () => {
  // doneEnter از enterApp استفاده می‌کند و فقط در شکست، پنل را نمایان می‌کند
  assert.match(
    source,
    /function doneEnter\(\) \{[\s\S]{0,200}?if \(enterApp\(\$\("#doneSaveError"\)\)\) return;[\s\S]{0,200}?classList\.add\("is-shown"\)/
  );
  // نمایش بدون display:none (opacity/visibility)
  assert.match(source, /\.done-fallback\{[^}]*opacity:0;visibility:hidden/);
  assert.match(source, /\.done-fallback\.is-shown\{opacity:1;visibility:visible\}/);
  // ورود به برنامه فقط از enterApp با KEY دست‌نخورده
  assert.match(source, /const KEY = "aop_onboarding_v1";/);
  assert.match(source, /function enterApp\(errorTarget = \$\("#entrySaveError"\)\)/);
});
