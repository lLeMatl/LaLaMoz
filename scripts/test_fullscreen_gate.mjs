// دروازهٔ تمام‌صفحه: باید یک‌بار بپرسد، جواب را برای همان تب به‌خاطر بسپارد،
// و هرگز در حلقه نیفتد. رگرسیون واقعی‌ای که این فایل می‌گیرد:
// وقتی تمام‌صفحه یک‌بار می‌افتاد (برگشت به تب، توقف خودکار میکروفون، چرخش صفحه)
// دروازه بی‌نهایت بار باز می‌شد و کاربر نمی‌توانست از اپ استفاده کند.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync, existsSync} from "node:fs";

const GATE = new URL("../assets/js/fullscreen-gate.js", import.meta.url).pathname;
const INDEX = new URL("../index.html", import.meta.url).pathname;
const TOUR = new URL("../assets/js/site-tour.js", import.meta.url).pathname;
const DIALOGS = new URL("../assets/js/dialog-accessibility.js", import.meta.url).pathname;
const JSDOM_PATH = process.env.AOP_JSDOM || "/tmp/jsd/pkg/package/lib/api.js";
const hasJsdom = existsSync(JSDOM_PATH);

/* ---------- ایستا: قواعدی که نباید دوباره نقض شوند ---------- */

test("دروازه حافظهٔ عبور دارد و دیگر با هر fullscreenchange بازنویسی نمی‌شود", () => {
  const src = readFileSync(GATE, "utf8");
  assert.match(src, /aop\.fullscreen\.passed\.v1/, "کلید حافظهٔ عبور");
  assert.match(src, /function hasPassed\(\)/, "خواندن حافظه");
  assert.match(src, /function rememberPassed\(\)/, "نوشتن حافظه");
  // علت اصلی حلقه: ریست‌شدن fallback هنگام ورود به fullscreen
  assert.doesNotMatch(
    src,
    /if\s*\(\s*nowFullscreen\s*\)\s*acceptedFallback\s*=\s*false/,
    "نباید acceptedFallback با ورود به fullscreen صفر شود"
  );
  // توقف خودکار میکروفون نباید به‌عنوان «رد کردن» حساب شود
  assert.doesNotMatch(
    src,
    /voiceControlActive\s*&&\s*!active\s*&&\s*!isFullscreen\(\)\s*\)\s*acceptedFallback\s*=\s*true/,
    "توقف میکروفون نباید دروازه را برای همیشه ببندد یا باز کند"
  );
});

test("همیشه راه خروج هست: دکمهٔ دوم روی خود دروازه", () => {
  const src = readFileSync(GATE, "utf8");
  assert.match(src, /id="aop-fullscreen-skip"/, "دکمهٔ «ادامه بدون تمام‌صفحه»");
  assert.match(src, /function continueWithoutFullscreen\(\)/, "هندلر آن");
  assert.match(src, /skipButton\.addEventListener/, "وصل بودن هندلر");
  // کیبورد هم باید به هر دو دکمه برسد
  assert.match(src, /toSkip \? skipButton : enterButton/, "Tab بین دو دکمه می‌چرخد");
  // و استایلش وجود دارد
  const css = readFileSync(new URL("../assets/css/start-choice.css", import.meta.url), "utf8");
  assert.match(css, /\.aop-fs-btn-quiet/, "کلاس دکمهٔ دوم در css");
});

test("مسیر start-choice حذف‌شده دیگر باعث deferral خیالی در گیت نمی‌شود", () => {
  const gate = readFileSync(GATE, "utf8");
  const html = readFileSync(INDEX, "utf8");
  const tour = readFileSync(TOUR, "utf8");
  const dialogs = readFileSync(DIALOGS, "utf8");
  assert.doesNotMatch(gate + html + tour + dialogs,
    /AOP_START_CHOICE_PENDING|whenStartChoiceAnswered|aop-start-choice-active|#aop-start-choice|aop-start-choice/,
    "the removed start-choice flow must not leave stale globals, blockers, or dialog exceptions");
});

test("هر دو صفحهٔ ورودی دروازه را با نسخهٔ جدید بار می‌کنند", () => {
  /* هر دو صفحه باید نسخهٔ یکسانی از fullscreen-gate و start-choice بار کنند؛
     شمارهٔ start-choice را hardcode نمی‌کنیم تا bumpهای هماهنگ فرانت‌اند CI را نشکنند. */
  const gateVersions = [];
  const choiceVersions = [];
  for (const page of ["../index.html", "../aop-entry.html"]) {
    const html = readFileSync(new URL(page, import.meta.url), "utf8");
    const gate = html.match(/fullscreen-gate\.js\?v=(\d+)/);
    assert.ok(gate, `${page}: دروازه بدون cache-buster بار می‌شود`);
    assert.ok(Number(gate[1]) >= 24, `${page}: نسخهٔ دروازه عقب افتاده (v=${gate[1]})`);
    gateVersions.push(gate[1]);
    const choice = html.match(/start-choice\.css\?v=(\d+)/);
    assert.ok(choice, `${page}: start-choice.css بدون نسخه بار می‌شود`);
    choiceVersions.push(choice[1]);
  }
  assert.equal(new Set(gateVersions).size, 1, `دو صفحه نسخهٔ متفاوت دروازه را بار می‌کنند: ${gateVersions}`);
  assert.equal(new Set(choiceVersions).size, 1, `دو صفحه نسخهٔ متفاوت start-choice.css را بار می‌کنند: ${choiceVersions}`);
});

/* ---------- رفتاری: خودِ دروازه در jsdom ---------- */

