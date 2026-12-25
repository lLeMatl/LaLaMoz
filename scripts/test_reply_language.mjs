/* تست قانون زبان پاسخ — پیش‌فرض فارسی، زبان دیگر فقط با درخواست صریح کاربر.
 *
 * این تست سه چیز را ثابت می‌کند:
 *   ۱) `assets/js/reply-lang.js` درست تشخیص می‌دهد (فارسی، انگلیسی، ترجمهٔ عبارت،
 *      درخواست صریح، زبانِ واقعیِ متن برای صدا).
 *   ۲) همان قاعده در همهٔ سطوح وصل است: voice-control، پچ TTS چت، ai-fast-chat،
 *      index.html/aop-entry.html (بارگذاری اسکریپت) و سرور (fa_policy.py +
 *      aiproxy + پرامپت آرمان). هیچ‌جا فهرست زبانِ جدا یا منطق تکراری نمانده باشد.
 *   ۳) خروجی انگلیسیِ جامانده با صدای انگلیسی خوانده می‌شود و پاسخ فارسی با صدای
 *      فارسی — یعنی گفته و پخش‌شدن یک زبان‌اند.
 *
 * اجرا: node scripts/test_reply_language.mjs
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const read = (p) => readFile(new URL('../' + p, import.meta.url), 'utf8');

/* ── ۱) خود قاعده ── */
const source = await read('assets/js/reply-lang.js');
const sandbox = { window: {}, console };
vm.createContext(sandbox);
vm.runInContext(source, sandbox);
const L = sandbox.window.AopReplyLang;
assert(L, 'reply-lang must expose window.AopReplyLang');
assert.equal(sandbox.window.AopLang, L, 'voice-control uses the short AopLang alias');

assert.equal(L.normalize('EN-us'), 'en');
assert.equal(L.normalize(''), 'fa');
assert.equal(L.normalize('fa-IR'), 'fa');

/* پیش‌فرض فارسی — حتی با پیام انگلیسی، واژهٔ خارجی یا جملهٔ مبهم */
for (const text of [
  'سلام، امروز چطوری؟',
  'what time is it',
  'better sleep habits please',
  'سلام، how are you?',
  'یه ماموریت برای امروز بساز',
  'برو به سلامت',
  'برنامه‌ات را توضیح بده',
  'ممنون از راهنماییت',
  'کد را بهینه کن',
  'the report is ready',
]) {
  assert.equal(L.forReply(text), 'fa', `default must stay Persian: ${text}`);
  assert.equal(L.wantsOtherLanguage(text), false, `no language switch expected: ${text}`);
}

/* درخواست صریح → همان زبان، برای گفتن و خواندن */
for (const [text, lang] of [
  ['به انگلیسی جواب بده', 'en'],
  ['لطفا به انگلیسی صحبت کن', 'en'],
  ['انگلیسی صحبت کن', 'en'],
  ['can you answer in English?', 'en'],
  ['توضیح بده in English please', 'en'],
  ['به آلمانی حرف بزن', 'de'],
  ['پاسخ را به فرانسوی بده', 'fr'],
  ['از این به بعد انگلیسی جواب بده', 'en'],
]) {
  assert.equal(L.forReply(text), lang, `explicit request must win: ${text}`);
}

/* ترجمهٔ یک عبارت، درخواست تغییر زبان کل پاسخ نیست */
for (const text of [
  'این جمله را به انگلیسی ترجمه کن: سلام دنیا',
  'ترجمه انگلیسی این کلمه چیه',
  'معنی Hello به فارسی چیه',
]) {
  assert.equal(L.forReply(text), 'fa', `translation of a phrase is not a language switch: ${text}`);
}

