/* test_skeleton_browser.mjs — راستی‌آزمایی واقعی CSS اسکلت لودینگ در Chromium
   ---------------------------------------------------------------------------------
   تست jsdom فقط زمان‌بندی DOM را می‌سنجد؛ این تست در مرورگر واقعی computed style را
   می‌خواند تا مطمئن شویم سلکتورها واقعاً می‌خورند: پوشش «همه چیز» (بلوکِ بدون قاب
   مثل aop-quest-filters هم اسکلت می‌گیرد)، سایه/شیمر روی محاسبه‌شده، پنهان‌شدن
   محتوا، استثنای دیالوگ، و خروجِ تمیز. اسکرین‌شات‌ها در AOP_SHOT_DIR (در صورت تعریف)
   ذخیره می‌شوند؛ CI آن را تعریف نمی‌کند.
   اجرا: node scripts/test_skeleton_browser.mjs
   اگر puppeteer در دسترس نباشد با کد 0 و پیام SKIPPED خارج می‌شود (در CI پس از
   نصب puppeteer اجرا می‌شود و همان‌جا SKIP شکست است). */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const SHOT_DIR = process.env.AOP_SHOT_DIR || tmpdir();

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
if (!puppeteer) { console.log('skeleton browser: SKIPPED (puppeteer not installed)'); process.exit(0); }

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

const launchOpts = {
  headless: 'shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
};
if (process.env.CHROME_PATH) launchOpts.executablePath = process.env.CHROME_PATH;
let browser;
try {
  browser = await puppeteer.launch(launchOpts);
} catch (err) {
  console.log('skeleton browser: SKIPPED (browser could not launch: ' + String(err).split('\n')[0] + ')');
  server.close();
  process.exit(0);
}

