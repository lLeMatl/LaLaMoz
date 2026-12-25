/* scripts/test_hidden_update_race.mjs — تب مخفی: تازه‌سازیِ بی‌صدا نباید در
   میانهٔ یک بررسیِ در حال انجام گم شود
   ─────────────────────────────────────────────────────────────────────────────
   چرا این تست وجود دارد:
   `platform-updates.js` وقتی تب مخفی می‌شود، «تازه‌سازی آفلاین» می‌کند:
   `visibilitychange` → `apply(true)` (برو، چون کاربر نمی‌بیند) و
   `backgroundCheck()` (یک GETِ ارزان). ولی اگر همان لحظه یک `check()` دیگر
   در حالِ fetch باشد، هر دو مسیر بی‌اثر می‌شوند:
     · `backgroundCheck()` با `if(checking…) return` زودتر برمی‌گردد؛
     · انتهای همان `check()`ِ در حال انجام `apply()` را **بدون force** صدا می‌زند
       و `apply()` خط اولِ خودش می‌گوید `if(!force && document.hidden) return`.
   نتیجه: نسخهٔ تازه در `pending` ثبت می‌شود ولی هیچ‌کس apply نمی‌کند؛
   `setInterval(apply,4000)` هم force ندارد، پس تا visible شدنِ دوباره صفحه با
   همان بیلدِ کهنه می‌ماند و تازه‌سازی با «پرشِ قابل‌مشاهده» انجام می‌شود — دقیقاً
   همان چیزی که این طراحی قول می‌دهد رخ ندهد.
   این ریس را `scripts/test_updates_browser.mjs` (بلوکِ تبِ مخفی، سطر ۱۲۵)
   تصادفی می‌دید: ۴ ران روی HEAD = ۱ شکست، ۴ ران با تغییراتِ این راند = ۳ شکست،
   همان سطر، همان پیام («once the draft is safe the refresh must run by itself»).
   پس ناپایداری مالِ خودِ اپ بود نه مالِ محیط.
   این تست همان ریس را **مجبُری** می‌کند: پاسخ `release.json` ۶۰۰ms تأخیر دارد،
   و مخفی‌شدن در میانهٔ همان fetch می‌افتد. سقفِ صبر ۸ ثانیه است (اپ هیچ تایمر
   مخفیِ کوتاهی ندارد که بتواند اشتباهاً نجاتش دهد).
   ─────────────────────────────────────────────────────────────────────────────
   usage: node scripts/test_hidden_update_race.mjs
   browser: CHROME_PATH → @sparticuz/chromium → puppeteer; otherwise SKIPPED rc=0  */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = normalize(join(fileURLToPath(new URL('.', import.meta.url)), '..'));
