/* تست صدای برنامهٔ تمرین با وزن بدن:
   «جمله فارسی، نام حرکت انگلیسی».

   - `cueFor('start', 'fa', …)` باید جملهٔ فارسی با نام انگلیسی حرکت بسازد.
   - نسخهٔ خواندنی (`{voice:true}`) عدد/واحد را واژه‌ای می‌کند تا با نام انگلیسی
     «۳۰» به‌صورت «thirty» خوانده نشود.
   - `coachRuns` جمله را به بازه‌های فارسی/انگلیسی می‌شکند.
   - موتور صدا (`AopTTS`) برای هر بازه زبان همان بازه را به `speechSynthesis`
     می‌دهد؛ یعنی نام حرکت با صدای انگلیسی و بقیهٔ جمله با صدای فارسی خوانده
     می‌شود، در یک جمله و بدون قطع‌شدن جلسه.

   اجرا: node scripts/test_workout_voice_language.mjs
*/
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../assets/js/aop-workout.js', import.meta.url), 'utf8');

/* ── Minimal DOM/browser stub: only what aop-workout.js touches at load ── */
const listeners = {};
const spoken = [];
class Utterance {
  constructor(text) { this.text = text; this.lang = ''; this.voice = null; }
}
const voices = [
  { lang: 'fa-IR', name: 'Persian Voice' },
  { lang: 'en-US', name: 'English Voice' },
];
const window = {
  addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
  removeEventListener: () => {},
  dispatchEvent: () => true,
  matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { href: 'http://127.0.0.1/', hash: '', pathname: '/' },
  setTimeout, clearTimeout, setInterval, clearInterval,
  SpeechSynthesisUtterance: Utterance,
  speechSynthesis: {
    getVoices: () => voices,
    addEventListener() {},
    speak(u) { spoken.push({ text: u.text, lang: u.lang, voice: u.voice && u.voice.name }); setTimeout(() => u.onend && u.onend(), 0); },
    cancel() {},
    pause() {}, resume() {},
    speaking: false, paused: false, pending: false,
  },
  AopWorkoutData: { exercises: {}, plans: {} },
  AopWorkoutLottie: {},
  navigator: { vibrate() {} },
  AopValidateTool: () => {},
};
/* React only has to exist before the module starts; these views are never rendered here. */
const identityHook = (value) => value;
window.React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: identityHook,
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useReducer: (reducer, initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useMemo: (fn) => fn(),
};
window.ReactDOM = { createRoot: () => ({ render() {} }) };
window.window = window;
window.document = {
  readyState: 'complete',
  addEventListener: () => {},
  removeEventListener: () => {},
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: () => null,
  createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }),
  head: { appendChild() {} },
  body: { appendChild() {}, classList: { add() {}, remove() {} } },
  documentElement: { classList: { add() {}, remove() {} } },
  cookie: '',
};
const sandbox = { window, document: window.document, navigator: window.navigator, console, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, Promise, Math, Date, JSON, Intl, URL, Blob, fetch: async () => { throw new Error('no network in this test'); } };
sandbox.React = window.React;
sandbox.ReactDOM = window.ReactDOM;
sandbox.globalThis = sandbox;
sandbox.self = window;
vm.createContext(sandbox);
vm.runInContext(source, sandbox);

const W = window.AopWorkout;
assert(W, 'aop-workout.js must expose window.AopWorkout');
assert(typeof W.cueFor === 'function');
assert(typeof W.coachRuns === 'function');
assert(typeof W.coachNumberWords === 'function');

const plank = { id: '3', en: 'PLANK', fa: 'پلانک' };
const sitUps = { id: '2', en: 'SIT-UPS', fa: 'دراز و نشست' };
const incline = { id: '99', en: 'INCLINE PUSH-UPS', fa: 'شنا سوئدی شیب‌دار' };

/* ── ۱) جمله فارسی + نام انگلیسی ── */
const start = W.cueFor('start', 'fa', { ex: sitUps, isTime: false, count: 12, phase: 1 });
assert.match(start, /شروع می‌کنیم/);
assert.match(start, /SIT-UPS/, 'the movement name must stay English');
assert.doesNotMatch(start, /دراز و نشست/, 'the Persian movement name must not be spoken');
assert.match(start, /تکرار/);
const next = W.cueFor('next', 'fa', { ex: plank, isTime: true, count: 30, phase: 0 });
assert.match(next, /PLANK/);
assert.match(next, /تمرین بعدی/);
const spaced = W.cueFor('start', 'fa', { ex: incline, isTime: true, count: 45, phase: 2 });
assert.match(spaced, /INCLINE PUSH-UPS/, 'multi-word Latin names survive intact');
assert.match(spaced, /۴۵ ثانیه/);

