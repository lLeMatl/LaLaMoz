/* test_account_restore_browser.mjs — «بعد از نصب، اطلاعاتم ریست شد»
   ------------------------------------------------------------------
   سه سناریوی واقعیِ نصبِ برنامه/دستگاهِ تازه را در Chromium با بک‌اندِ قلابی
   می‌سنجد (هر سناریو در کانتکست جدا تا localStorage قاطی نشود):

   ۱) حافظهٔ محلی خالی + نشست معتبر (نصبِ کروم/اندروید که پروفایل را شریک است):
      باید سندِ سرور در aop.state.v1 بازنویسی شود و به داشبورد برگردیم —
      قبلاً کاربر روی «مرحلهٔ ۱ از ۱۱» می‌افتاد و اطلاعاتش را از دست‌رفته می‌دید.
   ۲) حافظهٔ خالی + بی‌نشست (نصبِ iOS که کوکی جدا دارد): کاربر در صفحهٔ ورود
      نام/شماره/رمز را می‌زند و حسابش «موجود» است → باید همان سند برگردد،
      نه آنبوردینگِ تازه.
   ۳) کاربرِ تازه (حساب ساخته می‌شود، سندِ سرور خالی): جریان آنبوردینگ باید
      دست‌نخورده بماند (بازیابی نباید ثبت‌نامِ نو را بدزدد).

   اجرا: node scripts/test_account_restore_browser.mjs
   اگر puppeteer در دسترس نباشد با کد 0 و پیام SKIPPED خارج می‌شود. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const SHOT_DIR = process.env.AOP_SHOT_DIR || tmpdir();

let puppeteer = null;
const tryImport = async (spec) => { try { const m = await import(spec); return m.default || m; } catch { return null; } };
puppeteer = await tryImport('puppeteer');
if (!puppeteer) puppeteer = await tryImport('/tmp/node_modules/puppeteer/lib/esm/puppeteer/puppeteer.js');
if (!puppeteer) {
  const { createRequire } = await import('node:module');
  for (const anchor of [new URL('../package.json', import.meta.url).href, '/tmp/package.json']) {
    try { puppeteer = createRequire(anchor)('puppeteer') || null; } catch { puppeteer = null; }
    if (puppeteer) break;
  }
}
if (!puppeteer) { console.log('account restore: SKIPPED (puppeteer not installed)'); process.exit(0); }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

/* سندِ «کاربرِ واقعی»: همان شکلی که app.js در aop.state.v1 نگه می‌دارد. */
const SERVER_DOC = {
  v: 1,
  profile: {
    name: 'آرمان',
    focus: 'لاغری',
    body: { gender: 'male', age: 31, height: 178, weight: 84, targetWeight: 76, activity: 'light', goal: 'lose', pace: 'mid' },
    life: { work: 'employee', focusAreas: ['health', 'mind'] },
  },
  settings: { onboarded: true, kcalTarget: 2100, sleepTarget: 7.5, waterTarget: 8 },
  memory: {
    role: 'کارمند',
    goals: ['لاغری تا ۷۶ کیلوگرم'],
    preferences: ['سبک غذایی: معمولی'],
    notes: ['پروفایل بدن (از ورود AOP): سن ۳۱، قد ۱۷۸ سانتی‌متر، وزن ۸۴ کیلوگرم.'],
  },
  history: { steps: [{ id: 's-1', title: 'قدم اول' }] },
};

