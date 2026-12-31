// Test-time guards for the two things that can only be checked by rendering:
//   1) the header pair (chat chip must NOT blink, voice button MUST) and
//   2) the navigation shell (only the middle list scrolls).
// Runs the REAL shipped app.js in jsdom, so a minified-bundle regression is caught.
// Without jsdom (plain CI) every assertion here degrades to a clear skip — never a false pass.
import {readFileSync, existsSync} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";

const APP = new URL("../assets/js/app.js", import.meta.url).pathname;
const INDEX = new URL("../index.html", import.meta.url).pathname;
const JSDOM_PATH = process.env.AOP_JSDOM || "/tmp/jsd/pkg/package/lib/api.js";
const hasJsdom = existsSync(JSDOM_PATH);

test("منابع: هر سه بخش در باندل هست", () => {
  const src = readFileSync(APP, "utf8");
  assert.match(src, /aop-voice-header-trigger/, "دکمهٔ فرمان صوتی در هدر");
  assert.match(src, /aop-voice-header-pulse/, "حلقهٔ تپش دکمه");
  assert.match(src, /aop:voice-open/, "رویداد بازکردن پنل صوتی");
  assert.match(src, /aop-menu-body/, "بدنهٔ اسکرول‌شوندهٔ فهرست");
  assert.match(src, /aop-menu-panel is-shell/, "پوستهٔ فهرست");
  // چت نباید چشمک بزند، اما بقیهٔ چشمک‌ها (مکان‌نمای بوت/تایپ) باید بمانند
  assert.doesNotMatch(src, /aop-ai-chip-icon"?\+\(ma\(\)\?" anim-blink":""\)/, "چشمک چت حذف شده باشد");
  assert.match(src, /anim-blink/, "چشمک مکان‌نما نباید قربانی شود");
});

test("CSS: پوستهٔ فهرست در هر دو شیت تعریف شده", () => {
  for (const sheet of ["app.css", "responsive-ux.css"]) {
    const css = readFileSync(new URL(`../assets/css/${sheet}`, import.meta.url), "utf8");
    assert.match(css, /\.aop-menu-body/, `${sheet}: .aop-menu-body`);
  }
  const app = readFileSync(new URL("../assets/css/app.css", import.meta.url), "utf8");
  assert.match(app, /\.aop-menu-panel\.is-shell\{[^}]*display:flex/, "پنل باید flex باشد");
  assert.match(app, /\.aop-menu-body\{[^}]*overflow-y:auto/, "بدنه باید اسکرول‌پذیر باشد");
  assert.match(app, /\.aop-menu-body\{[^}]*min-height:0/, "بدنه باید min-height:0 داشته باشد");
  assert.match(app, /aop-voice-header-trigger/, "css دکمهٔ صوتی");
  assert.doesNotMatch(app, /animation:\s*aopVoicePulse/, "دکمهٔ صوتی نباید چشمک بزند");
  assert.match(app, /\.aop-voice-header-pulse\{display:none/, "حلقهٔ تپش باید خاموش باشد");
});

test("دکمهٔ صوتی در هدر، بلافاصله بعد از «گفت‌وگو»", () => {
  const src = readFileSync(APP, "utf8");
  const chat = src.indexOf("aop-ai-header-trigger");
  const voice = src.indexOf("AopVoiceHeaderButton,{active:");
  assert.ok(chat > 0 && voice > chat, "ترتیب: گفت‌وگو سپس فرمان صوتی");
  // بین آن‌ها نباید دکمهٔ دیگری باشد
  const between = src.slice(chat, voice);
  assert.equal((between.match(/<button|jsx\)\("button"/g) || []).length <= 1, true, "فقط خود دکمهٔ چت");
});

/* بازهٔ نسخه‌ها نباید به عدد ثابت قفل باشد: هر اصلاحِ CSS/JS نسخه را جلو
   می‌برد و تست باید «هم‌خوانی preload و script» را بسنجد، نه عدد مشخص. */
test("بازهٔ نسخه‌ها در index.html به‌روز است", () => {
  const html = readFileSync(INDEX, "utf8");
  const pair = (name) => {
    const versions = [...html.matchAll(new RegExp(`${name}\\?v=(\\d+)`, "g"))].map((m) => m[1]);
    assert.ok(versions.length >= 1, `${name} در index.html نیست`);
    assert.equal(new Set(versions).size, 1, `${name} preload و script نسخهٔ متفاوت دارند: ${versions.join(",")}`);
    return versions[0];
  };
  const appCss = pair("app\\.css");
  const appJs = pair("app\\.js");
  const voiceJs = pair("voice-control\\.js");
  pair("voice-control\\.css");
  assert.match(appCss, /^\d+$/);
  assert.match(appJs, /^\d+$/);
  assert.match(voiceJs, /^\d+$/);
});

test("رندر واقعی: هدر، پوستهٔ فهرست و جعبهٔ جادویی", {skip: hasJsdom ? false : "jsdom در این محیط نیست"}, async () => {
  const {JSDOM} = await import(JSDOM_PATH);
  const dom = new JSDOM(readFileSync(INDEX, "utf8"), {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: "https://aop.test/index.html",
    beforeParse(w) {
      w.matchMedia = (q) => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, onchange: null, dispatchEvent: () => false });
      w.sessionStorage.setItem("aop.booted", "1");
    },
  });
  const w = dom.window;
  w.eval(readFileSync(APP, "utf8"));
  await new Promise((r) => setTimeout(r, 600));
  const d = w.document;
  const n = (s) => d.querySelectorAll(s).length;

  assert.equal(n(".aop-ai-header-trigger"), 1, "چیپ گفت‌وگو");
  assert.equal(n(".aop-ai-chip-bracket"), 0, "چیپ گفت‌وگو بدون براکت");
  assert.equal(d.querySelector(".aop-ai-header-label")?.textContent, "Chat", "برچسب چیپ");
  assert.equal(n(".aop-ai-chip-icon.anim-blink"), 0, "چت نباید چشمک بزند");
  assert.equal(n(".aop-voice-header-trigger"), 1, "دکمهٔ فرمان صوتی");
  assert.equal(n(".aop-voice-header-pulse"), 1, "حلقهٔ تپش");
  assert.equal(d.querySelector(".aop-voice-header-label")?.textContent, "فرمان صوتی");
  const html = d.body.innerHTML;
  assert.ok(html.indexOf("aop-ai-header-trigger") < html.indexOf("aop-voice-header-trigger"), "ترتیب دکمه‌ها");

  // تغییر وضعیت صوتی باید روی دکمه دیده شود
  w.AOPControlState = w.AOPControlState || {};
  w.AOPControlState.voice = true;
  w.dispatchEvent(new w.CustomEvent("aop:voice-control", { detail: { active: true } }));
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(d.querySelector(".aop-voice-header-trigger")?.getAttribute("aria-pressed"), "true");

  let opened = 0;
  w.addEventListener("aop:voice-open", () => opened++);
  d.querySelector(".aop-voice-header-trigger").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  assert.equal(opened, 1, "کلیک باید پنل صوتی را باز کند");

  // پوستهٔ فهرست: سر و پاصفحه بیرون از ناحیهٔ اسکرول
  d.querySelector(".aop-menu-trigger").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 150));
  const body = d.querySelector(".aop-menu-body");
  assert.ok(d.querySelector(".aop-menu-panel.is-shell"), "پوستهٔ is-shell");
  assert.ok(body, "بدنهٔ اسکرول‌شونده");
  assert.ok(!body.contains(d.querySelector(".aop-menu-head")), "سر فهرست نباید اسکرول شود");
  assert.ok(!body.contains(d.querySelector(".aop-menu-footer")), "پاصفحه نباید اسکرول شود");
  assert.ok(body.contains(d.querySelector(".aop-menu-grid")), "فهرست بخش‌ها باید داخل بدنه باشد");
  dom.window.close();
});

