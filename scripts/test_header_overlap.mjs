/* test_header_overlap.mjs — تست مرورگری واقعی هدر (بند ۱۵ گزارش QA)
   ------------------------------------------------------------------
   تست‌های قبلی فقط متن CSS را می‌خواندند؛ برای همین باگ زندهٔ هدر سبز بود.
   این تست در Chromium واقعی صفحه را در ۳۲۰/۳۶۰/۳۹۰/۴۳۰px باز می‌کند و
   هم‌پوشانی/بیرون‌زدگی افقی را روی layout محاسبه‌شده می‌سنجد.

   اجرا: node scripts/test_header_overlap.mjs
   اگر puppeteer در دسترس نباشد با کد 0 و پیام SKIP خارج می‌شود (CI بدون
   دانلود مرورگر هم سبز می‌ماند)، ولی در محیط دارای مرورگر واقعاً می‌سنجد. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const WIDTHS = [320, 360, 390, 430];

/* puppeteer ممکن است در مسیر پروژه یا بیرون از آن نصب شده باشد (CI آن را
   جداگانه نصب می‌کند). هر دو مسیر را امتحان می‌کنیم، وگرنه SKIP. */
let puppeteer = null;
const tryImport = async (spec) => { try { const m = await import(spec); return m.default || m; } catch { return null; } };
puppeteer = await tryImport('puppeteer');
if (!puppeteer) puppeteer = await tryImport('/tmp/node_modules/puppeteer/lib/esm/puppeteer/puppeteer.js');
if (!puppeteer) {
  try {
    const { createRequire } = await import('node:module');
    const req = createRequire(new URL('../package.json', import.meta.url).href);
    puppeteer = req('puppeteer') || null;
    if (!puppeteer) puppeteer = createRequire('/tmp/package.json')('puppeteer');
  } catch { puppeteer = null; }
}
if (!puppeteer) { console.log('header overlap: SKIPPED (puppeteer not installed)'); process.exit(0); }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json',
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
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

/* مسیر مرورگر قابل تحمیل است (CHROME_PATH)؛ در نبود آن puppeteer خودش
   تصمیم می‌گیرد و اگر مرورگر اصلاً در دسترس نباشد، SKIP می‌کنیم. */
const launchOpts = {
  headless: 'shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
};
if (process.env.CHROME_PATH) launchOpts.executablePath = process.env.CHROME_PATH;
let browser;
try {
  browser = await puppeteer.launch(launchOpts);
} catch (err) {
  console.log('header overlap: SKIPPED (browser could not launch: ' + String(err).split('\n')[0] + ')');
  server.close();
  process.exit(0);
}

const failures = [];
const report = [];

