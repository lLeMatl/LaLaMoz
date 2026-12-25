/* Skeleton loading contract — the loading animation must be professional, cover
   EVERY content block (not just framed cards), and run exactly once per page per
   load: entering shows it once (a refresh replays it), a page shows it only on its
   first visit, and revisits stay clean. Verified against the real app mounted in
   jsdom; skipped when jsdom is not installed (the repository ships no node_modules
   on purpose — same contract as test_boot_placeholder.js). */
import { createRequire } from 'module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'noop.js'));

let JSDOM, requestInterceptor;
{
  const bases = [path.join(ROOT, 'scripts'), ROOT, process.env.AOP_JSDOM_DIR || '/tmp/jsd'];
  let lastErr = null;
  for (const base of bases) {
    try {
      ({ JSDOM, requestInterceptor } = require(path.join(base, 'node_modules', 'jsdom')));
      break;
    } catch (e) { lastErr = e; }
    try {
      ({ JSDOM, requestInterceptor } = require(path.join(base, 'jsdom')));
      break;
    } catch (e) { lastErr = e; }
  }
  if (!JSDOM || typeof requestInterceptor !== 'function') {
    console.log('skeleton loading: SKIPPED (jsdom with requestInterceptor not available'
      + (lastErr ? ': ' + lastErr.code : '') + ')');
    process.exit(0);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, label) {
  const t0 = Date.now();
  for (;;) {
    let v = null;
    try { v = fn(); } catch { /* keep polling */ }
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for: ' + label);
    await sleep(50);
  }
}
const skelClasses = (d) => d.documentElement.className.match(/aop-skel-[a-z]+/g) || [];
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

function makeDom({ booted }) {
  return JSDOM.fromFile(path.join(ROOT, 'index.html'), {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://example.test/index.html?skip-entry=1',
    resources: {
      interceptors: [requestInterceptor((request) => {
        let u;
        try { u = new URL(request.url); } catch { return new Response('', { status: 404 }); }
        if (u.hostname !== 'example.test') return new Response('', { status: 404 });
        const p = path.join(ROOT, decodeURIComponent(u.pathname).replace(/^\//, ''));
        try {
          const fs = require('node:fs');
          if (fs.existsSync(p) && fs.statSync(p).isFile()) {
            const type = p.endsWith('.css') ? 'text/css'
              : p.endsWith('.js') || p.endsWith('.mjs') ? 'application/javascript'
              : p.endsWith('.html') ? 'text/html' : 'application/octet-stream';
            return new Response(fs.readFileSync(p), { headers: { 'Content-Type': type } });
          }
        } catch { /* fall through */ }
        return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
      })],
    },
    beforeParse(w) {
      try {
        w.localStorage.setItem('aop.state.v1', JSON.stringify({ settings: { onboarded: true }, profile: { name: 'x' } }));
        if (booted) w.sessionStorage.setItem('aop.booted', '1');
      } catch { /* storage may be unavailable; the app degrades */ }
      w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
      w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
      w.matchMedia = (q) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false });
      w.scrollTo = () => {};
      w.HTMLElement.prototype.scrollIntoView = function () {};
      w.HTMLCanvasElement.prototype.getContext = () => null;
      if (!w.requestIdleCallback) w.requestIdleCallback = (cb) => w.setTimeout(() => cb({ timeRemaining: () => 5 }), 1);
      w.cancelIdleCallback = (id) => w.clearTimeout(id);
    },
  });
}

const mounted = (d) => {
  const r = d.getElementById('root');
  return !!(r && !r.querySelector('.aop-boot') && r.querySelector('header, section.frame'));
};
const clickNavByText = (d, text) => {
  const btn = [...d.querySelectorAll('nav button, nav a')].find((b) => (b.textContent || '').includes(text));
  assert(btn, 'nav button not found: ' + text);
  btn.click();
};

async function instanceRefreshPath() {
  const dom = await makeDom({ booted: true }); // رفرش: بدون بوت Rx
  const w = dom.window, d = w.document;

  await waitFor(() => mounted(d), 30000, 'app mount');
  assert(skelClasses(d).includes('aop-skel-on'), 'entry skeleton must be on right after mount, got: ' + skelClasses(d));
  assert(d.documentElement.getAttribute('aria-busy') === 'true', 'aria-busy must be set during the entry skeleton');
  const entryCards = d.querySelectorAll('main#aop-main-content .aop-skel-card');
  assert(entryCards.length > 0, 'entry skeleton must mark cards');

  // ورود: بعد از حداقل دیده‌شدن، اسکلت تمام می‌شود
  await waitFor(() => skelClasses(d).length === 0, 6000, 'entry skeleton to clear');
  assert(!d.documentElement.hasAttribute('aria-busy'), 'aria-busy must be cleared after the entry skeleton');
  assert(d.querySelectorAll('main .aop-skel-card').length === 0, 'marks must be cleared after exit');

  // اولین بازدید صفحهٔ ماموریت‌ها → پالس + پوشش کارتِ بدون قاب (فیلترها)
  clickNavByText(d, 'ماموریت‌ها');
  await waitFor(() => skelClasses(d).includes('aop-skel-cards'), 2000, 'first visit to quests must pulse');
  await waitFor(() => d.querySelector('main .aop-quest-filters.aop-skel-card'), 1500, 'quest filters (frameless block) must be marked');
  await waitFor(() => skelClasses(d).length === 0, 6000, 'quests pulse to end');

  // همان صفحه دوباره → بدون انیمیشن (فقط یک بار برای هر صفحه)
  clickNavByText(d, 'ماموریت‌ها');
  await sleep(450);
  assert(!skelClasses(d).includes('aop-skel-cards'), 'revisiting the same page must not pulse');

  // صفحهٔ دیگر → پالس می‌گیرد
  clickNavByText(d, 'سلامت');
  await waitFor(() => skelClasses(d).includes('aop-skel-cards'), 2000, 'first visit to health must pulse');
  await waitFor(() => skelClasses(d).length === 0, 6000, 'health pulse to end');

  // بازگشت به ماموریت‌ها (بازدید دوم) → بدون انیمیشن
  clickNavByText(d, 'ماموریت‌ها');
  await sleep(450);
  assert(!skelClasses(d).includes('aop-skel-cards'), 'going back to an already-seen page must not pulse');

  // ناوبری فقط با هش (دسترسی سریع/پیوند چت/back): صفحهٔ بدون کارتِ قاب‌دار
  w.location.hash = '#/magicbox';
  await waitFor(() => skelClasses(d).includes('aop-skel-cards'), 2000, 'hash navigation to magicbox must pulse');
  await waitFor(() => {
    const cards = [...d.querySelectorAll('main .aop-skel-card')];
    return cards.length > 0 && cards.every((c) => !c.closest('section.frame'));
  }, 1500, 'frameless magicbox page must be covered by marked blocks');
  await waitFor(() => skelClasses(d).length === 0, 6000, 'magicbox pulse to end');

  // هشِ ناشناخته: اپ صفحه را عوض نمی‌کند → پالس نباید گیر کند
  w.location.hash = '#/definitely-not-a-page';
  await sleep(1700);
  assert(skelClasses(d).length === 0, 'an unknown hash must not leave the skeleton stuck, got: ' + skelClasses(d));

  // و ناوبری واقعی بعد از آن همچنان کار می‌کند
  w.location.hash = '#/player';
  await waitFor(() => skelClasses(d).includes('aop-skel-cards'), 2000, 'real navigation after a bogus hash must pulse');
  await waitFor(() => skelClasses(d).length === 0, 6000, 'player pulse to end');

  console.log('skeleton loading — first-load/refresh path: OK');
  w.close();
}

async function instanceFirstVisitPath() {
  const dom = await makeDom({ booted: false }); // اولین بازدید نشست: بوت Rx نمایش دارد
  const w = dom.window, d = w.document;

  await waitFor(() => mounted(d), 30000, 'app mount (first visit)');
  assert(skelClasses(d).includes('aop-skel-on'), 'skeleton must stay on right after mount on a first visit');
  const rx = d.querySelector('#root [class*="z-[95]"]');
  assert(rx, 'in-app boot overlay (Rx) must be present on a first visit');
  await sleep(400);
  assert(skelClasses(d).includes('aop-skel-on'), 'skeleton must wait behind the boot overlay instead of exiting early');

  // Rx تمام شد (≈1450ms) بعد اسکلت دیده می‌شود و بعد تمام می‌شود
  await waitFor(() => !d.querySelector('#root [class*="z-[95]"]'), 6000, 'boot overlay to finish');
  assert(skelClasses(d).includes('aop-skel-on'), 'skeleton must remain visible after the boot overlay ends');
  await waitFor(() => skelClasses(d).length === 0, 6000, 'first-visit skeleton to clear');
  assert(d.querySelectorAll('main .aop-skel-card').length === 0, 'marks must be cleared after the first-visit exit');

  console.log('skeleton loading — first-visit (session boot) path: OK');
  w.close();
}

const watchdog = setTimeout(() => { console.error('skeleton loading: FAILED (watchdog)'); process.exit(1); }, 120000);
try {
  await instanceRefreshPath();
  await instanceFirstVisitPath();
  clearTimeout(watchdog);
  console.log('skeleton loading: OK');
  process.exit(0);
} catch (e) {
  clearTimeout(watchdog);
  console.error('skeleton loading: FAILED — ' + e.message);
  process.exit(1);
}
