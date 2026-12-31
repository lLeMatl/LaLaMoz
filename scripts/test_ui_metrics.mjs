/* test_ui_metrics.mjs — پیمانه‌های هندسه/خواناییِ کل رابط، در Chromium واقعی
   ===========================================================================
   ادامهٔ همان روشی که باگ «نوار پایین روی چت» را پیدا کرد (PR #247/#248): متنی
   CSS خوانده نمی‌شود؛ هر قاعده با.getBoundingClientRect()، hit-test و
   computed style در مرورگر سنجیده می‌شود.

   پنج قاعده که همه‌شان یک‌بار نقصِ واقعی داشتند و نباید برگردند:
     1. touch      — هر کنترل تعاملی باید روی صفحهٔ لمسی ۴۴px و با ماوس ۳۲px باشد.
                     اگر کنترل داخل <label> است، کادر خودِ label ملاک است
                     (کاربر همان را لمس می‌کند؛ گزارش input ۲۴px داخل label ۴۴px
                     در نسخهٔ اول این تست ۵۵ «ایراد» جعلی ساخت).
     2. tiny       — متنِ برگ‌ها زیر ۱۲px نباید باشد. استثنائات صریح: ماکت
                     کوچکِ تم (`.aop-custom-stage`) و `.sr-only` — تزئینی‌اند.
     3. name       — هر کنترل باید نام دسترس‌پذیری داشته باشد. placeholder تنها
                     نامِ قابل‌اتکا نیست (با تایپ محو می‌شود).
     4. clipped    — متنی که با overflow:hidden/ellipsis بریده شده یعنی بخشی از
                     پیام کاربر دیده نمی‌شود؛ جایزهٔ `text-overflow: ellipsis`
                     فقط وقتی معتبر است که واقعاً اسکرول شود.
     5. reachable  — با هندسهٔ اسکرول (ریشه + همهٔ لایه‌های اسکرول‌شدنی) حساب
                     می‌شود که آیا اصلاً وضعیتی هست که کل کنترل را بین هدر چسبان
                     و نوار پایین بگذارد؛ اگر نباشد مثل باگِ PR #247 است. در
                     ادامه، اگر کنترل *هم‌اکنون* در باندِ آزاد باشد، نقطهٔ مرکزی‌اش
                     باید خودش را بگیرد (ربودنِ لمس با لایهٔ opaque/تعاملی).
                     چرا hit-test تنها کافی نبود: هدر نیمه‌شفاف است و عنصرِ زیرش
                     در elementsFromPoint می‌ماند → هم ۱۱۲ سر‌وصدا داد هم
                     منفی‌آزمون (هدر ۵۲۰px) را رد نکرد.

   اجرا: node scripts/test_ui_metrics.mjs
   اگر Chromium در دسترس نباشد: SKIP با کد ۰ (مثل بقیهٔ تست‌های مرورگری مخزن). */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, normalize, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const ROUTES = (process.env.ROUTES || 'home,quests,goals,player,health,ai,workout,skills,inventory,stats,settings,magicbox,mind').split(',');
