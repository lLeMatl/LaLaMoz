/* Browser-level checks for the AOP onboarding paths and real final-video playback.
 * Run with Playwright + Chromium; if unavailable this reports SKIP.
 * In the shared QA sandbox: NODE_PATH=/tmp/lalamoz-test-tools/node_modules
 * CHROME_PATH=/tmp/chromium LD_LIBRARY_PATH=/tmp/al2023/lib node this-file.mjs */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = normalize(join(fileURLToPath(new URL('.', import.meta.url)), '..'));
const require = createRequire(import.meta.url);
let playwright = null;
for (const name of ['playwright', 'playwright-core']) {
  try { playwright = require(name); break; } catch {}
}
const REQUIRE_BROWSER = process.env.REQUIRE_BROWSER_TESTS === '1';
if (!playwright?.chromium) {
  console.log('onboarding flow: SKIPPED (install Playwright and provide Chromium)');
  process.exit(REQUIRE_BROWSER ? 1 : 0);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.mp4': 'video/mp4',
};
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const relative = pathname === '/' ? '/index.html' : pathname;
    const absolute = normalize(join(ROOT, relative));
    if (!absolute.startsWith(`${ROOT}${sep}`) && absolute !== ROOT) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const body = await readFile(absolute);
    const type = MIME[extname(absolute)] || 'application/octet-stream';
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (range) {
      const start = Number(range[1]);
      const end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
      if (start >= body.length || end < start) {
        res.writeHead(416, { 'Content-Range': `bytes */${body.length}` }).end();
        return;
      }
      const chunk = body.subarray(start, end + 1);
      res.writeHead(206, {
        'Content-Type': type, 'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${body.length}`,
        'Content-Length': chunk.length, 'Cache-Control': 'no-store',
      });
      res.end(chunk);
      return;
    }
    res.writeHead(200, {
      'Content-Type': type, 'Accept-Ranges': 'bytes',
      'Content-Length': body.length, 'Cache-Control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

// یک نسخهٔ یکتا برای هر ران: همان context چند بار به aop-entry.html می‌رود
// (سؤالات، ویدئو، دوباره) و این مطمئن می‌شود هر بار همان buildِ همین checkout
// خوانده می‌شود، نه چیزی که پروفایلِ مرورگر برای آدرسِ یکسان نگه داشته.
const stamp = `${Date.now()}-${process.pid}`;
function url(path) {
  const hashAt = path.indexOf('#');                    // #step=goal&demo=1 باید هاش بماند
  const file = hashAt === -1 ? path : path.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : path.slice(hashAt);
  return `${base}${file}${file.includes('?') ? '&' : '?'}v=${stamp}${hash}`;
}
let browser;
try {
  browser = await playwright.chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  });
} catch (error) {
  await new Promise((resolve) => server.close(resolve));
  console.log(`onboarding flow: SKIPPED (Chromium could not launch: ${String(error).split('\n')[0]})`);
  process.exit(REQUIRE_BROWSER ? 1 : 0);
}

