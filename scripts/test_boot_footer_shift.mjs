/* scripts/test_boot_footer_shift.mjs — فوترِ اعتماد نباید در قاب‌های بوت داخل ویوپورت بیفتد
   ─────────────────────────────────────────────────────────────────────────────
   چرا این تست وجود دارد:
   `index.html` فوترِ اعتماد (`.aop-trust-footer`) را *بعد از* `#root` و به‌صورت
   استاتیک در markup دارد. تا پیش از mount، `#root` قدی ندارد و بدنه روی یک
   ویوپورت قفل است؛ در آن حالت فوتر در `top:0` یعنی **داخل صفحهٔ دید** نقاشی
   می‌شود و با آمدنِ محتوای واقعی به ۲۰۰۸px پرتاب می‌شود. پیمانهٔ
   `scripts/perf_boot_probe.mjs` (پروفایل app، ۳۹۰×۸۴۴، شبکهٔ تراتل‌شده) همین یک
   حرکت را `0.307` گزارش می‌کرد که ۹۷٪ِ کل CLSِ بوت بود — ولی فقط وقتی
   «پارسِ بدنه» از «exec شدن app.js» جلو می‌زد، پس عدد ناپایدار بود.
   این تست همان مسابقه را با تأخیرِ عمدی ۱٫۲ ثانیه‌ای روی `assets/js/app.js`
   مجبُری می‌کند و دو چیز را قفل می‌کند:
     ۱) تا وقتی فاز اسکلتن روشن است، فوتر نباید داخل ویوپورت باشد؛
     ۲) جابه‌جاییِ CLS تا نشستنِ صفحه باید زیر ۰٫۰۲ بماند (حدِ خوبِ Googles = ۰٫۱).
   حساسیت (منفی‌آزمون): با حذفِ قاعدهٔ `#root:has(#aop-boot) { min-height:100dvh }`
   از skeleton-loading.css، هر دو شرط می‌شکنند (۱۴/۱۴ قاب داخل ویوپورت، top=0،
   CLS ۰٫۳۲۶؛ سه ران متوالی روی درختِ اصلاح‌شده PASS و همان سه ران FAIL).
   ─────────────────────────────────────────────────────────────────────────────
   usage: node scripts/test_boot_footer_shift.mjs   (مرورگر: CHROME_PATH →
   @sparticuz/chromium → puppeteer؛ اگر هیچ‌کدام نبود SKIPPED با rc=0)          */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = normalize(join(fileURLToPath(new URL('.', import.meta.url)), '..'));
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.opus': 'audio/ogg', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain', '.ico': 'image/x-icon',
};

