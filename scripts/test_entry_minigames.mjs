/* Browser regression for onboarding mini-games and their skip/advance behavior.
 * Run with: scripts/with-local-chromium.sh node scripts/test_entry_minigames.mjs
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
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
  console.log('entry mini-games: SKIPPED (install Playwright and provide local Chromium)');
  process.exit(REQUIRE_BROWSER ? 1 : 0);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp4': 'video/mp4',
};
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const relative = pathname === '/' ? '/index.html' : pathname;
    const absolute = normalize(join(ROOT, relative));
    if (!absolute.startsWith(`${ROOT}${sep}`) && absolute !== ROOT) { res.writeHead(403).end('forbidden'); return; }
    const body = await readFile(absolute);
    res.writeHead(200, { 'Content-Type': MIME[extname(absolute)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch { res.writeHead(404).end('not found'); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await playwright.chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
} catch (error) {
  await new Promise((resolve) => server.close(resolve));
  console.log(`entry mini-games: SKIPPED (Chromium could not launch: ${String(error).split('\n')[0]})`);
  process.exit(REQUIRE_BROWSER ? 1 : 0);
}
const pageErrors = [];
const shotDir = process.env.ENTRY_MINIGAME_SHOTS ? join(ROOT, '.tmp-shots', 'onboarding-mini-games') : null;
if (shotDir) await mkdir(shotDir, { recursive: true });
async function capture(page, name) {
  if (!shotDir) return;
  await page.waitForTimeout(460); // allow the onboarding step transition to settle
  await page.screenshot({ path: join(shotDir, `${name}.png`), fullPage: true });
}
async function open(screen = 'optional-gate', viewport = { width: 390, height: 844 }) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', bypassCSP: true });
  await context.addInitScript(() => {
    localStorage.removeItem('aop_onboarding_v1');
    sessionStorage.setItem('aop.fullscreen.passed.v1', '1');
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${base}/aop-entry.html#step=${screen}&demo=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector(`.screen.active[data-screen="${screen}"]`, { timeout: 12000 });
  return { context, page };
}

try {
  // Main onboarding answers lead directly to four skippable mini-games.
  {
    const { context, page } = await open('goal');
    try {
      await page.locator('#nextGoal').click();
      await page.waitForSelector('.screen.active[data-screen="game-math"]');
      assert.equal(await page.locator('#btnSkip').isVisible(), true, 'each game can be skipped from its screen');
      await capture(page, 'math');
      await page.locator('.math-answer[data-answer="36"]').click();
      assert.match(await page.locator('#mathStatus').textContent(), /اشتباه بود/);
      await page.waitForFunction(() => document.querySelector('#mathProgressText')?.textContent.trim() === '۲ از ۵');
      const solveGeneratedQuestion = async () => {
        const answer = await page.locator('#mathQuestion').evaluate((node) => {
          const digit = (text) => Number(text.replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
          const a = digit(node.querySelector('#mathLeft').textContent);
          const b = digit(node.querySelector('#mathRight').textContent);
          const op = node.querySelector('#mathOperator').textContent;
          return op === '×' ? a * b : op === '+' ? a + b : a - b;
        });
        await page.locator(`.math-answer[data-answer="${answer}"]`).click();
      };
      for (let prompt = 2; prompt <= 5; prompt++) {
        await page.waitForFunction((expected) => document.querySelector('#mathProgressText')?.textContent.trim() === `${String(expected).replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)])} از ۵`, prompt, { timeout: 3000 });
        await solveGeneratedQuestion();
      }
      await page.waitForFunction(() => !document.querySelector('#nextMath')?.disabled, { timeout: 3000 });
      assert.ok(Number((await page.locator('#mathScore').textContent()).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))) > 0);
      const mathResult = await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || '{}').miniGameResults?.math);
      assert.equal(mathResult?.rounds, 5, 'the arithmetic challenge contains five questions');
      assert.equal(mathResult?.correct, 4, 'the wrong first answer is recorded and later questions are scored');
      assert.equal(mathResult?.mistakes, 1);

      await page.locator('#nextMath').click();
      await page.waitForSelector('.screen.active[data-screen="game-memory"]');
      await capture(page, 'memory');
      await page.evaluate(() => {
        window.__memoryFlashes = [];
        const board = document.querySelector('#memoryBoard');
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            if (record.attributeName !== 'class' || (record.oldValue || '').includes('active')) continue;
            if (record.target.classList.contains('active')) window.__memoryFlashes.push(Number(record.target.dataset.pad));
          }
        });
        observer.observe(board, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
      });
      await page.locator('#memoryStart').click();
      for (let round = 1; round <= 3; round++) {
        await page.waitForFunction((expected) => {
          const pads = [...document.querySelectorAll('#memoryBoard .memory-pad')];
          return pads.length === 4 && pads.every((pad) => !pad.disabled)
            && Number((document.querySelector('#memoryRound')?.textContent || '').split('/')[0].replace(/[^0-9۰-۹]/g, '').replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))) === expected;
        }, round, { timeout: 8000 });
        const sequenceLength = round + 2;
        const sequence = await page.evaluate((length) => window.__memoryFlashes.slice(-length), sequenceLength);
        assert.equal(sequence.length, sequenceLength, `Simon level ${round} should contain ${sequenceLength} colors`);
        if (round === 1) {
          const bluePad = page.locator('#memoryBoard .pad-blue');
          const blueBox = await bluePad.boundingBox();
          await page.mouse.move(blueBox.x + blueBox.width / 2, blueBox.y + blueBox.height / 2);
          const activeBrightness = await bluePad.evaluate((pad) => {
            pad.style.transition = 'none';
            pad.classList.add('active');
            const match = getComputedStyle(pad).filter.match(/brightness\(([\d.]+)\)/);
            pad.classList.remove('active');
            pad.style.removeProperty('transition');
            return match ? Number(match[1]) : 1;
          });
          assert.ok(activeBrightness >= 2.1, `Simon flash brightness should be at least 2.1, got ${activeBrightness}`);

          const flashCount = await page.evaluate(() => window.__memoryFlashes.length);
          await page.locator(`#memoryBoard .memory-pad[data-pad="${(sequence[0] + 1) % 4}"]`).click();
          await page.waitForFunction(() => document.querySelector('#memoryStatus')?.textContent.includes('اشتباه بود'));
          await page.waitForFunction(() => {
            const pads = [...document.querySelectorAll('#memoryBoard .memory-pad')];
            const roundNumber = Number((document.querySelector('#memoryRound')?.textContent || '').split('/')[0].replace(/[^0-9۰-۹]/g, '').replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
            return roundNumber === 2 && pads.every((pad) => !pad.disabled);
          }, null, { timeout: 5000 });
          const nextSequence = await page.evaluate((start) => window.__memoryFlashes.slice(start), flashCount);
          assert.equal(nextSequence.length, 4, 'a wrong tap advances to the next four-color round');
          assert.deepEqual(nextSequence.slice(0, 3), sequence, 'the next round preserves the sequence and adds a color');
          continue;
        }
        for (const color of sequence) await page.locator(`#memoryBoard .memory-pad[data-pad="${color}"]`).click();
      }
      await page.waitForFunction(() => !document.querySelector('#nextMemory').disabled, { timeout: 5000 });
      const memoryResult = await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || '{}').miniGameResults?.memory);
      assert.equal(memoryResult?.rounds, 3);
      assert.equal(memoryResult?.sequenceLength, 5, 'Simon difficulty escalates to a five-color sequence');
      assert.equal(memoryResult?.mistakes, 1, 'the deliberate incorrect tap is recorded while advancing to the next round');
      await page.locator('#nextMemory').click();
      await page.waitForSelector('.screen.active[data-screen="game-reaction"]');
      const fruitRenderer = await page.evaluate(() => ({
        images: document.querySelectorAll('#reactionArena img').length,
        canvas: !!document.querySelector('#bladeCanvas'),
      }));
      assert.equal(fruitRenderer.images, 0, 'the fruit is drawn procedurally, without any watermelon image');
      assert.equal(fruitRenderer.canvas, true, 'fruit, halves, blade trail, and juice are rendered on canvas');
      await page.waitForFunction(() => window.__fruitNinjaMeshLoaded === true, { timeout: 8000 });
      await page.waitForFunction(() => {
        const canvas = document.querySelector('#bladeCanvas');
        if (!canvas) return false;
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        let green = 0;
        for (let i = 0; i < data.length; i += 16) if (data[i + 1] > data[i] * 1.2 && data[i + 3] > 100) green++;
        return green > 20;
      }, null, { timeout: 5000 });
      await capture(page, 'reaction');
      await page.locator('#reactionStart').click();
      await page.waitForFunction(() => document.querySelector('#reactionPrompt')?.textContent.includes('هندوانه از پایین بالا می‌آید'));
      const arena = await page.locator('#reactionArena').boundingBox();
      await page.mouse.click(arena.x + arena.width / 2, arena.y + arena.height / 2);
      await page.waitForFunction(() => document.querySelector('#reactionPrompt')?.textContent.includes('زودتر از موعد'));
      assert.match(await page.locator('#reactionRound').textContent(), /^۰\s*\//, 'false start does not consume one of three attempts');
      await page.waitForFunction(() => document.querySelector('#reactionTarget') && !document.querySelector('#reactionTarget').hidden, null, { timeout: 5000 });
      await page.waitForFunction(() => document.querySelector('#reactionPrompt')?.textContent.includes('هندوانه افتاد'), null, { timeout: 5000 });
      assert.match(await page.locator('#reactionRound').textContent(), /^۱\s*\//, 'an untouched fruit is recorded as a miss and advances the round');
      for (let attempt = 0; attempt < 2; attempt++) {
        await page.waitForFunction(() => {
          const target = document.querySelector('#reactionTarget');
          return target && !target.hidden && !target.disabled;
        }, null, { timeout: 5000 });
        if (attempt === 0) await capture(page, 'reaction-ready');
        let fruit = await page.locator('#reactionTarget').boundingBox();
        assert.ok(fruit && fruit.width > 70, 'a whole watermelon appears inside the play area');
        if (attempt === 0) {
          const motionAtStart = await page.evaluate(() => ({ y: fruitMotion?.y, vy: fruitMotion?.vy, arenaHeight: reactionArena?.clientHeight }));
          assert.ok(motionAtStart.y > motionAtStart.arenaHeight * .65 && motionAtStart.vy < 0, 'the watermelon starts low and rises upward');
          await page.waitForFunction((initialY) => fruitMotion && fruitMotion.y < initialY - 8, motionAtStart.y, { timeout: 1000 });
          const motionWhileRising = await page.evaluate(() => ({ y: fruitMotion?.y, vy: fruitMotion?.vy }));
          assert.ok(motionWhileRising.y < motionAtStart.y && motionWhileRising.vy < 0, 'the watermelon continues rising until sliced');
          const fruitWhileRising = await page.locator('#reactionTarget').boundingBox();
          const meshPixels = await page.locator('#bladeCanvas').evaluate((canvas) => {
            const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
            let visible = 0;
            for (let i = 3; i < data.length; i += 16) if (data[i] > 0) visible++;
            return visible;
          });
          const rindPixels = await page.locator('#bladeCanvas').evaluate((canvas) => {
            const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
            let green = 0;
            for (let i = 0; i < data.length; i += 16) if (data[i + 1] > data[i] * 1.2 && data[i + 3] > 100) green++;
            return green;
          });
          assert.ok(meshPixels > 20 && rindPixels > 20, 'the copied low-poly Blender rind is visibly drawn on Canvas');
          await page.mouse.click(fruitWhileRising.x + fruitWhileRising.width / 2, fruitWhileRising.y + fruitWhileRising.height / 2);
          assert.equal(await page.locator('#reactionTarget').evaluate((node) => node.classList.contains('is-sliced')), false, 'a tap alone does not count as a fruit slice');
          fruit = await page.locator('#reactionTarget').boundingBox();
        }
        const fromY = fruit.y + fruit.height * 0.76;
        const toY = fruit.y + fruit.height * 0.24;
        await page.mouse.move(fruit.x - 32, fromY);
        await page.mouse.down();
        await page.mouse.move(fruit.x + fruit.width + 32, toY, { steps: 3 });
        await page.mouse.up();
        await page.waitForFunction(() => document.querySelector('#reactionTarget')?.classList.contains('is-sliced'), null, { timeout: 2500 });
        if (attempt === 0) {
          await page.waitForTimeout(100);
          const fleshPixels = await page.locator('#bladeCanvas').evaluate((canvas) => {
            const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
            let red = 0;
            for (let i = 0; i < data.length; i += 16) if (data[i] > data[i + 1] * 1.35 && data[i] > data[i + 2] * 1.18 && data[i + 3] > 100) red++;
            return red;
          });
          assert.ok(fleshPixels > 5, 'the sliced Blender mesh exposes its camera-facing red cut surfaces');
          if (shotDir) await page.screenshot({ path: join(shotDir, 'reaction-sliced.png'), fullPage: true });
        }
      }
      await page.waitForFunction(() => !document.querySelector('#nextReaction').disabled, { timeout: 6000 });
      assert.match(await page.locator('#reactionBest').textContent(), /میلی‌ثانیه/);
      const reactionResult = await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || '{}').miniGameResults?.reaction);
      assert.equal(reactionResult?.attempts, 3);
      assert.equal(reactionResult?.hits, 2, 'only a swipe through the whole watermelon, not a tap or missed turn, scores a slice');
      assert.equal(reactionResult?.misses, 1, 'the rising watermelon that is not sliced is recorded as a miss');
      assert.equal(reactionResult?.precisionPct, 67);
      assert.ok(reactionResult?.points > 0, 'successful slices award a recorded performance score');
      await page.locator('#nextReaction').click();
      await page.waitForSelector('.screen.active[data-screen="game-focus"]');
      await capture(page, 'focus');
      await page.locator('.focus-chip[data-focus="mind"]').click();
      await page.locator('.focus-chip[data-focus="wellbeing"]').click();
      assert.equal(await page.locator('.focus-chip.selected').count(), 2);
      assert.equal(await page.locator('.focus-chip[data-focus="mind"]').getAttribute('aria-checked'), 'true');
      assert.equal(await page.locator('.focus-chip[data-focus="health"]').getAttribute('aria-checked'), 'false');
      assert.equal(await page.locator('.focus-chip[data-focus="mind"]').getAttribute('aria-pressed'), null, 'checkbox chip must not carry conflicting aria-pressed');
      await page.locator('.focus-chip[data-focus="wellbeing"]').click();
      assert.equal(await page.locator('.focus-chip.selected').count(), 1, 'deselecting a focus chip updates count');
      const deselectedState = await page.locator('.focus-chip[data-focus="wellbeing"]').evaluate((el) => ({
        selected: el.classList.contains('selected'),
        checked: el.getAttribute('aria-checked'),
        pressed: el.getAttribute('aria-pressed'),
      }));
      assert.equal(deselectedState.selected, false, 'deselected focus chip drops .selected');
      assert.equal(deselectedState.checked ?? deselectedState.pressed, 'false', 'deselected focus chip exposes unchecked/unpressed ARIA state');
      await page.locator('.focus-chip[data-focus="wellbeing"]').click();
      assert.equal(await page.locator('.focus-chip.selected').count(), 2);
      await page.locator('#nextFocus').click();
      await page.waitForSelector('.screen.active[data-screen="optional-gate"]');
      assert.equal(await page.locator('#btnTryMiniGames').count(), 0, 'there is no optional assessment entry point');
      const tested = await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || '{}'));
      assert.deepEqual(tested.focusAreas, ['mind', 'wellbeing']);
      assert.ok(['math', 'memory', 'reaction', 'focus'].every((key) => tested.miniGameResults?.[key]), 'all assessment results are saved');
      await page.locator('#btnContinueOptional').click();
      await page.waitForSelector('.screen.active[data-screen="diet"]');
      await page.locator('#btnSkip').click();
      await page.waitForSelector('.screen.active[data-screen="name"]');
      const doneSkipping = await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || '{}'));
      assert.equal(doneSkipping.gamesStarted, true, 'skipping only the optional personalization does not undo completed onboarding tests');
    } finally { await context.close(); }
  }

  // Previously saved onboarding state from before the assessment rollout is
  // migrated back into the required test sequence rather than bypassing it.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', bypassCSP: true });
    try {
      await context.addInitScript(() => {
        localStorage.setItem('aop_onboarding_v1', JSON.stringify({ gender: 'female', goal: 'lose', age: 27, height: 165, weight: 65, step: 'name', optionalStarted: false, miniGameResults: {} }));
        sessionStorage.setItem('aop.fullscreen.passed.v1', '1');
      });
      const page = await context.newPage();
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(`${base}/aop-entry.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForSelector('.screen.active[data-screen="welcome"]');
      assert.equal(await page.locator('#btnResume').isVisible(), true, 'saved onboarding can resume');
      await page.locator('#btnResume').click();
      await page.waitForSelector('.screen.active[data-screen="game-math"]');
    } finally { await context.close(); }
  }

  // Every game has a direct skip action; removed title-count and audio pills stay absent.
  {
    const nextScreens = {
      'game-math': 'game-memory', 'game-memory': 'game-reaction',
      'game-reaction': 'game-focus', 'game-focus': 'optional-gate',
    };
    for (const screen of Object.keys(nextScreens)) {
      const { context, page } = await open(screen);
      try {
        assert.equal(await page.locator('#btnSkip').isVisible(), true, `${screen} can be skipped`);
        assert.equal(await page.locator('#btnSkip').textContent(), 'عبور از بازی');
        assert.equal(await page.locator('.screen.active .mg-kicker').count(), 0, 'the test-number/title badge is removed');
        assert.equal(await page.locator('.screen.active .mg-audio-toggle').count(), 0, 'the sound toggle is removed');
        assert.equal(await page.locator('.screen.active').getByText('صدا خاموش').count(), 0);
        await page.locator('#btnSkip').click();
        await page.waitForSelector(`.screen.active[data-screen="${nextScreens[screen]}"]`);
        const resultKey = screen.replace('game-', '');
        const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem('aop_onboarding_v1') || '{}').miniGameResults?.[key], resultKey);
        assert.equal(saved?.skipped, true, `${screen} skip is recorded`);
      } finally { await context.close(); }
    }
  }

  // Skipping every game must not produce copy that implies tests were passed or results were collected.
  {
    const { context, page } = await open('game-math');
    try {
      const nextScreens = ['game-memory', 'game-reaction', 'game-focus', 'optional-gate'];
      for (const next of nextScreens) {
        await page.locator('#btnSkip').click();
        await page.waitForSelector(`.screen.active[data-screen="${next}"]`);
      }
      const copy = await page.locator('.choice-panel').innerText();
      assert.match(copy, /ثبت‌نامت تا اینجا پیش رفته/);
      assert.match(copy, /بازی‌های ردشده نتیجه‌ای ندارند/);
      assert.doesNotMatch(copy, /آزمون‌های انجام‌شده|آزمون‌های آنبوردینگ کامل شد|آفرین، آزمون‌ها رو تموم کردی|آزمون‌ها رو با موفقیت/,
        'the next-step panel must never claim skipped games were completed or passed');
      const results = await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || '{}').miniGameResults);
      assert.ok(['math', 'memory', 'reaction', 'focus'].every((key) => results?.[key]?.skipped === true),
        'the scenario truly skipped all four games');
    } finally { await context.close(); }
  }

  for (const viewport of [
    { width: 320, height: 568 }, { width: 360, height: 640 }, { width: 390, height: 844 },
    { width: 667, height: 375 }, { width: 844, height: 390 }, { width: 1280, height: 800 },
  ]) {
    for (const [screen, selector, expectedCount] of [
      ['game-math', '.math-answer', 4], ['game-memory', '.memory-pad', 4],
      ['game-reaction', '#reactionStart', 1], ['game-focus', '.focus-chip', 6],
    ]) {
      const { context, page } = await open(screen, viewport);
      try {
        await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth
          && document.querySelector('.screen.active')?.scrollWidth <= document.querySelector('.screen.active')?.clientWidth);
        const controls = await page.locator(selector).evaluateAll((items) => items.map((item) => {
          const rect = item.getBoundingClientRect();
          return { width: rect.width, height: rect.height };
        }));
        assert.equal(controls.length, expectedCount);
        assert.ok(controls.every((control) => control.width > 0 && control.height >= 44), `${screen} controls remain usable at ${viewport.width}×${viewport.height}`);
        const cta = page.locator({ 'game-math': '#nextMath', 'game-memory': '#nextMemory', 'game-reaction': '#nextReaction', 'game-focus': '#nextFocus' }[screen]);
        await cta.scrollIntoViewIfNeeded();
        assert.equal(await cta.isVisible(), true, `${screen} CTA remains reachable at ${viewport.width}×${viewport.height}`);
      } finally { await context.close(); }
    }
  }

  // Lazy mesh loading: web-meshes.json must NOT be fetched before entering game-reaction,
  // and must only be fetched once when entering/re-entering game-reaction.
  {
    const { context, page } = await open('welcome');
    const meshRequests = [];
    page.on('request', (req) => { if (req.url().includes('web-meshes.json')) meshRequests.push(req.url()); });
    try {
      await page.waitForTimeout(350);
      assert.equal(meshRequests.length, 0, 'web-meshes.json must not load on welcome screen');
      await page.evaluate(() => go('game-math'));
      await page.waitForSelector('.screen.active[data-screen="game-math"]');
      await page.waitForTimeout(250);
      assert.equal(meshRequests.length, 0, 'web-meshes.json must not load on earlier mini-games');
      await page.evaluate(() => go('game-reaction'));
      await page.waitForSelector('.screen.active[data-screen="game-reaction"]');
      await page.waitForFunction(() => window.__fruitNinjaMeshLoaded === true, { timeout: 8000 });
      assert.equal(meshRequests.length, 1, 'web-meshes.json is fetched once upon entering game-reaction');
      await page.evaluate(() => go('game-focus'));
      await page.waitForSelector('.screen.active[data-screen="game-focus"]');
      await page.evaluate(() => go('game-reaction'));
      await page.waitForSelector('.screen.active[data-screen="game-reaction"]');
      await page.waitForTimeout(250);
      assert.equal(meshRequests.length, 1, 'cached mesh prevents duplicate network requests');
    } finally { await context.close(); }
  }

  // Offline / failed mesh load: real interactive procedural Canvas fallback + retry recovery.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', bypassCSP: true });
    await context.addInitScript(() => sessionStorage.setItem('aop.fullscreen.passed.v1', '1'));
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(`mesh-fallback: ${error.message}`));
    let blockMesh = true;
    await page.route('**/web-meshes.json*', (route) => (blockMesh ? route.abort('failed') : route.continue()));
    try {
      await page.goto(`${base}/aop-entry.html#step=game-reaction&demo=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForSelector('.screen.active[data-screen="game-reaction"]');
      await page.waitForFunction(() => window.__fruitNinjaMeshState === 'fallback', { timeout: 8000 });
      assert.equal(await page.locator('#reactionRetryMesh').isVisible(), true, 'retry button appears when mesh load fails');
      assert.equal(await page.locator('#reactionArena img').count(), 0, 'fallback never uses a static watermelon <img>');
      await page.waitForFunction(() => {
        const c = document.querySelector('#bladeCanvas');
        if (!c) return false;
        const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
        let green = 0;
        for (let i = 0; i < data.length; i += 16) if (data[i + 1] > data[i] * 1.2 && data[i + 3] > 100) green++;
        return green > 20;
      }, null, { timeout: 5000 });
      // Keyboard-only start & slice works in fallback mode (with reduced motion)
      await page.locator('#reactionStart').focus();
      await page.keyboard.press('Enter');
      for (let i = 0; i < 3; i++) {
        await page.waitForFunction(() => {
          const t = document.querySelector('#reactionTarget');
          return t && !t.hidden && !t.disabled;
        }, null, { timeout: 6000 });
        await page.keyboard.press('Space');
        await page.waitForFunction(() => document.querySelector('#reactionTarget')?.classList.contains('is-sliced'), null, { timeout: 2500 });
      }
      await page.waitForFunction(() => !document.querySelector('#nextReaction').disabled, { timeout: 6000 });
      const res = await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || '{}').miniGameResults?.reaction);
      assert.equal(res?.hits, 3, 'all 3 trials are playable via keyboard in procedural fallback mode');
      // Retry recovers the real Blender mesh once connectivity returns
      blockMesh = false;
      await page.locator('#reactionRetryMesh').click();
      await page.waitForFunction(() => window.__fruitNinjaMeshLoaded === true && window.__fruitNinjaMeshState === 'ready', { timeout: 8000 });
    } finally { await context.close(); }
  }

  // A wrong answer advances once, and its delayed callback cannot leak the old state.
  {
    const { context, page } = await open('game-math');
    try {
      await page.locator('#mathAnswers .math-answer[data-answer="36"]').click();
      await page.waitForFunction(() => document.querySelector('#mathProgressText')?.textContent.trim() === '۲ از ۵');
      await page.waitForTimeout(700);
      const state = await page.evaluate(() => ({
        progress: document.querySelector('#mathProgressText')?.textContent || '',
        status: document.querySelector('#mathStatus')?.textContent || '',
        wrongClass: document.querySelectorAll('#mathAnswers .math-answer.is-wrong').length,
      }));
      assert.match(state.progress, /^۲\s*از\s*۵/, 'the wrong answer advances exactly one question');
      assert.match(state.status, /پرسش بعدی/, 'the next question message remains after the delayed callback');
      assert.equal(state.wrongClass, 0, 'wrong-answer highlight does not leak onto the next question');
    } finally { await context.close(); }
  }

  // Resize during active reaction screen updates canvas dimensions cleanly
  {
    const { context, page } = await open('game-reaction', { width: 390, height: 844 });
    try {
      const beforeW = await page.locator('#bladeCanvas').evaluate((c) => c.width);
      await page.setViewportSize({ width: 667, height: 375 });
      await page.waitForTimeout(250);
      const afterW = await page.locator('#bladeCanvas').evaluate((c) => c.width);
      assert.notEqual(beforeW, afterW, 'bladeCanvas resizes when viewport changes during game-reaction');
    } finally { await context.close(); }
  }

  // Six-Dimensional Interactive Growth Radar (game-focus): direct SVG node/wedge clicks,
  // 1/2/3/6 selection, deselect/reselect, rapid clicks, keyboard/ARIA, cross-highlight,
  // back/forward + reload persistence, reduced-motion snap, responsive zero-overlap,
  // touch interaction, and graceful fallback when growth-radar.js fails to load.
  {
    const { context, page } = await open('game-focus', { width: 390, height: 844 });
    try {
      await page.waitForSelector('#gameFocusRadar.is-mounted svg.growth-radar-svg', { timeout: 6000 });
      assert.equal(await page.locator('#gameFocusRadar').getAttribute('aria-hidden'), 'true', 'radar host stays aria-hidden');
      const initialPts = await page.locator('.gr-polygon').getAttribute('points');
      assert.equal(await page.locator('svg.growth-radar-svg').getAttribute('data-selected-count'), '0');
      assert.equal(await page.locator('svg.growth-radar-svg.is-empty').count(), 1);
      const iconAudit = await page.evaluate(() => [...document.querySelectorAll('.gr-medallion-icon')].map((s) => ({
        shapes: s.querySelectorAll('path,circle,rect,line,polyline,polygon,ellipse').length,
        unsafe: s.querySelectorAll('[id],[onclick],[href],script,foreignObject').length,
      })));
      assert.equal(iconAudit.length, 6, 'all 6 medallion icons render');
      assert.ok(iconAudit.every((a) => a.shapes >= 1 && a.unsafe === 0), 'cloned icons have clean primitives and no unsafe attributes');

      // Select 1 via direct SVG vertex medallion, 2 via hex wedge, 3 via card click
      await page.locator('.gr-medallion[data-gr-node="mind"] .gr-hit').click({ force: true });
      assert.equal(await page.locator('.focus-chip.selected').count(), 1);
      assert.equal(await page.locator('.focus-chip[data-focus="mind"]').getAttribute('aria-checked'), 'true');
      await page.waitForFunction(
        () => getComputedStyle(document.querySelector('.focus-chip[data-focus="mind"] .focus-icon svg')).stroke === 'rgb(18, 15, 10)',
        { timeout: 2000 },
      );
      assert.match(await page.locator('#focusLiveAnnounce').textContent(), /ذهن و یادگیری.*انتخاب شد/);

      await page.locator('.gr-wedge[data-gr-axis="work"]').click({ force: true });
      assert.equal(await page.locator('.focus-chip.selected').count(), 2);
      assert.equal(await page.locator('.focus-chip[data-focus="mind"]').getAttribute('aria-checked'), 'true', 'selecting a second axis keeps the first');

      await page.locator('.focus-chip[data-focus="habits"]').click();
      assert.equal(await page.locator('.focus-chip.selected').count(), 3);
      const triPts = await page.locator('.gr-polygon').getAttribute('points');
      assert.notEqual(triPts, initialPts, 'polygon morphs when axes are selected');
      // Reduced-motion context snaps immediately with no active RAF loop
      const snapped = await page.evaluate(() => document.querySelector('#gameFocusRadar')._growthRadar.getState());
      assert.equal(snapped.animating, false, 'reduced motion snaps immediately without lingering RAF');
      assert.deepEqual(snapped.selected, ['mind', 'work', 'habits']);

      // Select remaining 3 -> all 6 active
      for (const id of ['health', 'relationships', 'wellbeing']) {
        await page.locator(`.gr-medallion[data-gr-node="${id}"] .gr-hit`).click({ force: true });
      }
      assert.equal(await page.locator('.focus-chip.selected').count(), 6);
      assert.equal(await page.locator('svg.growth-radar-svg.is-full').count(), 1);

      // Deselect & reselect
      await page.locator('.gr-medallion[data-gr-node="work"] .gr-hit').click({ force: true });
      assert.equal(await page.locator('.focus-chip.selected').count(), 5);
      assert.match(await page.locator('#focusLiveAnnounce').textContent(), /کار و درآمد.*لغو شد/);
      await page.locator('.focus-chip[data-focus="work"]').click();
      assert.equal(await page.locator('.focus-chip.selected').count(), 6);

      // Rapid clicks on several axes settle cleanly without corrupting state
      await page.evaluate(() => {
        for (const id of ['mind', 'health', 'work', 'relationships', 'habits', 'wellbeing']) {
          document.querySelector(`.focus-chip[data-focus="${id}"]`).click();
        }
        document.querySelector('.focus-chip[data-focus="mind"]').click();
        document.querySelector('.focus-chip[data-focus="mind"]').click();
        document.querySelector('.focus-chip[data-focus="wellbeing"]').click();
      });
      await page.waitForTimeout(80);
      assert.equal(await page.locator('.focus-chip.selected').count(), 1);
      assert.deepEqual(
        await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || '{}').focusAreas),
        ['wellbeing'],
      );

      // Keyboard navigation (focus, ArrowLeft RTL next, Space toggle, cross-highlight)
      await page.locator('.focus-chip[data-focus="mind"]').focus();
      assert.equal(await page.locator('svg.growth-radar-svg').getAttribute('data-hover-axis'), 'mind', 'focusing card highlights matching radar axis');
      await page.keyboard.press('Space');
      assert.equal(await page.locator('.focus-chip.selected').count(), 2);
      await page.keyboard.press('ArrowLeft');
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.focus), 'health', 'ArrowLeft advances to next focus chip in RTL');
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('.focus-chip.selected').count(), 3);

      // Back -> return preserves selected axes & radar state
      await page.locator('#btnBack').click();
      await page.waitForSelector('.screen.active[data-screen="game-reaction"]');
      await page.evaluate(() => go('game-focus'));
      await page.waitForSelector('.screen.active[data-screen="game-focus"]');
      assert.equal(await page.locator('.focus-chip.selected').count(), 3);
      assert.deepEqual(
        await page.evaluate(() => document.querySelector('#gameFocusRadar')._growthRadar.getState().selected),
        ['mind', 'health', 'wellbeing'],
      );

      // Full reload in a fresh page (without open()'s initScript wiping localStorage)
      // restores saved selection into both cards and SVG radar, plus verifies animated RAF settles.
      const savedRaw = await page.evaluate(() => localStorage.getItem('aop_onboarding_v1'));
      {
        const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'no-preference', bypassCSP: true });
        try {
          await ctx2.addInitScript((raw) => {
            if (!sessionStorage.getItem('__seeded_focus')) {
              localStorage.setItem('aop_onboarding_v1', raw);
              sessionStorage.setItem('__seeded_focus', '1');
            }
            sessionStorage.setItem('aop.fullscreen.passed.v1', '1');
          }, savedRaw);
          const p2 = await ctx2.newPage();
          p2.on('pageerror', (error) => pageErrors.push(`radar-reload: ${error.message}`));
          await p2.goto(`${base}/aop-entry.html?r=1#step=game-focus`, { waitUntil: 'domcontentloaded', timeout: 30000 });
          await p2.waitForSelector('#gameFocusRadar.is-mounted svg.growth-radar-svg', { timeout: 6000 });
          assert.equal(await p2.locator('.focus-chip.selected').count(), 3);
          assert.equal(await p2.locator('svg.growth-radar-svg').getAttribute('data-selected'), 'mind,health,wellbeing');
          // Real touch tap on a radar medallion without force, triggering animation and verifying clean settle
          await p2.locator('.gr-medallion[data-gr-node="work"]').tap();
          assert.equal(await p2.locator('.focus-chip.selected').count(), 4);
          const midAnim = await p2.evaluate(() => document.querySelector('#gameFocusRadar')._growthRadar.getState().animating);
          assert.equal(midAnim, true, 'animated motion starts RAF interpolation on toggle');
          await p2.waitForFunction(() => document.querySelector('#gameFocusRadar')._growthRadar.getState().animating === false, { timeout: 2500 });
          // Verify real reload keeps all 4
          await p2.reload({ waitUntil: 'domcontentloaded' });
          await p2.waitForSelector('#gameFocusRadar.is-mounted svg.growth-radar-svg', { timeout: 6000 });
          assert.equal(await p2.locator('.focus-chip.selected').count(), 4);
          assert.equal(await p2.locator('svg.growth-radar-svg').getAttribute('data-selected'), 'mind,health,work,wellbeing');
          // Verify destroy() leaves zero SVG nodes and no active RAF (memory leak guard)
          const afterDestroy = await p2.evaluate(() => {
            const host = document.querySelector('#gameFocusRadar');
            host._growthRadar.destroy();
            return { children: host.children.length, mounted: host.classList.contains('is-mounted') };
          });
          assert.deepEqual(afterDestroy, { children: 0, mounted: false });
        } finally { await ctx2.close(); }
      }

      // Hovering radar axis cross-highlights paired card
      await page.locator('.gr-medallion[data-gr-node="habits"] .gr-hit').hover({ force: true });
      assert.equal(await page.locator('.focus-chip[data-focus="habits"].is-radar-hover').count(), 1);
      await page.locator('#gameFocusTitle').hover();
      assert.equal(await page.locator('.focus-chip.is-radar-hover').count(), 0);

      // Check zero overlap between radar host and all 6 cards across extra viewports + desktop orbital layout
      for (const vp of [
        { width: 320, height: 568 }, { width: 360, height: 640 }, { width: 375, height: 667 },
        { width: 390, height: 844 }, { width: 430, height: 932 }, { width: 667, height: 375 },
        { width: 768, height: 1024 }, { width: 844, height: 390 }, { width: 1280, height: 800 },
      ]) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(180);
        const geo = await page.evaluate(() => {
          const radar = document.querySelector('#gameFocusRadar').getBoundingClientRect();
          const chips = [...document.querySelectorAll('.focus-chip')].map((el) => ({
            id: el.dataset.focus,
            r: el.getBoundingClientRect(),
          }));
          const overlaps = [];
          for (let i = 0; i < chips.length; i++) {
            const a = chips[i].r;
            if (a.left < radar.right - 2 && a.right > radar.left + 2 && a.top < radar.bottom - 2 && a.bottom > radar.top + 2) {
              overlaps.push(`radar:${chips[i].id}`);
            }
            for (let j = i + 1; j < chips.length; j++) {
              const b = chips[j].r;
              if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) {
                overlaps.push(`${chips[i].id}:${chips[j].id}`);
              }
            }
          }
          const ovX = document.documentElement.scrollWidth - innerWidth;
          return { overlaps, ovX, radarW: Math.round(radar.width), minH: Math.min(...chips.map((c) => c.r.height)) };
        });
        assert.deepEqual(geo.overlaps, [], `no radar/card overlaps at ${vp.width}×${vp.height}`);
        assert.ok(geo.ovX <= 0, `no horizontal overflow at ${vp.width}×${vp.height} (got ${geo.ovX})`);
        assert.ok(geo.radarW >= 110, `radar stays legible at ${vp.width}×${vp.height} (got ${geo.radarW}px)`);
        assert.ok(geo.minH >= 44, `focus chips remain >=44px tall at ${vp.width}×${vp.height} (got ${geo.minH})`);
      }

      // Advance via #nextFocus -> saves canonical focusAreas & miniGameResults.focus
      await page.locator('#nextFocus').click();
      await page.waitForSelector('.screen.active[data-screen="optional-gate"]');
      const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || '{}'));
      assert.deepEqual(persisted.focusAreas, ['mind', 'health', 'wellbeing']);
      assert.deepEqual(persisted.miniGameResults?.focus?.areas, ['mind', 'health', 'wellbeing']);
    } finally { await context.close(); }
  }

  // Graceful fallback: if growth-radar.js fails to load, the radar host hides cleanly
  // and all 6 focus cards stay interactive with zero page errors.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'no-preference', bypassCSP: true });
    await context.addInitScript(() => sessionStorage.setItem('aop.fullscreen.passed.v1', '1'));
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(`radar-fallback: ${error.message}`));
    await page.route('**/growth-radar.js*', (route) => route.abort('failed'));
    try {
      await page.goto(`${base}/aop-entry.html?fb=1#step=game-focus&demo=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForSelector('.screen.active[data-screen="game-focus"]');
      await page.waitForFunction(() => document.querySelector('#gameFocusRadar')?.hidden === true, { timeout: 6000 });
      await page.locator('.focus-chip[data-focus="relationships"]').tap();
      assert.equal(await page.locator('.focus-chip.selected').count(), 1);
      assert.deepEqual(
        await page.evaluate(() => JSON.parse(localStorage.getItem('aop_onboarding_v1') || '{}').focusAreas),
        ['relationships'],
      );
    } finally { await context.close(); }
  }

  assert.deepEqual(pageErrors, [], `unexpected onboarding mini-game page errors: ${pageErrors.join(' | ')}`);
  console.log('entry assessments: PASS — per-game skips, wrong-answer advancement, math scoring, escalating Simon rounds, reaction trials, saved results, optional-detail skip, mobile controls, and no page errors');
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