/* زبانِ واقعیِ متن — برای انتخاب صدا */
assert.equal(L.languageOf('این یک پاسخ فارسی است که برای شما نوشته شده.'), 'fa');
assert.equal(L.languageOf('برو به سلامت'), 'fa');
assert.equal(L.languageOf('This is an English answer for you, written clearly.'), 'en');
assert.equal(L.languageOf('Das ist eine deutsche Antwort für dich.'), 'de');
assert.equal(L.languageOf('هذا رد باللغة العربية للتوضيح.'), 'ar');
assert.equal(L.languageOf('سلام'), 'fa');
assert.equal(L.locale('fa'), 'fa-IR');

/* قانون پرامپت، هم‌راستا با نسخهٔ سرور */
const policy = L.policy();
assert.match(policy, /فارسی معیار/);
assert.match(policy, /فقط وقتی خودِ کاربر صریحاً درخواست پاسخ به زبان/);

/* ── ۱.۵) رفتار تابع واقعیِ voice-control (نه فقط وجودش) ──
   توابع با brace matching از فایل بیرون کشیده و در vm با یک window تقلبی اجرا می‌شوند؛
   همان کدی که در مرورگر صدا را انتخاب می‌کند. */
function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert(start >= 0, `function ${name} not found`);
  let i = source.indexOf('{', start);
  let depth = 0;
  for (; i < source.length; i++) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') { depth -= 1; if (depth === 0) break; }
  }
  return source.slice(start, i + 1);
}
const voiceSource = await read('assets/js/voice-control.js');
const fnSource = extractFunction(voiceSource, 'replyLanguageOf') + '\n' + extractFunction(voiceSource, 'replyVoiceLanguage');
const voiceSandbox = { window: { AopReplyLang: L }, console };
vm.createContext(voiceSandbox);
vm.runInContext(fnSource + '\nthis.pick = replyVoiceLanguage;', voiceSandbox);
const pick = voiceSandbox.pick;
assert.equal(pick('سلام، چه خبر؟', 'پاسخ فارسی آرمان'), 'fa');
assert.equal(pick('به انگلیسی جواب بده', 'Here is your answer.'), 'en');
assert.equal(pick('قانون زبان چیست؟', 'Here is the English answer you asked for.'), 'en');
assert.equal(pick('سلام', ''), 'fa');
/* بدون ماژول، هرگز به زبان دیگری نمی‌پرد */
const bareSandbox = { window: {}, console };
vm.createContext(bareSandbox);
vm.runInContext(fnSource + '\nthis.pick = replyVoiceLanguage;', bareSandbox);
assert.equal(bareSandbox.pick('به انگلیسی جواب بده', 'Here you go.'), 'fa');

/* ── ۱.۶) رفتار تابع واقعیِ ai-fast-chat: فقط درخواست صریح پرشمی به پرامپت اضافه می‌کند ── */
const fastSource = await read('assets/js/ai-fast-chat.js');
const chatFns = extractFunction(fastSource, 'langApi') + '\n'
  + extractFunction(fastSource, 'replyLang') + '\n'
  + extractFunction(fastSource, 'enforceReplyLanguage');
const chatSandbox = { root: { AopReplyLang: L }, console };
vm.createContext(chatSandbox);
vm.runInContext('(function(root){\n' + chatFns.replace(/function langApi/, 'function langApi').replace(/root\.AopReplyLang \|\| root\.AopLang/, 'root.AopReplyLang || root.AopLang') + '\nthis.apply = enforceReplyLanguage;\n})', chatSandbox)(chatSandbox.root);
const apply = chatSandbox.apply;
const basePayload = () => ({ messages: [{ role: 'system', content: 'تو دستیار فارسی هستی.' }, { role: 'user', content: 'سلام' }] });
let payload = basePayload();
apply(payload, 'سلام، امروز چه خبر؟');
assert.equal(payload.messages[0].content, 'تو دستیار فارسی هستی.', 'Persian request must not touch the prompt');
payload = basePayload();
apply(payload, 'به انگلیسی جواب بده');
assert.match(payload.messages[0].content, /زبان «en»/, 'explicit English request must reach the model');
assert.equal(payload.messages.length, 2, 'no extra message appended; the system prompt is extended');
payload = { messages: [{ role: 'user', content: 'to English please' }] };
apply(payload, 'reply in English please');
assert.equal(payload.messages[0].role, 'system', 'system prompt is created when absent');
assert.match(payload.messages[0].content, /زبان «en»/);