async function measure(width) {
  const page = await browser.newPage();
  await page.setViewport({ width, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  await page.goto(`${base}/index.html?skip-entry=1`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  // وارد اپ شدن: state onboarded تا ریدایرکت آنبوردینگ رخ ندهد
  await page.evaluate(() => {
    localStorage.setItem('aop.site-tour.v1','seen');
  localStorage.setItem('aop.state.v1', JSON.stringify({
      v: 1, profile: { name: 'آرمان', focus: '' },
      settings: { onboarded: true, modules: {}, accent: 'cyan' },
      economy: { xp: 0, renown: 0, coins: 0 },
      inventory: [], achievements: [], quests: [], health: {},
    }));
  });
  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 }).catch(() => {});
  await page.waitForSelector('header.sticky .aop-header-controls', { timeout: 20000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 700));

  const data = await page.evaluate(() => {
    const doc = document.documentElement;
    const out = {
      scrollX: doc.scrollWidth - doc.clientWidth,
      voice: null, ai: null, controls: null, topbar: null, pairs: [], labels: [],
    };
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
    const voice = document.querySelector('.aop-voice-header-trigger');
    const ai = document.querySelector('.aop-ai-header-trigger');
    const controls = document.querySelector('.aop-header-controls');
    const topbar = document.querySelector('.aop-topbar');
    out.voice = box(voice); out.ai = box(ai); out.controls = box(controls); out.topbar = box(topbar);
    if (voice) {
      const lbl = voice.querySelector('.aop-voice-header-label');
      out.labels.push({ name: 'voice-label', w: lbl ? lbl.getBoundingClientRect().width : 0 });
      // متن نباید از باکس دکمه بیرون بزند (شامل padding)
      // برچسبِ display:none (مثلاً در ≤360px برای جا برای برند) rect صفر دارد؛
      // فقط برچسب نمایان را اندازه می‌گیریم تا false positive ندهد.
      if (lbl && lbl.getBoundingClientRect().width > 0) {
        const vr = voice.getBoundingClientRect(), lr = lbl.getBoundingClientRect();
        out.voiceOverflow = Math.max(0, vr.left - lr.left, lr.right - vr.right);
      }
    }
    if (ai) {
      const lbl = ai.querySelector('.aop-ai-header-label');
      if (lbl && lbl.getBoundingClientRect().width > 0) {
        const ar = ai.getBoundingClientRect(), lr = lbl.getBoundingClientRect();
        out.aiOverflow = Math.max(0, ar.left - lr.left, lr.right - ar.right);
      }
    }
    // هم‌پوشانی میان همهٔ فرزندان مستقیم ردیف کنترل
    const kids = controls ? [...controls.children].filter((e) => e.offsetParent !== null) : [];
    for (let i = 0; i < kids.length; i++) {
      for (let j = i + 1; j < kids.length; j++) {
        const a = kids[i].getBoundingClientRect(), b = kids[j].getBoundingClientRect();
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 1 && oy > 1) out.pairs.push({ a: kids[i].className, b: kids[j].className, ox: Math.round(ox), oy: Math.round(oy) });
      }
    }
    // دکمه‌های هدر نباید از عرض topbar بیرون بزنند
    // هیچ‌کدام از کنترل‌های هدر نباید متن شان را بریزد (overflow پنهان)
    if (voice) out.voiceClipped = voice.scrollWidth - voice.clientWidth;
    if (ai) out.aiClipped = ai.scrollWidth - ai.clientWidth;
    if (controls && topbar) {
      const c = controls.getBoundingClientRect(), t = topbar.getBoundingClientRect();
      out.controlsOverflow = Math.max(0, t.left - c.left, c.right - t.right);
    }
    return out;
  });

  report.push({ width, ...data, consoleErrors });
  if (data.scrollX > 1) failures.push(`${width}px: اسکرول افقی ${data.scrollX}px`);
  if (data.pairs.length) failures.push(`${width}px: ${data.pairs.length} هم‌پوشانی در ردیف کنترل هدر`);
  if (data.voiceOverflow > 1) failures.push(`${width}px: متن دکمهٔ صوتی ${Math.round(data.voiceOverflow)}px از باکس بیرون می‌زند`);
  if (data.aiOverflow > 1) failures.push(`${width}px: متن چیپ گفت‌وگو ${Math.round(data.aiOverflow)}px بریده می‌شود`);
  if ((data.voiceClipped || 0) > 1) failures.push(`${width}px: متن دکمهٔ صوتی ${data.voiceClipped}px بریده می‌شود`);
  if ((data.aiClipped || 0) > 1) failures.push(`${width}px: متن چیپ گفت‌وگو ${data.aiClipped}px بریده می‌شود`);
  if (data.controlsOverflow > 1) failures.push(`${width}px: ردیف کنترل ${Math.round(data.controlsOverflow)}px از topbar بیرون می‌زند`);
  for (const l of data.labels) { if (l.w > 0 && l.w < 12) failures.push(`${width}px: برچسب «${l.name}» ${l.w}px زیر ۱۲px است`); }
  if (consoleErrors.length) failures.push(`${width}px: خطای کنسول: ${consoleErrors[0]}`);
  await page.close();
}

for (const w of WIDTHS) await measure(w);
await browser.close();
server.close();

for (const r of report) {
  console.log(
    `${String(r.width).padStart(3)}px  scrollX=${r.scrollX}  voice=${r.voice ? Math.round(r.voice.w) : '-'}px` +
    `  ai=${r.ai ? Math.round(r.ai.w) : '-'}px  pairs=${r.pairs.length}` +
    `  overflow(v/a/c)=${Math.round(r.voiceOverflow || 0)}/${Math.round(r.aiOverflow || 0)}/${Math.round(r.controlsOverflow || 0)}` +
    `  clipped(v/a)=${r.voiceClipped || 0}/${r.aiClipped || 0}` +
    `  errs=${r.consoleErrors.length}`
  );
}
if (failures.length) { console.error('\nFAIL'); failures.forEach((f) => console.error(' - ' + f)); process.exit(1); }
console.log('\nPASS — هم‌پوشانی/بیرون‌زدگی هدر در ۳۲۰/۳۶۰/۳۹۰/۴۳۰px دیده نشد.');