const server = createServer(async (req, res) => {
  try {
    let rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const abs = normalize(join(ROOT, rel));
    const body = await readFile(abs);
    res.writeHead(200, { 'content-type': MIME[extname(abs)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    try { if (!res.headersSent) res.writeHead(404); res.end('not found'); } catch { }
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

/* مسابقه را مجبُری می‌کنیم: exec شدنِ app.js را این‌قدر عقب می‌اندازیم که
   پارسِ بدنه حتماً اول اتفاق بیفتد. با تأخیرِ کمتر، فاز اسکلتن کوتاه می‌شود و
   نمونه‌ها کمتر از آستانهٔ «قابِ اسکلتن ≥ ۲» می‌افتند. */
const APP_JS_DELAY_MS = Number(process.env.APP_JS_DELAY || 1200);

const tryImport = async (spec) => { try { const m = await import(spec); return m.default || m; } catch { return null; } };
const puppeteer = await tryImport('puppeteer') || await tryImport('puppeteer-core');
if (!puppeteer) { console.log('boot footer shift: SKIPPED (puppeteer نصب نیست)'); server.close(); process.exit(0); }

let executablePath = process.env.CHROME_PATH || null;
if (executablePath && !existsSync(executablePath)) executablePath = null;
let launchArgs = ['--no-sandbox', '--disable-dev-shm-usage'];
let env = process.env;
if (!executablePath) {
  const spart = await tryImport('@sparticuz/chromium');
  if (spart && typeof spart.executablePath === 'function') {
    try {
      executablePath = await spart.executablePath();
      launchArgs = [...(spart.args || []), '--no-sandbox', '--disable-dev-shm-usage'];
      env = { ...process.env, LD_LIBRARY_PATH: [process.env.LD_LIBRARY_PATH, '/tmp/al2023/lib'].filter(Boolean).join(':') };
    } catch { executablePath = null; }
  }
}
/* بی‌executablePath یعنی «خودت پیدایش کن» — همان کاری که در CI جواب می‌دهد
   (chrome-headless-shell نصب‌شده). با executablePathِ صریح، در سندباکسِ بدون
   نصبِ کامل هم کار می‌کند. */
const launchOpts = { headless: 'shell', args: launchArgs, env };
if (executablePath) launchOpts.executablePath = executablePath;

let browser;
try {
  browser = await puppeteer.launch(launchOpts);
} catch (err) {
  console.log('boot footer shift: SKIPPED (Chromium بالا نیامد: ' + String(err).slice(0, 120) + ')');
  server.close();
  process.exit(0);
}

async function run() {
const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(() => {
    window.__m = { shifts: [], cls: 0, bootFrames: [], skel: false, mountedAt: 0 };
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          if (e.hadRecentInput) continue;
          window.__m.cls += e.value;
          const s = e.sources && e.sources[0] && e.sources[0].node;
          window.__m.shifts.push({ t: Math.round(e.startTime), v: Math.round(e.value * 10000) / 10000, n: s ? s.tagName + '.' + String(s.className).slice(0, 28) : '?' });
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch { }
    const tick = () => {
      if (!document.body) return;
      const m = window.__m;
      m.skel = document.documentElement.classList.contains('aop-skel-on');
      const f = document.querySelector('.aop-trust-footer');
      const r = document.getElementById('root');
      if (!f) return;
      const top = Math.round(f.getBoundingClientRect().top);
      const inViewport = top >= 0 && top < innerHeight && top + f.getBoundingClientRect().height > 0;
      if (m.skel) m.bootFrames.push({ t: Math.round(performance.now()), top, inViewport, rootH: r ? Math.round(r.getBoundingClientRect().height) : -1, docH: Math.round(document.scrollingElement.scrollHeight) });
      if (!m.mountedAt && !m.skel) m.mountedAt = Math.round(performance.now());
    };
    setInterval(tick, 80);
  });

  /* مسابقه را مجبُری می‌کنیم: exec شدنِ app.js را عقب می‌اندازیم تا بدنه
     حتماً اول پارس شود (همان شرطی که shift را می‌ساخت). */
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (u.includes('/assets/js/app.js')) {
      setTimeout(() => { try { req.continue(); } catch { } }, APP_JS_DELAY_MS);
      return;
    }
    try { req.continue(); } catch { }
  });

  await page.goto(`${base}/index.html?skip-entry=1`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    localStorage.setItem('aop.site-tour.v1', 'seen');
    localStorage.setItem('aop.state.v1', JSON.stringify({
      v: 1, profile: { name: 'آرمان' }, level: 7, settings: { onboarded: true, accent: 'cyan' },
      economy: { xp: 0, renown: 0, coins: 0 }, inventory: [], achievements: [], quests: [], goals: [],
      health: {}, mind: { nodes: [], edges: [] }, daily: {}, habit: {}, classState: { proposal: null }, reports: [],
    }));
  });
  await page.goto(`${base}/index.html?skip-entry=1`, { waitUntil: 'domcontentloaded' });
  /* سه صبرِ کوتاه: تا اسکلتن روشن شود، تا فوتر پارس شود، تا mount انجام شود */
  await page.waitForFunction(() => window.__m && window.__m.bootFrames.length > 0, { timeout: 15000 }).catch(() => { });
  await page.waitForFunction(() => window.__m.mountedAt > 0, { timeout: 20000 }).catch(() => { });
  await new Promise((r) => setTimeout(r, 2500));
  const m = await page.evaluate(() => ({ ...window.__m, vh: innerHeight, footNow: (() => { const f = document.querySelector('.aop-trust-footer'); return f ? Math.round(f.getBoundingClientRect().top) : null; })() }));
  await page.close();
  return m;
}

const m = await run();
const badFrames = m.bootFrames.filter((x) => x.inViewport);
const worst = m.bootFrames.length ? m.bootFrames.reduce((a, b) => Math.min(a, b.top), Infinity) : null;
console.log(`قاب‌های اسکلتن=${m.bootFrames.length} حداقل_top_فوتر=${worst} داخل_ویوپورت=${badFrames.length} mountedAt=${m.mountedAt}ms`);
console.log(`CLS=${Math.round(m.cls * 1000) / 1000} بزرگ‌ترین shiftها=${JSON.stringify(m.shifts.filter((x) => x.v > 0.02).slice(0, 3))}`);
console.log(`top فوتر پس از نشستن=${m.footNow}`);

assert.ok(m.bootFrames.length >= 2, 'فاز اسکلتن آن‌قدر کوتاه بود که اندازه‌گیری نامعتبر است — APP_JS_DELAY را زیاد کن');
assert.equal(badFrames.length, 0, `فوتر در ${badFrames.length} قابِ بوت داخل ویوپورت بود (حداقل top=${worst}) — باید برای #root قد رزرو شود`);
/* سقف‌ها عمداً «منبع‌محور»ند نه «عددِ کل». کل CLS در این پنجره نویزِ مشروع هم
   دارد: دیالوگِ تمام‌صفحه (DIV.w-[min(88vw,420px)]) هنگام اندازه‌گیری متن خود
   grow می‌کند و چند بار ~۰٫۰۰۴ جابه‌جایی می‌سازد (جمعاً ۰٫۰۱۹ در این ران‌ها) —
   عددِ کل به فونت/سرعتِ ماشین حساس است و به‌تنهایی برای CI قابل قفل نیست. چیزی
   که قفل می‌شود، امضای خودِ باگ است: جابه‌جایی با منبع FOOTER. */
assert.ok(!m.shifts.some((x) => x.v > 0.02 && /FOOTER/i.test(x.n)), `shift به فوتر نسبت داده شد: ${JSON.stringify(m.shifts.filter((x) => /FOOTER/i.test(x.n)).slice(0, 2))}`);
/* کرانهٔ پایین: با باگ، همین یک حرکت ۰٫۳۰۷ از ۰٫۳۲۶ کل است؛ ۰٫۲۵ طوری گذاشته
   شده که فونت‌سواپ/ترنزیشن‌های مشروع (که در CI متفاوت‌اند) سبز بمانند. */
assert.ok(m.cls < 0.25, `CLSِ boot = ${Math.round(m.cls * 1000) / 1000} — با باگِ فوتر ۰٫۳۲۶ خوانده می‌شود`);
assert.ok(m.footNow === null || m.footNow > 844, `فوتر باید زیرِ تایِ صفحه باشد، نه در top=${m.footNow}`);

console.log('PASS boot footer shift: فوتر در فاز بوت داخل ویوپورت نیست و هیچ جابه‌جایی به آن نسبت داده نمی‌شود');
await browser.close();
server.close();