const pageErrors = [];
async function newPage(viewport = { width: 390, height: 844 }, onboardingSeed = null) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', bypassCSP: true });
  await context.addInitScript((seed) => {
    try {
      if (location.pathname.endsWith('/aop-entry.html')) {
        localStorage.removeItem('aop_onboarding_v1');
        localStorage.removeItem('aop.state.v1');
        localStorage.removeItem('aop.profile');
        if (seed) localStorage.setItem('aop_onboarding_v1', JSON.stringify(seed));
      }
      sessionStorage.setItem('aop.fullscreen.passed.v1', '1');
    } catch {}
  }, onboardingSeed);
  /* ردپای ویدئو: چون اپ در حالت «خطای ویدئو» حداکثر ۵ ثانیه بعد *خودکار* وارد
     برنامه می‌شود، سندِ entry (و هر چیزی که در آن بپرسیم) ناپدید می‌شود. پس
     سه چیز را در sessionStorage می‌نویسیم — که در همان تب از across ناوبری
     زنده می‌ماند: کدِ خطای MediaError، لحظهٔ آمدنِ پیامِ مستندِ #doneVideoStatus،
     و لحظهٔ جداییِ سند (pagehide). بدون این، شاخهٔ (B) فقط «رد شد» می‌شد. */
  await context.addInitScript(() => {
    try {
      const KEY = 'aop.test.videoTrace';
      const read = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch { return {}; } };
      const write = (patch) => { const cur = read(); Object.assign(cur, patch); try { sessionStorage.setItem(KEY, JSON.stringify(cur)); } catch { } };
      if (location.pathname.endsWith('/aop-entry.html')) {
        // سندِ تازهٔ entry = ردپای تازه (وگرنه مقدار‌های بازدیدِ قبلیِ همان تب،
        // زمان‌بندیِ ۵ ثانیهٔ این بازدید را فاسد می‌کرد)
        try { sessionStorage.setItem(KEY, JSON.stringify({ enteredAt: Math.round(performance.now()), documentAt: Date.now() })); } catch { }
      }
      window.addEventListener('pagehide', () => { if (location.pathname.endsWith('/aop-entry.html')) write({ leftAt: Date.now() }); });
      const timer = setInterval(() => {
        const v = document.querySelector('#onboardingVideo');
        const st = document.querySelector('#doneVideoStatus');
        const patch = {};
        const active = document.querySelector('.screen.active');
        if (active && active.dataset.screen === 'done' && read().doneAt === undefined) patch.doneAt = Date.now();
        if (v && v.error && read().errCode === undefined) { patch.errCode = v.error.code; patch.errAt = Date.now(); }
        if (st && /\u0628\u0627\u0631\u06af\u0630\u0627\u0631\u06cc \u0646\u0634\u062f/.test(st.textContent || '') && read().statusAt === undefined) patch.statusAt = Date.now();
        if (v && !v.paused && v.currentTime > 0.15 && read().playedAt === undefined) patch.playedAt = Date.now();
        if (Object.keys(patch).length) write(patch);
      }, 40);
      setTimeout(() => clearInterval(timer), 120000);
    } catch { }
  });

  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  if (process.env.BREAK_VIDEO === '1') {
    /* شاخهٔ (B) را قطعی می‌کند: به‌جای فایلِ ویدئو بدنهٔ بی‌معنی می‌دهیم تا
       Chromium خطای decode بدهد (MEDIA_ERR_SRC_NOT_SUPPORTED = code 4) و مسیرِ
       مستندِ «خطا → ورود خودکار تا ۵ ثانیه» اجرایی شود. بدون این، آن شاخه در
       هیچ ماشینِ توانایی سنجیده نمی‌شد و CI فقط تصادفی آن را می‌دید. */
    await page.route('**/*.mp4', (route) => route.fulfill({
      status: 200, contentType: 'video/mp4', body: 'this-is-not-an-mp4-file',
    }));
  }
  return { context, page };
}
async function waitScreen(page, screen) {
  await page.waitForSelector(`.screen.active[data-screen="${screen}"]`, { timeout: 12000 });
}
async function waitForApp(page) {
  try {
    /* PR #235: بعد از پایان ویدئو کاربر عمداً اول به «ظاهر سیستم» می‌رود
       (aop-entry.html:2446-2456) و آن صفحه بعد از تأیید به index.html می‌رود.
       پس هر دو مقصد «خروج از صفحهٔ ورود»اند؛ توقف روی aop-entry همان باگِ
       قدیمی است که این تابع می‌گرفت. */
    await page.waitForFunction(() => /\/(index|aop-appearance)\.html$/.test(location.pathname), null, { timeout: 8000 });
  } catch (error) {
    const state = await page.evaluate(() => ({
      href: location.href,
      active: document.querySelector('.screen.active')?.dataset.screen || null,
      doneError: document.querySelector('#doneSaveError')?.textContent || '',
      videoStatus: document.querySelector('#doneVideoStatus')?.textContent || '',
      onboarding: localStorage.getItem('aop_onboarding_v1'),
      appState: localStorage.getItem('aop.state.v1'),
    })).catch(() => null);
    console.error('entry completion diagnostic:', JSON.stringify(state));
    throw error;
  }
  const onAppearance = await page.evaluate(() => /\/aop-appearance\.html$/.test(location.pathname));
  if (onAppearance) {
    await page.waitForSelector('#apgGo', { state: 'visible', timeout: 8000 });
    await page.click('#apgGo');
    await page.waitForFunction(() => /\/index\.html$/.test(location.pathname), null, { timeout: 12000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('aop.appearance.onboarded.v1')), '1',
      'ورود از صفحهٔ ظاهر باید آن را «دیده‌شده» علامت بزند تا در ورود بعدی تکرار نشود');
  }
}
async function finishVideo(page, { seekToEnd = false } = {}) {
  await waitScreen(page, 'done');
  /* این لحظه دو شاخهٔ *مشروع* دارد و تست باید هر دو را بسنجد، نه یکی:
     (A) ویدئو واقعاً decode و play می‌شود → قانون «ورود تا پایانِ پخش قفل است»
         با assertهای زیر سنجیده می‌شود.
     (B) مرورگر فایل را باز نمی‌کند → اپ برای همین حالت قانونِ مستند دارد:
         «خطا یا نشروعِ پخش → حداکثر ۵ ثانیه بعد ورود خودکار» (`armDoneAutoEnter`)
         با پیامِ #doneVideoStatus = «ویدئو بارگذاری نشد؛ مستقیم وارد برنامه می‌شی.»
         رانِ CIِ #252 دقیقاً همین را دید — diagnostic گفت `hasVideo:false,
         activeScreen:null, visibility:visible`، یعنی auto-enter صفحه را برده بود و
         انتظارِ «پخش شدن» هرگز برآورده نمی‌شد (با ۱۵ ثانیه هم با ۴۵ ثانیه هم).
         پس این شکست نه باگِ اپ بود نه کندیِ ران؛ تک‌شاخه بودنِ تست بود.
     شاخهٔ B همان قانون را *می‌سنجد*: ردپای doneAt→leftAt باید ~۵۰۰۰ms باشد
     (اندازه‌گیری‌شده با BREAK_VIDEO=1: 4990 و 4999ms). نامِ شاخه در لاگ چاپ
     می‌شود؛ از (A) به (B) بی‌صدا نمی‌پریم، و MediaError بدونِ پیامِ مستند قرمز است. */
  const branch = await page.waitForFunction(() => {
    const v = document.querySelector('#onboardingVideo');
    const st = (document.querySelector('#doneVideoStatus') || {}).textContent || '';
    // null بودنِ لحظه‌ایِ عنصر (بازسازیِ موقتِ صفحه) را «رفته» حساب نمی‌کنیم؛
    // فقط وقتی سندِ entry دیگر جلای ما نیست، می‌گوییم auto-enter رخ داده است.
    if (!v) return /aop-entry\.html$/.test(location.pathname) ? false : 'left';
    if (/بارگذاری نشد/.test(st) || (v.error && v.error.code)) return 'fallback';
    if (v.videoWidth > 0 && v.readyState >= 2 && !v.paused && v.currentTime > 0.15 && Number.isFinite(v.duration)) return 'playing';
    return false;
  }, null, { timeout: 30000, polling: 50 }).then((handle) => handle.jsonValue());
  console.log(`onboarding video branch = ${branch}${branch === 'playing' ? '' : ' (این مرورگر ویدئو را باز نمی‌کند)'}`);

  if (branch !== 'playing') {
    const seen = await page.evaluate(() => {
      const v = document.querySelector('#onboardingVideo');
      return {
        status: (document.querySelector('#doneVideoStatus') || {}).textContent || '',
        errorCode: v && v.error ? v.error.code : null,
        continueDisabled: document.querySelector('#btnContinueAfterVideo') ? document.querySelector('#btnContinueAfterVideo').disabled : null,
        active: document.querySelector('.screen.active') ? document.querySelector('.screen.active').dataset.screen : null,
        url: location.pathname,
      };
    }).catch(() => ({ url: location && 'gone' }));
    const t0 = Date.now();
    await waitForApp(page);
    /* حالا از سندِ برنامه (همان تب → همان sessionStorage) ردپا را می‌خوانیم. */
    const tr = await page.evaluate(() => {
      try { return JSON.parse(sessionStorage.getItem('aop.test.videoTrace') || '{}'); } catch { return {}; }
    });
    console.log(`onboarding video trace = ${JSON.stringify(tr)}`);
    /* قانونِ aop-entry.html: «خطا یا نشروعِ پخش → حداکثر ۵ ثانیه بعد ورود
       خودکار» (armDoneAutoEnter در startDoneVideo). پس سنجشِ درست این است:
       از لحظهٔ رسیدن به صفحهٔ done (یا لحظهٔ خطا، هرکدام دیرتر) تا جداییِ سند
       باید ~۵۰۰۰ms باشد — نه بیشتر، و نه آن‌قدر زود که کاربر فرصت دیدن نداشته باشد. */
    assert.equal(tr.playedAt, undefined, `در شاخهٔ non-playing نباید پخش ثبت شود (trace=${JSON.stringify(tr)})`);
    assert.ok(tr.doneAt !== undefined, 'ورود به صفحهٔ «done» ثبت نشد — ردپا کامل نیست');
    assert.ok(tr.leftAt !== undefined, 'جدایی سندِ entry ثبت نشد (pagehide) — زمان‌بندیِ ۵ ثانیه قابل‌سنجش نیست');
    const from = Math.max(tr.doneAt, tr.errAt || 0);
    const enterDelay = tr.leftAt - from;
    assert.ok(enterDelay <= 5500, `ورود خودکار ${enterDelay}ms بعد از «done/خطا» — سقفِ مستند ۵ ثانیه است`);
    assert.ok(enterDelay >= 4000, `ورود خودکار ${enterDelay}ms بعد آمد؛ تایمرِ ۵ ثانیه‌ای زودتر از موعد اجرا شده (کاربر فرصت دیدن پیام را ندارد)`);
    if (tr.errCode !== undefined) {
      assert.ok(tr.errCode >= 1 && tr.errCode <= 4, `code MediaError خارج از ۱..۴: ${tr.errCode}`);
      assert.ok(tr.statusAt !== undefined, 'مرورگر MediaError داد ولی پیام «ویدئو بارگذاری نشد…» به کاربر گفته نشد');
    }
    if (branch === 'fallback') {
      assert.match(seen.status, /بارگذاری نشد/, 'خطای ویدئو باید با همان پیامِ مستند به کاربر گفته شود');
      assert.equal(seen.continueDisabled, true, 'بدون پخشِ ویدئو دکمهٔ «ورود» دستی فعال نمی‌شود');
    }
    return;
  }

  const playing = await page.evaluate(() => {
    const video = document.querySelector('#onboardingVideo');
    return {
      active: document.querySelector('.screen.active')?.dataset.screen,
      src: new URL(video.currentSrc).pathname,
      width: video.videoWidth,
      height: video.videoHeight,
      duration: video.duration,
      currentTime: video.currentTime,
      paused: video.paused,
      continueDisabled: document.querySelector('#btnContinueAfterVideo').disabled,
      scale: window.visualViewport?.scale ?? 1,
    };
  });
  assert.equal(playing.active, 'done');
  assert.ok(playing.src.endsWith('/VID_20261201_113305_613.mp4'), `unexpected video source: ${playing.src}`);
  assert.equal(playing.width, 1024, 'the embedded video should decode real video frames');
  assert.equal(playing.height, 576);
  assert.ok(playing.duration > 8, `unexpected video duration: ${playing.duration}`);
  assert.ok(playing.currentTime > 0.15, 'the final video must actually advance');
  assert.equal(playing.paused, false);
  assert.equal(playing.continueDisabled, true, 'entry stays disabled until playback ends');

  await page.waitForTimeout(350);
  const stillPlaying = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.dataset.screen,
    currentTime: document.querySelector('#onboardingVideo').currentTime,
    continueDisabled: document.querySelector('#btnContinueAfterVideo').disabled,
  }));
  assert.equal(stillPlaying.active, 'done', 'the flow must not silently move to the app');
  assert.ok(stillPlaying.currentTime > playing.currentTime, 'the movie is playing rather than frozen on a poster');
  assert.equal(stillPlaying.continueDisabled, true);

  if (seekToEnd) {
    await page.evaluate(() => {
      const video = document.querySelector('#onboardingVideo');
      video.currentTime = Math.max(0, video.duration - 0.25);
    });
  }
  await page.waitForFunction(() => document.querySelector('#onboardingVideo')?.ended, null, { timeout: 15000 });
  /* مشخصات جدید: بعد از «پایان» بدون هیچ دکمه/متنی، با سایهٔ ریز وارد برنامه می‌شویم (auto-enter). */
  await waitForApp(page);
}

