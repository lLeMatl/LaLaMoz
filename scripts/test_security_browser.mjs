/* Pop-up / redirect / injection regression in a real browser.
 *
 * Serves the repository, then proves, each phase in its own tab and its own
 * try/catch (so one unexpected navigation cannot hide the rest):
 *   - the shipped CSP blocks nothing the app needs (no violation reports)
 *   - the app still boots and hash navigation still works
 *   - window.open() to another origin returns null and opens no tab
 *   - a click on an injected off-origin link does not navigate
 *   - injected iframes, cross-origin scripts and a meta refresh are removed
 *
 * No puppeteer installed -> explicit skip. Failures are emitted as GitHub
 * annotations (`::error::`) with the phase name, because the Actions logs of
 * this repository are not downloadable from every environment.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json',
};

const annotate = (text) => String(text).replace(/[\r\n]+/g, ' ').slice(0, 900);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tryImport = async (spec) => { try { const m = await import(spec); return m.default || m; } catch { return null; } };
let puppeteer = await tryImport('puppeteer');
if (!puppeteer) puppeteer = await tryImport('puppeteer-core');
if (!puppeteer) {
  try { const { createRequire } = await import('node:module'); puppeteer = createRequire('/tmp/package.json')('puppeteer'); } catch { puppeteer = null; }
}
if (!puppeteer) { console.log('security browser: SKIPPED (puppeteer not installed)'); process.exit(0); }
// Optional local fallback: @sparticuz/chromium ships a headless shell through npm.
const chromiumBundle = await tryImport('@sparticuz/chromium');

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

const launchOpts = { headless: 'shell', args: ['--no-sandbox', '--disable-dev-shm-usage'] };
if (process.env.CHROME_PATH) launchOpts.executablePath = process.env.CHROME_PATH;
else if (chromiumBundle) {
  try {
    launchOpts.executablePath = await chromiumBundle.executablePath();
    launchOpts.args = (chromiumBundle.args || []).concat(launchOpts.args);
  } catch { /* fall through to the default download */ }
}
let browser;
try { browser = await puppeteer.launch(launchOpts); }
catch (err) {
  console.log(`security browser: SKIPPED (browser could not launch: ${annotate(err && err.message)})`);
  server.close();
  process.exit(0);
}

const failures = [];
const check = (label, condition, detail) => {
  if (condition) return;
  failures.push(detail ? `${label} — ${detail}` : label);
};
const cspViolation = (text) => /Content Security Policy|Refused to (load|execute|apply|frame|connect)/i.test(text);

/* A hung phase must never hang the job. */
const watchdog = setTimeout(() => {
  console.log('::error::security browser: phase timeout (240s)');
  process.exit(1);
}, 240000);
if (watchdog.unref) watchdog.unref();

/* Every phase gets its own tab, its own console/navigation log, and its own
   error boundary: a navigation in one phase cannot abort the other checks. */
async function phase(name, run) {
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  /* trustseal.enamad.ir drops/times out (~25s+) from non-Iranian CI runners;
     abort after Chromium runs its meta-CSP check so CSP violations still fire. */
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url().startsWith('https://trustseal.enamad.ir/')) {
      req.abort().catch(() => {});
      return;
    }
    req.continue().catch(() => {});
  });
  const log = [];
  const navigations = [];
  page.on('console', (msg) => log.push({ type: msg.type(), text: msg.text() }));
  page.on('pageerror', (err) => log.push({ type: 'pageerror', text: String(err) }));
  page.on('framenavigated', (frame) => {
    try { if (frame === page.mainFrame()) navigations.push(frame.url()); } catch { /* closed */ }
  });
  try {
    await run(page, { log, navigations });
  } catch (err) {
    failures.push(`${name}: ${annotate(err && err.message ? err.message : err)} ` +
      `[url=${annotate(page.url())} nav=${annotate(navigations.join(' -> '))}]`);
  } finally {
    await page.close().catch(() => {});
  }
}

/* Load index.html and wait for the guard, reporting load problems under the
   phase that needed them instead of swallowing them. */
const openIndex = async (page, label) => {
  try {
    await page.goto(`${base}/index.html?skip-entry=1`, { waitUntil: 'load', timeout: 45000 });
  } catch (err) {
    check(`${label}: index.html loaded`, false, annotate(err && err.message));
  }
  const ready = await page.waitForFunction(() => typeof window.AOPSecurity === 'object', { timeout: 20000 })
    .then(() => true)
    .catch(() => false);
  check(`${label}: guard installed before use`, ready === true, annotate(page.url()));
};

/* ------------------------------------------------------------------ phases */

