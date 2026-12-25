/* test_returning_login_gates.mjs — دروازه‌های ورودِ کاربرِ بازگشتی
 *
 * دو دروازهٔ همزمان وجود دارد که سکوت از هم رد نمی‌شوند:
 *   ۱) گیتِ بوتِ index.html (اسکریپت inline، هنگام بارگذاری پوسته)
 *   ۲) گیتِ epoch در backend-sync.js (ensureOnboardingEpoch)
 * بازگشتِ گزارش‌شدهٔ «دکمهٔ ورود و بازیابی اطلاعات» ← state خالی/ناتمام بعد از
 * pull، یعنی دروازهٔ ۱ می‌زند و کاربر به همان صفحهٔ معرفی برمی‌گردد.
 * این تست هر دو دروازه را با اسکریپت/کد واقعیِ همان‌ها می‌سنجد و قراردادِ
 * ورود (بازیابیِ آنبوردینگ‌شده قبل از ریدایرکت) را قفل می‌کند.
 * اجرا: node scripts/test_returning_login_gates.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const entryHtml = readFileSync(resolve(root, 'aop-entry.html'), 'utf8');
const indexHtml = readFileSync(resolve(root, 'index.html'), 'utf8');
const backendSyncSrc = readFileSync(resolve(root, 'assets/js/backend-sync.js'), 'utf8');
const bootMarker = '/* AOP link: route to onboarding until the profile is initialized. */';
const bootSearchMarker = '/* Fade from the onboarding clip into the already-loaded main dashboard. */';
const entryUrlMarker = 'var ENTRY_URL = "./aop-entry.html" + HASH;';
const e1 = indexHtml.indexOf(bootMarker);
const e2 = indexHtml.indexOf(bootSearchMarker);
const e3 = indexHtml.indexOf(entryUrlMarker);
assert.ok(e1 > -1 && e2 > e1, 'boot gate markers present in index.html');
const bootGate = indexHtml.slice(e1, indexHtml.indexOf('</script>', e1));

function bootGateRun(raw, search) {
  const navigations = [];
  vm.runInNewContext(bootGate, {
    location: { search, replace: u => navigations.push(String(u)) },
    localStorage: { getItem: () => raw, setItem() {} },
    HASH: '', URLSearchParams, String, JSON,
  });
  return navigations;
}

const DONE_STATE = JSON.stringify({ v: 1, profile: { name: 'آرمان' }, settings: { onboarded: true } });

// ۱) state آنبوردینگ‌شده → روی index می‌ماند.
assert.deepEqual(bootGateRun(DONE_STATE, ''), [], 'onboarded state keeps the shell');
// ۲) state خالی (سندِ سرور null بعد از pull) → به همان صفحهٔ معرفی برمی‌گردد.
assert.deepEqual(bootGateRun('{}', ''), ['./aop-entry.html'],
  'empty state bounces to the entry screen — the dialog must not send the user here unprepared');
// ۳) state ناتمام (بدون نام/آنبوردینگ) → همچنان برمی‌گردد.
assert.deepEqual(bootGateRun(JSON.stringify({ v: 1, profile: {}, settings: {} }), ''), ['./aop-entry.html'],
  'non-onboarded state bounces');
// ۴) state ناقص/خراب → گیتِ catch هم برمی‌گرداند (نه پوستهٔ خراب).
assert.deepEqual(bootGateRun('{"v":1,', ''), ['./aop-entry.html'],
  'corrupt state bounces instead of booting a broken shell');
// ۵) skip-entry فقط با کوئری صریح → رد می‌شود.
assert.deepEqual(bootGateRun('{}', '?skip-entry=1'), [], 'explicit skip-entry bypass exists');
// قرارداد: نام ENTRY_URL و HASH باید سرِ جای خود باشند (پیوند مودال از همین است).
assert.ok(e1 < e3 && e3 < e2, 'ENTRY_URL constant declared inside the boot gate');

