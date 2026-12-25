/* تست منطق موتور گفت‌وگوی صوتی (بدون میکروفون / وحی‌اس‌پی / شبکه).
 * اجرا: node scripts/test_voice_converse.mjs
 * موتور با mock کردنِ stt/chat/tts و محیطِ مرورگر، از نظر رفتار تأیید می‌شود.
 */
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import assert from 'assert';

/* This repo ships a temporary package.json with "type":"module" for the ESM test pass,
 * so a .js file cannot be require()d there. Load the browser file the way a <script>
 * does (a plain function scope with a `module` shim) — no bundler, no globals leak. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(ROOT, 'assets/js/voice-converse.js'), 'utf8');
const mod = { exports: {} };
new Function('module', 'exports', 'window', source)(mod, mod.exports, undefined);
const { createVoiceConverse, collectSentences, hasStopPhrase } = mod.exports;

let passed = 0;
let failed = 0;
function ok(name, cond) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name); }
}

console.log('۱) تقسیم جملات (فارسی + انگلیسی + نویسه‌های پایانی)');
{
  const buf = 'سلام. چطوری؟ من خوبم! حالا بگو.';
  const r = collectSentences(buf, 0);
  ok('۴ جمله تشخیص داده شد', r.sentences.length === 4);
  ok('اولین جمله «سلام.» است', r.sentences[0] === 'سلام.');
  ok('spokenEnd به انتهای بافر رسید', r.spokenEnd === buf.length);
}
{
  // جملهٔ ناتمام نباید برگردانده شود
  const buf = 'این یک جمله کامل است. و این ناتمام';
  const r = collectSentences(buf, 0);
  ok('فقط جملهٔ کامل برگشت', r.sentences.length === 1 && r.sentences[0] === 'این یک جمله کامل است.');
  ok('spokenEnd پس از نقطه است', r.spokenEnd === 'این یک جمله کامل است.'.length);
}
{
  // پیشروی از وسط (جلوگیری از تکرار)
  const buf = 'اول. دوم. سوم.';
  const s1 = collectSentences(buf, 0);
  const s2 = collectSentences(buf, s1.spokenEnd);
  ok('پیشروی دوباره جمله‌ای تکراری نمی‌سازد', s2.sentences.length === 0);
}

console.log('۲) عبارت‌های توقف');
ok('«توقف شنیدن» شناخته شد', hasStopPhrase('لطفاً توقف شنیدن'));
ok('متن معمولی توقف نیست', !hasStopPhrase('امروز چطوری'));

console.log('۳) هم‌پوشانی TTS: هر جمله به‌محض تکمیل سنتز می‌شود');
{
  const ttsCalls = [];
  const engine = createVoiceConverse({
    stt: async () => 'یک سؤال دارم.',
    chat: (messages, hooks) => {
      const pieces = ['جواب ', 'اول این است. ', 'جواب ', 'دوم این است. ', 'و آخر.'];
      for (const p of pieces) hooks.onDelta(p);
      return Promise.resolve();
    },
    tts: async (text) => { ttsCalls.push(text); return new ArrayBuffer(8); },
  });
  engine.active = true;
  engine._recToken = 1;
  engine.state = 'recording';
  let spoke = 0;
  engine.on('speak', () => spoke++);

  // شبیه‌سازی پایان یک جمله از سوی کاربر
  engine._test.onUtterance({ size: 500, type: 'audio/webm' }, engine._recToken);

  await new Promise((r) => setTimeout(r, 50));
  ok('حداقل ۳ جمله برای پخش صف‌بندی شد', ttsCalls.length >= 3);
  ok('رویداد speak برای هر جمله پخش شد', spoke >= 3);
  ok('متن اولیهٔ سنتز «جواب اول این است.» بود', ttsCalls[0].indexOf('جواب') === 0);
  ok('آخرین جملهٔ ناتمام هم تخلیه شد', ttsCalls[ttsCalls.length - 1].indexOf('آخر') >= 0);
  engine.stop();
}

console.log('۴) قطع مکالمه (barge-in): لغو جریان LLM و شروع ورودی جدید');
{
  let aborted = false;
  const engine = createVoiceConverse({
    stt: async () => 'حرف جدید.',
    chat: (messages, hooks) => {
      return new Promise((resolve) => {
        // شبیه‌سازی جریانی که هنوز تمام نشده → باید با barge-in لغو شود
        hooks.onDelta('در حال فکر کردن');
        hooks._setAbort({ abort() { aborted = true; } });
        engine._pendingResolve = resolve; // برای تست دستی آزاد نمی‌کنیم
      });
    },
    tts: async () => new ArrayBuffer(8),
  });
  engine.active = true;
  engine._recToken = 1;
  engine.state = 'recording';
  engine._stream = { getTracks: () => [{ stop() {} }] }; // برای beginRecording در barge-in

  engine._test.onUtterance({ size: 500, type: 'audio/webm' }, engine._recToken);
  await new Promise((r) => setTimeout(r, 20));
  ok('قبل از قطع، وضعیت speaking است', engine.state === 'speaking');
  engine._test.bargeIn();
  ok('پس از قطع، جریان LLM لغو شد', aborted === true);
  ok('وضعیت پس از قطع به recording/ضبط رفت', engine.state === 'recording' || engine.state === 'listening');
  engine.stop();
}

console.log('۵) شکست STT → بازگشت به گوش‌دادن (بدون خرابی)');
{
  const engine = createVoiceConverse({
    stt: async () => { throw new Error('stt_empty'); },
    chat: async () => {},
    tts: async () => new ArrayBuffer(8),
  });
  engine.active = true;
  engine._recToken = 1;
  engine.state = 'recording';
  let statusSeen = false;
  engine.on('status', () => { statusSeen = true; });
  engine._test.onUtterance({ size: 500, type: 'audio/webm' }, engine._recToken);
  await new Promise((r) => setTimeout(r, 20));
  ok('وضعیت به listening بازگشت', engine.state === 'listening');
  ok('پیام وضعیت نشان داده شد', statusSeen);
  engine.stop();
}

console.log('\nنتیجه: ' + passed + ' موفق، ' + failed + ' ناموفق');
process.exit(failed ? 1 : 0);