test("رندر واقعی: انبار → جعبهٔ جادویی → مینی اکسل", {skip: hasJsdom ? false : "jsdom در این محیط نیست"}, async () => {
  const {JSDOM} = await import(JSDOM_PATH);
  const BASE = new URL("..", import.meta.url).pathname;
  const dom = new JSDOM(readFileSync(INDEX, "utf8"), {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: "http://127.0.0.1:8100/index.html",
    beforeParse(w) {
      w.matchMedia = (q) => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, onchange: null, dispatchEvent: () => false });
      w.sessionStorage.setItem("aop.booted", "1");
      // Node's ESM loader rejects http:, so map the page-relative module URL to file:
      w.__AOP_IMPORT__ = (u) =>
        import("file://" + BASE + "assets/js/" + String(u).replace(/^\.\//, "").replace(/\?.*$/, ""));
    },
  });
  const w = dom.window;
  // the bundle reads localStorage/sessionStorage off the global scope
  globalThis.localStorage = w.localStorage;
  globalThis.sessionStorage = w.sessionStorage;
  // honour the hook inside the bundle (only for this test run)
  const app = readFileSync(APP, "utf8")
    .replace('import("./magicbox-engine.js?v=16")', 'window.__AOP_IMPORT__("./magicbox-engine.js?v=16")')
    .replace('import("./magicbox-view.js?v=25")', 'window.__AOP_IMPORT__("./magicbox-view.js?v=25")');
  w.eval(app);
  await new Promise((r) => setTimeout(r, 600));
  const d = w.document;
  const n = (s) => d.querySelectorAll(s).length;

  // انبار
  d.querySelector(".aop-menu-trigger").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 250));
  [...d.querySelectorAll(".aop-menu-grid a, .aop-menu-grid button")]
    .find((a) => /انبار/.test(a.textContent))
    .dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(n(".aop-magic-entry-btn"), 1, "ورودی جعبه در انبار");
  assert.doesNotThrow(() => d.querySelector("h1"), "صفحهٔ انبار باید سالم رندر شود");

  // باز کردن جعبه
  d.querySelector(".aop-magic-entry-btn").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(d.querySelector(".aop-magic-error"), null, "بدون خطای بارگذاری");
  assert.equal(d.querySelector(".aop-magic-panel h2")?.textContent, "جعبهٔ جادویی");
  assert.equal(n(".aop-magic-cell"), 20, "۲ ستون × ۱۰ سطر");
  assert.equal(n(".aop-magic-cell.is-locked"), 19, "نوزده خانه قفل");
  assert.equal(n(".aop-magic-cell.is-open"), 1, "یک خانه باز");
  assert.equal(d.querySelector(".aop-magic-cell.is-open .aop-magic-cell-title")?.textContent, "مینی اکسل");

  // ورود به مینی اکسل
  d.querySelector(".aop-magic-cell.is-open").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(d.querySelector(".aop-fs-page"));
  assert.equal(n(".aop-magic-card"), 3);
  assert.equal(n(".aop-fs-col"), 0);
  assert.equal(n(".aop-fs-lane"), 1);
  d.querySelector(".aop-fs-add").click();
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(n(".aop-magic-card"), 4);
  d.querySelector(".aop-fs-lane-new").click();
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(n(".aop-fs-lane"), 2);
  assert.equal(n(".aop-magic-card"), 5);
  dom.window.close();
});

