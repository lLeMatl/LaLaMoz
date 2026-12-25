/* APPEARANCE (Settings → ظاهر سیستم) — browser contract.
   Verifies in a real page that:
     · the theme picker is injected into the Settings page,
     · every preset applies its palette,
     · inputs/buttons/surfaces actually follow the theme (the original bug was
       that ~1050 literal colours bypassed the tokens),
     · the choice survives a reload,
     · the ≡ quick-access button stays clickable above the AI chat panel.

   Run: node scripts/test_appearance_themes_browser.mjs
   Uses the same puppeteer discovery as the other browser tests. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {extname, join, normalize} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = normalize(join(fileURLToPath(new URL('.', import.meta.url)), '..'));
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

/* puppeteer may live in the project, in /tmp, or nowhere (then SKIP, like the
   other browser tests). */
let puppeteer = null;
const tryImport = async (spec) => { try { const m = await import(spec); return m.default || m; } catch { return null; } };
puppeteer = await tryImport('puppeteer');
if (!puppeteer) puppeteer = await tryImport('/tmp/node_modules/puppeteer/lib/esm/puppeteer/puppeteer.js');
if (!puppeteer) {
  try {
    const { createRequire } = await import('node:module');
    puppeteer = createRequire('/tmp/package.json')('puppeteer') || null;
  } catch { puppeteer = null; }
}

/* Puppeteer speaks the CDP protocol; Playwright ships its own driver, so adapt
   the handful of calls this test needs (the sandbox has Playwright only). */
function playwrightAdapter(pw) {
  return {
    async launch(opts) {
      const exe = process.env.AOP_CHROMIUM || '/tmp/chromium';
      const launchOpts = { args: opts.args, headless: true };
      try { await (await import('node:fs/promises')).access(exe); launchOpts.executablePath = exe; } catch (e) {}
      /* the sandbox chromium needs its bundled shared libraries on the path */
      const ld = process.env.AOP_LD_LIBRARY_PATH || '/tmp/pw/al2023/lib';
      try { await (await import('node:fs/promises')).access(ld); launchOpts.env = { ...process.env, LD_LIBRARY_PATH: ld }; } catch (e) {}
      const browser = await pw.chromium.launch(launchOpts);
      return {
        async newPage() {
          const ctx = await browser.newContext();
          const page = await ctx.newPage();
          return {
            setViewport: v => page.setViewportSize({ width: v.width, height: v.height }),
            mouse: { click: (x, y) => page.mouse.click(x, y) },
            emulateMediaFeatures: (f) => (f && f.some((x) => x.name === 'prefers-reduced-motion' && x.value === 'reduce') ? page.emulateMedia({ reducedMotion: 'reduce' }) : Promise.resolve()),
            addInitScript: (fn, arg) => (page.addInitScript ? page.addInitScript(fn, arg) : page.evaluateOnNewDocument(fn, arg)),
            goto: (url, o) => page.goto(url, { waitUntil: (o && o.waitUntil) || 'load' }),
            reload: o => page.reload({ waitUntil: (o && o.waitUntil) || 'load' }),
            evaluate: (fn, arg) => page.evaluate(fn, arg),
            /* the app ships a strict CSP (no 'unsafe-eval'), and
               waitForFunction evaluates in-page, so poll with evaluate() */
            waitForFunction: async (fn, o) => {
              const deadline = Date.now() + ((o && o.timeout) || 30000);
              while (Date.now() < deadline) {
                /* a navigation between two polls destroys the execution
                   context; that is not a failure, just retry on the new page */
                try { if (await page.evaluate(fn)) return true; } catch (e) {}
                await new Promise(r => setTimeout(r, 120));
              }
              throw new Error('waitForFunction timed out');
            },
            $eval: (sel, fn) => page.$eval(sel, fn),
            $$eval: (sel, fn) => page.$$eval(sel, fn),
            close: () => ctx.close(),
          };
        },
        close: () => browser.close(),
      };
    },
  };
}
/* fall back to Playwright (the sandbox/dev image ships it, CI ships puppeteer) */
if (!puppeteer) {
  const pwSpec = process.env.AOP_PLAYWRIGHT || '/tmp/node_modules/playwright/index.js';
  const pw = await tryImport(pwSpec);
  if (pw && pw.chromium) puppeteer = playwrightAdapter(pw);
}
if (!puppeteer) { console.log('appearance themes: SKIPPED (puppeteer not installed)'); process.exit(0); }


