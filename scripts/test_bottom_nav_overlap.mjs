/* test_bottom_nav_overlap.mjs — نوار پایین نباید روی هیچ کنترلی بنشیند
   ---------------------------------------------------------------------------
   باگ واقعی (گزارش مالک): «منوی پایین گاهی می‌افته روی اجزای دیگه، مثلاً تو
   چت هوش مصنوعی». پنل چت `bottom: 0` بود و `nav.fixed.bottom-0` با z-index:50
   روی آن نقاشی می‌شد؛ در نتیجه کادر ورودی و دکمهٔ ارسال زیر تب‌ها می‌ماندند و
   اولین لمس به‌جای تایپ، صفحه را عوض می‌کرد. این تست همان را در Chromium واقعی
   می‌سنجد: نقطهٔ مرکزی هر کنترل با `elementsFromPoint` بررسی می‌شود، نه با
   خواندن متن CSS (تست‌های متنی قبلی همین باگ را ندیدند).

   اجرا: node scripts/test_bottom_nav_overlap.mjs
   محیط محلی (بدون build، بدون وابستگی ثبت‌شده در مخزن):
     npm install --no-save --no-audit --no-fund puppeteer-core @sparticuz/chromium
     node scripts/skillbox/bootstrap.mjs --repair
   اگر مرورگر در دسترس نباشد: پیام SKIP و کد ۰ (CI بدون دانلود مرورگر سبز می‌ماند). */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const VIEWPORTS = [
  { name: 'phone-320', width: 320, height: 653, isMobile: true, hasTouch: true, nav: true },
  { name: 'phone-390', width: 390, height: 844, isMobile: true, hasTouch: true, nav: true },
  { name: 'phone-430', width: 430, height: 932, isMobile: true, hasTouch: true, nav: true },
  { name: 'landscape-390', width: 844, height: 390, isMobile: true, hasTouch: true, nav: true },
  { name: 'tablet-820', width: 820, height: 1180, isMobile: true, hasTouch: true, nav: true },
  { name: 'desktop-1280', width: 1280, height: 800, isMobile: false, hasTouch: false, nav: false },
];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.mp4': 'video/mp4',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};

/* ---------------- browser: پروژه، /tmp، یا @sparticuz — وگرنه SKIP ---------------- */
const tryImport = async (spec) => { try { const m = await import(spec); return m.default || m; } catch { return null; } };
let puppeteer = await tryImport('puppeteer') || await tryImport('puppeteer-core');
if (!puppeteer) {
  for (const p of ['/tmp/node_modules/puppeteer/lib/esm/puppeteer/puppeteer.js', '/tmp/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer.js']) {
    puppeteer = await tryImport(p);
    if (puppeteer) break;
  }
}
if (!puppeteer) { console.log('bottom nav overlap: SKIPPED (puppeteer not installed)'); process.exit(0); }