// ۶) دروازهٔ epoch (کد واقعی backend-sync، همان الگوی test_backend_sync):
//    با نشانهٔ ورودِ دیالوگ می‌ماند؛ بدون آن برمی‌گردد و نشانه را تازه می‌کند.
assert.match(backendSyncSrc, /EPOCH_PENDING_LOCAL = ['"]pending-local['"]/, 'pending fallback defined');

function epochRun(withMarker) {
  const navigations = [];
  const map = new Map();
  if (withMarker) map.set('aop.onboarding.epoch.v1', '0a867014298d2012c3224fe4');
  else {
    // حالت بدون نشانه: state قدیمی + یک کلید کهنه تا پاک‌شدنِ قبل از bounce اثبات شود.
    map.set('aop.state.v1', JSON.stringify({ v: 1, profile: { name: 'کاربر قدیمی' } }));
    map.set('aop.chat.v1', JSON.stringify({ chat: [{ role: 'user', content: 'سلام' }] }));
  }
  const store = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
  globalThis.window = globalThis;
  globalThis.localStorage = store;
  globalThis.sessionStorage = store;
  globalThis.location = { pathname: '/index.html', href: 'http://x/index.html', search: '', hash: '', replace: u => navigations.push(String(u)) };
  globalThis.document = { visibilityState: 'visible' };
  globalThis.StorageEvent = class { constructor(type, init) { this.type = type; Object.assign(this, init); } };
  globalThis.dispatchEvent = () => true;
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  delete globalThis.Storage;
  globalThis.AOPApi = {
    isOnline: () => true,
    getState: async () => ({ revision: 41, updated_at: null, data: { v: 1, profile: { name: 'آرمان' }, settings: { onboarded: true }, epoch: 3 } }),
    putState: async () => ({ revision: 42, updated_at: null }),
    getRevision: async () => ({ revision: 41, updated_at: null }),
    getCsrf: () => 'csrf-tok',
    ensureCsrf: async () => 'csrf-tok',
  };
  delete globalThis.AOPAiKey;
  vm.runInThisContext(backendSyncSrc, { filename: 'backend-sync.js' });
  const redirected = globalThis.AOPSync.ensureOnboardingEpoch('0a867014298d2012c3224fe4');
  return {
    navigations, redirected,
    epoch: map.get('aop.onboarding.epoch.v1'),
    reset: map.get('aop.onboarding.resetEpoch.v1'),
    state: map.get('aop.state.v1'),
  };
}

const withMarker = epochRun(true);
assert.deepEqual(withMarker.navigations, [], 'dialog epoch marker keeps the restored shell on index');
assert.equal(withMarker.redirected, false, 'no redirect when the marker already matches the server epoch');
assert.equal(withMarker.epoch, '0a867014298d2012c3224fe4', 'server epoch kept');
const withoutMarker = epochRun(false);
assert.deepEqual(withoutMarker.navigations, ['./aop-entry.html'],
  'without any epoch marker the shell bounces back to the welcome screen (the bug the dialog marker prevents)');
assert.equal(withoutMarker.epoch, undefined, 'reset branch does not adopt the epoch as done — that is the dialog marker job');
assert.equal(withoutMarker.reset, '0a867014298d2012c3224fe4', 'redirect stamps resetEpoch for the next comparison');
assert.ok(withoutMarker.state == null, 'stale local state is cleared before bouncing');

// ۷) قراردادِ دیالوگ: بازیابیِ آنبوردینگ‌شده قبل از هر ریدایرکتی، و پیامِ
//    خطای دقیقِ خودش (نه پیام عمومی «رمز را بررسی کن») وقتی بازیابی شکست خورده.
const handler = entryHtml.match(/\$\("#returningLoginForm"\)\.addEventListener\("submit"[\s\S]*?\n\}\);/);
assert.ok(handler, 'returning login handler present');
const h = handler[0];
const guardIdx = h.indexOf('if (!restored)');
const replaceIdx = h.indexOf('window.location.replace("./index.html")');
assert.ok(guardIdx > -1 && guardIdx < replaceIdx, 'restore guard runs before the redirect');
assert.match(h, /localStorage\.getItem\("aop\.state\.v1"\)/, 'guard reads the same key as the boot gate');
assert.match(h, /s\.settings && s\.settings\.onboarded\) \|\| \(s\.profile && s\.profile\.name\)/,
  'guard uses the same done-condition as the boot gate');
assert.match(h, /throw new Error\("بازیابی انجام نشد[\s\S]{0,220}?شروع مسیر/,
  'unrestored login explains the situation honestly in the dialog');
assert.ok(h.indexOf('passwordField.value = ""') > guardIdx, 'password kept until restore is verified');
assert.match(h, /aop\.onboarding\.epoch\.v1/, 'dialog still marks the epoch before entering the shell');
assert.match(h, /err\.data[\s\S]{0,160}?err\.message/, 'dialog surfaces its precise restore error');

// ۸) سخت‌سازیِ «state بدون نشانه»: هر مسیری که state را می‌نویسد و به پوسته
//    می‌رود، باید همان‌جا pending-local بگذارد تا گیتِ epoch دست‌نخورده را
//    پاک نکند و کاربر را به معرفی برنگرداند (بازگشتِ گزارش‌شده در CI دیده شد:
//    state✅ + epoch=null → appearance → پاک‌شدن → entry).
const pendingWrite = 'localStorage.setItem("aop.onboarding.epoch.v1", "pending-local")';
assert.ok(entryHtml.indexOf(pendingWrite) > -1, 'dialog writes the early pending-local insurance');
assert.ok(entryHtml.indexOf(pendingWrite) < entryHtml.indexOf('window.AOPApi.health(3000)'),
  'insurance is written before the health round-trip can fail or the page close');
assert.match(entryHtml, /localStorage\.setItem\(STATE_KEY, JSON\.stringify\(data\)\)[\s\S]{0,500}?aop\.onboarding\.epoch\.v1/,
  'restoreExistingAccount marks the epoch before routing into the shell');
const entryRestore = readFileSync(resolve(root, 'assets/js/entry-restore.js'), 'utf8');
assert.match(entryRestore, /write\(STATE_KEY, JSON\.stringify\(data\)\)[\s\S]{0,600}?aop\.onboarding\.epoch\.v1/,
  'entry-restore marks the epoch before its auto-restore redirect');
assert.match(entryHtml, /entry-restore\.js\?v=(\d+)/, 'entry-restore cache-busted version present');

console.log('PASS returning-login gates: boot gate + epoch gate behave as documented, dialog guard precedes redirect');