/* ── ۲) نسخهٔ خواندنی: عدد و واحد واژه‌ای ── */
const voiced = W.cueFor('start', 'fa', { ex: plank, isTime: true, count: 30, phase: 0 }, { voice: true });
assert.match(voiced, /سی ثانیه/, 'numbers must be Persian words when the cue is spoken');
assert.doesNotMatch(voiced, /۳۰/);
const voicedReps = W.cueFor('next', 'fa', { ex: sitUps, isTime: false, count: 12, phase: 0 }, { voice: true });
assert.match(voicedReps, /دوازده تکرار/);
const rest = W.cueFor('rest', 'fa', { rest: 25 }, { voice: true });
assert.match(rest, /آفرین/);
assert.match(rest, /بیست و پنج ثانیه/);
assert.equal(W.coachNumberWords(0), 'صفر');
assert.equal(W.coachNumberWords(7), 'هفت');
assert.equal(W.coachNumberWords(19), 'نوزده');
assert.equal(W.coachNumberWords(21), 'بیست و یک');
assert.equal(W.coachNumberWords(100), 'صد');
assert.equal(W.coachNumberWords(200), 'دویست');
assert.equal(W.coachNumberWords(345), 'سیصد و چهل و پنج');
assert.equal(W.coachNumberWords(999), 'نهصد و نود و نه');

/* ── ۳) شکستن جمله به بازه‌های زبانی ── */
const runs = W.coachRuns(voiced);
/* بازه‌ها از realm دیگری می‌آیند، پس با JSON مقایسه می‌شوند (prototype مشترک نیست). */
const langs = (list) => JSON.stringify(list.map((r) => r.lang));
assert.equal(langs(runs), langs([{ lang: 'fa' }, { lang: 'en' }, { lang: 'fa' }]), 'Persian / English name / Persian');
assert.equal(runs[1].text, 'PLANK');
assert.match(runs[0].text, /شروع می‌کنیم/);
assert.match(runs[2].text, /سی ثانیه/);
const spaceRuns = W.coachRuns(spaced);
assert.equal(langs(spaceRuns), langs([{ lang: 'fa' }, { lang: 'en' }, { lang: 'fa' }]));
assert.equal(spaceRuns[1].text, 'INCLINE PUSH-UPS');
/* نام فارسی حرکت هم اگر روزی انگلیسی نبود، جمله نمی‌شکند */
assert.equal(langs(W.coachRuns('سلام دنیا')), langs([{ lang: 'fa' }]));

/* ── ۴) موتور صدا: هر بازه با زبان خودش ── */
const tts = W.tts;
assert.equal(typeof tts.say, 'function');
assert.equal(tts.canUseDevice('fa'), true);
tts.say(voiced, { lang: 'fa', segments: runs });
const deadline = Date.now() + 4000;
while ((tts.busy || tts.queue.length) && Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 20));
}
assert(spoken.length >= 3, `expected at least three utterances, got ${spoken.length}: ${JSON.stringify(spoken)}`);
const faRuns = spoken.filter((s) => /[\u0600-\u06ff]/.test(s.text));
const enRuns = spoken.filter((s) => /PLANK/.test(s.text));
assert(faRuns.length >= 2, 'the Persian sentence must be spoken');
assert(enRuns.length === 1, 'the Latin name must be spoken exactly once');
assert.equal(enRuns[0].lang, 'en-US', 'the movement name must use the English voice');
assert.equal(enRuns[0].voice, 'English Voice');
faRuns.forEach((s) => {
  assert.equal(s.lang, 'fa-IR', `Persian run got the wrong language: ${JSON.stringify(s)}`);
  assert.equal(s.voice, 'Persian Voice');
});

/* ── ۵) حالت انگلیسیِ کامل (تنظیم زبان صدا) دست‌نخورده می‌ماند ── */
const enCue = W.cueFor('start', 'en', { ex: plank, isTime: true, count: 30, phase: 0 }, { voice: true });
assert.match(enCue, /PLANK/);
assert.match(enCue, /30 seconds/);

/* ── ۶) نقاط اتصال در کد: speakCue بازه‌ها را می‌فرستد و شبیه‌سازی هم همین مسیر ── */
assert.match(source, /tts\.say\(text, \{ lang, segments, onStart: anim \? kick : null \}\)/);
assert.match(source, /segments: coachRuns\(cue\)/);
assert.match(source, /speakCue\(cueFor\(c\.type, lang, info, \{ voice: true \}\), !!c\.anim\)/);

console.log('workout coach voice: Persian sentences with English movement names — OK');
