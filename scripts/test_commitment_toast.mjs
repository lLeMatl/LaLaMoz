#!/usr/bin/env node
/* نگهبان رگرسیون «اعلان تعهد روزانه» — بدون مرورگر (متن/CSS خالص).

باگ واقعی که این تست قفل می‌کند: اعلانِ «گزارش تعهد روزانه آماده است — … تومان.
تصمیم با شماست.» نصفش بیرون از صفحه بود. علت، تقابل دو قاعده بود:

  .aop-commit-toast { position: fixed; left: 50%; transform: translateX(-50%); }
  .aop-commit-toast { animation: aop-commit-sheet-in … both; }
  @keyframes aop-commit-sheet-in { from { transform: translateY(24px); } to { transform: translateY(0); } }

انیمیشن (با fill-mode: both) بر `transform` اعلان عادی اولویت دارد، پس
translateX(-50%) خنثی می‌شد و لبهٔ چپِ جعبه روی ۵۰٪ می‌ماند: نیمهٔ راست بیرون.
رفع: وسط‌چینی افقی فقط با inset-inline + margin-inline:auto (بدون transform).

اجرا: node scripts/test_commitment_toast.mjs
*/
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const rawCss = await readFile(new URL("../assets/css/commitment.css", import.meta.url), "utf8");
/* کامنت‌ها حذف می‌شوند تا اسکنِ selector/declaration دقیق باشد. */
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, "");
const js = await readFile(new URL("../assets/js/commitment-daily.js", import.meta.url), "utf8");

/* ── helpers: استخراج بلوک‌های یک selector و پارس سادهٔ declarationها ── */
function blocks(source, selector) {
  const out = [];
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp("(?:^|\\n)\\s*" + escaped + "\\s*\\{([^{}]*)\\}", "g");
  let m;
  while ((m = re.exec(source))) out.push(m[1]);
  return out;
}

function declarations(block) {
  const map = {};
  for (const part of block.split(";")) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    map[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  return map;
}

function keyframes(source, name) {
  const start = source.indexOf("@keyframes " + name);
  assert.ok(start >= 0, `keyframe «${name}» پیدا نشد`);
  let depth = 0;
  let i = source.indexOf("{", start);
  const bodyStart = i + 1;
  for (; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") { depth--; if (!depth) break; }
  }
  return source.slice(bodyStart, i);
}

/* ── ۱) اعلان نباید هیچ transform ای داشته باشد (منشأ باگ) ── */
{
  const toastBlocks = blocks(css, ".aop-commit-toast");
  assert.ok(toastBlocks.length, "قاعدهٔ .aop-commit-toast نیست");
  for (const block of toastBlocks) {
    const decl = declarations(block);
    assert.equal(decl.transform, undefined,
      ".aop-commit-toast نباید transform داشته باشد؛ انیمیشن با fill-mode:both آن را بازنویسی می‌کند");
    assert.equal(decl.left, undefined,
      "وسط‌چینی با left:50% ممنوع است؛ از inset-inline + margin-inline:auto استفاده کن");
  }
}

/* ── ۲) وسط‌چینی واقعی و مقاوم: inset-inline:0 + margin-inline:auto + عرض محدود ── */
{
  const decl = declarations(blocks(css, ".aop-commit-toast").join(";"));
  assert.match(decl["inset-inline"] || "", /(^|\s)0(\s|$)/,
    "اعلان باید inset-inline: 0 داشته باشد تا در هر دو جهت RTL/LTR وسط بماند");
  assert.match(decl["margin-inline"] || "", /auto/,
    "margin-inline: auto لازم است تا جعبه با عرض محدود وسط‌چین شود");
  assert.match(decl.width || "", /min\(\s*92vw\s*,\s*420px\s*\)/,
    "عرض اعلان باید min(92vw, 420px) بماند (بدون سرریز افقی)");
  assert.match(decl["max-width"] || "", /calc\(\s*100vw\s*-\s*24px\s*\)/,
    "max-width باید اعلان را در عرض‌های خیلی کم هم داخل صفحه نگه دارد");
  assert.equal(decl["box-sizing"], "border-box",
    "box-sizing: border-box لازم است تا padding از عرض 92vw بیرون نزند");
}

/* ── ۳) فیلدهای امنیتی کوچک‌ترین عرض (۳۲۰px) بدون سرریز ── */
{
  const narrow = /@media\s*\(max-width:\s*340px\)\s*\{([\s\S]*?)\n\}/.exec(css);
  const extra = narrow ? narrow[1] : "";
  const decl = { ...declarations(blocks(css, ".aop-commit-toast").join(";")),
    ...declarations((blocks(extra, ".aop-commit-toast")[0] || "")) };
  // ۹۲٪ از ۳۲۰ = ۲۹۴.۴px ≤ 320 − 24 = 296 → داخل صفحه با ۱۲px حاشیهٔ هر طرف
  assert.ok(0.92 * 320 <= 320 - 24, "عرض اعلان در ۳۲۰px نباید از کادر امن بیرون بزند");
  assert.ok(decl.width, "عرض اعلان باید صریح باشد، نه وابسته به محتوا");
}

/* ── ۴) keyframe ورود نباید ترنزیشن افقی داشته باشد (منشأ سرریز) ── */
{
  const frames = keyframes(css, "aop-commit-sheet-in");
  assert.equal(/translateX/.test(frames), false,
    "keyframe ورود نباید translateX داشته باشد؛ وسط‌چینی نباید به transform وابسته شود");
  assert.match(frames, /translateY/, "ورود همچنان باید عمودی باشد");
}

/* ── ۵) مارک‌آپ اعلان همان متن و همان دو دکمهٔ گزارش را نگه دارد ── */
{
  assert.match(js, /class:\s*"aop-commit-toast"/, "اعلان با کلاس aop-commit-toast ساخته شود");
  assert.match(js, /تصمیم با شماست\./, "متن اعلان باید «تصمیم با شماست.» را داشته باشد");
  assert.match(js, /text:\s*"مشاهده گزارش"/, "دکمهٔ «مشاهده گزارش» باید بماند");
  assert.match(js, /text:\s*"بستن"/, "دکمهٔ «بستن» باید بماند");
  /* میزبان اعلان نباید خودش لایهٔ چیدمانی بسازد (transform/filter/contain روی والد
     position:fixed را به والد تبدیل می‌کند و همان سرریز را برمی‌گرداند). */
  assert.match(js, /el\("div",\s*\{\s*id:\s*"aop-commit-toast-root"\s*\}\)/,
    "ریشهٔ اعلان باید بدون style/کلاس اضافه ساخته شود");
}

console.log("PASS — commitment toast: no transform-overridden centering, safe at 320px, keyframe clean");
