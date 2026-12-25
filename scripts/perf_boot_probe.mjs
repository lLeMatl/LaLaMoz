/* scripts/perf_boot_probe.mjs — پیمانهٔ بارگذاری boot، در Chromium واقعی
   usage:
     node scripts/perf_boot_probe.mjs [label]        # هر سه پروفایل
     ONLY_APP=1 node scripts/perf_boot_probe.mjs     # فقط مسیر اپ
     SAMPLE=1  node scripts/perf_boot_probe.mjs      # + تایم‌لاین ۲۰۰ms از فوتر/scrollY
                                                     # (برای «چی درستِ لحظهٔ shift
                                                     # کجا بود؟»؛ گاردِ ماشینیِ این
                                                     # سؤال scripts/test_boot_footer_shift.mjs است)
     VW=1280 VH=800 DESKTOP=1 node scripts/perf_boot_probe.mjs [label]
   پروفایل‌ها: `fresh` (ورودِ تازه به aop-entry)، `returning` (برگشتی با state)،
   `app` (`index.html?skip-entry=1` با stateِ seed شده) — چون TBT/CLS/JSِ
   بی‌استفاده فقط در دومی معنی دارد.

   چهار تلهٔ اندازه‌گیری که در نوشتن این اسکریپت سوختیم — اگر عددی غیرمنتظره
   دیدید، اول این‌ها را چک کنید، بعد کد اپ را:
   ۱) **viewport**: `page.setViewport` را صدا نزنید، هر عددِ «موبایل» در
      ۸۰۰×۶۰۰ گرفته می‌شود. CLSِ فوتر در همان ۸۰۰×۶۰۰ برابر ۰٫۳۷۲ بود و در
      ۳۹۰×۸۴۴ برابر صفر — یعنی ۰٫۳۷۲ اصلاً مالِ موبایل نبود.
   ۲) **`Profiler` گره‌ها `selfTime` ندارد**؛ مجموع را با
      `hitCount × samplingInterval` بگیرید، وگرنه هر فایل ۰ms می‌شود.
   ۳) coverage را **`stopCSSCoverage` / `stopJSCoverage`** کنید، وگرنه
      «CSS/JS بی‌استفاده: ۰KB» می‌بینید (دو بار عدد جعلی داد).
   ۴) `Performance.getMetrics` بی‌`Performance.enable` مقدار `undefined` می‌دهد.
   ۵) هیچ `sleep` خودساخته‌ای داخل حلقهٔ اندازه‌گیری نگذارید: ۴۵۰ms sleep باعث
      شد تعویض مسیر ۴۶۴ms خوانده شود، درحالی‌که واقعی ۱–۲۷ms است.
   بایت‌ها از رویداد loadingFinished (encodedDataLength واقعی)، نه
   responseReceived که در آن لحظه صفر است.  */
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const VW = Number(process.env.VW || 390), VH = Number(process.env.VH || 844), MOBILE = process.env.DESKTOP !== '1';
const OUT = join(ROOT, 'tmp', 'perf');
const LABEL = process.argv[2] || 'base';
await mkdir(OUT, { recursive: true });
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8' };
import { gzipSync } from 'node:zlib';
const gzipAsync = async (b) => gzipSync(b, { level: 6 });
const server = createServer(async (req, res) => {
  try {
    let rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const abs = normalize(join(ROOT, rel));
    if (!abs.startsWith(normalize(ROOT + sep))) { res.writeHead(403).end(); return; }
    const body = await readFile(abs);
    if (res.headersSent) return;
    const versioned = /[?&]v=\d+/.test(req.url);
    const type = MIME[extname(abs)] || 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate' };
    /* gzip برای متن/جاوااسکریپت، همان کاری که nginx در production می‌کند — وگرنه
       مقایسهٔ بایت با دنیای واقعی بی‌معنی است (raw در برابر wire). */
    const compressible = /text\/|javascript|json|svg/.test(type) && body.length > 1024 && /gzip/.test(req.headers['accept-encoding'] || '');
    if (compressible) {
      const gz = await gzipAsync(body);
      headers['Content-Encoding'] = 'gzip'; headers['Vary'] = 'Accept-Encoding';
      res.writeHead(200, headers); res.end(gz); return;
    }
    res.writeHead(200, headers);
    res.end(body);
  } catch { if (!res.headersSent) { try { res.writeHead(404).end('nf'); } catch { } } }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const pick = await (async () => {
  const env = process.env.CHROME_PATH;
  if (env && existsSync(env)) return { path: env, args: ['--no-sandbox', '--headless'] };
  try {
    const spart = (await import('@sparticuz/chromium')).default;
    return { path: await spart.executablePath(), args: [...spart.args, '--no-sandbox'] };
  } catch { }
  try {
    const pup = await import('puppeteer');
    return { path: pup.default.executablePath(), args: ['--no-sandbox'] };
  } catch { }
  return null;
})();
if (!pick) { console.log('perf probe: SKIPPED (Chromium not found — set CHROME_PATH or install @sparticuz/chromium)'); process.exit(0); }
const puppeteer = await import('puppeteer-core');
const browser = await puppeteer.launch({ args: pick.args, executablePath: pick.path, headless: 'shell', env: { ...process.env, LD_LIBRARY_PATH: [process.env.LD_LIBRARY_PATH, '/tmp/al2023/lib'].filter(Boolean).join(':') } });

const TELEMETRY = () => {
  window.__perf = { long: [], cls: 0, lcp: 0, lcpEl: '', fcp: 0, shifts: [] };
  window.__perf.ev = [];
  if (window.__perfSample) {
    setInterval(() => {
      try {
        const f = document.querySelector('.aop-trust-footer');
        const c = f ? getComputedStyle(f) : null;
        window.__perf.ev.push({ t: Math.round(performance.now()), e: 'sample', y: Math.round(scrollY), docH: Math.round(document.scrollingElement.scrollHeight),
          foot: f ? c.display + '/' + Math.round(f.getBoundingClientRect().top) : 'gone', htmlCls: document.documentElement.className.slice(0, 46),
          shifts: window.__perf.shifts.length });
      } catch { }
    }, 200);
  }
  try {
    const __attach = () => {
    try {
    addEventListener('resize', () => window.__perf.ev.push({ t: Math.round(performance.now()), e: 'resize', iw: innerWidth, cw: document.documentElement.clientWidth }));
    new MutationObserver((ms) => { for (const m of ms) window.__perf.ev.push({ t: Math.round(performance.now()), e: 'attr:' + m.target.tagName, v: String(m.target.className || m.target.getAttribute('style') || '').slice(0, 46) }); }).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) window.__perf.ev.push({ t: Math.round(performance.now()), e: '+' + n.tagName + '.' + String(n.className || '').slice(0, 24) }); }).observe(document.documentElement, { childList: true, subtree: true });
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.removedNodes) if (n.nodeType === 1) window.__perf.ev.push({ t: Math.round(performance.now()), e: '-' + n.tagName + '.' + String(n.className || '').slice(0, 24), parent: String((m.target.className || m.target.tagName) + '').slice(0, 20) }); }).observe(document.documentElement, { childList: true, subtree: true });
    const tick = () => { if (!document.body) return; const f = document.querySelector('.aop-trust-footer'); window.__perf.ev.push({ t: Math.round(performance.now()), e: 'foot', v: f ? (f.isConnected ? 'h' + Math.round(f.getBoundingClientRect().height) + '/' + getComputedStyle(f).display + '/' + getComputedStyle(f).visibility : 'detached') : 'absent', bodyKids: document.body.children.length, parent: f && f.parentElement ? f.parentElement.tagName : '-' }); };
    setInterval(tick, 300); if (document.body) tick(); else addEventListener('readystatechange', () => { if (document.body) tick(); });
    } catch { }
    };
    if (document.documentElement) __attach(); else addEventListener('readystatechange', __attach, { once: true });
  } catch { }
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__perf.long.push({ dur: Math.round(e.duration), block: Math.round(e.blockingDuration || Math.max(0, e.duration - 50)), inv: (e.invokers || e.attribution?.invokers || []).map((i) => typeof i === 'string' ? i : String(i.invoker || i.name || '')).join(' ; ').replace(/https?:\/\/[^/]+/g, '').slice(0, 120), atomics: (e.scriptAtomics || []).length, styleAndLayout: Math.round((e.styleAndLayoutStart && e.duration - (e.styleAndLayoutStart - e.startTime)) || 0) });
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch { }
  try {
    let cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (e.hadRecentInput) continue; cls += e.value; const src = e.sources && e.sources[0] && e.sources[0].node; window.__perf.shifts.push({ v: Math.round(e.value * 1000) / 1000, at: Math.round(e.startTime), by: src ? src.tagName + '.' + String(src.className || '').slice(0, 44) : '?', prev: (() => { const q = e.sources && e.sources[0] && e.sources[0].previousRect, c = e.sources && e.sources[0] && e.sources[0].currentRect; return q && c ? [Math.round(q.left), Math.round(q.top), Math.round(q.width), Math.round(q.height)].join(',') + ' to ' + [Math.round(c.left), Math.round(c.top), Math.round(c.width), Math.round(c.height)].join(',') : ''; })(), n: (e.sources || []).length, cw: document.documentElement.clientWidth, iw: innerWidth, y: Math.round(scrollY), docH: Math.round(document.scrollingElement.scrollHeight) }); } window.__perf.cls = cls; }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { const es = l.getEntries(); const last = es[es.length - 1]; if (last) { window.__perf.lcp = last.startTime; window.__perf.lcpEl = last.element ? last.element.tagName + '.' + String(last.element.className).slice(0, 38) : ''; } }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') window.__perf.fcp = e.startTime; }).observe({ type: 'paint', buffered: true });
  } catch { }
};