const problems = [];
const assert = (cond, msg) => { if (!cond) problems.push(msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ورود با aop.booted=1 یعنی مسیر «رفرش/بازگشت»: اسکلت لودینگ ورود بلافاصله پس از
   mount دیده می‌شود (بدون Rx). evaluateOnNewDocument قبل از هر اسکریپتی اجرا می‌شود. */
const prepPage = async (viewport) => {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument(() => {
    try {
      sessionStorage.setItem('aop.booted', '1');
      localStorage.setItem('aop.state.v1', JSON.stringify({ settings: { onboarded: true }, profile: { name: 'x' } }));
    } catch { /* noop */ }
  });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
  return { page, pageErrors };
};

/* گیت تمام‌صفحه (fullscreen-gate) در مرورگر بدون گسترش باز می‌شود و روی
   اسکرین‌شات می‌افتد؛ با دکمهٔ «ادامه بدون تمام‌صفحه» رد می‌کنیم (برای همیشه
   در localStorage می‌ماند، پس صفحهٔ دوم دیگر گیتی ندارد). */
const dismissGate = async (page) => {
  const already = await page.evaluate(() => {
    try { return !!localStorage.getItem('aop.fullscreen.skipUntil.v1'); } catch { return false; }
  });
  if (already) return;
  try { await page.waitForSelector('#aop-fullscreen-skip', { timeout: 2500 }); } catch { return; }
  await page.evaluate(() => { const b = document.querySelector('#aop-fullscreen-skip'); if (b) b.click(); });
  await sleep(120);
};

/* تا «نشانه‌گذاری‌شده» صبر می‌کنیم، نه فقط تا وجودِ کارت: نشانه‌گذاری بعد از
   mount با یک debounceِ ۶۰ms روی MutationObserver هم انجام می‌شود، پس خواندنِ
   فوری می‌توانست لحظهٔ میان mount و نشانه‌گذاری را بگیرد و به‌صورت فلیکی
   «متن شفاف نیست» بدهد. */
const SKEL_WAIT = () => {
  const h = document.documentElement;
  return h.classList.contains('aop-skel-on')
    && !!document.querySelector('main#aop-main-content section.frame.aop-skel-card');
};

const readEntryState = () => {
  const html = document.documentElement;
  const card = document.querySelector('main#aop-main-content section.frame');
  const wrap = document.querySelector('main#aop-main-content > div');
  const hb = document.querySelector('#root header button');
  if (!card || !wrap || !hb) return null;
  const cs = getComputedStyle(card);
  const ws = getComputedStyle(wrap);
  const hs = getComputedStyle(hb);
  return {
    on: html.classList.contains('aop-skel-on'),
    busy: html.getAttribute('aria-busy'),
    marks: document.querySelectorAll('main .aop-skel-card').length,
    cardMarked: card.classList.contains('aop-skel-card'),
    cardVis: cs.visibility,
    cardBg: cs.backgroundImage,
    cardFilter: cs.filter,
    cardAnim: cs.animationName,
    cardPE: cs.pointerEvents,
    cardColor: cs.color,
    wrapVis: ws.visibility,
    hbBg: hs.backgroundImage,
    hbAnim: hs.animationName,
    hbChild: hb.firstElementChild ? getComputedStyle(hb.firstElementChild).visibility : null,
  };
};

/* ——— اسکلتِ پیش از mount (همان چیزی که کاربر روی رفرش می‌بیند) ———
   با قطع app.js این حالت را نگه می‌داریم و هندسه‌اش را می‌سنجیم: قابِ کارت‌ها
   واقعاً اعمال شده (پدینگ/خط/گوشه)، هیچ افقی سرریز نمی‌کند، و ترتیبِ هیروی
   موبایل همان ترتیبِ صفحهٔ واقعی است (متن → دکمه‌ها → KPI). این بخش جلوی
   رگرسیونِ «یک تایپ در نام کلاس، همهٔ کارت‌ها بی‌قاب» را می‌گیرد که یک بار
   اسکلت را به مشتی نوارِ به‌هم‌ریخته تبدیل کرد. */
const readShell = () => {
  const shell = document.getElementById('aop-skeleton');
  /* کارتِ ساده (نه هیرو) معیارِ قاب است: هیرو در lg گرید می‌شود و گپِ ۱۶px دارد. */
  const card = shell && [...shell.querySelectorAll('.aop-skel-card')]
    .find((c) => !c.classList.contains('aop-skel-hero'));
  const cs = (el) => getComputedStyle(el);
  const box = (el) => { const r = el.getBoundingClientRect(); return { y: r.top, left: r.left, right: r.right }; };
  const heroCopy = shell && shell.querySelector('.aop-skel-hero-copy');
  const heroActions = shell && shell.querySelector('.aop-skel-actions');
  const heroKpis = shell && shell.querySelector('.aop-skel-kpis');
  const grid = shell && shell.querySelector('.aop-skel-checkin-grid');
  const outside = [];
  if (shell) {
    for (const el of shell.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.right > window.innerWidth + 0.5 || r.left < -0.5)) {
        outside.push((el.className || el.tagName).toString().slice(0, 40));
      }
    }
    for (const c of shell.querySelectorAll('.aop-skel-card')) {
      const cr = c.getBoundingClientRect();
      for (const el of c.querySelectorAll('.aop-sk')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.left < cr.left - 0.5 || r.right > cr.right + 0.5)) {
          outside.push('bar outside card: ' + (el.className || '').slice(0, 30));
        }
      }
    }
  }
  return {
    hasShell: !!shell,
    bars: shell ? shell.querySelectorAll('.aop-sk').length : 0,
    card: card ? {
      display: cs(card).display,
      padTop: cs(card).paddingTop,
      padStart: cs(card).paddingInlineStart,
      border: cs(card).borderTopWidth,
      radius: cs(card).borderTopLeftRadius,
      gap: cs(card).rowGap,
    } : null,
    order: [heroCopy, heroActions, heroKpis].filter(Boolean).map(box),
    checkinCols: grid ? cs(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
    docW: document.documentElement.scrollWidth,
    winW: window.innerWidth,
    outside: outside.slice(0, 5),
  };
};

const openShell = async (width, height) => {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (/\/assets\/js\/app\.js(\?|$)/.test(req.url())) req.abort();
    else req.continue();
  });
  await page.evaluateOnNewDocument(() => {
    try {
      sessionStorage.setItem('aop.booted', '1');
      localStorage.setItem('aop.fullscreen.skipUntil.v1', String(Date.now() + 1e10));
      localStorage.setItem('aop.site-tour.v1', 'seen');
    } catch { /* noop */ }
  });
  await page.goto(`${base}/index.html?skip-entry=1`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForFunction(() => {
    const s = document.getElementById('aop-skeleton');
    if (!s) return false;
    /* نوارِ اول می‌تواند داخل بخشِ پنهانِ هدر (greet) باشد؛ هر نوارِ دیده‌شدنی کافی است. */
    return [...s.querySelectorAll('.aop-sk')].some((b) => b.getBoundingClientRect().width > 0);
  }, { timeout: 15000, polling: 50 });
  return page;
};

