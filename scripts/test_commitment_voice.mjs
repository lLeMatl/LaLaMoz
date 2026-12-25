#!/usr/bin/env node
/* تست «تعهد روزانه ← فرمان صوتی» — بدون نیاز به سرور/مرورگر.
 *
 *  1) عبارت فعال‌سازی «موز قرمز را بردم» → {type:'commitment-open'} (allow-list دقیق).
 *  2) voice-control قرارداد رویداد `aop:commitment-open` را dispatch می‌کند.
 *  3) commitment-daily به همان رویداد گوش می‌دهد و در دورهٔ قفل، پیام به‌روزرسانی را نشان می‌دهد.
 *  4) عبارات دیگر هرگز این نوع را نمی‌سازند (بدون فعال‌سازی تصادفی).
 *
 * اجرا: node scripts/test_commitment_voice.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { normalizeVoice, parseVoiceCommand } from "../assets/js/voice-commands.js";

// ۱) عبارت اصلی + دو واریانت طبیعی
assert.equal(normalizeVoice("موز قرمز را بردم"), "موز قرمز را بردم");
for (const phrase of ["موز قرمز را بردم", "موز قرمز بردم", "من موز قرمز را بردم"]) {
  const cmd = parseVoiceCommand(phrase);
  assert.equal(cmd && cmd.type, "commitment-open", `parse failed for: ${phrase}`);
}

// ۴) جداسازی: سایر فرمان‌ها نباید این نوع را بسازند
for (const other of ["برو بخش ماموریت ها", "موز بخور", "قرمز نیست", "را بردم"]) {
  const cmd = parseVoiceCommand(other);
  assert.notEqual(cmd && cmd.type, "commitment-open", `false positive for: ${other}`);
}

// ۲) voice-control: dispatch رویداد (قرارداد اجرا)
const control = readFileSync(new URL("../assets/js/voice-control.js", import.meta.url), "utf8");
assert.match(control, /command\.type==='commitment-open'/);
assert.match(control, /new CustomEvent\('aop:commitment-open'\)/);

// ۳) commitment-daily: شنوندهٔ رویداد → مسیر قفلِ رابط کاربری
const ui = readFileSync(new URL("../assets/js/commitment-daily.js", import.meta.url), "utf8");
assert.match(ui, /addEventListener\("aop:commitment-open"\s*,\s*open\)/);
assert.match(ui, /var DAILY_COMMITMENT_LOCKED = true/);
assert.match(ui, /function open\(options\)\s*\{\s*if\s*\(DAILY_COMMITMENT_LOCKED\)\s*\{\s*showLockedNotice\(\)/);

console.log(JSON.stringify({
  test: "commitment-voice",
  status: "PASS",
  detail: "phrase→type, event contract, listener present, no false positives",
}));