async function profile(name, { seed, dismiss, path = '/index.html' }) {
  const page = await browser.newPage();
  await page.setViewport({ width: VW, height: VH, isMobile: MOBILE, hasTouch: MOBILE, deviceScaleFactor: 1 });
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  if (process.env.NOWARM === '1') await cdp.send('Network.setBlockedURLs', { requests: [{ urlPattern: '*.mp4' }, { urlPattern: '*.opus' }] });
  const byId = new Map(); const files = new Map();
  cdp.on('Network.responseReceived', (e) => byId.set(e.requestId, e.response.url));
  cdp.on('Network.loadingFinished', (e) => {
    const url = byId.get(e.requestId); if (!url || !url.startsWith(base)) return;
    const rel = url.replace(base + '/', '').split('?')[0];
    files.set(rel, (files.get(rel) || 0) + (e.encodedDataLength || 0));
  });
  await page.evaluateOnNewDocument((sm) => { window.__perfSample = sm; }, process.env.SAMPLE === '1');
  await page.evaluateOnNewDocument(TELEMETRY);
  /* نمونه‌بردارِ CPU: بدون attributionِ LoAF (در headless-shell خالی برمی‌گردد)
     تنها راهِ فهمیدنِ «۵۶۴ms مالِ کیست» همین است. */
  let cpuOn = false;
  try { await cdp.send('Profiler.setSamplingInterval', { interval: 300 }); await cdp.send('Profiler.enable'); await cdp.send('Profiler.start'); cpuOn = true; } catch { }
  if (seed) {
    await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate(() => {
      localStorage.setItem('aop.site-tour.v1', 'seen');
      localStorage.setItem('aop.state.v1', JSON.stringify({ v: 1, profile: { name: 'آرمان', focus: '' }, level: 7, settings: { onboarded: true, modules: {}, accent: 'cyan' }, economy: { xp: 240, renown: 12, coins: 30 }, inventory: [{ id: 'i1', name: 'معجون تمرکز', qty: 2 }], achievements: [], quests: [{ id: 'q1', title: 'ماموریت نمونه', difficulty: 'medium', status: 'open' }], goals: [], health: { water: 4, sleep: 7 }, mind: { nodes: [], edges: [] }, daily: {}, habit: {}, classState: { proposal: null }, reports: [] }));
      localStorage.setItem('aop.fs-gate.v1', 'seen');
    });
    await page.coverage.startCSSCoverage().catch(() => null);
    await page.coverage.startJSCoverage().catch(() => null);
    await page.reload({ waitUntil: 'networkidle2', timeout: 60000 });
    page.__stopCov = async () => ({ css: await page.coverage.stopCSSCoverage().catch(() => []), js: await page.coverage.stopJSCoverage().catch(() => []) });
  } else {
    await page.coverage.startCSSCoverage().catch(() => null);
    await page.coverage.startJSCoverage().catch(() => null);
    await page.goto(`${base}${path}`, { waitUntil: 'networkidle2', timeout: 60000 });
    page.__stopCov = async () => ({ css: await page.coverage.stopCSSCoverage().catch(() => []), js: await page.coverage.stopJSCoverage().catch(() => []) });
  }
  if (dismiss) {
    for (let i = 0; i < 10; i++) {
      const c = await page.evaluate(() => {
        const d = document.querySelector('.vc-consent-dismiss'); if (d && d.getBoundingClientRect().width) { d.click(); return true; }
        const b = [...document.querySelectorAll('button')].find((x) => ['ادامه بدون تمام‌صفحه', 'بعداً', 'فعلاً', 'رد این بخش'].some((t) => (x.innerText || '').includes(t)) && x.getBoundingClientRect().width);
        if (b) b.click(); return !!b;
      });
      if (!c) break;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  /* TTI عملیاتی: نوار پایین دیده شود و چت/تایپ در دسترس باشد */
  const tti = await page.evaluate(() => new Promise((res) => {
    const t0 = performance.now();
    const tick = () => {
      const n = document.querySelector('nav.fixed.bottom-0');
      if (n && n.getBoundingClientRect().height > 0) return res({ ms: Math.round(performance.now() - t0), navH: Math.round(n.getBoundingClientRect().height) });
      if (performance.now() - t0 > 15000) return res({ ms: -1, navH: 0 });
      setTimeout(tick, 40);
    };
    tick();
  }));
  let cpu = [];
  if (cpuOn) {
    try {
      const { profile } = await cdp.send('Profiler.stop');
      const byUrl = new Map();
      for (const node of profile.nodes) {
        const f = node.callFrame || {};
        if (!f.url || !f.url.startsWith(base)) continue;
        const key = f.url.replace(base + '/', '').split('?')[0];
        /* CDP زمان بر حسب hitCount می‌دهد (نه selfTime): هر نمونه = interval. */
        const nm = byUrl.get(key) || { f: key, selfMs: 0, fns: new Map() };
        const ms = (node.hitCount || 0) * 0.3;
        nm.selfMs += ms;
        nm.fns.set(f.functionName || '(anonymous)', (nm.fns.get(f.functionName || '(anonymous)') || 0) + ms);
        byUrl.set(key, nm);
      }
      cpu = [...byUrl.values()].filter((x) => x.selfMs >= 1).sort((a, b) => b.selfMs - a.selfMs).slice(0, 10)
        .map((x) => ({ f: x.f, selfMs: Math.round(x.selfMs), topFns: [...x.fns.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, v]) => n + '=' + Math.round(v) + 'ms').join(', ') }));
    } catch (e) { console.log('cpu profile failed:', String(e).slice(0, 70)); }
  }
  const m = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] || {};
    return {
      dcl: Math.round(nav.domContentLoadedEventEnd || 0), load: Math.round(nav.loadEventEnd || 0),
      ttfb: Math.round(nav.responseStart || 0), perf: window.__perf,
      sheets: document.styleSheets.length, scripts: document.scripts.length, nodes: document.getElementsByTagName('*').length,
      res: performance.getEntriesByType('resource').length,
      fontBytes: performance.getEntriesByType('resource').filter((r) => /\.woff2?/.test(r.name)).length,
    };
  });
  /* زمان تعویض مسیر: تا اینکه عنوانِ مسیرِ تازه واقعی دیده شود (بدون خواب
     مصنوعی — نسخهٔ قبل ۴۵۰ms می‌خوابید و همه‌جا ۴۶۵ms گزارش می‌کرد). */
  const mets = await cdp.send('Performance.getMetrics');
  const mm = {}; for (const { name, value } of mets.metrics) mm[name] = Math.round(value * 1000) / 1000;
  const blk = await page.evaluate(() => {
    const rs = [...document.querySelectorAll('link[rel=stylesheet]')].map((l) => { try { return { href: l.href.replace(location.origin + '/', ''), media: l.media || 'all', sheets: l.sheet ? l.sheet.cssRules.length : -1 }; } catch { return { href: l.href, media: l.media || 'all', sheets: -2 }; } });
    const res = performance.getEntriesByType('resource').filter((r) => /\.css/.test(r.name)).map((r) => ({ href: r.name.replace(location.origin + '/assets/css/', ''), start: Math.round(r.startTime), dur: Math.round(r.duration), enc: Math.round(r.encodedBodySize / 1024) })).sort((a, b) => b.dur - a.dur);
    return { sheets: rs.length, blocked: res.slice(0, 8), ruleCounts: rs.sort((a, b) => b.sheets - a.sheets).slice(0, 10) };
  });
  const switchTimes = {};
  for (const r of ['quests', 'workout', 'health', 'stats', 'settings', 'ai']) {
    switchTimes[r] = await page.evaluate(async (route) => {
      const t0 = performance.now();
      location.hash = '#/' + route;
      return await new Promise((res) => {
        const tick = () => {
          const h = document.querySelector('main h1, main h2, main .aop-section-title');
          const n = document.querySelector('nav.fixed.bottom-0');
          if ((h && h.getBoundingClientRect().height > 0) || (n && n.getBoundingClientRect().height > 0)) return res(Math.round(performance.now() - t0));
          if (performance.now() - t0 > 6000) return res(-1);
          setTimeout(tick, 30);
        };
        tick();
      });
    }, r);
    await new Promise((res) => setTimeout(res, 250));
  }
  let cssUnused = [], jsUnused = [], cssUnusedKb = 0, jsUnusedKb = 0;
  const cov = page.__stopCov ? await page.__stopCov() : { css: [], js: [] };
  if (cov.css) { const l = cov.css; for (const e of l) { const used = e.ranges.reduce((t, r) => t + (r.end - r.start), 0); const un = Math.max(0, e.text.length - used); cssUnusedKb += un; cssUnused.push({ f: e.url.replace(base + '/assets/css/', ''), kb: Math.round(e.text.length / 1024), unusedKb: Math.round(un / 1024), pct: Math.round(100 * un / e.text.length) }); } }
  if (cov.js) { const l = cov.js; for (const e of l) { if (!e.url.startsWith(base)) continue; const used = e.ranges.reduce((t, r) => t + (r.end - r.start), 0); const un = Math.max(0, e.text.length - used); jsUnusedKb += un; jsUnused.push({ f: e.url.replace(base + '/assets/js/', ''), kb: Math.round(e.text.length / 1024), unusedKb: Math.round(un / 1024), pct: Math.round(100 * un / e.text.length) }); } }
  const filesArr = [...files.entries()].map(([f, b]) => ({ f, kb: Math.round(b / 1024) })).sort((a, b) => b.kb - a.kb);
  const totalKb = filesArr.reduce((s, x) => s + x.kb, 0);
  await page.close();
  return {
    profile: name, requests: filesArr.length, totalKb,
    topFiles: filesArr.slice(0, 14),
    ttfbMs: m.ttfb, fcpMs: Math.round(m.perf?.fcp || 0), lcpMs: Math.round(m.perf?.lcp || 0), lcpEl: m.perf?.lcpEl,
    dclMs: m.dcl, loadMs: m.load, ttiMs: tti.ms, navH: tti.navH,
    tbtMs: (m.perf?.long || []).reduce((s, x) => s + x.block, 0), longFrames: (m.perf?.long || []).filter((x) => x.dur > 50).length,
    worstFrames: (m.perf?.long || []).sort((a, b) => b.dur - a.dur).slice(0, 6),
    cls: Math.round((m.perf?.cls || 0) * 1000) / 1000,
    styleSheets: m.sheets, scriptTags: m.scripts, elements: m.nodes, resourceEntries: m.res, fontRequests: m.fontBytes,
    routeSwitchMs: switchTimes, cpuSelfMs: cpu, cdpMetrics: mm, cssAtBoot: blk,
    shiftTop: (m.perf?.shifts || []).sort((a, b) => b.v - a.v).slice(0, 8), ev: m.perf?.ev || [],
    cssUnusedKb: Math.round(cssUnusedKb / 1024), cssUnusedTop: cssUnused.sort((a, b) => b.unusedKb - a.unusedKb).slice(0, 10),
    jsUnusedKb: Math.round(jsUnusedKb / 1024), jsUnusedTop: jsUnused.sort((a, b) => b.unusedKb - a.unusedKb).slice(0, 10),
  };
}