try {
  /* ——— دسکتاپ: اسکلت ورود + استثناهای دیالوگ ——— */
  const { page, pageErrors } = await prepPage({ width: 1280, height: 800 });
  await page.goto(`${base}/index.html?skip-entry=1`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await dismissGate(page);
  await page.waitForFunction(SKEL_WAIT, { timeout: 20000, polling: 50 });

  const s = await page.evaluate(readEntryState);
  assert(s, 'entry skeleton elements not found');
  if (s) {
    assert(s.on && s.busy === 'true', 'aop-skel-on/aria-busy must be set during entry');
    assert(s.marks > 0 && s.cardMarked, 'cards must be marked during entry');
    assert(s.cardVis === 'visible', `skeleton card must stay visible (got ${s.cardVis})`);
    assert(s.cardBg.includes('linear-gradient'), 'skeleton card must paint the sweep gradient');
    assert(s.cardFilter.includes('drop-shadow'), 'skeleton card must carry the refined drop shadow');
    assert(s.cardAnim.includes('aop-skel-sweep'), `skeleton card must shimmer (got ${s.cardAnim})`);
    assert(s.cardPE === 'none', 'skeleton card must not be clickable');
    assert(s.cardColor === 'rgba(0, 0, 0, 0)', 'skeleton card text must be transparent');
    assert(s.wrapVis === 'hidden', `non-card page wrapper must be hidden (got ${s.wrapVis})`);
    assert(s.hbBg.includes('linear-gradient'), 'header button must get the skeleton gradient');
    assert(s.hbAnim.includes('aop-skel-sweep'), 'header button must shimmer');
    assert(s.hbChild === null || s.hbChild === 'hidden', 'header button children must be hidden');
  }
  await page.screenshot({ path: join(SHOT_DIR, 'skeleton-entry-desktop.png') });

  /* دیالوگ منو باید از پوشش اسکلت استثنا باشد (حتی وسط اسکلت). */
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('aop:menu')));
  await page.waitForSelector('.aop-menu-panel', { timeout: 5000 });
  const dlg = await page.evaluate(() => {
    const item = document.querySelector('.aop-menu-panel .aop-menu-item');
    const panel = document.querySelector('.aop-menu-panel');
    if (!item) return null;
    return {
      vis: getComputedStyle(item).visibility,
      marked: item.classList.contains('aop-skel-card'),
      inMain: !!panel.closest('main'),
    };
  });
  assert(dlg, 'menu dialog item not found');
  if (dlg) {
    assert(dlg.vis === 'visible', `menu dialog must stay visible during skeleton (got ${dlg.vis})`);
    assert(!dlg.marked, 'menu dialog must not be skeleton-marked');
  }
  await page.keyboard.press('Escape');

  /* در فازِ خروج (aop-skel-exit) لایهٔ اسکلت هنوز نقاشی می‌شود ولی نباید لمس را
     برباید؛ وگرنه تا ۴۰۰ms بعد از هر تعویض صفحه، کارتِ اسکلت روی محتوای واقعی
     hit-test می‌گیرد و دکمه‌های زیرش بی‌پاسخ می‌شوند (پیمانه: test_ui_metrics). */
  await page.waitForFunction(() => document.documentElement.classList.contains('aop-skel-exit'), { timeout: 5000, polling: 25 });
  const exitPE = await page.evaluate(() => {
    const card = document.querySelector('main#aop-main-content .aop-skel-card');
    const btn = document.querySelector('#root header button:not([role="dialog"] *)');
    const of = (el) => (el ? getComputedStyle(el).pointerEvents : 'missing');
    return { card: of(card), button: of(btn) };
  });
  assert(exitPE.card === 'none', `fading skeleton card must not capture taps (got pointer-events: ${exitPE.card})`);
  /* دکمه‌های هدر کنترلِ واقعی‌اند: در فاز خروج باید فوراً کلیک‌پذیر باشند. */
  assert(exitPE.button !== 'none', `header controls must be clickable as soon as the exit starts (got pointer-events: ${exitPE.button})`);

  /* خروجِ تمیز: محتوا برگردد، مارک‌ها پاک شوند، هیچ کلاس اسکلتی نماند. */
  /* تا پایداری کامل صبر می‌کنیم: هیچ کلاس اسکلتی، مارکِ باقی‌مانده، و filter
     کارت که تا 240ms پس از endExit معکوس می‌شود باید به none برسد. */
  await page.waitForFunction(() => {
    const html = document.documentElement;
    if (/aop-skel-(on|cards|exit)/.test(html.className)) return false;
    if (document.querySelectorAll('main .aop-skel-card').length) return false;
    const card = document.querySelector('main#aop-main-content section.frame');
    const wrap = document.querySelector('main#aop-main-content > div');
    if (!card || !wrap) return false;
    return getComputedStyle(card).filter === 'none' && getComputedStyle(wrap).visibility === 'visible';
  }, { timeout: 10000, polling: 100 });
  const post = await page.evaluate(() => {
    const wrap = document.querySelector('main#aop-main-content > div');
    const card = document.querySelector('main#aop-main-content section.frame');
    const html = document.documentElement;
    return {
      marks: document.querySelectorAll('main .aop-skel-card').length,
      wrapVis: wrap ? getComputedStyle(wrap).visibility : null,
      filter: card ? getComputedStyle(card).filter : null,
      busy: html.hasAttribute('aria-busy'),
      cls: html.className,
    };
  });
  assert(post.marks === 0, `skeleton marks must clear after exit (left ${post.marks})`);
  assert(post.wrapVis === 'visible', `content must be visible after exit (got ${post.wrapVis})`);
  assert(post.filter === 'none', `card shadow must be gone after exit (got ${post.filter}; cls=${post.cls})`);
  assert(!post.busy, 'aria-busy must be cleared after exit');
  assert(!/aop-skel-(on|cards|exit)/.test(post.cls), `no skeleton classes may remain (got ${post.cls})`);
  assert(pageErrors.length === 0, `page errors: ${pageErrors.slice(0, 3).join(' | ')}`);

  /* ——— ناوبری: پالس صفحهٔ جدید + پوشش بلوکِ بدون قاب ——— */
  const clicked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('aside nav button')]
      .find((b) => (b.textContent || '').includes('QUESTS'));
    if (btn) { btn.click(); return true; }
    return false;
  });
  assert(clicked, 'sidebar quests nav button not found');
  await page.waitForFunction(() => document.documentElement.classList.contains('aop-skel-cards')
    && document.querySelectorAll('main .aop-skel-card').length > 0, { timeout: 10000, polling: 40 });
  const pulse = await page.evaluate(() => {
    const f = document.querySelector('main .aop-quest-filters');
    if (!f) return null;
    const cs = getComputedStyle(f);
    return {
      on: document.documentElement.classList.contains('aop-skel-cards'),
      marked: f.classList.contains('aop-skel-card'),
      vis: cs.visibility, bg: cs.backgroundImage, filter: cs.filter, anim: cs.animationName,
    };
  });
  assert(pulse, 'quest filter block not found on quests page');
  if (pulse) {
    assert(pulse.on && pulse.marked, 'quests pulse must mark the frameless filter block');
    assert(pulse.vis === 'visible', `frameless block must be visible skeleton (got ${pulse.vis})`);
    assert(pulse.bg.includes('linear-gradient'), 'frameless block must paint the sweep gradient');
    assert(pulse.filter.includes('drop-shadow'), 'frameless block must carry the drop shadow');
    assert(pulse.anim.includes('aop-skel-sweep'), 'frameless block must shimmer');
  }
  assert(pageErrors.length === 0, `page errors after nav: ${pageErrors.slice(0, 3).join(' | ')}`);

  /* بازبینی بدون پالس: همان صفحه دوباره → هیچ مارکی نباید بیاید. */
  await page.waitForFunction(() => !document.documentElement.classList.contains('aop-skel-cards'), { timeout: 10000, polling: 100 });
  await sleep(250);
  const revisited = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('aside nav button')]
      .find((b) => (b.textContent || '').includes('QUESTS'));
    if (btn) btn.click();
    return !!btn;
  });
  assert(revisited, 're-click on quests failed to trigger');
  await sleep(700);
  const again = await page.evaluate(() => ({
    cls: document.documentElement.className,
    marks: document.querySelectorAll('main .aop-skel-card').length,
  }));
  assert(!/aop-skel-(on|cards)/.test(again.cls) && again.marks === 0,
    `revisiting a page must not pulse again (cls=${again.cls} marks=${again.marks})`);

  /* ——— موبایل: اسکلت ورود در ۳۹۰×۸۴۴ ——— */
  const mob = await prepPage({ width: 390, height: 844, deviceScaleFactor: 2 });
  await mob.page.goto(`${base}/index.html?skip-entry=1`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await dismissGate(mob.page);
  await mob.page.waitForFunction(SKEL_WAIT, { timeout: 20000, polling: 50 });
  const ms = await mob.page.evaluate(readEntryState);
  assert(ms && ms.on && ms.cardVis === 'visible' && ms.cardBg.includes('linear-gradient'),
    'mobile entry skeleton must paint like desktop');
  await mob.page.screenshot({ path: join(SHOT_DIR, 'skeleton-entry-mobile.png') });
  assert(mob.pageErrors.length === 0, `mobile page errors: ${mob.pageErrors.slice(0, 3).join(' | ')}`);

  /* اسکلت پیش از mount در ۳۹۰ — همان چیزی که روی رفرش دیده می‌شود */
  const shellMobile = await openShell(390, 844);
  const sm = await shellMobile.evaluate(readShell);
  await shellMobile.screenshot({ path: join(SHOT_DIR, 'skeleton-shell-mobile.png') });
  assert(sm.hasShell && sm.bars >= 20, 'pre-paint shell must still paint its bars');
  assert(sm.card, 'pre-paint shell has no .aop-skel-card');
  if (sm.card) {
    assert(sm.card.display === 'flex', `skeleton card frame must be a flex column (got ${sm.card.display}) — class-name typo?`);
    assert(sm.card.padTop === '16px' && sm.card.padStart === '16px', `skeleton card must keep its 16px padding (got ${sm.card.padTop}/${sm.card.padStart})`);
    assert(sm.card.border !== '0px', `skeleton card must keep its hairline border (got ${sm.card.border})`);
    assert(sm.card.radius !== '0px', `skeleton card must keep its radius (got ${sm.card.radius})`);
    assert(sm.card.gap === '12px', `skeleton card must keep its 12px stack gap (got ${sm.card.gap})`);
  }
  assert(sm.docW === sm.winW, `pre-paint shell must not overflow horizontally (doc ${sm.docW} vs win ${sm.winW})`);
  assert(sm.outside.length === 0, `pre-paint shell has blocks outside the viewport/their card: ${sm.outside.join(' , ')}`);
  if (sm.order.length === 3) {
    assert(sm.order[0].y < sm.order[1].y && sm.order[1].y < sm.order[2].y,
      `phone hero order must be copy → actions → KPIs (got y ${sm.order.map((o) => Math.round(o.y)).join('/')})`);
  }
  assert(sm.checkinCols === 1, `phone check-in strip must be a single column (got ${sm.checkinCols})`);
  await shellMobile.close();

  /* اسکلت پیش از mount در ۱۲۸۰ — همان چیدمانِ دوستونیِ واقعی */
  const shellDesk = await openShell(1280, 800);
  const sd = await shellDesk.evaluate(readShell);
  await shellDesk.screenshot({ path: join(SHOT_DIR, 'skeleton-shell-desktop.png') });
  assert(sd.card && sd.card.padTop === '16px', 'desktop skeleton card must keep its frame too');
  assert(sd.docW === sd.winW, `desktop pre-paint shell must not overflow (doc ${sd.docW} vs win ${sd.winW})`);
  assert(sd.outside.length === 0, `desktop pre-paint shell has blocks outside their card: ${sd.outside.join(' , ')}`);
  if (sd.order.length === 3) {
    assert(Math.abs(sd.order[2].y - sd.order[0].y) < 24,
      `desktop hero must pair the KPI trio beside the copy (copy y ${Math.round(sd.order[0].y)} vs kpis y ${Math.round(sd.order[2].y)})`);
    assert(sd.order[1].y > sd.order[0].y, 'desktop action row must sit under the copy');
  }
  assert(sd.checkinCols === 4, `desktop check-in strip must be four columns (got ${sd.checkinCols})`);
  await shellDesk.close();

  await mob.page.close();
  await page.close();
} catch (err) {
  problems.push('exception: ' + String(err && err.message || err));
} finally {
  try { await browser.close(); } catch { /* noop */ }
  server.close();
}

if (problems.length) {
  console.error('skeleton browser: FAILED — ' + problems.join(' ; '));
  process.exit(1);
}
console.log('skeleton browser: OK (entry styles, dialog exception, clean exit, nav pulse w/ frameless coverage, revisit quiet, pre-paint shell responsive @390/1280, mobile shot)');
