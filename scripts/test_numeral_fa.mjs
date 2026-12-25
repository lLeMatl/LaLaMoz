/* ارقام فارسی در همهٔ اعداد نمایشی — تست قفل‌کننده
 *
 * قاعدهٔ محصول: هر عددی که کاربر می‌بیند فارسی است. پیش از این هر کامپوننت
 * خودش رقم را تبدیل می‌کرد و نتیجه این بود که بعضی صفحه‌ها (خانه، بازیکن،
 * تنظیمات) همه‌جا رقم لاتین داشتند.
 *
 * این تست سه چیز را می‌سنجد:
 *   ۱) وجود و درستی مبدل (toFa): رقم، ممیز، و idempotent بودن.
 *   ۲) رفتار مبدل روی DOM: فقط `.num`، هرگز input/textarea، هرگز `.tech`.
 *   ۳) بارگذاری مبدل پیش از app.js در index.html (بدون آن، هیچ تبدیلی نیست).
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const ROOT = new URL('..', import.meta.url);
const src = readFileSync(new URL('assets/js/numeral-fa.js', ROOT), 'utf8');
const html = readFileSync(new URL('index.html', ROOT), 'utf8');
const commitmentSrc = readFileSync(new URL('assets/js/commitment-daily.js', ROOT), 'utf8');
const quickAccessSrc = readFileSync(new URL('assets/js/quick-access.js', ROOT), 'utf8');

/* ── ۱) خود مبدل ── */
const sandbox = { document: undefined, addEventListener() {}, setTimeout, clearTimeout, setInterval, clearInterval };
const win = { addEventListener() {}, document: { readyState: 'complete', querySelectorAll: () => [], documentElement: {} } };
const fn = new Function('window', 'document', 'setInterval', 'clearInterval',
  `${src.replace(/typeof window !== 'undefined' \? window : globalThis/, 'window')};
   return window.AOPNumeralFa;`);
const api = fn(win, win.document, setInterval, clearInterval);

assert.ok(api && typeof api.toFa === 'function', 'numeral-fa must expose toFa');
assert.equal(api.toFa('123'), '۱۲۳', 'digits must map 1:1');
assert.equal(api.toFa('0'), '۰');
assert.equal(api.toFa('2026'), '۲۰۲۶');
assert.equal(api.toFa('12.5'), '۱۲٫۵', 'latin decimal point becomes Persian decimal');
assert.equal(api.toFa('پایان.'), 'پایان.', 'a full stop is not a decimal point');
assert.equal(api.toFa(api.toFa('42')), '۴۲', 'conversion must be idempotent');
assert.equal(api.toFa('XP 1 / 30'), 'XP ۱ / ۳۰', 'mixed Persian/latin text keeps latin words');

/* ── ۲) رفتار روی DOM (fake، بدون browser) ── */
function fakeEl({ cls = '', text = '', tag = 'SPAN', parents = [] }) {
  const node = { nodeType: 3, nodeValue: text, parentElement: null };
  const el = {
    nodeType: 1, tagName: tag, className: cls,
    get matches() { return (sel) => sel === '.num' ? /\bnum\b/.test(cls) : false; },
    parentElement: parents[0] || null,
    ownerDocument: fakeEl.doc,
    querySelectorAll: () => [],
  };
  node.parentElement = el;
  el._nodes = [node];
  return el;
}
fakeEl.doc = {
  createTreeWalker(el) {
    const nodes = el._nodes;
    let i = -1;
    return { nextNode: () => (++i < nodes.length ? nodes[i] : null) };
  },
};
const numEl = fakeEl({ cls: 'num text-ink', text: '0 / 2200 kcal' });
assert.equal(api.localizeElement(numEl), true, '.num must be converted');
assert.equal(numEl._nodes[0].nodeValue, '۰ / ۲۲۰۰ kcal');

const techEl = fakeEl({ cls: 'tech text-[12px]', text: '7-DAY CHART' });
assert.equal(api.localizeElement(techEl), false, 'tech labels must stay latin');
assert.equal(techEl._nodes[0].nodeValue, '7-DAY CHART');

const inputChild = fakeEl({ cls: 'num', text: '09123456789', tag: 'SPAN' });
inputChild.parentElement = { nodeType: 1, tagName: 'TEXTAREA', matches: (s) => s.includes('textarea'), parentElement: null };
assert.equal(api.localizeElement(inputChild), false, 'content inside a textarea must never be rewritten');
assert.equal(inputChild._nodes[0].nodeValue, '09123456789');

/* ── ۳) بارگذاری پیش از app.js ── */
/* فقط تگ‌های <script> سنجیده می‌شوند؛ <link rel=preload> می‌تواند زودتر باشد. */
const iNum = html.indexOf('<script src="./assets/js/numeral-fa.js');
const iApp = html.indexOf('<script src="./assets/js/app.js');
assert.ok(iNum > 0, 'numeral-fa.js must be referenced from index.html');
assert.ok(iNum < iApp, 'numeral-fa.js must load before app.js');

/* مصرف‌کنندگان باید از APIهای واقعاً منتشرشده استفاده کنند؛ نام‌های قدیمی silently fall back می‌کردند. */
assert.match(commitmentSrc, /AOPNumeralFa\.toFa/, 'commitment UI must use the numeral API that is actually exported');
assert.doesNotMatch(commitmentSrc, /AOPNumber\b/, 'commitment UI must not reference the nonexistent AOPNumber global');
assert.match(quickAccessSrc, /root\.AOP\s*&&\s*typeof root\.AOP\.go/, 'quick access must use the app navigation API');
assert.doesNotMatch(quickAccessSrc, /AOPNavigate\b/, 'quick access must not reference the nonexistent AOPNavigate global');

/* نگهبان ناوبری: بدون آن، مسیرهای SPA بعد از موج اول رقم لاتین نشان می‌دهند */
assert.match(src, /hashchange/, 'numeral-fa must re-run on SPA navigation');
assert.match(src, /MutationObserver/, 'numeral-fa must observe late renders');

console.log('Persian numerals: OK — ۱۲۳ not 123, tech labels untouched, inputs never rewritten');