const out = [];
if (!process.env.ONLY_APP) {
  out.push(await profile('fresh', { seed: false, dismiss: false }));
  out.push(await profile('returning', { seed: true, dismiss: true }));
}
out.push(await profile('app', { seed: true, dismiss: true, path: '/index.html?skip-entry=1' }));

await writeFile(`${OUT}/perf-${LABEL}.json`, JSON.stringify(out, null, 1));
for (const r of out) {
  console.log(`\n### ${r.profile}: ${r.requests} درخواست / ${r.totalKb}KB · TTFB ${r.ttfbMs} · FCP ${r.fcpMs} · LCP ${r.lcpMs} (${r.lcpEl}) · DCL ${r.dclMs} · load ${r.loadMs} · TTI ${r.ttiMs} (nav ${r.navH}px)`);
  console.log(`    TBT ${r.tbtMs}ms در ${r.longFrames} فریم بلند · CLS ${r.cls} · ${r.styleSheets} شیت CSS · ${r.scriptTags} تگ JS · ${r.elements} نود · ${r.fontRequests} فونت`);
  console.log(`    تعویض مسیر: ${Object.entries(r.routeSwitchMs).map(([k, v]) => k + '=' + v + 'ms').join(' ')}`);
  console.log(`    سنگین‌ترین‌ها: ${r.topFiles.slice(0, 10).map((f) => f.f.replace('assets/', '') + '=' + f.kb + 'KB').join(' ')}`);
  console.log(`    CSS بی‌استفاده در boot: ${r.cssUnusedKb}KB — ${r.cssUnusedTop.slice(0, 6).map((c) => c.f + '(' + c.unusedKb + 'KB/' + c.pct + '%)').join(' ')}`);
  console.log(`    JS بی‌استفاده در boot: ${r.jsUnusedKb}KB — ${r.jsUnusedTop.slice(0, 6).map((c) => c.f + '(' + c.unusedKb + 'KB/' + c.pct + '%)').join(' ')}`);
  console.log(`    CPU self-time: ${r.cpuSelfMs.map((c) => `\n       ${c.f.replace('assets/', '')} = ${c.selfMs}ms  [${c.topFns}]`).join('')}`);
  console.log(`    CDP: Layout ${r.cdpMetrics.LayoutDuration}s RecalcStyle ${r.cdpMetrics.RecalcStyleDuration}s Script ${r.cdpMetrics.ScriptDuration}s Task ${r.cdpMetrics.TaskDuration}s · nodes ${r.cdpMetrics.Nodes} styleEditElements ${r.cdpMetrics.StyleButtons || ''}`);
  console.log(`    shiftها: ${r.shiftTop.map((x) => x.v + '@' + x.at + 'ms ' + x.by + ' [' + x.prev + '] n=' + x.n + ' cw=' + x.cw + ' y=' + x.y + ' docH=' + x.docH).join(' | ')}`);
  const b0 = r.shiftTop.filter((x) => x.v > 0.02)[0];
  console.log('    ev=' + (r.ev || []).length + ' نمونه=' + JSON.stringify((r.ev || []).slice(0, 3)));
  if (b0) {
    const tl = (r.ev || []).filter((x) => x.e === 'sample' && Math.abs(x.t - b0.at) < 1400);
    console.log('    تایم‌لاین نزدیک shift:', JSON.stringify(tl.filter((x, i2) => i2 % 2 === 0)));
  }
  console.log(`    CSS در boot: ${r.cssAtBoot.sheets} شیت — کندترین‌ها: ${r.cssAtBoot.blocked.map((c) => c.href + '=' + c.dur + 'ms@' + c.start + ' (' + c.enc + 'KB)').join(' ')}`);
  console.log(`    rulecount: ${r.cssAtBoot.ruleCounts.map((c) => c.href.replace('assets/css/', '') + '=' + c.sheets).join(' ')}`);
  console.log(`    بدترین فریم‌ها: ${r.worstFrames.map((x) => x.dur + 'ms blk' + x.block + (x.inv ? ' ←' + x.inv.replace('assets/js/', '') : '')).join(' | ')}`);
}
await browser.close(); server.close();