let executablePath = process.env.CHROME_PATH || null;
let launchArgs = ['--no-sandbox', '--disable-dev-shm-usage'];
let env = process.env;
if (!executablePath || !existsSync(executablePath)) {
  const spart = await tryImport('@sparticuz/chromium');
  if (spart && typeof spart.executablePath === 'function') {
    try {
      /* al2023 روی توزیع‌های غیر-آمازون لازم است (همان کاری که visual_check.mjs می‌کند) */
      const { inflate } = await import('@sparticuz/chromium');
      const bin = join(ROOT, 'node_modules', '@sparticuz', 'chromium', 'bin', 'al2023.tar.br');
      if (existsSync(bin) && !existsSync('/tmp/al2023/lib/libnspr4.so')) { try { await inflate(bin); } catch {} }
      executablePath = await spart.executablePath();
      launchArgs = [...(spart.args || []), '--no-sandbox'];
      env = { ...process.env, LD_LIBRARY_PATH: ['/tmp/al2023/lib', process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') };
    } catch { /* بگذار puppeteer خودش تصمیم بگیرد */ }
  }
}
/* اگر هیچ‌کدام نبودیم executablePath را خالی می‌گذاریم: در CI همان puppeteer
   مرورگرِ نصب‌شدهٔ خودش را دارد و launch() کار می‌کند؛ اگر هیچ مرورگری نباشد
   launch پایین‌تر throw می‌کند و همان‌جا SKIP می‌کنیم (پوششِ بی‌صدا از دست نمی‌رود). */

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const abs = normalize(join(ROOT, rel));
    if (!abs.startsWith(normalize(ROOT + sep)) && abs !== normalize(ROOT)) { if (!res.headersSent) res.writeHead(403).end(); return; }
    const body = await readFile(abs);
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(200, { 'Content-Type': MIME[extname(abs)] || 'application/octet-stream' });
    res.end(body);
  } catch { if (!res.headersSent) { try { res.writeHead(404).end('not found'); } catch {} } }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

let browser;
try {
  browser = await puppeteer.launch({ headless: 'shell', executablePath, args: launchArgs, env });
} catch (err) {
  console.log('bottom nav overlap: SKIPPED (browser could not launch: ' + String(err).split('\n')[0] + ')');
  server.close();
  process.exit(0);
}

const failures = [];
const report = [];

async function boot(vp) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.setViewport({ ...vp, deviceScaleFactor: 1 });
  await page.goto(`${base}/index.html?skip-entry=1`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.evaluate(() => {
    localStorage.setItem('aop.site-tour.v1', 'seen');
    localStorage.setItem('aop.state.v1', JSON.stringify({
      v: 1, profile: { name: 'آرمان', focus: '' },
      settings: { onboarded: true, modules: {}, accent: 'cyan' },
      economy: { xp: 0, renown: 0, coins: 0 },
      inventory: [], achievements: [], quests: [], health: {},
    }));
  });
  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 }).catch(() => {});
  for (let i = 0; i < 12; i++) {
    const clicked = await page.evaluate(() => {
      const d = document.querySelector('.vc-consent-dismiss');
      if (d && d.getBoundingClientRect().width) { d.click(); return 'consent'; }
      const opts = ['ادامه بدون تمام‌صفحه', 'بعداً', 'فعلاً', 'رد این بخش', 'باشه', 'متوجه شدم'];
      const b = [...document.querySelectorAll('button')].find(x => opts.some(t => (x.innerText || '').includes(t)) && x.getBoundingClientRect().width && getComputedStyle(x).visibility !== 'hidden');
      if (b) b.click();
      return !!b;
    });
    if (!clicked) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  /* صفحهٔ بوت («LaLaMoz // PERSONAL SYSTEM») یک لایهٔ fixed با z-[95] است که تا
     ~۱.۵s کل صفحه را می‌پوشاند؛ اندازه‌گیری قبل از رفتن آن یعنی لمس به اسپلش
     می‌رسد و نه به نوار/کادر — نتیجهٔ ناپایدار. */
  await page.waitForFunction(() => ![...document.querySelectorAll('div')].some(
    (d) => d.classList.contains('z-[95]') && d.classList.contains('bg-void') && d.getBoundingClientRect().height > 0
  ), { timeout: 9000 }).catch(() => {});
  return { page, errs };
}

const MEASURE = () => {
  const nav = document.querySelector('nav.fixed.bottom-0');
  const cs = (el) => getComputedStyle(el);
  const box = (el) => { const r = el.getBoundingClientRect(); return { t: r.top, b: r.bottom, l: r.left, r: r.right, w: r.width, h: r.height }; };
  const cls = (el) => { if (!el) return 'null'; const c = typeof el.className === 'string' ? el.className : (el.getAttribute && el.getAttribute('class')) || ''; return el.tagName.toLowerCase() + (c ? '.' + c.trim().split(/\s+/).slice(0, 2).join('.') : ''); };
  const out = {
    nav: nav ? box(nav) : null, navShown: !!nav && cs(nav).display !== 'none',
    navVar: cs(document.documentElement).getPropertyValue('--aop-nav-h').trim(),
    vh: innerHeight, scrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    chat: null, composer: null, controls: [], tabs: [],
  };
  const chat = document.querySelector('.aop-chat');
  if (chat) out.chat = box(chat);
  const composer = document.querySelector('.aop-chat-composer');
  if (composer) out.composer = box(composer);
  /* هر کنترلی که در چت باید قابل لمس باشد */
  for (const [name, sel] of [['input', '.aop-input'], ['send', '.aop-send'], ['composer', '.aop-composer']]) {
    const el = document.querySelector(sel);
    if (!el) { out.controls.push({ name, missing: true }); continue; }
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) { out.controls.push({ name, zero: true }); continue; }
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const stack = document.elementsFromPoint(cx, Math.min(Math.max(cy, 1), innerHeight - 1)) || [];
    const iSelf = stack.findIndex((e) => e === el || el.contains(e));
    const iNav = stack.findIndex((e) => nav && (e === nav || nav.contains(e)));
    out.controls.push({
      name, rect: { t: r.top, b: r.bottom }, iSelf, iNav,
      byNav: iNav >= 0 && (iSelf < 0 || iNav < iSelf),
      top: cls(stack[0]),
    });
  }
  /* تب‌های نوار پایین هم باید خودشان قابل لمس بمانند */
  for (const btn of (nav ? [...nav.querySelectorAll('button')] : [])) {
    const r = btn.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const stack = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2) || [];
    const iSelf = stack.findIndex((e) => e === btn || btn.contains(e));
    out.tabs.push({ page: btn.getAttribute('data-aop-page'), blocked: iSelf < 0, by: iSelf < 0 ? cls(stack[0]) : null });
  }
  return out;
};

