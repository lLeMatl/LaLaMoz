/* E2E مرورگری: ورود و ساخت حساب با نام + شماره + رمز.
 * مسیر واقعی: خوشامد → جنسیت → سن → قد → وزن → تحرک → هدف → سرعت → وزن هدف →
 * (رد کردن اختیاری‌ها) → صفحهٔ حساب → ویدئو → برنامه → سه رفرش.
 * سپس از دست رفتن سند محلی و نشست، و ورود دوباره با شماره/رمز همراه با تغییر نام.
 *
 * اجرا (Django روی 8000 با SQLite و سرو فرانت‌اند):
 *   DATABASE_URL=sqlite:////tmp/aopdev.db DJANGO_SETTINGS_MODULE=config.settings.dev \
 *     python manage.py runserver 0.0.0.0:8000
 *   CHROME_PATH=/tmp/chromium LD_LIBRARY_PATH=/tmp/al2023/lib \
 *     node scripts/test_account_entry_e2e.mjs [--base-url=http://127.0.0.1:8000]
 * بدون puppeteer/Chromium → SKIP (مثل بقیهٔ تست‌های مرورگری این ریپو).
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let puppeteer = null;
try { puppeteer = require('puppeteer'); } catch {
  try { puppeteer = require('puppeteer-core'); } catch { puppeteer = null; }
}
if (!puppeteer) { console.log('account entry E2E: SKIPPED (puppeteer not installed)'); process.exit(0); }
const CHROME = process.env.CHROME_PATH || (() => { try { return puppeteer.executablePath(); } catch { return null; } })();
if (!CHROME) { console.log('account entry E2E: SKIPPED (no chromium; set CHROME_PATH)'); process.exit(0); }

const BASE = (process.argv.find((a) => a.startsWith('--base-url=')) || '--base-url=http://127.0.0.1:8000').split('=')[1];
const phone = process.env.PHONE || ('0912' + String(Date.now()).slice(-7));
const phoneFa = phone.replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[+d]);
const phoneE164 = '+98' + phone.slice(1);
const accountPassword = 'R8#pL5!zQ2@w';
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--lang=fa'],
});
let pass = 0, fail = 0;
const ok = (cond, name, extra='') => { if (cond) { pass++; console.log('  ✅', name); } else { fail++; console.log('  ❌', name, extra); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

try {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844 });
  const errs = [];
  page.on('pageerror', e => errs.push(String(e).slice(0, 160)));

  console.log('── 1) first visit: no account → onboarding ──');
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(1500);
  ok(page.url().includes('aop-entry.html'), 'index redirects a fresh visitor to onboarding', page.url());

  /* Walk the real flow: welcome → gender → age → height → weight → activity → goal */
  const next = async (id) => { await page.click(id); await sleep(350); };
  const screenNow = () => page.$eval('.screen.active', el => el.dataset.screen).catch(() => null);
  /* The fullscreen gate is a real product step: take its honest "skip" path. */
  const skipFs = await page.$('#aop-fullscreen-skip');
  if (skipFs) { await skipFs.click(); await sleep(400); }
  await page.click('#btnStart'); await sleep(400);
  ok(await screenNow() === 'gender', 'onboarding starts at gender', await screenNow());
  await page.click('.gender-card[data-gender="male"]'); await sleep(200);
  await next('#nextGender');
  await next('#nextAge');
  await next('#nextHeight');
  await page.click('#nextWeight'); await sleep(300);
  const confirm = await page.$eval('#bodyConfirmChk', el => el.checked).catch(() => null);
  if (confirm === false) { await page.click('#bodyConfirmChk'); await sleep(150); }
  await page.click('#nextWeight'); await sleep(400);
  ok(await screenNow() === 'activity', 'reached activity', await screenNow());
  await page.click('#activityGrid .opt[data-v="light"]'); await sleep(200);
  await next('#nextActivity');
  await page.click('#goalList .goal-card[data-goal="lose"]'); await sleep(200);
  await next('#nextGoal');   // → the real mandatory mini-game sequence
  /* The product inserts four skippable assessments after the required
     questions. Exercise their real skip path instead of assuming the old
     goal → optional-gate route; skipping a game is a user action, not a skipped
     test assertion. */
  for (const game of ['game-math', 'game-memory', 'game-reaction', 'game-focus']) {
    ok(await screenNow() === game, `reached ${game}`, await screenNow());
    await page.click('#btnSkip');
    await sleep(350);
  }
  ok(await screenNow() === 'optional-gate', 'required/optional choice appears after the assessments', await screenNow());
  await page.click('#btnContinueOptional'); await sleep(350); // → pace
  await page.click('#paceList .pace-card'); await sleep(250);   // pick the pace (enables "next")
  await next('#nextPace');
  await next('#nextTarget'); // → optional lifestyle questions
  ok(await screenNow() === 'diet', 'optional tail starts at diet', await screenNow());
  await page.click('#btnSkip'); await sleep(600);    // diet's skip jumps to the account screen
  ok(await screenNow() === 'name', 'reached the account screen', await screenNow());
  ok(await page.$eval('#fPhone', el => el.type) === 'tel', 'phone input is a tel field');
  ok(await page.$eval('#fPassword', el => el.type) === 'password', 'account screen asks for a password');

  console.log('── 2) empty submit is blocked ──');
  await page.click('#btnFinishOnboarding');
  await sleep(400);
  const status1 = await page.$eval('#nameSaveError', el => el.hidden ? '' : el.textContent);
  ok(/نامت/.test(status1), 'empty name is refused with a message', status1);
  ok(await screenNow() === 'name', 'stays on the account screen');

  console.log('── 3) name + bad phone ──');
  await page.type('#fName', 'آرمان');
  await page.type('#fPhone', '123');
  await page.click('#btnFinishOnboarding');
  await sleep(400);
  const status2 = await page.$eval('#nameSaveError', el => el.hidden ? '' : el.textContent);
  ok(/شماره/.test(status2), 'invalid phone is refused', status2);

  console.log('── 4) real signup with Persian digits ──');
  await page.$eval('#fPhone', el => { el.value = ''; });
  await page.type('#fPhone', phoneFa);
  await page.$eval('#fPassword', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.type('#fPassword', accountPassword);
  await page.click('#btnFinishOnboarding');
  const created = await page.waitForFunction(() => {
    return fetch('/api/v1/auth/me/', { credentials: 'same-origin' })
      .then(r => r.ok ? r.json() : null).then(j => j && j.user ? j.user : false).catch(() => false);
  }, { timeout: 15000 }).then(h => h.jsonValue()).catch(() => null);
  ok(!!created, 'server session exists after finishing the account step', JSON.stringify(created));
  ok(created && created.phone_number === phoneE164, 'phone stored normalised', created && created.phone_number);
  ok(created && created.display_name === 'آرمان', 'display name stored', created && created.display_name);
  await page.waitForFunction(() => /aop-appearance\.html$/.test(location.pathname) || /index\.html$|^\/$/.test(location.pathname), { timeout: 20000 }).catch(() => {});
  /* A fresh account deliberately passes through the appearance gate before
     the dashboard. Confirm the current theme (a real product step), then wait
     for the actual index rather than treating the gate as the dashboard. */
  if (page.url().includes('aop-appearance.html')) {
    await page.waitForSelector('#apgGo', { visible: true, timeout: 10000 });
    await page.click('#apgGo');
    await page.waitForFunction(() => /index\.html$|^\/$/.test(location.pathname), { timeout: 20000 }).catch(() => {});
  }
  ok(!page.url().includes('aop-entry') && !page.url().includes('aop-appearance'), 'enters the app after the account step', page.url());

  console.log('── 5) refresh keeps the user inside (the reported bug) ──');
  for (let i = 1; i <= 3; i++) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(1800);
    ok(!page.url().includes('aop-entry'), `refresh #${i} stays in the dashboard`, page.url());
  }
  const onboarded = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('aop.state.v1')).settings.onboarded; } catch { return null; } });
  ok(onboarded === true, 'local state still says onboarded', String(onboarded));

  console.log('── 6) shell is gated, not hidden, and the state survives a lost local copy ──');
  const gated = await page.evaluate(() => !!document.getElementById('aop-main'));
  ok(gated, 'main shell present');
  await page.evaluate(() => localStorage.removeItem('aop.state.v1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3000);
  const restored = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('aop.state.v1')).settings.onboarded; } catch { return null; } });
  ok(restored === true, 'state comes back from the server when local copy is gone', String(restored));

  console.log('── 7) session lost → the app asks for an account (not a password) ──');
  await page.deleteCookie(...(await page.cookies()).map(c => ({ name: c.name, domain: c.domain, path: c.path })));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3000);
  const gate = await page.evaluate(() => {
    const g = document.querySelector('.aop-auth-gate');
    const main = document.getElementById('aop-main');
    return { open: !!g && !g.hidden, inert: !!main && main.inert, phone: !!document.querySelector('#aop-auth-phone'), password: !!document.querySelector('#aop-auth-password') };
  });
  ok(gate.open, 'login card opens when the session is missing', JSON.stringify(gate));
  ok(gate.inert, 'dashboard is shielded until the session exists');
  ok(gate.phone && gate.password, 'the card asks for both phone and password');

  console.log('── 8) same phone + correct password → same account, updated display name ──');
  await page.type('#aop-auth-user', 'نام تازه');
  await page.type('#aop-auth-phone', phone);
  await page.type('#aop-auth-password', accountPassword);
  await page.click('.aop-auth-submit');
  await sleep(2500);
  const after = await page.evaluate(() => {
    const g = document.querySelector('.aop-auth-gate');
    const main = document.getElementById('aop-main');
    return { open: !!g && !g.hidden, inert: !!main && main.inert };
  });
  ok(!after.open && !after.inert, 'card closes and the dashboard is interactive', JSON.stringify(after));
  const me = await page.evaluate(() => fetch('/api/v1/auth/me/', { credentials: 'same-origin' }).then(r => r.json()).catch(() => null));
  ok(me && me.user && me.user.phone_number === phoneE164, 'same account re-attached', JSON.stringify(me));
  ok(me && me.user && me.user.display_name === 'نام تازه', 'submitted display name updates the existing account', JSON.stringify(me));

  const realErrors = errs.filter(e => !/ResizeObserver|Non-Error|favicon|Failed to load resource/i.test(e));
  ok(realErrors.length === 0, 'no unexpected page errors', realErrors.slice(0, 2).join(' | '));
} finally {
  await browser.close();
}
console.log(`\n── E2E: ${pass} pass / ${fail} fail ──`);
process.exit(fail ? 1 : 0);