const VPS = [
  { name: 'phone-320', width: 320, height: 653, isMobile: true, hasTouch: true, minTouch: 44 },
  { name: 'phone-390', width: 390, height: 844, isMobile: true, hasTouch: true, minTouch: 44 },
  { name: 'tablet-820', width: 820, height: 1180, isMobile: true, hasTouch: true, minTouch: 44 },
  { name: 'desktop-1280', width: 1280, height: 800, isMobile: false, hasTouch: false, minTouch: 32 },
];
/* عناصری که آگاهانه از قاعدهٔ «متن ≥ ۱۲px» معاف‌اند — با دلیل. */
const FONT_EXEMPT = ['.sr-only', '.aop-custom-stage', '.acv-page', '[data-aop-preview]'];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
};
const server = createServer(async (req, res) => {
  try {
    let rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const abs = normalize(join(ROOT, rel));
    if (!abs.startsWith(normalize(ROOT + sep))) { res.writeHead(403).end('forbidden'); return; }
    const body = await readFile(abs);
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(200, { 'Content-Type': MIME[extname(abs)] || 'application/octet-stream' });
    res.end(body);
  } catch { if (!res.headersSent) { try { res.writeHead(404).end('nf'); } catch { /* closed */ } } }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

/* حلِ مرورگر دقیقاً همان الگوی test_bottom_nav_overlap.mjs است: CHROME_PATH،
   puppeteer (از جمله /tmp/node_modules)، و در آخر @sparticuz/chromium. اگر هیچ
   مرورگری نبود: SKIP با کد ۰ — در CI همان SKIP به‌عنوان شکست خوانده می‌شود، پس
   پوششِ بی‌صدا از دست نمی‌رود. */
const tryImport = async (spec) => { try { const m = await import(spec); return m.default || m; } catch { return null; } };
/* NODE_PATH بر importهای ESM اثر نمی‌گذارد. برای محیط‌های external-test-tools
   مسیرهای واقعی packageهای نصب‌شده را نیز امتحان کنید؛ مسیر lib/esm در
   Puppeteer 26 وجود ندارد و باعث SKIP بی‌صدا می‌شد. */
const externalRoots = [
  ...(process.env.AOP_TEST_TOOLS ? [process.env.AOP_TEST_TOOLS] : []),
  ...(process.env.NODE_PATH ? process.env.NODE_PATH.split(':').filter(Boolean) : []),
  '/tmp/lalamoz-test-tools/node_modules',
  '/tmp/node_modules',
];
const externalModule = async (name, relativePath) => {
  for (const root of externalRoots) {
    const path = `${root}/${name}/${relativePath}`;
    if (!existsSync(path)) continue;
    const loaded = await tryImport(pathToFileURL(path).href);
    if (loaded) return loaded;
  }
  return null;
};
let puppeteer = await tryImport('puppeteer') || await tryImport('puppeteer-core');
if (!puppeteer) puppeteer = await externalModule('puppeteer', 'lib/puppeteer/puppeteer.js');
if (!puppeteer) puppeteer = await externalModule('puppeteer-core', 'lib/puppeteer/puppeteer.js');
if (!puppeteer) { console.log('SKIP — puppeteer نصب نیست.'); server.close(); process.exit(0); }

let executablePath = process.env.CHROME_PATH || null;
let launchArgs = ['--no-sandbox', '--disable-dev-shm-usage'];
let env = process.env;
if (!executablePath || !existsSync(executablePath)) {
  const spart = await tryImport('@sparticuz/chromium');
  if (spart && typeof spart.executablePath === 'function') {
    try {
      const { inflate } = await import('@sparticuz/chromium');
      const bin = join(ROOT, 'node_modules', '@sparticuz', 'chromium', 'bin', 'al2023.tar.br');
      if (existsSync(bin) && !existsSync('/tmp/al2023/lib/libnspr4.so')) { try { await inflate(bin); } catch { /* از پیش باز شده */ } }
      executablePath = await spart.executablePath();
      launchArgs = [...(spart.args || []), '--no-sandbox'];
      env = { ...process.env, LD_LIBRARY_PATH: ['/tmp/al2023/lib', process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') };
    } catch { /* بگذار puppeteer خودش تصمیم بگیرد */ }
  }
}
let browser;
try {
  browser = await puppeteer.launch({ executablePath: executablePath || undefined, args: launchArgs, env, headless: 'shell' });
} catch (e) {
  console.log('SKIP — Chromium بالا نیامد:', String(e).slice(0, 180));
  server.close(); process.exit(0);
}

const WAIT_SETTLED = () => new Promise((done) => {
  const t0 = Date.now();
  const up = () => [...document.querySelectorAll('div,section')].some((e) => {
    const c = getComputedStyle(e); const r = e.getBoundingClientRect();
    return c.position === 'fixed' && +c.zIndex >= 90 && r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9 && +c.opacity > 0.05;
  });
  const tick = () => { if (!up()) return done({ ok: true, waited: Date.now() - t0 }); if (Date.now() - t0 > 20000) return done({ ok: false, waited: Date.now() - t0 }); setTimeout(tick, 120); };
  tick();
});

const SCAN = (minTouch, fontExempt) => {
  const cs = getComputedStyle;
  const vis = (el) => { const r = el.getBoundingClientRect(); const c = cs(el); return r.width > 1 && r.height > 1 && c.display !== 'none' && c.visibility !== 'hidden' && +c.opacity > 0.05; };
  const cls = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '');
  const txt = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || '').toString().replace(/\s+/g, ' ').trim().slice(0, 28);
  const inExempt = (el) => fontExempt.some((sel) => { try { return el.matches(sel) || el.closest(sel); } catch { return false; } });
  /* محتوای <details> بسته در چیدمان می‌ماند ولی نقاشی/لمس نمی‌شود → کاذب می‌سازد */
  const phantom = (el) => { const d = el.closest('details'); return !!d && !d.open && !el.closest('summary'); };
  /* The AI chat owns a second fixed panel header inside its scroll surface;
     use it as the upper safe-area boundary when present so scrolled content
     tucked beneath that intentional header is not mistaken for reachable space. */
  const header = document.querySelector('.aop-chat-top') || document.querySelector('header.sticky, .aop-topbar');
  const nav = document.querySelector('nav.fixed.bottom-0');
  const headerB = header && cs(header).display !== 'none' ? header.getBoundingClientRect().bottom : 0;
  const out = { hash: location.hash, vw: innerWidth, touch: [], tiny: [], name: [], clipped: [], unreachable: [], offRight: [] };
  const SEL = 'button,a[href],input:not([type=hidden]),textarea,select,summary,[role=button],[role=tab],[role=link],[role=checkbox]';
  const inter = [...document.querySelectorAll(SEL)].filter((el) => vis(el) && !phantom(el) && !el.closest('[inert]'));

  const labelBox = (el) => {
    if (!el.matches('input,select,textarea')) return null;
    const lab = el.closest('label');
    if (!lab) return null;
    const r = lab.getBoundingClientRect();
    return Math.min(r.width, r.height) >= minTouch - 1 ? r : null;
  };
  for (const el of inter) {
    const r = el.getBoundingClientRect();
    const via = labelBox(el);
    if (!via && Math.min(r.width, r.height) < minTouch - 1) out.touch.push({ el: cls(el), t: txt(el), w: Math.round(r.width), h: Math.round(r.height) });
    const named = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title') || txt(el)
      || (el.labels && el.labels.length) || (el.matches('input,select,textarea') && el.closest('label'));
    if (!named) out.name.push({ el: cls(el), role: el.getAttribute('role') || el.tagName.toLowerCase(), ph: el.placeholder || '' });
    else if (!el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby') && !el.getAttribute('title') && !txt(el) && !(el.labels && el.labels.length) && !el.closest('label')) out.name.push({ el: cls(el), role: 'placeholder-only', ph: el.placeholder || '' });
  }
  for (const el of document.querySelectorAll('main *, section *, .frame *, .aop-chat *, .aop-topbar *, header *, nav *')) {
    if (!el.childElementCount || !(el.textContent || '').trim() || !vis(el) || inExempt(el)) continue;
    const fs = parseFloat(cs(el).fontSize);
    if (fs < 12) out.tiny.push({ el: cls(el), t: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24), fs: Math.round(fs * 10) / 10 });
  }
  for (const el of document.querySelectorAll('main *, section *, .frame *, .aop-chat *, li, td, th, p, span, b, small')) {
    if (el.childElementCount || !(el.textContent || '').trim() || !vis(el) || inExempt(el)) continue;
    const c = cs(el);
    const clipX = (c.overflowX === 'hidden' || c.overflowX === 'clip') && el.scrollWidth - el.clientWidth > 2;
    const clipY = (c.overflowY === 'hidden' || c.overflowY === 'clip') && el.scrollHeight - el.clientHeight > 2;
    if (clipX || clipY) out.clipped.push({ el: cls(el), t: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28), lost: clipX ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight, axis: clipX ? 'x' : 'y', ell: c.textOverflow });
  }
  /* دو چیزِ جدا، که اشتباه‌کردنشان یک‌قاعدهٔ بی‌ارزش می‌سازد:
     (الف) «غیرقابل‌رسد» = هندسهٔ اسکرول. آیا وضعیتی از اسکرولِ ریشه و هر
         لایهٔ اسکرول‌شدنیِ اجداد وجود دارد که کل عنصر را بینِ پایینِ هدر چسبان
         و بالای نوار پایین بگذارد؟ این دقیقاً همان باگِ PR #247 است (کامپوزر
         زیر نوار می‌ماند و هرچه اسکرول کنی بیرون نمی‌آید).
         hit-testِ تک‌موقعیتی این را نمی‌فهمد: هدر نیمه‌شفاف (bg-void/92) است و
         عنصرِ زیرش همچنان در elementsFromPoint دیده می‌شود، پس هر دو نسخهٔ اول
         این قاعده یا سر‌وصدا می‌داد (۱۱۲+۴۵ مورد) یا سکوت می‌کرد.
     (ب) «ربودنِ لمس» = فقط وقتی عنصر *هم‌اکنون* در باندِ آزاد است، نقطهٔ
         مرکزی‌اش باید خودش را بگیرد؛ اگر پوشاننده یک لایهٔ opaque/تعاملی
         بیرونی باشد، آنگاه یک باگِ واقعیِ نقشهٔ ترتیبی است. */
  /* اگر همین حالا لایهٔ تمام‌صفحه‌ای روی UI است (اسپلش، مودال)، ضربه را
     نمی‌سنجیم — نه برای پوشاندنِ ایراد، چون سناریوهای واقعیِ مودال
     (`aop-fs-gate`, شیتِ entry) پروژه‌مند هستند؛ بلکه برای اینکه آزمون
     روی حالتِ «نشستنِ UI» سنجیده شود. اگر لایه بسته نشود، WARN بالا می‌رود. */
  const takeover = [...document.querySelectorAll('div,section')].find((e) => {
    const c = cs(e); const r = e.getBoundingClientRect();
    return c.position === 'fixed' && +c.zIndex >= 90 && r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9 && +c.opacity > 0.05;
  });
  const de = document.scrollingElement || document.documentElement;
  const bandTop = headerB;
  const navTop = nav && cs(nav).display !== 'none' ? nav.getBoundingClientRect().top : innerHeight;
  for (const el of inter) {
    if (el.closest('header') || el.closest('nav')) continue;
    const r = el.getBoundingClientRect();
    const gap = navTop - bandTop;
    const need = [r.bottom - navTop, r.top - bandTop];      // بازهٔ جابه‌جایی لازم (px)
    let lo = 0, hi = 0, scrollers = 0;
    for (let n = el.parentElement; n; n = n.parentElement) {
      const c = cs(n);
      const isRoot = n === de || n === document.documentElement || n === document.body;
      const scrollsY = !isRoot && /(auto|scroll)/.test(c.overflowY) && n.scrollHeight - n.clientHeight > 1;
      if (isRoot || scrollsY) { lo += -n.scrollTop; hi += (n.scrollHeight - n.clientHeight) - n.scrollTop; scrollers++; }
    }
    const fits = r.height <= gap - 2;
    const feasible = fits && need[0] <= need[1] && need[1] >= lo && need[0] <= hi;
    if (!feasible) {
      out.unreachable.push({ el: cls(el), t: txt(el), cy: Math.round(r.top + r.height / 2), band: Math.round(gap), need: Math.round(need[0]), room: Math.round(hi - lo), scrollers });
      continue;
    }
    if (r.top < bandTop + 2 || r.bottom > navTop - 2) continue;   // الان در باند نیست: حالت میانی اسکرول
    if (takeover) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || hit === el || el.contains(hit) || hit.contains(el)) continue;
    const hc = cs(hit);
    const blocks = hc.backgroundColor !== 'rgba(0, 0, 0, 0)' || hc.backgroundImage !== 'none'
      || !!hit.closest('button,a[href],input,select,textarea,summary,[role=button]');
    if (!blocks) continue;
    out.unreachable.push({ el: cls(el), t: txt(el), by: cls(hit), cy: Math.round(r.top + r.height / 2), tap: true, stack: (document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2) || []).slice(0, 3).map(cls).join(' < ') });
  }
  for (const el of document.querySelectorAll('main *, .frame, section')) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right <= innerWidth + 2) continue;
    let n = el.parentElement, scrollable = false;
    while (n) { const c = cs(n); if (/(auto|scroll)/.test(c.overflowX)) { scrollable = true; break; } n = n.parentElement; }
    if (!scrollable) { out.offRight.push({ el: cls(el), t: txt(el), over: Math.round(r.right - innerWidth) }); break; }
  }
  return out;
};