const FETCH_DELAY_MS = Number(process.env.FETCH_DELAY_MS || 600);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.opus': 'audio/ogg', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain', '.ico': 'image/x-icon',
};
const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40);
let serving = OLD;                       // «CDN»: تا /__publish صدا نزده‌ایم، نسخهٔ فعلی
let fetchDelay = 0;                      // ۰ برای بررسی‌های پیش‌پاافتاده، بعداً پنجرهٔ ریس
let inflight = 0;                        // چند درخواستِ release.json همین حالا باز است
let requests = 0;                        // جمعِ درخواست‌ها، برای تشخیصِ «چیزی حرکت نکرد»

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  try {
    if (url.pathname === '/assets/data/release.json') {
      // پاسخِ آهسته = پنجرهٔ ریس را باز می‌کند؛ no-store تا کشِ Chromium در
      // «no-cache» دست‌کاری‌شدهٔ اپ دخلی نداشته باشد.
      inflight++; requests++;
      if (process.env.TRACE === '1') console.log(`  [server] release.json درخواست شد @${Date.now() % 100000} (سرو: ${serving.slice(0, 1)}…)`);
      await new Promise((r) => setTimeout(r, fetchDelay));
      inflight--;
      if (process.env.TRACE === '1') console.log(`  [server] release.json @${Date.now() % 100000} → ${serving.slice(0, 1)}…`);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ version: serving }));
      return;
    }
    if (url.pathname === '/__state') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ serving, inflight, requests }));
      return;
    }
    if (url.pathname === '/__publish') {
      serving = url.searchParams.get('version') || NEW;
      fetchDelay = Number(url.searchParams.get('delay') || FETCH_DELAY_MS);
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('published ' + serving.slice(0, 6));
      return;
    }
    if (url.pathname === '/hidden-race.html') {
      // صفحه‌ای که با `?_aop_release=` درخواست می‌شود، همان بیلدِ تازه را سرو
      // می‌کند (چیزی که در تولید، CDN پس از انتشار می‌دهد). بدون این، مرحلهٔ
      // دوم تست می‌گفت «meta هنوز کهنه است» درحالی‌که ناوبری درست انجام شده بود.
      const meta = url.searchParams.get('_aop_release') || OLD;
      if (process.env.TRACE === '1') console.log(`  [server] سندِ صفحه متا=${meta.slice(0, 1)}… (پارامتر=${(url.searchParams.get('_aop_release') || '—').slice(0, 1)}…)`);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<meta name="aop-release" content="${meta}">` +
        '<script src="./assets/js/platform-updates.js" defer></script>' +
        '<textarea aria-label="draft"></textarea>');
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const abs = normalize(join(ROOT, rel));
    if (!abs.startsWith(normalize(ROOT + sep))) { res.writeHead(403).end(); return; }
    const body = await readFile(abs);
    res.writeHead(200, { 'Content-Type': MIME[extname(abs)] || 'application/octet-stream' });
    res.end(body);
  } catch { try { res.writeHead(404).end('not found'); } catch { } }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const tryImport = async (spec) => { try { const m = await import(spec); return m.default || m; } catch { return null; } };
const puppeteer = await tryImport('puppeteer') || await tryImport('puppeteer-core');
if (!puppeteer) { console.log('hidden update race: SKIPPED (puppeteer نصب نیست)'); server.close(); process.exit(0); }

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
  console.log('hidden update race: SKIPPED (Chromium بالا نیامد: ' + String(err).slice(0, 120) + ')');
  server.close();
  process.exit(0);
}

const page = await browser.newPage();
// `waitFor` عمداً چرخشی است: `location.replace` هنگام جابه‌جایی، context ای را
// که `page.waitForFunction` در آن poll می‌کند نابود می‌کند و puppeteer گاه
// «Execution context was destroyed» می‌دهد به‌جای ادامه در سندِ تازه (در ران‌های
// واقعی همین تست، خطِ ۲ از ۳ ران این‌طور افتاد). پس شرط را تا سقفِ زمانِ کلی
// دوباره می‌سنجیم؛ شرطِ خودشان عوض نشده، فقط حمل‌ونقلِ آن مقاوم شده است.
async function waitFor(fn, budgetMs, label) {
  const t0 = Date.now();
  let last = '';
  while (Date.now() - t0 < budgetMs) {
    try {
      if (await page.waitForFunction(fn, { timeout: Math.min(2000, budgetMs - (Date.now() - t0)) })) return true;
    } catch (err) { last = String(err.message).split('\n')[0].slice(0, 60); }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`${label}: ${last || 'شرط برقرار نشد'}`);
}


page.on('pageerror', (e) => console.log('PAGEERROR ' + String(e).slice(0, 160)));
try {
  await page.goto(`${base}/hidden-race.html#/goals`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => !!(window.AOPRelease && document.querySelector('meta[name="aop-release"]')), { timeout: 10000 });
  // دامِ ران‌های پیشین: روی «بررسیِ نخست تمام شد» نمی‌شود تکیه کرد — `current`
  // از <meta> هنگام پارس خوانده می‌شود، پس شرطِ «version===OLD && !pending»
  // بی‌آنکه حتی یک fetch انجام شده باشد درست است؛ و در بعضی ران‌ها fetchِ اول
  // دیر می‌افتاد (requestIdleCallback در headless-shell) و حلقهٔ بی‌سقف، تست را
  // معلق کرد. چیزی که واقعاً لازم است فقط این است: موقع مخفی‌کردن، درخواستِ
  // داوریِ ما «باز» باشد — و سرور خودش می‌گوید چند درخواست in-flight است.
  await waitFor(() => window.AOPRelease.version === 'a'.repeat(40) && !window.AOPRelease.pending, 10000, 'نسخهٔ صفحه از <meta> خوانده نشد');
  await page.evaluate((d) => fetch(`/__publish?version=${'b'.repeat(40)}&delay=${d}`), FETCH_DELAY_MS);

  // «در حال بررسی» شدن باید از رویدادِ واقعی بیاید، نه از AOPRelease.check()
  // (که promise‌اش را می‌توانیم صبر کنیم و ریس از دست می‌رود): همان کاری که خودِ
  // اپ به «اتصال دوباره» گوش می‌دهد — skewِ ساعت + رویداد online، تا TTL بشکند.
  await page.evaluate(() => {
    const now = Date.now.bind(Date);
    window.__skew = (window.__skew || 0) + 60001;
    Date.now = () => now() + window.__skew;
    window.dispatchEvent(new Event('online'));
  });
  const st0 = Date.now();
  let state = {};
  while (Date.now() - st0 < 6000) {
    state = await (await fetch(`${base}/__state`)).json();
    if (state.inflight > 0) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(state.inflight > 0, `هیچ درخواستِ release.json در جریان نشد (requests=${state.requests}) — ریس بازتولید نشد`);
  const flight = await page.evaluate(async (d) => {
    // وسطِ همان fetch که هنوز پاسخی نگرفته، تب مخفی می‌شود:
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.__t0 = performance.now();
    return { pendingAtHide: window.AOPRelease.pending || '', hiddenAt: Math.round(performance.now()) };
  }, FETCH_DELAY_MS);
  assert.equal(flight.pendingAtHide, '', `پیش از مخفی‌شدن نباید نسخهٔ معلومی وجود داشته باشد (was ${flight.pendingAtHide}) — تست ریس را نسنجیده`);

  // اینجا در HEAD هیچ‌کس apply(true) صدا نمی‌زند: fetch تمام می‌شود، applyِ
  // بی‌force به‌خاطر hidden برمی‌گردد، و تایمرهای مخفی هم throttle می‌شوند.
  if (process.env.TRACE === '1') {
    await new Promise((r) => setTimeout(r, 8000));
    console.log('  [trace] ' + JSON.stringify(await page.evaluate(() => ({ pending: window.AOPRelease.pending, cur: window.AOPRelease.version, url: location.href.slice(-40), hidden: document.hidden, skew: window.__skew }))));
  }
  await waitFor(() => new URL(location.href).searchParams.has('_aop_release'), 8000, 'تازه‌سازیِ بی‌صدا انجام نشد');
  // توجه: NEW/PUBLIC در node تعریف‌اند و در تابعِ serialize‌شدهٔ صفحه در دسترس
  // نیستند — باید مقدار را داخل خودِ تابع بسازیم (قبلاً همین، شرطِ دوم را همیشه
  // ReferenceError می‌داد و تستِ درست، نادرست قرمز می‌شد).
  await waitFor(() => document.querySelector('meta[name="aop-release"]').content === 'b'.repeat(40), 10000, 'سندِ تازه نسخهٔ منتشرشده را ندارد');
  assert.equal(new URL(page.url()).hash, '#/goals', 'تازه‌سازیِ مخفی نباید مسیر را ببازد');

  console.log('PASS hidden update race: مخفی‌شدن وسطِ یک بررسیِ در حال انجام، تازه‌سازیِ بی‌صدا را گم نمی‌کند');
} catch (err) {
  const state = await page.evaluate(() => ({ pending: window.AOPRelease && window.AOPRelease.pending, cur: window.AOPRelease && window.AOPRelease.version, url: location.href.slice(-60) })).catch(() => ({}));
  if (process.env.DIAG === '1') {
    // کیلومترِ تشخیصی (فقط با DIAG=1): «آیا apply کلاً کار می‌کند؟» را از «آیا
    // فقط مسیرِ مخفی گم شده» جدا می‌کند.
    const diag = await page.evaluate(async () => {
      const out = {};
      try { await window.AOPRelease.check(); } catch (e) { out.checkThrew = String(e).slice(0, 60); }
      await new Promise((r) => setTimeout(r, 1200));
      out.afterForcedCheck = location.href.includes('_aop_release');
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((r) => setTimeout(r, 2500));
      out.afterVisible = location.href.includes('_aop_release');
      out.meta = (document.querySelector('meta[name="aop-release"]') || {}).content;
      out.pending = window.AOPRelease.pending; out.cur = window.AOPRelease.version;
      return out;
    }).catch((e) => ({ diagError: String(e).slice(0, 120) }));
    console.log('  DIAG: ' + JSON.stringify(diag));
  }
  console.log('hidden update race: FAIL — ' + String(err.message).split('\n')[0]);
  console.log('  وضعیتِ نگه‌داشته‌شده: ' + JSON.stringify(state) + ' (pending ثبت شد ولی apply نشد ⇒ پرشِ قابل‌مشاهده هنگام بازگشت کاربر)');
  await page.screenshot({ path: `${ROOT}/tmp/hidden-update-race-failure.png` }).catch(() => { });
  process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