await phase('index boot', async (page, ctx) => {
  await openIndex(page, 'index boot');
  const mounted = await page.waitForFunction(() => {
    const root = document.getElementById('root');
    return !!root && root.childElementCount > 0;
  }, { timeout: 30000 }).then(() => true).catch(() => false);

  const state = await page.evaluate(() => {
    const seal = document.querySelector('.aop-enamad-box > a');
    const img = seal ? seal.querySelector('img') : null;
    let sealBlockedByGuard = null;
    if (seal) {
      const stopNav = (e) => { sealBlockedByGuard = e.defaultPrevented; e.preventDefault(); };
      document.addEventListener('click', stopNav, false);
      seal.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      document.removeEventListener('click', stopNav, false);
    }
    return {
      guard: typeof window.AOPSecurity === 'object' && window.AOPSecurity.version === 1,
      csp: !!document.querySelector('meta[http-equiv="Content-Security-Policy"]'),
      appApi: !!(window.AOP && typeof window.AOP.navigate === 'function'),
      rootChildren: (document.getElementById('root') || {}).childElementCount || 0,
      enamadHref: seal ? seal.getAttribute('href') : '',
      enamadRef: seal ? seal.getAttribute('referrerpolicy') : '',
      enamadRel: seal ? (seal.getAttribute('rel') || '') : '',
      enamadCode: img ? img.getAttribute('code') : '',
      enamadBlocked: sealBlockedByGuard,
      enamadPopup: window.open('https://trustseal.enamad.ir/?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY', '_blank') === null,
    };
  });

  check('index.html: security guard installed', state.guard === true, annotate(JSON.stringify(state)));
  check('index.html: CSP meta present in the document', state.csp === true);
  check('index.html: app still boots under the CSP', mounted === true, annotate(JSON.stringify(state)));
  check('index.html: AOP.navigate is still exposed', state.appApi === true);
  check('index.html: official eNamad link present with referrerpolicy=origin',
    state.enamadHref === 'https://trustseal.enamad.ir/?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY' &&
    state.enamadRef === 'origin' &&
    state.enamadCode === '8wjrZyWsAKl0rZljve22zjTzRH7z0RkY',
    annotate(JSON.stringify(state)));
  check('index.html: eNamad link gets rel=noopener without noreferrer',
    /\bnoopener\b/.test(state.enamadRel) && !/\bnoreferrer\b/.test(state.enamadRel),
    annotate(state.enamadRel));
  check('index.html: eNamad anchor click permitted by guard while window.open stays blocked',
    state.enamadBlocked === false && state.enamadPopup === true,
    annotate(JSON.stringify(state)));

  const violations = ctx.log.filter((entry) => cspViolation(entry.text));
  check('index.html: no CSP violations at boot', violations.length === 0,
    annotate(violations.slice(0, 3).map((v) => v.text).join(' | ')));
});

await phase('popup block', async (page) => {
  await openIndex(page, 'popup block');
  const pagesBefore = browser.pages().length;
  const result = await page.evaluate(() => {
    try {
      const win = window.open('https://evil.example/promo', '_blank');
      return win === null ? 'null' : 'window';
    } catch (err) {
      return 'threw:' + err.name;
    }
  });
  await sleep(500);
  const pagesAfter = browser.pages().length;
  check('index.html: window.open(external) returns null', result === 'null', annotate(result));
  check('index.html: no tab opened by the blocked pop-up', pagesAfter === pagesBefore, `${pagesBefore} -> ${pagesAfter}`);
});

await phase('injected link', async (page) => {
  await openIndex(page, 'injected link');
  const before = page.url();
  const result = await page.evaluate(() => {
    const a = document.createElement('a');
    a.href = 'https://evil.example/ad';
    a.target = '_blank';
    a.textContent = 'x';
    document.body.appendChild(a);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    const rel = a.getAttribute('rel') || '';
    a.remove();
    return { rel };
  });
  await sleep(500);
  check('index.html: injected off-origin link did not navigate', page.url() === before, page.url());
  check('index.html: injected _blank link was hardened',
    /noopener/.test(result.rel) && /noreferrer/.test(result.rel), annotate(result.rel));
});

/* Each injection is its own phase and its own tab: if one kind of node ever
   destroys the document, the other checks still report a verdict. */
await phase('inject iframe', async (page) => {
  await openIndex(page, 'inject iframe');
  const result = await page.evaluate(async () => {
    const frame = document.createElement('iframe');
    frame.src = 'https://evil.example/frame';
    document.body.appendChild(frame);
    await new Promise((r) => setTimeout(r, 300));
    return {
      frames: document.querySelectorAll('iframe').length,
      blocked: (window.AOPSecurity.report().blocked || []).map((e) => e.kind),
    };
  });
  check('index.html: injected iframe removed', result.frames === 0, String(result.frames));
  check('index.html: iframe refusal recorded', result.blocked.includes('embedded-content'),
    annotate(result.blocked.join(',')));
});

