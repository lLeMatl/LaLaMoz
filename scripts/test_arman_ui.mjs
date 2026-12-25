// scripts/test_arman_ui.mjs — تست پنل دستیار آرمان (ARMAN):
//   1) کاشی «دستیار آرمان» در دسترسی سریع + باز شدن پنل
//   2) ساختار پنل (dialog, ورودی, میکروفون, خط وضعیت, aria)
//   3) ارسال متن → حباب کاربر + پاسخ خدمه (fetch شبیه‌سازی‌شده)
//   4) P4 واقعی: پاسخ با ui_action=commitment-open → رویداد → باز شدن پنل تعهد روزانه
//   5) کارت تأیید pending → دکمه تأیید → POST /confirm
//   6) بستن با Escape + اندازه‌های WCAG (دکمه ≥44px، فونت ≥12px)
// اجرا: node scripts/test_arman_ui.mjs
// نیاز: یک صفحهٔ Django با static (index.html) + assets/js/arman.js در ریشه.

import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';

let puppeteer;
try { puppeteer = (await import('puppeteer')).default; }
catch {
  try { puppeteer = createRequire('/tmp/package.json')('puppeteer'); }
  catch { console.log('SKIP arman UI: puppeteer unavailable'); process.exit(0); }
}

const ROOT = resolve('.');
let BASE = process.env.BASE || 'http://127.0.0.1:8000/';
/* اگر Django محلی بالا نیست (مثلاً CI) → سرور استاتیک همین ریپو را بالا می‌آوریم.
   بررسی endpoint واقعی فقط در حالت Django انجام می‌شود (پوشش آن در تست‌های Django). */