const state = {
  session: true,            /* auth/me/ → 200 */
  serverDoc: SERVER_DOC,    /* state/ → این سند */
  loginCreated: false,      /* پاسخ login-phone */
  calls: [],
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/v1/')) {
      const path = url.pathname.slice('/api/v1/'.length);
      state.calls.push(path);
      const json = (code, body) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(body));
      };
      if (path === 'health/') return json(200, { status: 'ok' });
      if (path === 'auth/csrf/') return json(200, { csrf: 'test-csrf' });
      if (path === 'auth/me/') {
        return state.session ? json(200, { authenticated: true, user: { id: 7, display_name: 'آرمان' } })
          : json(401, { detail: 'نشست نیست', code: 'not_authenticated' });
      }
      if (path === 'auth/login-phone/') {
        state.session = true;
        return json(200, { user: { id: 7, display_name: 'آرمان' }, created: state.loginCreated });
      }
      if (path === 'state/') return json(200, { revision: 41, data: state.serverDoc, updated_at: '2026-12-18T10:00:00Z' });
      if (path === 'state/save/') return json(200, { revision: 42 });
      if (path === 'state/revision/') return json(200, { revision: 41 });
      return json(404, { detail: 'not found', code: 'not_found' });
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const abs = normalize(join(ROOT, rel));
    if (!abs.startsWith(normalize(ROOT + sep)) && abs !== normalize(ROOT)) { res.writeHead(403).end(); return; }
    const body = await readFile(abs);
    res.writeHead(200, { 'Content-Type': MIME[extname(abs)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404).end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const launchOpts = { headless: 'shell', protocolTimeout: 120000, args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] };
if (process.env.CHROME_PATH) launchOpts.executablePath = process.env.CHROME_PATH;
let browser;
try {
  browser = await puppeteer.launch(launchOpts);
} catch (err) {
  console.log('account restore: SKIPPED (browser could not launch: ' + String(err).split('\n')[0] + ')');
  server.close();
  process.exit(0);
}

const problems = [];
const checks = [];
const check = (cond, msg) => { checks.push({ ok: !!cond, msg }); if (!cond) problems.push(msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freshPage = async () => {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('pageerror', (err) => problems.push('pageerror: ' + String(err).split('\n')[0]));
  /* دروازهٔ تمام‌صفحه در مرورگرِ بی‌سر پیش از هر گامی دیالوگ باز می‌کند و
     اسکرین‌ها فعال نمی‌شوند؛ همان کلیدِ «رد شده تا فلان تاریخ» که کاربر واقعی بعد
     از یک‌بار پذیرفتن دارد. به دادهٔ حساب ربطی ندارد. چون CSP صفحه اسکریپتِ
     تزریقی را مسدود می‌کند، اول یک فایلِ بی‌اسکریپت از همان مبدأ باز می‌کنیم و
     بعد localStorage را می‌نویسیم. */
  await page.goto(`${base}/manifest.webmanifest`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    try { localStorage.setItem('aop.fullscreen.skipUntil.v1', String(Date.now() + 30 * 864e5)); } catch (e) {}
  });
  return { ctx, page };
};

const readState = (page) => page.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('aop.state.v1') || 'null'); } catch { return null; }
});

/* منتظرِ رسیدن به یک مسیر مشخص (پس از ریدایرکت‌های پشت‌سرهم) */
const waitForPath = async (page, re, timeout = 20000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const here = page.url();
    if (re.test(here)) return here;
    await sleep(120);
  }
  return page.url();
};

/* ── سناریو ۱: نصب با پروفایلِ مشترک → نشست هست، حافظه خالی است ── */
{
  Object.assign(state, { session: true, serverDoc: SERVER_DOC, loginCreated: false, calls: [] });
  const { ctx, page } = await freshPage();
  await page.goto(`${base}/index.html`, { waitUntil: 'domcontentloaded' });
  const landed = await waitForPath(page, /\/index\.html$|\/aop-appearance\.html$/);
  const doc = await readState(page);
  check(!/aop-entry\.html/.test(landed), '۱ · کاربرِ صاحبِ حساب نباید به صفحهٔ آنبوردینگ بیفتد (الان: ' + landed.replace(base, '') + ')');
  check(!!doc && doc.settings && doc.settings.onboarded === true, '۱ · aop.state.v1 باید از سرور نوشته شود');
  check(!!doc && doc.profile && doc.profile.name === 'آرمان', '۱ · نام پروفایل باید «آرمان» باشد (نه خالی)');
  check(!!doc && Array.isArray(doc.memory && doc.memory.notes) && doc.memory.notes.length === 1, '۱ · حافظه/یادداشت‌های حساب باید برگردد');
  check(state.calls.includes('auth/me/') && state.calls.includes('state/'), '۱ · باید auth/me/ و state/ خوانده شوند (' + state.calls.join(',') + ')');
  check(!state.calls.includes('state/save/'), '۱ · بازیابی نباید چیزی روی سرور بنویسد (' + state.calls.join(',') + ')');
  if (process.env.AOP_SHOT_DIR) {
    try { await page.screenshot({ path: join(SHOT_DIR, 'restore-1-shared-profile.png') }); } catch (e) { /* عکس اختیاری است */ }
  }
  await ctx.close();
}