for (const vp of VIEWPORTS) {
  const { page, errs } = await boot(vp);
  await page.evaluate(() => { location.hash = '#/ai'; });
  await page.waitForSelector('.aop-composer textarea', { timeout: 20000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 700));
  const d = await page.evaluate(MEASURE);

  if (vp.nav) {
    if (!d.navShown) failures.push(`${vp.name}: نوار پایین نمایش داده نمی‌شود (انتظار: قابل‌مشاهده)`);
    else {
      const navTop = d.nav.t;
      if (!d.composer) failures.push(`${vp.name}: کادر ورود چت پیدا نشد`);
      else if (d.composer.b > navTop + 1)
        failures.push(`${vp.name}: کادر ارسال پیام ${Math.round(d.composer.b - navTop)}px زیر نوار پایین است`);
      for (const c of d.controls) {
        if (c.missing) { failures.push(`${vp.name}: کنترل «${c.name}» در چت نیست`); continue; }
        if (c.zero) continue;
        if (c.byNav) failures.push(`${vp.name}: «${c.name}» زیر نوار پایین → لمس به ${c.top} می‌رسد`);
      }
      /* متغیر باید با ارتفاع واقعی یکسان باشد (نه حدس CSS) */
      const varPx = parseFloat(d.navVar);
      if (!(Math.abs(varPx - d.nav.h) <= 1))
        failures.push(`${vp.name}: --aop-nav-h = ${d.navVar || '(هیچ)'} ولی ارتفاع واقعی نوار ${Math.round(d.nav.h)}px`);
      /* کیبورد باز: نوار مخفی می‌شود → نوارِ رزرو هم باید صفر شود */
      await page.evaluate(() => document.documentElement.classList.add('aop-kb'));
      await new Promise((r) => setTimeout(r, 350));
      const kb = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--aop-nav-h').trim());
      if (parseFloat(kb) > 1) failures.push(`${vp.name}: با کیبورد باز (--aop-nav-h=${kb}) هنوز جا برای نوار پنهان‌شده رزرو شده`);
      await page.evaluate(() => document.documentElement.classList.remove('aop-kb'));
      await new Promise((r) => setTimeout(r, 350));
    }
  } else if (d.navShown) failures.push(`${vp.name}: نوار پایین در دسکتاپ نمایش داده می‌شود (انتظار: مخفی)`);
  else if (parseFloat(d.navVar || '0') > 1) failures.push(`${vp.name}: --aop-nav-h=${d.navVar} ولی نوار مخفی است`);

  for (const t of d.tabs) if (t.blocked) failures.push(`${vp.name}: تب «${t.page}» زیر ${t.by} مانده`);
  if (d.chat && d.chat.b > d.vh + 1) failures.push(`${vp.name}: پنل چت ${Math.round(d.chat.b - d.vh)}px از پایین صفحه بیرون زده`);
  if (d.scrollX > 1) failures.push(`${vp.name}: اسکرول افقی ${d.scrollX}px`);
  if (errs.length) failures.push(`${vp.name}: خطای کنسول: ${errs[0]}`);
  report.push({
    vp: vp.name, nav: d.navShown ? Math.round(d.nav.h) : 0, var: d.navVar || '-',
    composerBottom: d.composer ? Math.round(d.composer.b) : '-',
    underNav: d.controls.filter((c) => c.byNav).map((c) => c.name).join(',') || 'هیچ',
    tabsBlocked: d.tabs.filter((t) => t.blocked).length,
  });
  await page.close();
}

await browser.close();
server.close();

for (const r of report) {
  console.log(`${r.vp.padEnd(14)} nav=${String(r.nav).padStart(2)}px  --aop-nav-h=${r.var.padEnd(6)} composerBottom=${String(r.composerBottom).padStart(4)}  زیرنوار=${r.underNav}  تب‌مسدود=${r.tabsBlocked}`);
}
if (failures.length) { console.error('\nFAIL'); failures.forEach((f) => console.error(' - ' + f)); process.exit(1); }
console.log('\nPASS — نوار پایین روی هیچ کنترلیِ چت نیفتاد و هیچ تبی هم زیر لایهٔ دیگری نماند.');
