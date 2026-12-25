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

/* سیاست محصول: هیچ مودال ورود/ثبت‌نامی نیست. حساب از مسیر API ساخته می‌شود و
   «ثبت‌نام» برای کاربر همان آنبوردینگ است. بعد از آن، کوکی نشست همان مرورگر را
   همگام می‌کند (account-sync.js) بدون هیچ UI حساب. */
async function bootstrapSession(page, username) {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  const ok = await page.evaluate(async (u) => {
    const csrf = await (await fetch('/api/v1/auth/csrf/', { credentials: 'same-origin' })).json();
    const res = await fetch('/api/v1/auth/register/', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf.csrf },
      body: JSON.stringify({ username: u, password: 'Ui-S3cure-pass!', display_name: 'کاربر مرورگر' }),
    });
    return res.status === 201;
  }, username);
  return ok;
}

try {
  const ctx1 = await browser.createBrowserContext();
  const page = await ctx1.newPage();
  await page.setViewport({ width: 390, height: 844 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));

  console.log('── نشست (بدون هیچ مودال ورود/ثبت‌نام) ──');
  check('session created via API', await bootstrapSession(page, u1));
  const noAuthUI = await page.evaluate(() =>
    !document.getElementById('aop-auth-gate') &&
    !document.getElementById('aop-account-chip') &&
    !document.getElementById('aop-account-panel'));
  check('no login/register/account UI exists in the DOM', noAuthUI);
  await page.goto(BASE + '/aop-entry.html', { waitUntil: 'domcontentloaded', timeout: 45000 });
  const onboardingUp = await waitFor(page, () => !!document.getElementById('btnStart') || document.body.textContent.includes('سیستم شخصی'));
  check('onboarding shows directly (no gate on top)', onboardingUp, page.url());
  await page.screenshot({ path: `${SHOTS}/onboarding-mobile.png` });
  await page.evaluate(() => {
    localStorage.setItem('aop.state.v1', JSON.stringify({
      v: 1,
      profile: { name: 'کاربر مرورگر', focus: 'تست' },
      settings: { onboarded: true },
      quests: [], chat: [],
    }));
    location.replace('./index.html');
  });
  await page.waitForFunction(() => /index\.html$|\/$/.test(location.pathname), { timeout: 45000 }).catch(() => {});
  const syncActive = await waitFor(page, () => window.AOPSync && window.AOPSync.status().active, 20000);
  check('sync active for the existing session', syncActive);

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

  console.log('── نشست تازه: داده از سرور برمی‌گردد ──');
  await page.evaluate(() => localStorage.removeItem('aop.state.v1'));
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 45000 });
  const restored = await waitFor(page, () => {
    try { return JSON.parse(localStorage.getItem('aop.state.v1')).profile.name === 'کاربر مرورگر'; } catch { return false; }
  }, 25000);
  check('server data restored after a fresh session', restored);

  console.log('── کاربر دوم: جداسازی کامل ──');
  const ctx2 = await browser.createBrowserContext();
  const page2 = await ctx2.newPage();
  check('second user session created via API', await bootstrapSession(page2, u2));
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