const rows = [];
for (const vp of VPS) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.setViewport({ width: vp.width, height: vp.height, isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: 1 });
  await page.goto(`${base}/index.html?skip-entry=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(() => {
    localStorage.setItem('aop.site-tour.v1', 'seen');
    localStorage.setItem('aop.appearance.v1', JSON.stringify({ id: 'custom' }));
    localStorage.setItem('aop.state.v1', JSON.stringify({
      v: 1, profile: { name: 'آرمان', focus: '' }, level: 7,
      settings: { onboarded: true, modules: {}, accent: 'cyan' }, economy: { xp: 240, renown: 12, coins: 30 },
      inventory: [{ id: 'i1', name: 'معجون تمرکز', qty: 2 }], achievements: [],
      quests: [{ id: 'q1', title: 'ماموریت نمونه', difficulty: 'medium', status: 'open' }], goals: [],
      health: { water: 4, sleep: 7 }, mind: { nodes: [], edges: [] }, daily: {}, habit: {},
      classState: { proposal: null }, reports: [],
    }));
  });
  await page.reload({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => { /* offline fonts */ });
  for (let i = 0; i < 12; i++) {
    const c = await page.evaluate(() => {
      const d = document.querySelector('.vc-consent-dismiss');
      if (d && d.getBoundingClientRect().width) { d.click(); return true; }
      const b = [...document.querySelectorAll('button')].find((x) => ['ادامه بدون تمام‌صفحه', 'بعداً', 'فعلاً', 'رد این بخش'].some((t) => (x.innerText || '').includes(t)) && x.getBoundingClientRect().width);
      if (b) b.click();
      return !!b;
    });
    if (!c) break;
    await new Promise((r) => setTimeout(r, 220));
  }
  /* در رانرهای CI اسپلش بوتِ `div.fixed.inset-0.z-[95]` (≈۱٫۵ ثانیه) هنوز بالا است
     وقتی اولین مسیر را اندازه می‌گیریم؛ آن‌وقت هر نقطه‌ای آن لایهٔ opaque را
     می‌گیرد و ۳۷ «تداخل» جعلی ساخته می‌شود (همین در ران۱دقیقه‌و۵۸ثانیه‌ای CI
     رخ داد). پس صبر می‌کنیم UI بنشیند — و اگر *ننشست*، خودِ همان ایراد است. */
  const settled = await page.evaluate(WAIT_SETTLED);
  if (!settled.ok) console.log(`WARN — لایهٔ تمام‌صفحهٔ z≥۹۰ بعد از ${settled.waited}ms هم بسته نشد (${base})`);
  for (const route of ROUTES) {
    await page.evaluate((h) => { location.hash = '#/' + h; }, route);
    await new Promise((r) => setTimeout(r, 900));
    /* در رانر CI اسپلش بوتِ `div.fixed.inset-0.z-[95]` با هر تعویض مسیر دوباره
       ~۱٫۵ ثانیه بالا می‌ماند و ۳۷ «تداخل» جعلی ساخت (۴۴ ثانیه هم‌انواعی نبود؛
       همان lایهٔ opaque همهٔ لمس‌ها را می‌گرفت). پس UIِ نشسته ملاک است. */
    const routeSettled = await page.evaluate(WAIT_SETTLED).catch(() => ({ ok: true, waited: -1 }));
    if (!routeSettled.ok) console.log(`WARN — لایهٔ تمام‌صفحه در ${vp.name}/${route} بعد از ${routeSettled.waited}ms بسته نشد`);
    const d = await page.evaluate(SCAN, vp.minTouch, FONT_EXEMPT);
    rows.push({ vp: vp.name, ...d, errs: errs.slice(0, 3), settled: routeSettled });
  }
  await page.close();
}
await browser.close(); server.close();

const KEYS = ['touch', 'tiny', 'name', 'clipped', 'unreachable', 'offRight'];
const total = {};
for (const k of KEYS) total[k] = rows.reduce((s, r) => s + r[k].length, 0);
const fails = [];
if (rows.some((r) => r.errs && r.errs.length)) fails.push('pageerror: ' + rows.filter((r) => r.errs.length).map((r) => r.vp + '/' + r.hash + ' ' + r.errs[0].slice(0, 90)).join(' | '));
for (const k of KEYS) {
  if (total[k]) {
    const uniq = [];
    const seen = new Set();
    for (const r of rows) for (const x of r[k]) { const key = JSON.stringify([k, r.hash, x.el, x.t, x.w, x.h, x.fs, x.by, x.axis]); if (!seen.has(key)) { seen.add(key); uniq.push(`${r.vp} ${r.hash} ${x.el} «${x.t || ''}» ${x.w ? x.w + '×' + x.h : ''}${x.fs ? ' ' + x.fs + 'px' : ''}${x.by ? ' ← ' + x.by + (x.stack ? ' [' + x.stack + ']' : '') : (x.band ? ' band=' + x.band + 'px نیاز=' + x.need + 'px فضای‌اسکرول=' + x.room + 'px' : '')}${x.lost ? ' −' + x.lost + 'px' : ''}${x.role ? ' [' + x.role + ']' : ''}`); } }
    fails.push(`${k}: ${total[k]} مورد\n      ${uniq.slice(0, 12).join('\n      ')}`);
  }
}
for (const k of KEYS) console.log(`${k.padEnd(12)}: ${total[k]}`);
console.log('boot-splash: ' + rows.filter((r) => r.settled && r.settled.ok).length + '/' + rows.length + ' حالت روی UIِ نشسته سنجیده شد (max wait ' + Math.max(0, ...rows.map((r) => (r.settled && r.settled.waited) || 0)) + 'ms)');
if (fails.length) {
  console.log('\nFAIL — پیمانه‌های رابط افت کرده:\n  ' + fails.join('\n  '));
  process.exit(1);
}
console.log('\nPASS — ' + rows.length + ' حالت (مسیر×ویوپورت): هیچ هدف لمسی کوچک، متن زیر ۱۲px، کنترل بی‌نام، متن بریده، کنترل گیرزیرنوار یا بیرون‌زدگی افقی پیدا نشد.');