test("CSS: شبکه در هر دو جهت اسکرول می‌شود", () => {
  const css = readFileSync(new URL("../assets/css/app.css", import.meta.url), "utf8");
  assert.match(css, /\.aop-fs-scroll\{[^}]*overflow:auto/);
  assert.match(css, /\.aop-fs-lane-head\{[^}]*position:sticky/);
  assert.match(css, /resize:none;overflow:hidden/);
});

test("NAVIGATION: «راهنما» حذف شده", async () => {
  const src = readFileSync(new URL("../assets/js/app.js", import.meta.url), "utf8");
  const host = src.slice(src.indexOf("function AopMenuHost("), src.indexOf("function AopTrainingHost("));
  assert.ok(host, "AopMenuHost پیدا نشد");
  assert.ok(host.includes("- · NAVIGATION"), "همان منو است");
  // دکمهٔ راهنما از پاصفحهٔ منو رفته باشد
  assert.ok(!/className:"aop-menu-secondary"[^}]*aop:help/.test(host), "دکمهٔ «راهنما» نباید در منو باشد");
  assert.ok(!/>\s*راهنما\s*</.test(host), "متن «راهنما» نباید در منو بماند");
  // «آموزش مرحله‌ای» باید بماند
  assert.ok(host.includes("آموزش مرحله‌ای"), "«آموزش مرحله‌ای» باید بماند");
  assert.ok(host.includes("aop:training"), "آموزش باید کار کند");
});