const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = normalize(join(ROOT, rel));
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404).end('not found'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

/* مثل بقیهٔ تست‌های مرورگری (test_ui_metrics.mjs): اگر CHROME_PATH/AOP_CHROMIUM
   داده شده همان را استفاده کن. قبلاً این تست بدون executablePath اجرا می‌شد و با
   «Could not find Chrome» کرش می‌کرد — پس هرگز واقعاً اجرا نشده بود. */
const launchOpts = {
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
};
{
  const candidates = [process.env.CHROME_PATH, process.env.AOP_CHROMIUM, '/tmp/chromium'].filter(Boolean);
  const exe = candidates.find((c) => existsSync(c));
  if (exe) launchOpts.executablePath = exe;
  const ld = ['/tmp/al2023/lib', '/tmp/pw/al2023/lib'].find((d) => existsSync(d));
  if (ld) launchOpts.env = { ...process.env, LD_LIBRARY_PATH: [ld, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') };
}
let browser;
try {
  browser = await puppeteer.launch(launchOpts);
} catch (e) {
  console.log(`appearance themes: SKIPPED (Chromium could not launch: ${String(e).split('\n')[0]})`);
  server.close();
  process.exit(0);
}

async function emulateReducedMotion(page) {
  try {
    if (typeof page.emulateMediaFeatures === 'function') { await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]); return 'puppeteer'; }
    if (typeof page.emulateMedia === 'function') { await page.emulateMedia({ reducedMotion: 'reduce' }); return 'playwright'; }
  } catch { }
  return 'none';
}

const SEED = {
  profile: { name: 'آزمون', focus: 'توسعه فردی', onboarded: true },
  settings: { onboarded: true, accent: 'cyan', waterTarget: 8, sleepTarget: 7.5, kcalTarget: 2200, modules: {} },
  quests: [{ id: 'q1', title: 'مطالعه ۳۰ دقیقه', done: false, xp: 20, cat: 'ذهنی' }],
  goals: [], reports: [], chat: [], achievements: [], skills: [], projects: [],
  days: {}, habits: [],
};

/* the whole preset catalogue — sage/navy/dawn from the first drop,
   samurai/ninja and the Achaemenid-inspired palette added later. A preset that is not listed here is a preset
   nobody checks, so the list is the contract. */
const THEMES = [
  /* ninja first: it is the default theme since 2026-12-09 */
  { id: 'ninja', scheme: 'dark', canvas: 'rgb(11, 13, 16)', accent: /159, 198, 216/ },
  { id: 'sage', scheme: 'light', canvas: 'rgb(250, 250, 247)', accent: /67, 96, 63/ },
  { id: 'navy', scheme: 'dark', canvas: 'rgb(27, 39, 64)', accent: /252, 243, 178/ },
  { id: 'dawn', scheme: 'light', canvas: 'rgb(247, 242, 233)', accent: /15, 95, 92/ },
  { id: 'samurai', scheme: 'light', canvas: 'rgb(243, 237, 225)', accent: /155, 46, 39/ }, /* 2026-12-18: #9b2e27 — contrast nudge (4.5:1 on s1) */
  { id: 'achaemenid', scheme: 'light', canvas: 'rgb(243, 235, 221)', accent: /35, 91, 143/ },
];
const THEME_IDS = THEMES.map(t => t.id).sort();

/* puppeteer and playwright name this differently; this test runs under both */
const onNewDocument = (target, fn, arg) => (target.addInitScript
  ? target.addInitScript(fn, arg)
  : target.evaluateOnNewDocument(fn, arg));

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  /* حالت «کاهش حرکت» را روشن می‌کنیم: app.css یک قاعدهٔ جهانی
     `@media (prefers-reduced-motion:reduce){*{transition-duration:.001ms!important}}`
     دارد، پس خواندنِ رنگ دیگر وسطِ ترنزیشن انجام نمی‌شود (قبلاً همان چیزی بود که
     این تست را در ~۲ ران از ۳ قرمز می‌کرد: rgb(34,48,58) میانهٔ
     ترنزیشن 0.18s بود، نه رنگ تم). این هم itself بخشی از قرارداد ریپو را می‌آزماید. */
  await emulateReducedMotion(page);

  /* 1 — the picker lives in the Settings page */
  /* the app needs a seeded profile, otherwise it opens the onboarding entry.
     Seeding has to happen before every document start (the store rewrites the
     key on first load), exactly like the browser tests do. */
  await onNewDocument(page, (seed) => {
    try {
      const merged = Object.assign({}, seed);
      localStorage.setItem('aop.state.v1', JSON.stringify(merged));
      if (!sessionStorage.getItem('aop.appearance.test.armed')) {
        localStorage.removeItem('aop.appearance.v1');
        sessionStorage.setItem('aop.appearance.test.armed', '1');
      }
      sessionStorage.setItem('aop.fullscreen.passed.v1', '1');
      localStorage.setItem('aop.fullscreen.skipUntil.v1', String(Date.now() + 30 * 864e5));
      // این کلید قبلاً لازم نبود چون تور به‌خاطرِ باگِ «gate:not([hidden])» هیچ‌وقت
      // اجرا نمی‌شد؛ بعد از اصلاحِ site-tour.js، پرسش/تور روی داشبورد ظاهر می‌شود و
      // لایهٔ خودش ≡ را می‌پوشاند. این تست دربارهٔ تم‌هاست نه راهنما، پس همان کاری
      // را می‌کند که ۱۴ تستِ همسایه می‌کنند: راهنما را «دیده‌شده» علامت می‌زند.
      localStorage.setItem('aop.site-tour.v1', 'seen');
      localStorage.setItem('aop.voice.consent.v1', 'accepted');
      localStorage.setItem('aop.voice.tutorial.completed.v1', '1');
    } catch (e) {}
  }, SEED);
  await page.goto(`${base}/index.html?skip-entry`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.AopAppearance && document.querySelectorAll('nav button').length > 6, { timeout: 15000 });
  const clicked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button, a')]
      .find(el => (el.textContent || '').trim().startsWith('تنظیمات'));
    if (!btn) return false;
    btn.click();
    return true;
  });
  assert.ok(clicked, 'could not open Settings');
  await page.waitForFunction(() => !!document.querySelector('.aop-appearance, #aopAppearanceSection'), { timeout: 8000 });
  const cards = await page.$$eval('.aop-appearance-card', els => els.map(e => e.getAttribute('data-theme-id')));
  assert.deepEqual(cards.slice().sort(), THEME_IDS, `preset cards expected: ${THEME_IDS.join(', ')}`);
  /* the default theme is the first card; with no saved choice the token layer
     (data-theme="system") paints exactly that palette */
  assert.equal(cards[0], 'ninja', 'the default theme (شب زغالی) must be the first card');
  const defaultState = await page.evaluate(async () => {
    localStorage.removeItem('aop.appearance.v1');
    location.hash = '#/home';
    await new Promise(r => setTimeout(r, 120));
    window.AopAppearance.apply('system');
    await new Promise(r => setTimeout(r, 250));
    return {
      theme: document.documentElement.getAttribute('data-theme'),
      canvas: getComputedStyle(document.body).backgroundColor,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase(),
    };
  });
  assert.equal(defaultState.theme, 'system', 'no choice must keep the token layer (data-theme="system")');
  assert.equal(defaultState.canvas, 'rgb(11, 13, 16)', `the default canvas must be charcoal (${defaultState.canvas})`);
  assert.equal(defaultState.accent, '#9fc6d8', `the default accent must be katana steel (${defaultState.accent})`);
  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.waitForFunction(() => !!document.querySelector('.aop-appearance-card'), { timeout: 8000 });
  const selected = await page.evaluate(() => {
    const card = document.querySelector('.aop-appearance-card.is-selected');
    return card ? card.getAttribute('data-theme-id') : null;
  });
  assert.equal(selected, null, 'with no saved theme no preset should claim to be selected (the reset row says it is the default)');

  /* Brightness is independently remembered per theme and never blocks clicks. */
  const firstBrightness = await page.evaluate(() => ({
    value: document.getElementById('aopBrightnessRange')?.value,
    name: document.querySelector('label[for="aopBrightnessRange"]')?.textContent,
    count: document.querySelectorAll('#aopBrightnessRange').length,
  }));
  assert.deepEqual(firstBrightness, {value:'100', name:'روشنایی تم', count:1});
  const values = {ninja:85, sage:115, navy:90, dawn:110, samurai:95, achaemenid:105};
  for (const [id, value] of Object.entries(values)) {
    const state = await page.evaluate(({id,value}) => {
      window.AopAppearance.apply(id);
      const slider = document.getElementById('aopBrightnessRange');
      slider.value = value;
      slider.dispatchEvent(new Event('input', {bubbles:true}));
      const veil = getComputedStyle(document.documentElement, '::after');
      return {value:slider.value, text:slider.getAttribute('aria-valuetext'),
        opacity:Number(veil.opacity), pointer:veil.pointerEvents,
        stored:JSON.parse(localStorage.getItem('aop.appearance.brightness.v1'))[id]};
    }, {id,value});
    assert.equal(Number(state.value), value);
    assert.match(state.text, /درصد/);
    assert.equal(state.stored, value);
    assert.ok(Math.abs(state.opacity - Math.abs(value-100)/100)<0.001, `wrong visual brightness for ${id}`);
    assert.equal(state.pointer, 'none', 'brightness veil must not intercept controls');
  }
  for (const [id,value] of Object.entries(values)) {
    assert.equal(await page.evaluate(id => { window.AopAppearance.apply(id); return Number(document.getElementById('aopBrightnessRange').value); }, id), value, `brightness for ${id} was not restored`);
  }
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => !!document.getElementById('aopBrightnessRange'), {timeout:15000});
  assert.equal(await page.evaluate(() => Number(document.getElementById('aopBrightnessRange').value)), values.achaemenid, 'brightness must survive reload');
  const customBrightness = await page.evaluate(() => {
    localStorage.setItem('aop.appearance.custom.v1', JSON.stringify({canvas:'#0B1220',card:'#131C2E',accent:'#5EEAD4',ink:'#E6EDF7'}));
    window.AopAppearanceCustom.apply();
    const slider=document.getElementById('aopBrightnessRange');
    const initial=slider.value;
    slider.value='88'; slider.dispatchEvent(new Event('input',{bubbles:true}));
    return {initial, stored:JSON.parse(localStorage.getItem('aop.appearance.brightness.v1')).custom};
  });
  assert.deepEqual(customBrightness, {initial:'100', stored:88});
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => !!document.getElementById('aopBrightnessRange'), {timeout:15000});
  assert.equal(await page.evaluate(() => Number(document.getElementById('aopBrightnessRange').value)),88, 'custom brightness must survive reload');
  assert.equal(await page.evaluate(() => {window.AopAppearance.apply('ninja'); return Number(document.getElementById('aopBrightnessRange').value);}),85);
  await page.evaluate(() => document.querySelector('.aop-brightness-reset').click());
  assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-aop-brightness')),false, 'reset must remove the veil');
  await page.evaluate(() => { localStorage.removeItem('aop.appearance.brightness.v1'); window.dispatchEvent(new StorageEvent('storage',{key:'aop.appearance.brightness.v1'})); window.AopAppearance.apply('system'); });

  /* 2 — each preset paints the page, and inputs/buttons follow it */
  for (const t of THEMES) {
    const probe = await page.evaluate(async (id) => {
      window.AopAppearance.apply(id);
      /* قبلاً اینجا یک setTimeout(350) ثابت بود، ولی .btn-primary روی
         background-color ترنزیشن 0.18s دارد و رندرِ دوبارهٔ React آن را
         به‌تأخیر می‌اندازد: در ۳۰٪ ران‌ها رنگ در لحظهٔ خواندن هنوز
         میان‌قدار بود (rgb(119,150,165) به‌جای rgb(159,198,216)) — همان
         قرمزیِ از-پیش-موجودِ این تست، نه باگ تم. پس صبر می‌کنیم رنگ
         «بایستد»: سه فریم پیاپی یکسان، سقف ۲٫۵ ثانیه. */
      const cs = getComputedStyle;
      let settleMs = 0;
      const snap = () => {
        const b = document.querySelector('.btn-primary');
        const i = document.querySelector('.inp');
        return [b ? cs(b).backgroundColor : '', i ? cs(i).backgroundColor : '', cs(document.body).backgroundColor].join('|');
      };
      /* شرط «بایستد» باید با زمانِ واقعی سنجیده شود، نه تعداد فریم: در
         headless-shell چند requestAnimationFrame می‌تواند داخل یک فریم اجرا شود و
         عددِ یکسانِ پیاپی، ثباتِ جعلی بسازد. */
      let last = snap();
      const t0 = Date.now();
      let stableSince = t0;
      while (Date.now() - t0 < 3000) {
        await new Promise((r) => setTimeout(r, 40));
        const now = snap();
        if (now !== last) { last = now; stableSince = Date.now(); }
        else if (Date.now() - stableSince >= 300) break;
      }
      settleMs = Date.now() - t0;
      const read = (sel, prop) => { const el = document.querySelector(sel); return el ? cs(el)[prop] : null; };
      const primaryInkProbe = document.createElement('span');
      primaryInkProbe.style.color = 'var(--primary-ink)';
      const checkinProbe = document.createElement('span');
      checkinProbe.className = 'aop-checkin-icon';
      document.body.append(primaryInkProbe, checkinProbe);
      const expectedPrimaryInk = cs(primaryInkProbe).color;
      const checkinIconBg = cs(checkinProbe).backgroundColor;
      primaryInkProbe.remove();
      checkinProbe.remove();
      return {
        theme: document.documentElement.getAttribute('data-theme'),
        scheme: cs(document.documentElement).colorScheme,
        body: cs(document.body).backgroundColor,
        input: read('.inp', 'backgroundColor'),
        inputInk: read('.inp', 'color'),
        primary: read('.btn-primary', 'backgroundColor'),
        primaryInk: read('.btn-primary', 'color'),
        expectedPrimaryInk,
        checkinIconBg,
        canvasToken: cs(document.documentElement).getPropertyValue('--t-s0').trim(),
        accentToken: cs(document.documentElement).getPropertyValue('--accent').trim(),
        settleMs,
      };
    }, t.id);

    assert.equal(probe.theme, t.id, `${t.id}: data-theme not applied`);
    assert.equal(probe.scheme, t.scheme, `${t.id}: color-scheme should be ${t.scheme}`);
    assert.equal(probe.body, t.canvas, `${t.id}: body canvas is ${probe.body}`);
    /* the original bug: these stayed at the dark shell's values in every theme */
    assert.ok(probe.input && probe.input !== 'rgb(13, 21, 34)', `${t.id}: .inp kept the dark shell background (${probe.input})`);
    assert.ok(probe.inputInk && probe.inputInk !== 'rgb(230, 237, 247)', `${t.id}: .inp kept the dark shell text colour`);
    assert.ok(probe.primary && t.accent.test(probe.primary), `${t.id}: .btn-primary is not the theme accent (${probe.primary})`);
    assert.equal(probe.primaryInk, probe.expectedPrimaryInk, `${t.id}: primary button text ignores --primary-ink`);
    assert.ok(t.accent.test(probe.checkinIconBg), `${t.id}: check-in icon still uses a fixed accent (${probe.checkinIconBg})`);
  }

  /* 3 — the choice survives a reload */
  await page.evaluate(() => window.AopAppearance.apply('dawn'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.AopAppearance);
  const persisted = await page.evaluate(() => ({
    theme: document.documentElement.getAttribute('data-theme'),
    saved: localStorage.getItem('aop.appearance.v1'),
  }));
  assert.equal(persisted.theme, 'dawn', 'theme was not restored on reload');
  assert.equal(persisted.saved, 'dawn', 'theme id was not persisted under aop.appearance.v1');

  /* 4 — resetting to the system theme clears the key but keeps the token layer */
  const reset = await page.evaluate(async () => {
    window.AopAppearance.apply('system');
    await new Promise(r => setTimeout(r, 250));
    return {
      theme: document.documentElement.getAttribute('data-theme'),
      saved: localStorage.getItem('aop.appearance.v1'),
      canvas: getComputedStyle(document.body).backgroundColor,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase(),
    };
  });
  assert.equal(reset.theme, 'system', 'system theme must keep data-theme="system"');
  assert.equal(reset.saved, null, 'system theme must clear the saved key');
  /* resetting now means «شب زغالی», the shipped default — not the old blue shell */
  assert.equal(reset.canvas, 'rgb(11, 13, 16)', `resetting must paint the charcoal default (${reset.canvas})`);
  assert.equal(reset.accent, '#9fc6d8', `resetting must paint the steel accent (${reset.accent})`);

  /* 5 — the ≡ trigger must stay on top of the AI chat overlay (bug report #2) */
  await page.evaluate(() => { location.hash = '#/ai'; });
  await page.waitForFunction(() => {
    const t = document.querySelector('.aop-menu-trigger');
    return t && t.getBoundingClientRect().width > 0;
  }, { timeout: 8000 });
  await new Promise(r => setTimeout(r, 900));
  const hit = await page.evaluate(() => {
    const t = document.querySelector('.aop-menu-trigger');
    const r = t.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    return {
      isTrigger: !!(top && top.closest && top.closest('.aop-menu-trigger')),
      at: [Math.round(x), Math.round(y)],
      rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      topTag: top && top.tagName,
      topCls: top ? String(top.getAttribute('class')).slice(0, 80) : null,
      dialogs: [...document.querySelectorAll('[role="dialog"]')]
        .filter(d => d.getBoundingClientRect().height > 0)
        .map(d => (d.getAttribute('aria-label') || '') + ' :: ' + (d.innerText || '').replace(/\s+/g, ' ').slice(0, 70) + ' :: z=' + getComputedStyle(d.parentElement).zIndex),
    };
  });
  assert.ok(hit.isTrigger, `the ≡ button is covered on #/ai (${JSON.stringify(hit)})`);

  /* 6 — Settings page debug pass: the «تم من» builder (§ free-form palette)
     must exist ABOVE the ready-made presets, stay inside its column, keep
     every control reachable, report contrast, and actually paint the page
     when applied. */
  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.waitForFunction(() => !!document.getElementById('aopCustomTheme'), { timeout: 8000 });
  const builder = await page.evaluate(() => {
    const p = document.getElementById('aopCustomTheme');
    const grid = document.querySelector('#aopAppearanceSection .aop-appearance-grid');
    const box = p.getBoundingClientRect();
    const hexes = [...p.querySelectorAll('.aop-custom-hex')];
    const rows = [...p.querySelectorAll('.aop-custom-row')];
    const smallTargets = [...p.querySelectorAll('button, input, [tabindex]')]
      .filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.height < 24 || r.width < 24); })
      .map(e => (e.className || e.tagName) + ':' + Math.round(e.getBoundingClientRect().height));
    return {
      present: !!p,
      /* `p.compareDocumentPosition(grid) & FOLLOWING` means the grid comes
         after the builder in document order → the builder is above. */
      abovePresets: !!(grid && p.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING),
      insideColumn: box.right <= innerWidth + 1 && p.scrollWidth <= p.clientWidth + 1,
      hexValuesValid: hexes.length >= 4 && hexes.every(i => /^#[0-9A-F]{6}$/i.test(i.value)),
      ratioCells: [...p.querySelectorAll('.aop-custom-ratio')].map(e => e.textContent.trim()),
      rows: rows.length,
      starters: p.querySelectorAll('.aop-custom-start').length,
      smallTargets,
      pageOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      stageHasPalette: !!getComputedStyle(p.querySelector('.aop-custom-stage')).getPropertyValue('--p-accent').trim(),
    };
  });
  assert.ok(builder.present, 'the custom builder is missing from Settings');
  assert.ok(builder.abovePresets, 'the custom builder must sit above the preset cards');
  assert.ok(builder.insideColumn, 'the custom builder overflows its Settings column');
  assert.ok(builder.hexValuesValid, 'every colour field must hold a valid #RRGGBB');
  assert.equal(builder.rows, 4, 'the builder exposes canvas / card / text / accent');
  assert.ok(builder.starters >= 4, 'at least four quick starters expected');
  assert.ok(builder.ratioCells.length >= 6 && builder.ratioCells.every(v => /^\d+\.\d+:1$/.test(v)),
    `the palette table must report real ratios (${builder.ratioCells.join(', ')})`);
  assert.deepEqual(builder.smallTargets, [], `controls below 24px: ${builder.smallTargets.join(', ')}`);
  assert.equal(builder.pageOverflow, false, 'Settings overflows horizontally with the builder');
  assert.ok(builder.stageHasPalette, 'the live preview has no palette');

  /* Chromium regression: controls must stay hit-testable even while the route
     skeleton pulse is active, on narrow phone widths as well as desktop. */
  for (const width of [320, 390, 1280]) {
    await page.setViewport({ width, height: 900 });
    const hit = await page.evaluate(() => {
      const button = document.querySelector('#aopCustomTheme .aop-custom-start');
      button.scrollIntoView({ block: 'center' });
      const r = button.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { x: r.left + r.width / 2, y: r.top + r.height / 2,
        target: !!(top && top.closest('.aop-custom-start')),
        pointer: getComputedStyle(button).pointerEvents,
        overflow: document.documentElement.scrollWidth > innerWidth + 1 };
    });
    assert.equal(hit.target, true, `starter is obscured/non-clickable at ${width}px (pointer=${hit.pointer})`);
    assert.equal(hit.pointer, 'auto', `starter pointer events disabled at ${width}px`);
    assert.equal(hit.overflow, false, `Settings overflows horizontally at ${width}px`);
    await page.mouse.click(hit.x, hit.y);
    assert.ok(await page.evaluate(() => document.querySelector('.aop-custom-hex').value.toUpperCase() === '#FAFAF7'),
      `real Chromium click did not select the starter at ${width}px`);
  }
  await page.setViewport({ width: 320, height: 900 });
  for (const [selector, expected] of [['.aop-custom-apply', 'custom'], ['.aop-custom-reset', 'system']]) {
    const hit = await page.evaluate((sel) => {
      const button = document.querySelector(`#aopCustomTheme ${sel}`);
      button.scrollIntoView({ block: 'center' });
      const r = button.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { x: r.left + r.width / 2, y: r.top + r.height / 2,
        target: !!(top && top.closest(sel)), pointer: getComputedStyle(button).pointerEvents };
    }, selector);
    assert.equal(hit.target, true, `${selector} cannot be hit-tested at 320px`);
    assert.equal(hit.pointer, 'auto', `${selector} has pointer-events disabled at 320px`);
    await page.mouse.click(hit.x, hit.y);
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), expected,
      `Chromium click did not activate ${selector}`);
  }
  await page.setViewport({ width: 1280, height: 1000 });

  /* a custom palette must paint the whole page, persist, and report contrast */
  const custom = await page.evaluate(async () => {
    const p = document.getElementById('aopCustomTheme');
    const input = p.querySelectorAll('.aop-custom-hex')[3];   /* accent row */
    input.value = '#7A3BC8';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 120));
    const stageAccent = getComputedStyle(p.querySelector('.aop-custom-stage')).getPropertyValue('--p-accent').trim();
    const flashed = p.querySelector('.aop-custom-stage').classList.contains('is-flash');
    p.querySelector('.aop-custom-apply').click();
    await new Promise(r => setTimeout(r, 350));
    const cs = getComputedStyle(document.documentElement);
    return {
      stageAccent, flashed,
      theme: document.documentElement.getAttribute('data-theme'),
      accent: cs.getPropertyValue('--accent').trim().toLowerCase(),
      inline: document.documentElement.style.getPropertyValue('--accent').trim().toLowerCase(),
      btn: (document.querySelector('.btn-primary') ? getComputedStyle(document.querySelector('.btn-primary')).backgroundColor : null),
      saved: !!localStorage.getItem('aop.appearance.custom.v1'),
      mode: localStorage.getItem('aop.appearance.mode.v1'),
    };
  });
  assert.equal(custom.stageAccent, '#7a3bc8', 'the live preview did not follow the colour field');
  assert.ok(custom.flashed, 'the preview must animate when the palette changes');
  assert.equal(custom.theme, 'custom', 'applying the custom palette must set data-theme="custom"');
  assert.equal(custom.accent, '#7a3bc8', `the custom accent was not painted on the page (computed=${custom.accent}, inline=${custom.inline}, theme=${custom.theme}, btn=${custom.btn})`);
  assert.ok(custom.saved && custom.mode === 'custom', 'the custom palette was not persisted');

  /* …and picking a preset again must hand the palette back */
  const back = await page.evaluate(async () => {
    document.querySelector('.aop-appearance-card[data-theme-id="sage"]').click();
    await new Promise(r => setTimeout(r, 300));
    return { theme: document.documentElement.getAttribute('data-theme'), mode: localStorage.getItem('aop.appearance.mode.v1') };
  });
  assert.equal(back.theme, 'sage', 'a preset click must restore the preset palette');
  assert.equal(back.mode, null, 'a preset click must clear the custom mode');

  /* ── 7 · the post-onboarding «ظاهر سیستم» page ───────────────────────── */
  /* a fresh onboarded user must land here, not on the dashboard */
  const gatePage = await browser.newPage();
  await gatePage.setViewport({ width: 1280, height: 1000 });
  await onNewDocument(gatePage, () => {
    try {
      localStorage.setItem('aop.state.v1', JSON.stringify({
        profile: { name: 'آزمون' }, settings: { onboarded: true, accent: 'cyan' },
      }));
      /* clear the appearance state once, not on every navigation — otherwise
         the dashboard would be measured with an empty palette and the test
         would be checking the wrong thing */
      if (!sessionStorage.getItem('aop.gate.test.armed')) {
        localStorage.removeItem('aop.appearance.onboarded.v1');
        localStorage.removeItem('aop.appearance.custom.v1');
        localStorage.removeItem('aop.appearance.mode.v1');
        localStorage.removeItem('aop.appearance.v1');
        sessionStorage.setItem('aop.gate.test.armed', '1');
      }
      sessionStorage.setItem('aop.fullscreen.passed.v1', '1');
    } catch (e) {}
  });
  await gatePage.goto(`${base}/index.html`, { waitUntil: 'domcontentloaded' });
  await gatePage.waitForFunction(() => /aop-appearance\.html$/.test(location.pathname), { timeout: 15000 });
  await gatePage.waitForFunction(
    () => document.querySelectorAll('#apgShell .aop-appearance-card').length >= 3 && !!document.getElementById('aopCustomTheme'),
    { timeout: 15000 },
  );
  const gateBrightness = await gatePage.evaluate(() => {
    const slider = document.getElementById('aopBrightnessRange');
    if (!slider) return null;
    slider.value = '93'; slider.dispatchEvent(new Event('input', {bubbles:true}));
    return {value:slider.value, opacity:getComputedStyle(document.documentElement,'::after').opacity};
  });
  assert.deepEqual(gateBrightness, {value:'93', opacity:'0.07'}, 'appearance gate must expose a working brightness control');
  await gatePage.evaluate(() => document.querySelector('.aop-brightness-reset').click());
  const gateState = await gatePage.evaluate(() => ({
    cards: [...document.querySelectorAll('#apgShell .aop-appearance-card')].map(c => c.getAttribute('data-theme-id')),
    presetsBefore: document.querySelectorAll('#aopAppearanceSection .aop-appearance-grid .aop-appearance-card').length,
    builderInSection: !!document.querySelector('#aopAppearanceSection #aopCustomTheme'),
    builderCollapsed: !!document.querySelector('#aopCustomTheme .aop-custom-shell[hidden]'),
    customToggle: document.querySelector('#aopCustomTheme .apg-custom-toggle')?.textContent.trim() || '',
    goLabel: document.getElementById('apgGo').textContent.trim(),
    overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
  }));
  assert.deepEqual(gateState.cards.sort(), THEME_IDS, 'the appearance page must offer the whole preset catalogue');
  assert.equal(gateState.presetsBefore, THEMES.length, 'the presets must live in the same section the builder anchors to');
  assert.ok(gateState.builderInSection, '«تم من» must be present on the appearance page too');
  assert.ok(gateState.builderCollapsed, 'the advanced custom editor should start collapsed on the onboarding page');
  assert.equal(gateState.customToggle, 'ساخت تم دلخواه', 'the custom editor must have a clear expand control');
  await gatePage.evaluate(() => document.querySelector('#aopCustomTheme .apg-custom-toggle').click());
  assert.ok(await gatePage.evaluate(() => !document.querySelector('#aopCustomTheme .aop-custom-shell').hidden), 'the custom editor toggle must reveal the editor');
  assert.match(gateState.goLabel, /تایید و ورود/, 'the confirm button must be labelled clearly');
  assert.ok(!gateState.overflowX, 'the appearance page must not scroll sideways');

  /* choosing a preset + confirming records the choice and opens the dashboard */
  const confirmRun = await gatePage.evaluate(async () => {
    document.querySelector('#apgShell .aop-appearance-card[data-theme-id="dawn"]').click();
    await new Promise(r => setTimeout(r, 250));
    document.getElementById('apgGo').click();
    await new Promise(r => setTimeout(r, 80));
    return {
      theme: document.documentElement.getAttribute('data-theme'),
      picked: localStorage.getItem('aop.appearance.onboarded.v1'),
      stamp: sessionStorage.getItem('aop.gate.enter.v1'),
      leaving: document.body.classList.contains('is-leaving') || !!document.querySelector('.apg-veil.is-on'),
    };
  });
  await gatePage.waitForFunction(() => /\/index\.html/.test(location.pathname), { timeout: 15000 });
  assert.equal(confirmRun.theme, 'dawn', 'clicking a preset must preview it');
  assert.equal(confirmRun.picked, '1', 'confirming must record the choice exactly once');
  assert.ok(confirmRun.stamp, 'confirming must stamp the hand-off');
  assert.ok(confirmRun.leaving, 'confirming must play the leaving animation');

  /* …and the dashboard picks the stamp up as an entrance animation, then
     forgets it so a later reload is quiet */
  const entered = await gatePage.waitForFunction(
    () => window.__aopEnteredFromAppearance === true,
    { timeout: 15000 },
  ).then(() => true).catch(() => false);
  assert.ok(entered, 'the dashboard must play the hand-off entrance');
  const afterEntry = await gatePage.evaluate(async () => {
    await new Promise(r => setTimeout(r, 2200));
    return {
      cls: document.body.className,
      sweep: !!document.querySelector('.aop-enter-sweep'),
      stamp: sessionStorage.getItem('aop.gate.enter.v1'),
      theme: document.documentElement.getAttribute('data-theme'),
      url: location.pathname + location.search,
    };
  });
  assert.ok(!/aop-enter/.test(afterEntry.cls), 'the entrance classes must be cleaned up');
  assert.ok(!afterEntry.sweep, 'the entrance sweep must be removed');
  assert.ok(!afterEntry.stamp, 'the stamp must be consumed (no replay on reload)');
  assert.equal(afterEntry.theme, 'dawn', 'the confirmed theme must survive into the dashboard');
  assert.match(afterEntry.url, /index\.html/, 'the hand-off must land on the dashboard');

  /* ── 8 · confirming a «تم من» palette carries THAT palette into the app ── */
  const customRun = await gatePage.evaluate(async () => {
    /* start a second run from the appearance page, as a fresh visitor would */
    localStorage.removeItem('aop.appearance.onboarded.v1');
    localStorage.removeItem('aop.appearance.v1');
    localStorage.removeItem('aop.appearance.mode.v1');
    sessionStorage.removeItem('aop.gate.guard.v1');
    location.replace('./aop-appearance.html');
    return true;
  });
  assert.ok(customRun);
  await gatePage.waitForFunction(
    () => /aop-appearance\.html$/.test(location.pathname) && !!document.getElementById('aopCustomTheme'),
    { timeout: 15000 },
  );
  const customConfirmed = await gatePage.evaluate(async () => {
    /* a starter chip + the apply button: the builder owns the palette now */
    const chip = document.querySelector('#aopCustomTheme .aop-custom-start[data-starter="midnight"]');
    chip.click();
    await new Promise(r => setTimeout(r, 200));
    document.querySelector('#aopCustomTheme .aop-custom-apply').click();
    await new Promise(r => setTimeout(r, 250));
    const preview = {
      theme: document.documentElement.getAttribute('data-theme'),
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase(),
      canvas: getComputedStyle(document.body).backgroundColor,
    };
    document.getElementById('apgGo').click();
    return preview;
  });
  await gatePage.waitForFunction(() => /\/index\.html/.test(location.pathname), { timeout: 15000 });
  await gatePage.waitForFunction(() => window.AopAppearance && document.querySelectorAll('nav button').length > 6, { timeout: 20000 });
  await gatePage.waitForFunction(() => localStorage.getItem('aop.appearance.onboarded.v1') === '1', { timeout: 8000 });
  const customInApp = await gatePage.evaluate(() => {
    const latest = JSON.parse(localStorage.getItem('aop.appearance.custom.v1') || 'null');
    const cs = getComputedStyle(document.documentElement);
    return {
      theme: document.documentElement.getAttribute('data-theme'),
      accent: cs.getPropertyValue('--accent').trim().toLowerCase(),
      inlineAccent: document.documentElement.style.getPropertyValue('--accent').trim().toLowerCase(),
      canvasToken: cs.getPropertyValue('--t-s0').trim().toLowerCase(),
      body: getComputedStyle(document.body).backgroundColor,
      meta: (document.querySelector('meta[name="theme-color"]') || {}).content,
      saved: latest && latest.accent.toLowerCase(),
      preset: localStorage.getItem('aop.appearance.v1'),
    };
  });
  assert.equal(customConfirmed.theme, 'custom', 'the starter must preview a custom palette');
  assert.equal(customConfirmed.accent, '#5eead4', 'the midnight starter accent must be previewed');
  assert.equal(customInApp.theme, 'custom', 'a confirmed «تم من» must open the app in custom mode');
  assert.equal(customInApp.accent, customInApp.saved, 'the app must open with the palette the user confirmed');
  assert.equal(customInApp.inlineAccent, customInApp.saved, 'the accent must be painted inline by the builder, not by app.js');
  assert.match(customInApp.canvasToken, /^#[0-9a-f]{6}$/, 'the canvas token must be a real colour');
  assert.equal(customInApp.preset, null, 'a custom confirm must not leave a preset selected');

  /* …and the chosen theme is now permanent: a reload must not bounce back */
  await gatePage.reload({ waitUntil: 'domcontentloaded' });
  await gatePage.waitForFunction(() => window.AopAppearance && document.querySelectorAll('nav button').length > 6, { timeout: 20000 });
  const settled = await gatePage.evaluate(() => ({
    path: location.pathname, theme: document.documentElement.getAttribute('data-theme'),
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase(),
    sweep: !!document.querySelector('.aop-enter-sweep'),
    entered: !!window.__aopEnteredFromAppearance,
  }));
  assert.equal(settled.path, '/index.html', 'a confirmed user must stay in the app');
  /* the last confirmed choice in this run was the «تم من» palette */
  assert.equal(settled.theme, 'custom', 'the confirmed theme must persist across reloads');
  assert.equal(settled.accent, customInApp.saved, 'the confirmed accent must persist across reloads');
  assert.ok(!settled.sweep && !settled.entered, 'the entrance animation must not replay on a normal reload');
  await gatePage.close();

  console.log(`PASS Appearance (browser): picker in Settings, ${THEMES.length} presets paint canvas+inputs+primary, choice persists, system reset keeps tokens (and paints the charcoal/steel default), ≡ stays clickable on #/ai, «تم من» builder (4 roles, live preview + animation, contrast table, persists, preset takes over), post-onboarding «ظاهر سیستم» (${THEMES.length} presets + builder, confirm records once, dashboard entrance plays once, reload stays put)`);
} finally {
  await browser.close().catch(() => {});
  await new Promise(r => server.close(r));
}