await phase('inject script', async (page) => {
  await openIndex(page, 'inject script');
  const result = await page.evaluate(async () => {
    const script = document.createElement('script');
    script.src = 'https://evil.example/ads.js';
    document.head.appendChild(script);
    await new Promise((r) => setTimeout(r, 300));
    return {
      scripts: Array.from(document.querySelectorAll('script[src]')).filter((s) => /evil\.example/.test(s.src)).length,
      blocked: (window.AOPSecurity.report().blocked || []).map((e) => e.kind),
    };
  });
  check('index.html: injected cross-origin script removed', result.scripts === 0, String(result.scripts));
  check('index.html: script refusal recorded', result.blocked.includes('script-injection'),
    annotate(result.blocked.join(',')));
});

await phase('inject refresh meta', async (page, ctx) => {
  await openIndex(page, 'inject refresh meta');
  // A 60 s delay keeps the probe off the navigation path: the assertion is the
  // removal itself. The zero-delay race is a documented browser-level limit.
  const result = await page.evaluate(async () => {
    window.__aopProbe = 'same-document';
    const meta = document.createElement('meta');
    meta.setAttribute('http-equiv', 'refresh');
    meta.setAttribute('content', '60;url=#aop-refresh-probe');
    document.head.appendChild(meta);
    await new Promise((r) => setTimeout(r, 300));
    return {
      metaRefresh: document.querySelectorAll('meta[http-equiv="refresh" i]').length,
      blocked: (window.AOPSecurity.report().blocked || []).map((e) => e.kind),
      sameDocument: window.__aopProbe === 'same-document',
      url: location.href,
    };
  });
  check('index.html: document was not replaced during injection', result.sameDocument === true,
    `url ${annotate(result.url)}, nav ${annotate(ctx.navigations.join(' -> '))}`);
  check('index.html: injected meta refresh removed', result.metaRefresh === 0,
    `meta count ${result.metaRefresh}, url ${annotate(result.url)}`);
  check('index.html: meta refresh refusal recorded', result.blocked.includes('meta-refresh'),
    annotate(result.blocked.join(',')));
});

await phase('hash routing', async (page) => {
  await openIndex(page, 'hash routing');
  const hash = await page.evaluate(async () => {
    location.hash = '#/quests';
    await new Promise((r) => setTimeout(r, 300));
    const current = location.hash;
    location.hash = '';
    return current;
  });
  check('index.html: hash navigation still works', hash === '#/quests', annotate(hash));
});

await phase('aop-entry', async (page, ctx) => {
  try {
    await page.goto(`${base}/aop-entry.html`, { waitUntil: 'load', timeout: 45000 });
  } catch (err) {
    check('aop-entry.html: page loaded', false, annotate(err && err.message));
  }
  const ready = await page.waitForFunction(() => !!document.getElementById('btnStart'), { timeout: 25000 })
    .then(() => true).catch(() => false);
  const state = await page.evaluate(() => {
    const seal = document.querySelector('.aop-enamad-box > a');
    return {
      guard: typeof window.AOPSecurity === 'object',
      csp: !!document.querySelector('meta[http-equiv="Content-Security-Policy"]'),
      hasStart: !!document.getElementById('btnStart'),
      enamadHref: seal ? seal.getAttribute('href') : '',
      enamadRef: seal ? seal.getAttribute('referrerpolicy') : '',
      enamadRel: seal ? (seal.getAttribute('rel') || '') : '',
    };
  });
  check('aop-entry.html: guard installed', state.guard === true, annotate(JSON.stringify(state)));
  check('aop-entry.html: CSP meta present', state.csp === true);
  check('aop-entry.html: onboarding still renders', ready === true && state.hasStart === true,
    annotate(JSON.stringify(state)));
  check('aop-entry.html: official eNamad link present without noreferrer',
    state.enamadHref === 'https://trustseal.enamad.ir/?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY' &&
    state.enamadRef === 'origin' &&
    /\bnoopener\b/.test(state.enamadRel) && !/\bnoreferrer\b/.test(state.enamadRel),
    annotate(JSON.stringify(state)));
  const violations = ctx.log.filter((entry) => cspViolation(entry.text));
  check('aop-entry.html: no CSP violations', violations.length === 0,
    annotate(violations.slice(0, 3).map((v) => v.text).join(' | ')));
});

/* ------------------------------------------------------------------ report */

clearTimeout(watchdog);
await browser.close().catch(() => {});
server.close();

if (failures.length) {
  for (const failure of failures) console.log(`::error::security browser: ${annotate(failure)}`);
  console.error('security browser: FAILED');
  for (const failure of failures) console.error(' - ' + failure);
  process.exit(1);
}
console.log('security browser: OK (no pop-ups, no off-origin navigation, no injected content, app intact)');