test("فرمان صوتی: هیچ مودالی با روشن‌شدن باز نمی‌شود", () => {
  const src = readFileSync(new URL("../assets/js/voice-control.js", import.meta.url), "utf8");
  // آموزش خودکار حذف شده: onstart نباید offerTutorial را صدا بزند
  const onstart = src.slice(src.indexOf("instance.onstart="), src.indexOf("instance.onresult="));
  assert.ok(!/offerTutorial/.test(onstart), "روشن‌شدن میکروفون نباید آموزش را خودکار باز کند");
  assert.ok(!/tutorialTimer\s*=/.test(onstart), "تایمر آموزش خودکار نباید ست شود");
  assert.doesNotMatch(src, /tutorialTimer=setTimeout/, "هیچ تایمر آموزش خودکاری نباید بماند");
  // offerTutorial فقط با کلیک صریح
  assert.match(src, /function offerTutorial\(\)\{\s*if\(!active\)return;showTutorial\(\);\s*\}/, "offerTutorial باید بی‌قید و شرط آموزش را باز نکند");
});

test("فرمان صوتی: فقط پاسخ آرمان در زیرنویس غیرمودال دیده می‌شود", () => {
  const src = readFileSync(new URL("../assets/js/voice-control.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../assets/css/voice-control.css", import.meta.url), "utf8");
  assert.match(src, /<div class="vc-toast" hidden>[\s\S]*vc-toast-card[\s\S]*پاسخ گفتاری آرمان/, "جایگاه پاسخ آرمان باید در DOM باشد");
  assert.doesNotMatch(src, /vc-toast-transcript|showSubtitle\(phrase\)/, "متن فرمان شنیده‌شده نباید در جایگاه پاسخ نمایش داده شود");
  assert.match(src, /role="region" aria-label="پاسخ گفتاری آرمان"/, "پاسخ نباید modal باشد");
  assert.match(src, /function showAssistantReply\(text\)/, "تابع پاسخ آرمان باید باشد");
  assert.match(src, /showAssistantReply\(data\.reply\)/, "پاسخ AI باید در جایگاه پاسخ نمایش داده شود");
  assert.match(src, /function feedback\(message\)\{setStatus\(message\)/, "بازخورد فرمان باید فقط به وضعیت زنده برود");
  assert.match(css, /\.vc-toast\{[^}]*position:fixed/, "جایگاه پاسخ باید ثابت باشد");
  assert.match(css, /pointer-events:none/, "جایگاه پاسخ نباید جلوی صفحه را بگیرد");
});

test("ریسپانسیو: نوار بالا در عرض گوشی سرریز نمی‌کند", () => {
  const css = readFileSync(new URL("../assets/css/app.css", import.meta.url), "utf8");
  // شکستن ردیف هدر را دوطبقه و شلخته می‌کند؛ نباید برگردد
  assert.doesNotMatch(css, /aop-topbar-v2\{flex-wrap:wrap/, "ردیف نباید بشکند (هدر دوطبقه می‌شود)");
  assert.doesNotMatch(css, /aop-header-controls\{flex-wrap:wrap;justify-content:flex-start/, "کنترل‌ها نباید داخل خودشان بشکنند");
  // آمارها نباید فشرده شوند وگرنه متن روی هم می‌افتد
  const statAt = css.indexOf("header.sticky .aop-topbar .aop-stat{");
  assert.ok(statAt > 0, "قاعدهٔ آمار پیدا نشد");
  const statRule = css.slice(statAt, css.indexOf("}", statAt));
  assert.match(statRule, /flex-shrink:0/, "آمارها باید از فشرده‌شدن محافظت شوند");
  assert.match(statRule, /white-space:nowrap/, "متن آمارها نباید بشکند");
  // هیچ برچسبی پنهان نمی‌شود — نه «فرمان صوتی» و نه «گفت‌وگو»
  assert.doesNotMatch(css, /aop-voice-header-label\{display:none/, "برچسب «فرمان صوتی» نباید پنهان شود");
  assert.doesNotMatch(css, /aop-ai-header-label\{display:none/, "برچسب «گفت‌وگو» نباید پنهان شود");
  // ارتفاع کنترل‌های هدر از یک توکن می‌آید، نه عددهای پراکنده
  assert.match(css, /header\.sticky\{--aop-hc:\d+px\}/, "ارتفاع پایهٔ هدر باید توکن داشته باشد");
  assert.match(css, /@media\(max-width:420px\)\{[\s\S]{0,300}header\.sticky\{--aop-hc:32px\}/, "گوشی باید توکن ۳۲px داشته باشد");
  // کنترل‌های ردیف هدر همه از همان توکن ارتفاع می‌خوانند
  for (const sel of [
    "header.sticky .aop-topbar .aop-voice-header-trigger{",
    "header.sticky .aop-topbar .aop-header-controls>.aop-ai-header-trigger{",
    "header.sticky .aop-topbar .aop-header-controls>.aop-menu-trigger{",
  ]) {
    const at = css.indexOf(sel);
    assert.ok(at > 0, sel + " پیدا نشد");
    assert.match(css.slice(at, at + 450), /var\(--aop-hc/, sel + " باید ارتفاعش را از توکن بگیرد");
  }
  // اندازهٔ دکمهٔ صوتی باید از محتوایش بیاید: پدینگ + آیکن ثابت + فاصله + متن
  const vAt = css.indexOf("aop-voice-header-trigger{gap:");
  assert.ok(vAt > 0, "قاعدهٔ ریسپانسیو دکمهٔ صوتی پیدا نشد");
  const vRule = css.slice(vAt, css.indexOf("}", vAt));
  assert.match(vRule, /padding-inline:\d+px/, "پدینگ افقی لازم است");
  assert.match(vRule, /height:var\(--aop-hc/, "ارتفاع باید از توکن بیاید");
  assert.match(css, /aop-voice-header-trigger svg\{[^}]*flex-basis/, "آیکن نباید فشرده شود");
  assert.match(css, /aop-voice-header-trigger \.aop-voice-header-label\{[^}]*flex:0 0 auto/, "برچسب نباید فشرده شود");
});

test("جعبهٔ جادویی: شماره‌گذاری و ساعت", async () => {
  const E = await import("../assets/js/magicbox-engine.js");
  let r = E.newRegion();
  const l = r.lanes[0];
  r = E.removeBlock(r, l.blocks[0].id);
  assert.equal(r.lanes[0].blocks[0].label, "زمینهٔ یک");
  assert.equal(E.wantsLiveClock("ساعت"), true);
  assert.equal(E.wantsLiveClock("ساعت چنده"), true);
  assert.equal(E.MAGICBOX_MAX_CELLS, Infinity);
});

test("هدر: هر دو برچسب («گفت‌وگو» و «فرمان صوتی») در همهٔ عرض‌ها دیده می‌شوند", () => {
  const css = readFileSync(new URL("../assets/css/app.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /aop-ai-header-label\{display:none/, "برچسب «گفت‌وگو» نباید در هیچ عرضی پنهان شود");
  assert.doesNotMatch(css, /aop-voice-header-label\{display:none/, "برچسب «فرمان صوتی» نباید پنهان شود");
  // نه هم پنهان‌شدن با !important، نه پنهان‌کردن کل چیپ
  assert.doesNotMatch(css, /aop-ai-header-trigger\{display:none/, "چیپ «گفت‌وگو» نباید پنهان شود");
  // اندازه‌ها باید متناسب باشند: پدینگ افقی + آیکن ثابت + فاصله
  const vAt = css.indexOf("aop-voice-header-trigger{gap:");
  assert.ok(vAt > 0, "قاعدهٔ ریسپانسیو دکمهٔ صوتی پیدا نشد");
  const vRule = css.slice(vAt, css.indexOf("}", vAt));
  assert.match(vRule, /padding-inline:[6-9]px/, "پدینگ افقی دکمه باید ۶ تا ۹px باشد، نه ۱-۲px");
  assert.match(vRule, /gap:[3-6]px/, "فاصلهٔ آیکن و متن باید منطقی باشد");
  // و نسخهٔ زیر ۳۵۹px هم نباید پدینگ را له کند
  const narrow = css.indexOf("@media(max-width:359px)");
  assert.ok(narrow > 0, "قاعدهٔ زیر ۳۵۹px پیدا نشد");
  const narrowBlock = css.slice(narrow, css.indexOf("/* نوار بالا", narrow));
  assert.match(narrowBlock, /aop-voice-header-trigger\{padding-inline:[5-9]px/, "در باریک‌ترین عرض هم پدینگ حفظ شود");
});

test("هدر: چیپ گفت‌وگو به شکل «Chat | آیکون» رندر می‌شود", () => {
  const src = readFileSync(new URL("../assets/js/app.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /aop-ai-chip-bracket/, "براکت‌های [ ] نباید برگردند");
  assert.match(
    src,
    /aop-ai-header-label",children:"Chat"\}\),\(0,S\.jsx\)\("span",\{className:"aop-ai-header-divider","aria-hidden":"true"\}\),\(0,S\.jsx\)\(In,\{size:16,className:"aop-ai-chip-icon"\}\)/,
    "ترتیب باید Chat، جداکننده، آیکن باشد"
  );
});

test("دکمهٔ فرمان صوتی: برچسب همیشه دیده می‌شود", () => {
  const css = readFileSync(new URL("../assets/css/app.css", import.meta.url), "utf8");
  // قاعدهٔ قدیمی زیر ۴۲۰px برچسب را پنهان می‌کرد
  assert.doesNotMatch(
    css,
    /aop-voice-header-label\{display:none/,
    "برچسب «فرمان صوتی» نباید در هیچ عرضی پنهان شود"
  );
  assert.match(css, /aop-voice-header-label\{display:inline/);
});

test("دکمهٔ فرمان صوتی: کلید دوحالته بدون بازکردن پنلِ کنترل در حالت عادی", () => {
  const src = readFileSync(new URL("../assets/js/voice-control.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../assets/css/voice-control.css", import.meta.url), "utf8");
  const start = src.indexOf("window.addEventListener('aop:voice-open'");
  const end = src.indexOf("$('.vc-close').addEventListener", start);
  assert.ok(start >= 0 && end > start, "شنوندهٔ aop:voice-open پیدا نشد");
  const body = src.slice(start, end);
  assert.match(body, /stop\(/, "کلیک دوم باید شنیدن را خاموش کند");
  assert.match(body, /start\(\)/, "کلیک اول باید شنیدن را روشن کند");
  assert.match(body, /consent\.hidden\s*=\s*true/, "رضایت‌نامهٔ قبلی باید بسته شود");
  assert.doesNotMatch(body, /openVoicePanel\(\)/, "فعال‌سازی عادی نباید پنل کنترل را باز کند");
  assert.match(src, /function openVoicePanel\(\)[\s\S]*?panel\.showModal\(\)/, "پنل صریح کنترل باید در top layer باشد");
  assert.match(src, /function closeVoicePanel\(\)[\s\S]*?panel\.close\(\)/, "پنل باید با API بومی بسته شود");
  assert.doesNotMatch(body, /consent\.hidden\s*=\s*false/, "رضایت میکروفون فقط از مسیر مجوز صریح باز می‌شود");
  assert.match(src, /role="dialog" aria-modal="true" aria-labelledby="vc-panel-title"/, "پنل fallback باید معنای دیالوگ داشته باشد");
  assert.match(css, /\.vc-panel\{[^}]*position:fixed;inset:0;margin:auto;[^}]*height:fit-content/, "پنل fallback با اندازهٔ محتوا وسط viewport قرار می‌گیرد");
  assert.match(css, /max-height:min\(82dvh,720px\)/, "پنل کنترل نباید تمام‌قد شود");
});
