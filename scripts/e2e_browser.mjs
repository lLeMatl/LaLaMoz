/* E2E مرورگری واقعی: ثبت‌نام از UI، همگام‌سازی، ریلود، خروج/ورود، جداسازی کاربر.
 * اجرا:  CHROMIUM_PATH=/path/to/chromium node scripts/e2e_browser.mjs [--base-url http://127.0.0.1:8000]
 * اگر puppeteer-core یا مرورگر در دسترس نباشد، SKIP می‌شود (مثل بقیهٔ تست‌های مرورگری repo).
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);

const BASE = (process.argv.find((a) => a.startsWith('--base-url=')) || '--base-url=http://127.0.0.1:8000').split('=')[1];
const SHOTS = process.env.SHOTS_DIR || '/tmp/aop-shots';
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(page, fn, timeout = 30000, step = 250) {
  const start = Date.now();
  for (;;) {
    const v = await page.evaluate(fn).catch(() => false);
    if (v) return true;
    if (Date.now() - start > timeout) return false;
    await sleep(step);
  }
}

let puppeteer;
try { puppeteer = require('puppeteer-core'); }
catch { try { puppeteer = require('puppeteer'); } catch { console.log('E2E browser: SKIPPED (puppeteer not installed)'); process.exit(0); } }

const execPath = process.env.CHROMIUM_PATH || (puppeteer.executablePath && (() => { try { return puppeteer.executablePath(); } catch { return null; } })());
if (!execPath) { console.log('E2E browser: SKIPPED (no chromium; set CHROMIUM_PATH)'); process.exit(0); }

mkdirSync(SHOTS, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: execPath,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--lang=fa'],
});

const suffix = Date.now();
const u1 = `ui_alice_${suffix}`;
const u2 = `ui_bob_${suffix}`;
const PW = 'Ui-S3cure-pass!';

async function registerViaUI(page, username) {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gateUp = await waitFor(page, () => {
    const g = document.getElementById('aop-auth-gate');
    return g && !g.hidden;
  });
  if (!gateUp) throw new Error('auth gate did not appear');
  await page.click('#aop-tab-register');
  await page.type('#aop-form-register input[name="username"]', username);
  await page.type('#aop-form-register input[name="display_name"]', 'کاربر مرورگر');
  await page.type('#aop-form-register input[name="password"]', PW);
  await page.click('#aop-form-register button[type="submit"]');
  const ok = await waitFor(page, () => {
    const g = document.getElementById('aop-auth-gate');
    const chip = document.getElementById('aop-account-chip');
    return g && g.hidden && chip && !chip.hidden;
  });
  return ok;
}

try {
  const ctx1 = await browser.createBrowserContext();
  const page = await ctx1.newPage();
  await page.setViewport({ width: 390, height: 844 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));

  console.log('── ثبت‌نام از دروازهٔ UI ──');
  check('gate appeared on entry page', await registerViaUI(page, u1));
  check('landed on onboarding (entry)', page.url().includes('aop-entry.html'), page.url());
  await page.screenshot({ path: `${SHOTS}/auth-gate-mobile.png` });
  const syncActive = await waitFor(page, () => window.AOPSync && window.AOPSync.status().active);
  check('sync active after register', syncActive);

  console.log('── نوشتن داده → push خودکار به سرور ──');
  await page.evaluate(() => {
    localStorage.setItem('aop.state.v1', JSON.stringify({
      v: 1,
      profile: { name: 'کاربر مرورگر', focus: 'تست' },
      settings: { onboarded: true },
      quests: [{ id: 'qUI1', title: 'مأموریت UI', status: 'todo', difficulty: 'easy', tags: [], createdAt: Date.now() }],
      chat: [],
    }));
  });
  const pushed = await waitFor(page, () => window.AOPSync && !window.AOPSync.status().dirty && window.AOPSync.status().revision >= 1, 15000);
  check('local write pushed to server (revision ≥ 1)', pushed);
  const serverState = await page.evaluate(async () => (await fetch('/api/v1/state/', { credentials: 'same-origin' })).json());
  check('server has the UI-written profile', serverState.data && serverState.data.profile.name === 'کاربر مرورگر');

  console.log('── ریلود: hydration از سرور + مسیر درست ──');
  await page.setViewport({ width: 1280, height: 800 });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 45000 });
  const onIndex = await waitFor(page, () => location.pathname.endsWith('index.html') || location.pathname === '/', 20000);
  check('onboarded user routed to index', onIndex, page.url());
  const appBooted = await waitFor(page, () => !!window.AOP && !!window.AOP.store, 45000);
  check('app bundle booted (window.AOP.store)', appBooted);
  const hydrated = await waitFor(page, () => {
    try { return JSON.parse(localStorage.getItem('aop.state.v1')).profile.name === 'کاربر مرورگر'; } catch { return false; }
  }, 20000);
  check('state hydrated from server after reload', hydrated);
  await page.screenshot({ path: `${SHOTS}/app-desktop.png` });

  console.log('── خروج → پاک‌سازی محلی → ورود مجدد → بازیابی ──');
  page.on('dialog', (d) => d.accept());
  await page.click('#aop-account-chip');
  await waitFor(page, () => !document.getElementById('aop-account-panel').hidden);
  await page.click('#aop-logout');
  const gateBack = await waitFor(page, () => {
    const g = document.getElementById('aop-auth-gate');
    return g && !g.hidden;
  });
  check('gate returned after logout', gateBack);
  const cleared = await page.evaluate(() => localStorage.getItem('aop.state.v1') === null);
  check('local state cleared on logout (privacy)', cleared);
  await page.type('#aop-form-login input[name="username"]', u1);
  await page.type('#aop-form-login input[name="password"]', PW);
  await page.click('#aop-form-login button[type="submit"]');
  const restored = await waitFor(page, () => {
    try {
      const chip = document.getElementById('aop-account-chip');
      return chip && !chip.hidden && JSON.parse(localStorage.getItem('aop.state.v1')).profile.name === 'کاربر مرورگر';
    } catch { return false; }
  }, 25000);
  check('login restored server data', restored);

  console.log('── کاربر دوم: جداسازی کامل ──');
  const ctx2 = await browser.createBrowserContext();
  const page2 = await ctx2.newPage();
  check('second user registered via UI', await registerViaUI(page2, u2));
  const bobState = await page2.evaluate(async () => (await fetch('/api/v1/state/', { credentials: 'same-origin' })).json());
  check('second user has empty state', bobState.data === null || Object.keys(bobState.data).length === 0);
  const bobQuests = await page2.evaluate(async () => (await fetch('/api/v1/quests/', { credentials: 'same-origin' })).json());
  check('second user sees no quests of first user', bobQuests.count === 0);

  const realErrors = errors.filter((e) => !/ResizeObserver|Non-Error|favicon/i.test(e));
  check('no unexpected page errors', realErrors.length === 0, realErrors.slice(0, 2).join(' | '));

  console.log(`\n── نتیجهٔ E2E مرورگر: ${pass} موفق، ${fail} ناموفق ──`);
  console.log(`اسکرین‌شات‌ها: ${SHOTS}`);
  console.log(`کاربران تست: ${u1} / ${u2}`);
} finally {
  await browser.close();
}
process.exit(fail ? 1 : 0);