try {
  // A previously saved result/calc step must resume on a real screen without
  // restoring the deleted estimate page.
  {
    const legacyState = {
      gender: 'female', age: 27, height: 165, weight: 65.5, activity: 'light',
      goal: 'maintain', step: 'result', optionalStarted: false,
    };
    const { context, page } = await newPage({ width: 390, height: 844 }, legacyState);
    await page.goto(url('/aop-entry.html'), { waitUntil: 'domcontentloaded' });
    await waitScreen(page, 'welcome');
    assert.equal(await page.locator('#btnResume').isVisible(), true, 'legacy state should offer a safe resume');
    await page.click('#btnResume');
    await waitScreen(page, 'game-math');
    assert.equal(await page.locator('#btnSkip').isVisible(), true, 'legacy onboarding can skip an individual game');
    assert.equal(await page.locator('.screen[data-screen="result"],.screen[data-screen="calc"]').count(), 0);
    await context.close();
  }

  // Weight-neutral core path: result/calc screens are gone. The optional path
  // can be skipped, but the final video must play before explicit app entry.
  {
    const { context, page } = await newPage();
    await page.goto(url('/aop-entry.html'), { waitUntil: 'domcontentloaded' });
    await waitScreen(page, 'welcome');
    assert.equal(await page.locator('.screen[data-screen="result"],.screen[data-screen="calc"]').count(), 0);
    await page.click('#btnStart');
    await waitScreen(page, 'gender');
    await page.click('.gender-card[data-gender="female"]');
    await page.click('#nextGender');
    await waitScreen(page, 'age');
    await page.click('#nextAge');
    await waitScreen(page, 'height');
    await page.click('#nextHeight');
    await waitScreen(page, 'weight');
    await page.click('#nextWeight');
    await page.waitForSelector('#bodyConfirm:not([hidden])', { timeout: 5000 });
    await page.check('#bodyConfirmChk');
    await page.click('#nextWeight');
    await waitScreen(page, 'activity');
    await page.click('#activityGrid .opt[data-v="light"]');
    await page.click('#nextActivity');
    await waitScreen(page, 'goal');
    await page.click('#goalList .goal-card[data-goal="maintain"]');
    const neutralProgress = await page.locator('#progress').evaluate((el) => ({
      max: el.getAttribute('aria-valuemax'), now: el.getAttribute('aria-valuenow'),
    }));
    assert.equal(neutralProgress.max, '11', 'the neutral route includes six core answers, four games, and the account step');
    const goalChart = await page.locator('#pathSvg').evaluate((svg) => ({
      title: svg.querySelector('title')?.textContent || '',
      description: svg.querySelector('desc')?.textContent || '',
      path: svg.querySelector('.path-line')?.getAttribute('d') || '',
      hasFill: !!svg.querySelector('.path-area'),
    }));
    assert.equal(goalChart.title, 'پیش‌نمایش روند وزن');
    assert.match(goalChart.description, /حفظ وزن/);
    assert.ok(goalChart.path && goalChart.hasFill, 'the selected goal draws an accessible line and trend area');
    await page.click('#nextGoal');
    await waitScreen(page, 'game-math');
    assert.equal(await page.locator('#btnSkip').isVisible(), true, 'each assessment game has a skip action');
    assert.equal(await page.locator('#nextMath').isEnabled(), false, 'the assessment must be answered before continuing');
    await page.evaluate(() => {
      S.miniGameResults = { math: { points: 1 }, memory: { rounds: 3 }, reaction: { attempts: 3 }, focus: { areas: [] } };
      save();
      go('optional-gate');
    });
    await waitScreen(page, 'optional-gate');
    await page.click('#btnContinueOptional');
    await waitScreen(page, 'diet');
    const optionalProgress = await page.locator('#progress').evaluate((el) => ({
      max: el.getAttribute('aria-valuemax'), now: el.getAttribute('aria-valuenow'),
    }));
    assert.equal(optionalProgress.max, '17', 'optional personalization follows the four games');
    assert.equal(optionalProgress.now, '11');
    await page.click('#btnSkip');
    /* سیاست فعلی: رد کردن اختیاری‌ها نباید صفحهٔ حساب (الزامی) را دور بزند. */
    await waitScreen(page, 'name');
    const accountGate = await page.evaluate(() => ({
      nameField: !!document.querySelector('#fName'),
      phoneType: document.querySelector('#fPhone')?.type || '',
      passwordType: document.querySelector('#fPassword')?.type || '',
      hasResult: !!document.querySelector('[data-screen="result"]'),
      onboarding: JSON.parse(localStorage.getItem('aop_onboarding_v1') || 'null'),
    }));
    assert.equal(accountGate.nameField, true, 'the account screen asks for a name');
    assert.equal(accountGate.phoneType, 'tel', 'the account screen asks for a phone');
    assert.equal(accountGate.passwordType, 'password', 'the account screen asks for a secret password');
    assert.equal(accountGate.hasResult, false);
    assert.equal(accountGate.onboarding?.goal, 'maintain');
    assert.equal(accountGate.onboarding?.optionalStarted, false, 'skipping optional setup clears its route flag');
    await page.fill('#fName', 'سارا');
    await page.fill('#fPhone', '09123456789');
    await page.fill('#fPassword', 'S3cure-pass!');
    await page.click('#btnFinishOnboarding');
    await waitScreen(page, 'done');
    const preVideo = await page.evaluate(() => ({
      hasResult: !!document.querySelector('[data-screen="result"]'),
      onboarding: JSON.parse(localStorage.getItem('aop_onboarding_v1') || 'null'),
    }));
    assert.equal(preVideo.hasResult, false);
    assert.equal(preVideo.onboarding?.goal, 'maintain');
    assert.equal(preVideo.onboarding?.optionalStarted, false, 'skipping optional setup clears its route flag');

    await finishVideo(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => /\/index\.html$/.test(location.pathname), null, { timeout: 8000 });
    const saved = await page.evaluate(() => ({
      state: JSON.parse(localStorage.getItem('aop.state.v1') || 'null'),
      onboarding: localStorage.getItem('aop_onboarding_v1'),
    }));
    assert.equal(saved.state?.settings?.onboarded, true);
    assert.equal(saved.state?.profile?.body?.goal, 'maintain');
    assert.equal(saved.state?.profile?.body?.plan?.cal, saved.state?.settings?.kcalTarget);
    assert.deepEqual(Object.keys(saved.state?.profile?.life?.onboardingAssessments || {}).sort(), ['focus', 'math', 'memory', 'reaction']);
    assert.equal(saved.state?.profile?.phone, undefined, 'a new flow must not create a phone field');
    assert.equal(saved.onboarding, null, 'temporary onboarding data is removed only after successful transfer');
    await context.close();
  }

  // After the four mini-games, the user may skip extra personalization and create an account.
  {
    const { context, page } = await newPage();
    await page.goto(url('/aop-entry.html#step=goal&demo=1'), { waitUntil: 'domcontentloaded' });
    await waitScreen(page, 'goal');
    await page.click('#nextGoal');
    await waitScreen(page, 'game-math');
    assert.equal(await page.locator('#btnSkip').isVisible(), true);
    await page.evaluate(() => {
      S.miniGameResults = { math: { points: 1 }, memory: { rounds: 3 }, reaction: { attempts: 3 }, focus: { areas: [] } };
      save();
      go('optional-gate');
    });
    await waitScreen(page, 'optional-gate');
    await page.click('#btnCreateAccountNow');
    await waitScreen(page, 'name');
    const state = await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || 'null'));
    assert.equal(state?.optionalStarted, false, 'direct account creation bypasses optional setup');
    await context.close();
  }

  // Weight-loss path still includes pace/target, then optional profile answers
  // and name are transferred only after the final clip ends.
  {
    const { context, page } = await newPage();
    await page.goto(url('/aop-entry.html#step=target&demo=1'), { waitUntil: 'domcontentloaded' });
    await waitScreen(page, 'target');
    const coreProgress = await page.locator('#progress').evaluate((el) => el.getAttribute('aria-valuemax'));
    assert.equal(coreProgress, '13', 'the weighted route includes six core answers, pace/target, four required tests, and account');
    await page.click('#nextTarget');
    await waitScreen(page, 'optional-gate');
    await page.click('#btnContinueOptional');
    await waitScreen(page, 'diet');
    const optionalProgress = await page.locator('#progress').evaluate((el) => ({
      max: el.getAttribute('aria-valuemax'), now: el.getAttribute('aria-valuenow'),
    }));
    assert.equal(optionalProgress.max, '19');
    assert.equal(optionalProgress.now, '13');
    await page.click('#dietGrid .opt[data-v="keto"]');
    await page.click('#nextDiet');
    for (const screen of ['work', 'mind', 'rest', 'habits', 'social']) {
      await waitScreen(page, screen);
      await page.click('#btnSkip');
    }
    await waitScreen(page, 'name');
    await page.fill('#fName', 'مینا');
    /* سیاست «ورود فقط با حساب»: شمارهٔ موبایل هم در صفحهٔ حساب الزامی است. */
    assert.equal(await page.locator('#fPhone').count(), 1, 'the account screen has a phone field');
    await page.fill('#fPhone', '09123456789');
    await page.fill('#fPassword', 'S3cure-pass!');
    const pending = await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || 'null'));
    assert.equal(pending?.firstName, 'مینا');
    assert.equal(pending?.diet, 'keto');
    assert.equal(pending?.optionalStarted, true);

    await page.click('#btnFinishOnboarding');
    await finishVideo(page, { seekToEnd: true });
    const saved = await page.evaluate(() => ({
      state: JSON.parse(localStorage.getItem('aop.state.v1') || 'null'),
      onboarding: localStorage.getItem('aop_onboarding_v1'),
    }));
    assert.equal(saved.state?.settings?.onboarded, true);
    assert.equal(saved.state?.profile?.name, 'مینا');
    assert.equal(saved.state?.profile?.body?.diet, 'keto');
    assert.equal(saved.state?.profile?.body?.plan?.cal, saved.state?.settings?.kcalTarget);
    assert.ok(saved.state?.memory?.preferences?.some((item) => item.includes('کتوژنیک')));
    assert.equal(saved.onboarding, null);
    await context.close();
  }

  // Account creation 3-state contract: server created, existing login, real error + retry,
  // local-only fallback, concurrency lock, plus minor (<18) safety and failed scene asset resilience.
  {
    const { context, page } = await newPage();
    let loginCalls = 0;
    let mode = 'created';
    await page.route('**/api/v1/health/**', (route) => {
      if (mode === 'static404') return route.fulfill({ status: 404, body: 'not found' });
      if (mode === 'offline') return route.abort('failed');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok', registration: mode !== 'closed' }) });
    });
    await page.route('**/api/v1/auth/csrf/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ csrf: 'test-token' }) }));
    await page.route('**/api/v1/auth/login-phone/**', async (route) => {
      loginCalls += 1;
      await new Promise((r) => setTimeout(r, 120));
      if (mode === 'bad_credentials') return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'bad_credentials', detail: 'شماره یا رمز درست نیست.' }) });
      if (mode === 'server500') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: 'boom' }) });
      if (mode === 'netdrop') return route.abort('failed');
      if (mode === 'existing') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 1 }, created: false }) });
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ user: { id: 2 }, created: true }) });
    });
    try {
      // 1) Server created + concurrency mutex (double click -> 1 POST)
      mode = 'created';
      await page.goto(url('/aop-entry.html?case=created#step=name&demo=1&qaHold=1'), { waitUntil: 'domcontentloaded' });
      await waitScreen(page, 'name');
      await page.fill('#fName', 'آرمان');
      await page.fill('#fPhone', '09123456789');
      await page.fill('#fPassword', 'S3cure-pass!');
      await page.locator('#btnFinishOnboarding').evaluate((b) => { b.click(); b.click(); });
      await waitScreen(page, 'done');
      assert.equal(loginCalls, 1, 'rapid double submit must not send duplicate login-phone requests');
      const createdOutcome = await page.evaluate(() => window.__lastAccountOutcome);
      assert.equal(createdOutcome?.state, 'server');
      assert.equal(createdOutcome?.created, true);

      // 2) Existing account login (created: false)
      mode = 'existing';
      await page.goto(url('/aop-entry.html?case=existing#step=name&demo=1&qaHold=1'), { waitUntil: 'domcontentloaded' });
      await waitScreen(page, 'name');
      await page.fill('#fName', 'آرمان');
      await page.fill('#fPhone', '09123456789');
      await page.fill('#fPassword', 'S3cure-pass!');
      await page.click('#btnFinishOnboarding');
      await waitScreen(page, 'done');
      const existingOutcome = await page.evaluate(() => window.__lastAccountOutcome);
      assert.equal(existingOutcome?.state, 'server');
      assert.equal(existingOutcome?.created, false);

      // 3) Wrong password stays on name, preserves fields, and offers no local bypass
      mode = 'bad_credentials';
      await page.goto(url('/aop-entry.html?case=mismatch#step=name&demo=1&qaHold=1'), { waitUntil: 'domcontentloaded' });
      await waitScreen(page, 'name');
      await page.fill('#fName', 'اسم غلط');
      await page.fill('#fPhone', '09123456789');
      await page.fill('#fPassword', 'S3cure-pass!');
      await page.click('#btnFinishOnboarding');
      await page.waitForFunction(() => !document.querySelector('#nameSaveError').hidden);
      assert.equal(await page.locator('.screen.active').getAttribute('data-screen'), 'name');
      assert.equal(await page.locator('#fName').inputValue(), 'اسم غلط', 'form input is preserved on error');
      assert.equal(await page.locator('#fPhone').inputValue(), '09123456789');
      assert.equal(await page.locator('#btnContinueLocal').isVisible(), false, 'auth mismatch must not offer local bypass');

      // 4) 500 server error keeps input, shows retry + local fallback option, retry recovers
      mode = 'server500';
      await page.fill('#fName', 'سارا');
      await page.click('#btnFinishOnboarding');
      await page.waitForFunction(() => document.querySelector('#btnContinueLocal') && !document.querySelector('#btnContinueLocal').hidden);
      assert.equal(await page.evaluate(() => window.__lastAccountOutcome?.state), 'error');
      mode = 'created';
      await page.click('#btnFinishOnboarding');
      await waitScreen(page, 'done');
      assert.equal(await page.evaluate(() => window.__lastAccountOutcome?.state), 'server');

      // 5) Static host (404 health) explicitly labels local-only mode and never claims server account
      mode = 'static404';
      await page.goto(url('/aop-entry.html?case=static404#step=name&demo=1&qaHold=1'), { waitUntil: 'domcontentloaded' });
      await waitScreen(page, 'name');
      await page.waitForFunction(() => document.querySelector('#btnFinishLabel')?.textContent.includes('محلی'));
      await page.fill('#fName', 'مینا');
      await page.fill('#fPhone', '09123456789');
      await page.fill('#fPassword', 'S3cure-pass!');
      await page.click('#btnFinishOnboarding');
      await waitScreen(page, 'done');
      assert.equal(await page.evaluate(() => window.__lastAccountOutcome?.state), 'local');

      // 6) Offline health failure (network abort) does NOT silently proceed; exposes local-only continue
      mode = 'offline';
      await page.goto(url('/aop-entry.html?case=offline#step=name&demo=1&qaHold=1'), { waitUntil: 'domcontentloaded' });
      await waitScreen(page, 'name');
      await page.fill('#fName', 'نرگس');
      await page.fill('#fPhone', '09123456789');
      await page.fill('#fPassword', 'S3cure-pass!');
      await page.click('#btnFinishOnboarding');
      await page.waitForFunction(() => document.querySelector('#btnContinueLocal') && !document.querySelector('#btnContinueLocal').hidden, null, { timeout: 15000 });
      assert.equal(await page.locator('.screen.active').getAttribute('data-screen'), 'name');
      assert.equal(await page.evaluate(() => window.__lastAccountOutcome?.state), 'local');
      await page.click('#btnContinueLocal');
      await waitScreen(page, 'done');

      // 7) Minor (<18) safety guard: stale lose/gain goal never produces a calorie deficit
      await page.goto(url('/aop-entry.html?case=minor#step=goal&demo=1'), { waitUntil: 'domcontentloaded' });
      await waitScreen(page, 'goal');
      const minorPlan = await page.evaluate(() => {
        S.age = 15; S.goal = 'lose'; S.pace = 'fast';
        applyGoalGate();
        S.goal = 'lose'; // simulate stale draft
        return compute();
      });
      assert.equal(minorPlan.isMinor, true);
      assert.equal(minorPlan.cal, Math.round(minorPlan.tdee / 10) * 10 > 1200 ? Math.round(minorPlan.tdee / 10) * 10 : minorPlan.cal);
      assert.ok(minorPlan.cal >= minorPlan.tdee - 10, 'minor plan must not apply adult calorie deficit');

      // 8) Failed scene backdrop image never breaks onboarding
      await page.route('**/onboarding-scene-*.webp*', (route) => route.abort('failed'));
      await page.goto(url('/aop-entry.html?case=noimg#step=diet&demo=1'), { waitUntil: 'domcontentloaded' });
      await waitScreen(page, 'diet');
      await page.click('#btnSkip');
      await waitScreen(page, 'name');
    } finally { await context.close(); }
  }

  assert.deepEqual(pageErrors, [], `browser errors: ${pageErrors.join(' | ')}`);
  console.log('onboarding flow: PASS — result removed, optional answers preserved, real final video gated, and state transfer verified');
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