let backendMode = false;
try {
  const probe = await fetch(BASE, { method: 'GET', signal: AbortSignal.timeout(3000) });
  backendMode = probe.status > 0;
} catch { backendMode = false; }
let staticServer = null;
if (!backendMode) {
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  staticServer = createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://x');
      let path = resolve(ROOT, '.' + decodeURIComponent(u.pathname));
      if (u.pathname === '/' || !extname(path)) path = resolve(ROOT, 'index.html');
      if (!path.startsWith(ROOT + sep)) { res.writeHead(403).end(); return; }
      const body = await readFile(path);
      res.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((r) => staticServer.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${staticServer.address().port}/`;
  console.log('note: Django در دسترس نیست — سرور استاتیک محلی (' + BASE + ')');
}
const LAUNCH = { headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] };
if (process.env.CHROME_PATH) LAUNCH.executablePath = process.env.CHROME_PATH;

let pass = 0, fail = 0;
const ok = (cond, name) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ FAIL: ' + name); }
};

const browser = await puppeteer.launch(LAUNCH);
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'skip-entry', { waitUntil: 'networkidle2', timeout: 60000 });
  /* سیاست «ورود فقط با حساب»: در حالت بک‌اند، کارت ورود روی پوسته می‌افتد.
     این تست دربارهٔ آرمان است، نه دربارهٔ همان کارت (که E2E جداگانه دارد)؛ پس
     یا حساب آزمایشی می‌سازیم یا (حالت استاتیک) کارت را جابه‌جا می‌کنیم. */
  await page.evaluate(async () => {
    try {
      if (!window.AOPApi || !window.AOPApi.loginByPhone) return;
      const h = await window.AOPApi.health(4000);
      if (!h || h.status !== 'ok') return;
      if (h.registration !== false) {
        await window.AOPApi.loginByPhone({ display_name: 'آزمون آرمان', phone_number: '09120000123', password: 'Arman-test-password-987!' }).catch(() => {});
      }
      const g = document.querySelector('.aop-auth-gate');
      if (g) g.remove();
      const main = document.getElementById('aop-main');
      if (main) { main.inert = false; main.removeAttribute('aria-hidden'); }
    } catch (e) { /* استاتیک/آفلاین: کارتی در کار نیست */ }
  });
  await page.waitForFunction(() => !!(window.AOPArman && window.AOPCommitment), { timeout: 15000 });
  /* پردهٔ بوت (z-[95]) تا ~۱.۵ ثانیه روی همه‌چیز است و کلیک‌ها را می‌بلعد؛
     منتظر می‌مانیم خودش کنار برود تا تست به تایم‌بندی ماشین وابسته نباشد. */
  await page.waitForFunction(
    () => !document.querySelector('div.fixed.inset-0.z-\\[95\\]'),
    { timeout: 15000 }
  ).catch(() => {});

  // ── 1) بدون کاشی جداگانه (دستور کاربر): ورود از Chat/صدا/کد ──
  await page.evaluate(() => window.AOPQuickAccess.open());
  await page.waitForSelector('.aop-qa:not([hidden])', { timeout: 5000 });
  const tileState = await page.evaluate(() => {
    const t = document.querySelector('.aop-qa [data-go="arman"]');
    const aiIcon = document.querySelector('.aop-qa [data-go="ai"] .aop-qa-glyph svg');
    window.AOPQuickAccess.close();
    return { hasTile: !!t, hasAiIcon: !!aiIcon };
  });
  ok(!tileState.hasTile, 'کاشی جداگانهٔ آرمان در دسترسی سریع وجود ندارد (دستور کاربر)');
  /* درخواست مالک ۲۰۲۶-۱۲: هستهٔ AI در فهرست ≡ آیکون دارد؛ قبلاً عمداً بی‌آیکون بود. */
  ok(tileState.hasAiIcon, 'آیکون هستهٔ AI در منوی ≡ نمایش داده می‌شود');
  // ── شبیه‌سازی fetch برای مسیرهای ARMAN ──
  await page.evaluate(() => {
    window.__armanCalls = [];
    const realFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('/api/v1/auth/csrf/')) {
        return Promise.resolve(new Response(JSON.stringify({ csrf: 'test-csrf-token' }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        }));
      }
      if (url.includes('/api/v1/arman/')) {
        const method = (init && init.method) || 'GET';
        const requestHeaders = new Headers((init && init.headers) || {});
        window.__armanCalls.push({
          url, method, body: init && init.body ? String(init.body) : '',
          csrf: requestHeaders.get('X-CSRFToken') || '',
        });
        if (url.includes('/status')) {
          return Promise.resolve(new Response(JSON.stringify({
            available: true,
            brain: { available: true, engine: 'openai-compatible' },
            speech: { available: true, engine: 'espeak-ng' },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        if (url.includes('/history')) {
          return Promise.resolve(new Response(JSON.stringify({ session_id: '', messages: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        if (url.includes('/message') && method === 'POST') {
          const body = JSON.parse(init.body);
          // سناریوی P4 برای متن «موز قرمز را بردم»:
          if (body.text && body.text.includes('موز قرمز')) {
            return Promise.resolve(new Response(JSON.stringify({
              reply: 'ثبت شد: موز قرمز را بردید.',
              session_id: 's-p4',
              message_id: 'm-p4',
              ui_action: 'commitment-open',
              action: { name: 'commitment_register', status: 'done' },
              pending: null,
            }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
          }
          // سناریوی pending:
          if (body.text && body.text.includes('بده')) {
            return Promise.resolve(new Response(JSON.stringify({
              reply: 'برای ثبت هزینه تأیید لازم است.',
              session_id: 's-1',
              message_id: 'm-1',
              ui_action: null,
              action: { name: 'expense_add', status: 'pending' },
              pending: { token: 'tk-12345678', summary: 'ثبت هزینه: نان ۵۰۰۰ تومان', expires_at: '2030-01-01T00:00:00Z' },
            }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
          }
          return Promise.resolve(new Response(JSON.stringify({
            reply: 'دریافت شد.',
            session_id: 's-1',
            message_id: 'm-2',
            ui_action: null,
            action: null,
            pending: null,
          }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        if (url.includes('/confirm') && method === 'POST') {
          return Promise.resolve(new Response(JSON.stringify({ done: true, result: { done: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return realFetch(input, init);
    };
  });

  /* کوکی csrftoken ممکن است از محیط اجرا (پورت دیگر همان میزبان) باقی مانده
     باشد؛ با پاک کردنش مسیر «گرفتن توکن از /auth/csrf/» قابل‌آزمون می‌شود. */
  await page.deleteCookie({ name: 'csrftoken', domain: '127.0.0.1', path: '/' }).catch(() => {});
  await page.evaluate(() => { try { document.cookie = 'csrftoken=; Max-Age=0; path=/'; } catch (e) {} });
  await page.evaluate(() => window.AOPArman.open());
  await page.waitForSelector('#aop-arman-root:not([hidden])', { timeout: 5000 });
  ok(true, 'پنل آرمان باز شد (از طریق API — ورودی‌های Chat/صدا)');

  // ── 2) ساختار پنل ──
  const struct = await page.evaluate(() => {
    const root = document.getElementById('aop-arman-root');
    return {
      role: root.getAttribute('role'),
      modal: root.getAttribute('aria-modal'),
      label: root.getAttribute('aria-label'),
      input: !!document.getElementById('aop-arman-input'),
      mic: !!document.getElementById('aop-arman-mic'),
      send: !!document.getElementById('aop-arman-send'),
      state: !!document.getElementById('aop-arman-state'),
      chip: !!document.getElementById('aop-arman-chip'),
      list: !!document.getElementById('aop-arman-list'),
      tools: document.querySelectorAll('.arman-tool').length,
      dir: getComputedStyle(root).direction,
    };
  });
  ok(struct.role === 'dialog' && struct.modal === 'true', 'پنل dialog+modal است');
  ok(struct.label && struct.label.includes('آرمان'), 'aria-label پنل فارسی است');
  ok(struct.input && struct.mic && struct.send, 'ورودی + میکروفون + ارسال موجودند');
  ok(struct.state && struct.chip && struct.list, 'خط وضعیت + چип + لیست پیام موجودند');
  ok(struct.tools >= 3, 'ابزارها (توقف/تازه/پاک) هستند');
  ok(struct.dir === 'rtl', 'پنل RTL است');
  /* وضعیت «آماده» فقط بعد از پاسخ /status روشن می‌شود؛ صبر می‌کنیم تا تست به
     سرعت ماشین CI وابسته نباشد (قبلاً همین‌جا روی رانر کند fail می‌شد). */
  await page.waitForFunction(() => {
    const s = document.getElementById('aop-arman-state');
    return s && s.textContent && !/وصل نیست|در حال/.test(s.textContent);
  }, { timeout: 15000 }).catch(() => {});

  // ── 3) ارسال متن ساده ──
  await page.evaluate((t) => { const i = document.getElementById('aop-arman-input'); i.value = t; }, 'سلام آرمان');
  await page.$eval('#aop-arman-send', (b) => b.click());
  await page.waitForFunction(() => {
    const b = [...document.querySelectorAll('.arman-bubble')].map((x) => x.textContent);
    return b.includes('سلام آرمان') && b.includes('دریافت شد.');
  }, { timeout: 5000 });
  ok(true, 'ارسال متن → حباب کاربر + پاسخ خدمه');
  const firstMessage = await page.evaluate(() =>
    window.__armanCalls.find((c) => c.url.includes('/message') && c.method === 'POST'));
  ok(firstMessage && firstMessage.csrf === 'test-csrf-token', 'توکن CSRF پیش از درخواست آرمان گرفته و ارسال شد');

  // ── 4) P4 واقعی: متن → ui_action → باز شدن تعهد روزانه ──
  await page.evaluate((t) => { const i = document.getElementById('aop-arman-input'); i.value = t; }, 'موز قرمز را بردم');
  await page.$eval('#aop-arman-send', (b) => b.click());
  await page.waitForFunction(() => !!document.querySelector('.aop-commit-panel'), { timeout: 15000 });
  ok(true, 'P4: «موز قرمز را بردم» → ui_action=commitment-open → پنل تعهد روزانه باز شد');
  const p4Reply = await page.evaluate(() =>
    [...document.querySelectorAll('.arman-bubble')].some((x) => x.textContent.includes('ثبت شد')));
  ok(p4Reply, 'پاسخ فارسی ثبت تعهد نمایش داده شد');

  // ── 5) کارت تأیید ──
  await page.evaluate(() => { try { window.AOPCommitment.close(); } catch (e) {} });
  await page.evaluate((t) => { const i = document.getElementById('aop-arman-input'); i.value = t; }, 'بده ثبت کن');
  await page.$eval('#aop-arman-send', (b) => b.click());
  await page.waitForSelector('.arman-confirm', { timeout: 5000 });
  const card = await page.evaluate(() => {
    const c = document.querySelector('.arman-confirm');
    return {
      sum: c.querySelector('.arman-confirm-sum')?.textContent || '',
      yes: !!c.querySelector('.arman-confirm-yes'),
      no: !!c.querySelector('.arman-confirm-no'),
      token: c.getAttribute('data-token'),
    };
  });
  ok(card.sum.includes('نان'), 'خلاصه عملیات در کارت تأیید هست');
  ok(card.yes && card.no && card.token === 'tk-12345678', 'دکمه‌ها + توکن تأیید وصل است');
  await page.$eval('.arman-confirm-yes', (b) => b.click());
  await page.waitForFunction(() => {
    const c = document.querySelector('.arman-confirm');
    const done = [...document.querySelectorAll('.arman-bubble')].some((x) => x.textContent.includes('انجام شد'));
    return (!c || c.hidden) && done;
  }, { timeout: 5000 });
  const confirmCalls = await page.evaluate(() =>
    window.__armanCalls.filter((c) => c.url.includes('/confirm') && c.method === 'POST').length);
  ok(confirmCalls >= 1, 'تأیید → POST /api/v1/arman/confirm ارسال شد');

  // ── 6) بستن با Escape ──
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('aop-arman-root').hidden === true, { timeout: 3000 });
  ok(true, 'Escape پنل را می‌بندد');

  // ── پل فرمان صوتی → آرمان: عبارت ناشناخته به جای رد شدن، به آرمان می‌رود ──
  await page.evaluate(() => {
    window.__armanVoiceCalls = 0;
    window.__armanVoiceTtsCalls = [];
    window.__armanSavedTts = window.AOP && window.AOP.TTS;
    window.AOP = window.AOP || {};
    window.AOP.TTS = {
      isEnabled: () => false,
      speakVoiceReply: (text, lang) => window.__armanVoiceTtsCalls.push({ text, lang }),
    };
    const readyBridge = window.AOPArman;
    window.AOPArman = null; // شبیه‌سازی اجرای زودتر voice-control نسبت به arman.js
    const realFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('/api/v1/arman/message/')) {
        window.__armanVoiceCalls++;
        return Promise.resolve(new Response(JSON.stringify({
          reply: 'پاسخ آرمان از مسیر صوتی',
          session_id: 's-voice',
          ui_action: null,
          pending: null,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return realFetch(input, init);
    };
    const form = document.querySelector('.vc-manual');
    form.hidden = false;
    document.getElementById('vc-manual-command').value = 'آسمان امروز چه رنگی است';
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    window.setTimeout(() => {
      window.AOPArman = readyBridge;
      window.dispatchEvent(new Event('aop:arman-ready'));
    }, 180);
  });
  await page.waitForFunction(() => {
    const reply = document.querySelector('.vc-toast-text');
    return reply && reply.textContent.includes('پاسخ آرمان از مسیر صوتی');
  }, { timeout: 6000 });
  const voiceCalls = await page.evaluate(() => window.__armanVoiceCalls);
  ok(voiceCalls === 1, 'فرمان صوتی ناشناخته → POST /api/v1/arman/message/ (یک بار)');
  const spokenReply = await page.evaluate(() => window.__armanVoiceTtsCalls[0] || null);
  ok(spokenReply && spokenReply.text === 'پاسخ آرمان از مسیر صوتی' && spokenReply.lang === 'fa',
    'پاسخ آرمان با TTS فارسی پخش می‌شود حتی وقتی autoplay چت خاموش است');
  await page.evaluate(() => { if (window.AOP) window.AOP.TTS = window.__armanSavedTts; });
  ok(true, 'پاسخ آرمان در وضعیت صوتی نمایش داده شد');

  // ── اندازه‌ها (زیر 768px) ──
  await page.evaluate(() => window.AOPArman.open());
  await new Promise((r) => setTimeout(r, 250));
  const sizes = await page.evaluate(() => {
    const out = {};
    const mic = document.getElementById('aop-arman-mic');
    const send = document.getElementById('aop-arman-send');
    const input = document.getElementById('aop-arman-input');
    const b = document.querySelector('.arman-bubble');
    const rect = (x) => x ? { width: x.getBoundingClientRect().width, height: x.getBoundingClientRect().height } : null;
    out.mic = rect(mic);
    out.send = rect(send);
    out.input = rect(input);
    out.bubbleFont = b ? parseFloat(getComputedStyle(b).fontSize) : 0;
    out.stateFont = parseFloat(getComputedStyle(document.getElementById('aop-arman-state')).fontSize);
    return out;
  });
  ok(sizes.mic && sizes.mic.width >= 44 && sizes.mic.height >= 44, `میکروفون ≥44px (${sizes.mic && Math.round(sizes.mic.width)}×${sizes.mic && Math.round(sizes.mic.height)})`);
  ok(sizes.send && sizes.send.height >= 44, `دکمه ارسال ≥44px (${sizes.send && Math.round(sizes.send.height)})`);
  ok(sizes.input && sizes.input.height >= 44, `ورودی ≥44px (${sizes.input && Math.round(sizes.input.height)})`);
  ok(sizes.bubbleFont >= 12 && sizes.stateFont >= 12, `فونت‌ها ≥12px (bubble=${sizes.bubbleFont}, state=${sizes.stateFont})`);

  // ── endpoint واقعی سرور (سیم‌کشی بک‌اند) ──
  if (backendMode) {
    const real = await page.evaluate(async () => {
      try {
        const r = await fetch('/api/v1/arman/status/', { credentials: 'same-origin' });
        return { status: r.status };
      } catch (e) { return { status: -1 }; }
    });
    ok(real.status !== 404 && real.status !== -1, `مسیر /api/v1/arman/status واقعی است (HTTP ${real.status})`);
  } else {
    console.log('  note: حالت سرور استاتیک — بررسی endpoint واقعی اینجا اعمال نمی‌شود (پوشش در Django tests)');
  }

  // ── خطاهای کنسول ──
  const realErrors = errors.filter((e) =>
    !e.includes('Failed to load resource') && !e.includes('net::ERR') &&
    !e.includes('401') && !e.includes('403') && !e.includes('429') &&
    !e.includes('ERR_INTERNET_DISCONNECTED'));
  ok(realErrors.length === 0, 'بدون خطای JS' + (realErrors.length ? ' — ' + realErrors.slice(0, 3).join(' | ') : ''));
} finally {
  await browser.close();
  if (staticServer) staticServer.close();
}

console.log(`\nArman UI: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