/* ── ۲) سیم‌کشی در همهٔ سطوح ── */
const voice = await read('assets/js/voice-control.js');
const chatTts = await read('assets/js/aop-chat-tts-patch.js');
const fastChat = await read('assets/js/ai-fast-chat.js');
const indexHtml = await read('index.html');
const entryHtml = await read('aop-entry.html');
const serverPolicy = await read('backend/apps/core/fa_policy.py');
const proxy = await read('backend/apps/aiproxy/views.py');
const arman = await read('backend/apps/arman/context.py');

/* voice-control: پاسخ صوتی از قانون مشترک زبان می‌گیرد */
assert(voice.includes("import './reply-lang.js?v=1';"), 'voice-control must load the shared policy');
assert(voice.includes('function replyVoiceLanguage(phrase,reply)'));
assert(voice.includes('replyVoiceLanguage(phrase,data.reply)'));
assert(!voice.includes('requestedReplyVoiceLanguage'), 'the old per-file language table must be gone');
assert(!/rules=\[\s*\[/.test(voice), 'voice-control must not keep its own language rules');

/* پچ TTS چت: صدای پاسخ از قانون + زبان واقعی متن */
assert(chatTts.includes('const langOf = (text, requested)'));
assert(chatTts.includes('window.AopReplyLang'));
assert(!chatTts.includes("settings.ttsLang === 'en'"), 'old UI language setting must not override the policy');
assert(chatTts.includes('lang: langOf(text, lang)'));

/* ai-fast-chat: درخواست صریح به پرامپت اضافه می‌شود، پیش‌فرض دست‌نخورده */
assert(fastChat.includes('function enforceReplyLanguage(payload, userText, decision)'));
assert(fastChat.includes('enforceReplyLanguage(next, userText);'));
assert(fastChat.includes('window.AopReplyLang') || fastChat.includes('root.AopReplyLang'));

/* هر دو صفحه قاعده را قبل از مصرف‌کننده‌ها بارگذاری می‌کنند */
for (const [name, html] of [['index.html', indexHtml], ['aop-entry.html', entryHtml]]) {
  assert(html.includes('assets/js/reply-lang.js?v=1'), `${name} must load reply-lang.js`);
}
const replyAt = indexHtml.indexOf('assets/js/reply-lang.js');
const ttsAt = indexHtml.indexOf('assets/js/aop-chat-tts-patch.js');
const fastAt = indexHtml.indexOf('assets/js/ai-fast-chat.js');
assert(replyAt > 0 && replyAt < ttsAt && replyAt < fastAt, 'policy must load before its consumers');

/* سرور: یک متن، استفاده‌شده در پروکسی؛ و پرامپت آرمان همان قاعده را دارد */
assert(serverPolicy.includes('PERSIAN_LANGUAGE_POLICY'));
assert(serverPolicy.includes('پیش‌فرض فارسی معیار'));
assert(proxy.includes('from apps.core.fa_policy import PERSIAN_LANGUAGE_POLICY, with_persian_policy'));
assert(proxy.includes('_enforce_persian_language_policy(payload)'));
assert(!proxy.includes('_PERSIAN_LANGUAGE_POLICY = ('), 'the proxy must not keep a second copy of the text');
assert(arman.includes('همیشه پاسخ را به فارسی معیار، درست و روان بنویس'));
assert(arman.includes('فقط اگر صریحاً خواست پاسخ یا گفت‌وگو به زبان دیگری باشد'));

/* STT فقط فارسی است و برای هر زبان دیگری ورودی را رد نمی‌کند/عوض نمی‌کند */
const stt = await read('backend/arman_speech/service.py');
assert(stt.includes('language="fa"'), 'local Whisper stays Persian-first');

console.log('reply language: Persian by default, another language only on the user\'s explicit request — OK');