async function gateRun({api = "works", passed = false, html = INDEX} = {}) {
  const {JSDOM} = await import(JSDOM_PATH);
  const dom = new JSDOM(readFileSync(html, "utf8"), {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: "http://127.0.0.1:8100/index.html",
    beforeParse(w) {
      w.matchMedia = (q) => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, onchange: null, dispatchEvent: () => false });
      w.sessionStorage.setItem("aop.booted", "1");
      if (passed) w.sessionStorage.setItem("aop.fullscreen.passed.v1", "1");
    },
  });
  const w = dom.window, d = w.document, root = d.documentElement;
  delete root.requestFullscreen;
  delete root.webkitRequestFullscreen;
  if (api === "works" || api === "drops") {
    Object.defineProperty(d, "fullscreenElement", { get() { return w.__fs ? root : null; }, configurable: true });
    root.requestFullscreen = function () {
      w.__fs = true;
      d.dispatchEvent(new w.Event("fullscreenchange"));
      return Promise.resolve();
    };
  } else if (api === "refuses") {
    Object.defineProperty(d, "fullscreenElement", { get() { return null; }, configurable: true });
    root.requestFullscreen = function () { return Promise.reject(new TypeError("denied")); };
  }
  w.eval(readFileSync(GATE, "utf8"));
  await new Promise((r) => setTimeout(r, 100));
  const gate = () => d.getElementById("aop-fullscreen-gate");
  const closed = () => !gate() || !gate().classList.contains("is-open");
  const helpers = {
    dom, w, d, closed,
    click(id) { const b = d.getElementById(id); assert.ok(b, `دکمهٔ ${id} نیست`); b.dispatchEvent(new w.MouseEvent("click", {bubbles: true})); },
    dropFullscreen() { w.__fs = false; d.dispatchEvent(new w.Event("fullscreenchange")); },
    reArm() {
      d.dispatchEvent(new w.Event("visibilitychange"));
      w.dispatchEvent(new w.Event("pageshow"));
      w.dispatchEvent(new w.Event("resize"));
    },
  };
  return helpers;
}

test("بازدید تازه: دروازه می‌پرسد و با ورود به تمام‌صفحه می‌بندد", {skip: hasJsdom ? false : "jsdom نیست"}, async () => {
  const g = await gateRun({api: "works"});
  assert.equal(g.closed(), false, "در بازدید تازه باید باز باشد");
  g.click("aop-fullscreen-enter");
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(g.closed(), true, "بعد از ورود باید بسته شود");
  g.dom.window.close();
});

test("رگرسیون اصلی: افتادن تمام‌صفحه دیگر دروازه را برنمی‌گرداند", {skip: hasJsdom ? false : "jsdom نیست"}, async () => {
  const g = await gateRun({api: "works"});
  g.click("aop-fullscreen-enter");
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(g.closed(), true);

  for (let i = 1; i <= 3; i++) {
    g.dropFullscreen();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(g.closed(), true, `افتادن ${i} نباید دروازه را باز کند`);
    g.reArm();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(g.closed(), true, `رویدادهای برگشت ${i} نباید دروازه را باز کنند`);
  }
  g.dom.window.close();
});

test("توقف خودکار میکروفون کاربر را پشت دروازه حبس نمی‌کند", {skip: hasJsdom ? false : "jsdom نیست"}, async () => {
  const g = await gateRun({api: "works"});
  g.click("aop-fullscreen-enter");
  await new Promise((r) => setTimeout(r, 120));
  // اپ میکروفون را روشن می‌کند، بعد خودش روی hidden خاموشش می‌کند
  g.w.dispatchEvent(new g.w.CustomEvent("aop:voice-control", {detail: {active: true}}));
  g.w.dispatchEvent(new g.w.CustomEvent("aop:voice-control", {detail: {active: false}}));
  await new Promise((r) => setTimeout(r, 80));
  g.dropFullscreen();
  g.reArm();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(g.closed(), true, "بعد از چرخهٔ میکروفون نباید گیر کند");
  g.dom.window.close();
});

test("اگر مرورگر همیشه رد کند، دکمهٔ دوم راه خروج می‌دهد", {skip: hasJsdom ? false : "jsdom نیست"}, async () => {
  const g = await gateRun({api: "refuses"});
  g.click("aop-fullscreen-enter");
  await new Promise((r) => setTimeout(r, 1800));
  assert.equal(g.closed(), true, "بعد از رد شدن باید ببندد");
  g.dom.window.close();

  const g2 = await gateRun({api: "refuses"});
  g2.click("aop-fullscreen-skip");
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(g2.closed(), true, "دکمهٔ دوم باید فوراً ببندد");
  g2.reArm();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(g2.closed(), true, "و دیگر برنگردد");
  g2.dom.window.close();
});

test("مرورگر بدون Fullscreen API (iOS) هرگز دروازه نمی‌بیند", {skip: hasJsdom ? false : "jsdom نیست"}, async () => {
  const g = await gateRun({api: "missing"});
  assert.equal(g.closed(), true);
  g.dom.window.close();
});

test("در همان تب، بازکردن دوباره صفحه دروازه را برنمی‌گرداند", {skip: hasJsdom ? false : "jsdom نیست"}, async () => {
  const g = await gateRun({api: "works", passed: true});
  assert.equal(g.closed(), true, "عبور ذخیره‌شده باید احترام ببیند");
  g.dom.window.close();
});

test('fullscreen requests hidden browser/system navigation when supported',()=>{
  const src=readFileSync(GATE,'utf8');
  assert.ok(src.includes("method.call(root, { navigationUI: 'hide' })"));
});