/* ── سناریو ۲: نصبِ iOS (بی‌نشست) → ورود به حساب موجود باید سند را برگرداند ── */
{
  Object.assign(state, { session: false, serverDoc: SERVER_DOC, loginCreated: false, calls: [] });
  const { ctx, page } = await freshPage();
  await page.goto(`${base}/aop-entry.html#step=name`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#fName', { visible: true, timeout: 20000 });
  await sleep(400);
  await page.type('#fName', 'آرمان');
  await page.type('#fPhone', '09123456789');
  await page.type('#fPassword', 'Secret1234');
  await page.click('#btnFinishOnboarding');
  const landed = await waitForPath(page, /\/index\.html$|\/aop-appearance\.html$/, 25000);
  const doc = await readState(page);
  const wizardStep = await page.evaluate(() => {
    const active = document.querySelector('.screen.active');
    return active ? active.dataset.screen : '';
  });
  check(!/aop-entry\.html/.test(landed), '۲ · بعد از ورود به حساب موجود نباید در آنبوردینگ بماند (الان: ' + landed.replace(base, '') + ')');
  check(wizardStep !== 'done', '۲ · نباید به گام پایانِ آنبوردینگ برود (الان: ' + (wizardStep || '—') + ')');
  check(!!doc && doc.settings && doc.settings.onboarded === true, '۲ · aop.state.v1 باید از سندِ سرور پر شود');
  check(!!doc && doc.profile && doc.profile.name === 'آرمان' && doc.profile.body && doc.profile.body.age === 31, '۲ · پروفایلِ واقعی (سن ۳۱) باید برگردد، نه پاسخ‌های خالی');
  check(!!doc && Array.isArray(doc.memory && doc.memory.notes) && doc.memory.notes.length === 1, '۲ · حافظه باید برگردد');
  check(state.calls.includes('auth/login-phone/'), '۲ · ورود با نام/شماره/رمز باید انجام شود (' + state.calls.join(',') + ')');
  check(!state.calls.includes('state/save/'), '۲ · بازیابی نباید چیزی روی سرور بنویسد (' + state.calls.join(',') + ')');
  if (process.env.AOP_SHOT_DIR) {
    try { await page.screenshot({ path: join(SHOT_DIR, 'restore-2-ios-signin.png') }); } catch (e) { /* عکس اختیاری است */ }
  }
  await ctx.close();
}

/* ── سناریو ۳: کاربرِ تازه → حساب تازه ساخته می‌شود؛ بازیابی نباید آنبوردینگ را بدزدد ── */
{
  Object.assign(state, { session: false, serverDoc: null, loginCreated: true, calls: [] });
  const { ctx, page } = await freshPage();
  await page.goto(`${base}/aop-entry.html#step=name`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#fName', { visible: true, timeout: 20000 });
  await sleep(400);
  await page.type('#fName', 'نیما');
  await page.type('#fPhone', '09121112233');
  await page.type('#fPassword', 'Secret1234');
  await page.click('#btnFinishOnboarding');
  let screen = '';
  for (let i = 0; i < 60; i++) {
    screen = await page.evaluate(() => {
      const active = document.querySelector('.screen.active');
      return active ? active.dataset.screen : '';
    });
    if (screen === 'done') break;
    await sleep(150);
  }
  check(screen === 'done', '۳ · جریان ثبت‌نام باید به گام پایان برسد (الان: ' + (screen || '—') + ')');
  check(!state.calls.includes('state/'), '۳ · برای ثبت‌نامِ تازه نباید سند سرور خوانده شود (' + state.calls.join(',') + ')');
  await ctx.close();
}

await browser.close();
server.close();

for (const c of checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.msg}`);
console.log(`\naccount restore: ${checks.filter((c) => c.ok).length}/${checks.length} PASS`);
if (problems.length) {
  console.log('problems:');
  for (const p of problems) console.log('  - ' + p);
  process.exit(1);
}
process.exit(0);
