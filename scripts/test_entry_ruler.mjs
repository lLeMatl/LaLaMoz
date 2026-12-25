/* Browser regressions for the custom height/weight rulers in onboarding.
 * Run with Playwright + a local Chromium, for example:
 *   NODE_PATH=/tmp/lalamoz-test-tools/node_modules \
 *   CHROME_PATH=/tmp/chromium LD_LIBRARY_PATH=/tmp/al2023/lib \
 *   node scripts/test_entry_ruler.mjs
 *
 * Set ENTRY_RULER_SHOTS=before (or after) to save 390x844 and 1280x800
 * visual references under .tmp-shots/entry-ruler/<value>/.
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
  console.log('entry ruler: SKIPPED (install Playwright and provide local Chromium)');
  process.exit(REQUIRE_BROWSER ? 1 : 0);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.mp4': 'video/mp4',
  '.webmanifest': 'application/manifest+json',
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
    res.writeHead(200, {
      'Content-Type': MIME[extname(absolute)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let browser;
try {
  browser = await playwright.chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  });
} catch (error) {
  await new Promise((resolve) => server.close(resolve));
  console.log(`entry ruler: SKIPPED (local Chromium could not launch: ${String(error).split('\n')[0]})`);
  process.exit(REQUIRE_BROWSER ? 1 : 0);
}

const pageErrors = [];
const shotMode = process.env.ENTRY_RULER_SHOTS;
const shotDir = shotMode ? join(ROOT, '.tmp-shots', 'entry-ruler', shotMode) : null;
if (shotDir) await mkdir(shotDir, { recursive: true });

async function openScreen(width, height, screen, {
  mobile = false, reducedMotion = 'reduce', state = null, demo = true,
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion,
    bypassCSP: true,
  });
  await context.addInitScript((seed) => {
    sessionStorage.setItem('aop.fullscreen.passed.v1', '1');
    if (seed) localStorage.setItem('aop_onboarding_v1', JSON.stringify(seed));
  }, state);
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(`${width}x${height} ${screen}: ${error.message}`));
  const demoQuery = demo ? '&demo=1' : '';
  await page.goto(`${base}/aop-entry.html#step=${screen}${demoQuery}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector(`.screen.active[data-screen="${screen}"]`, { timeout: 12000 });
  if (['height', 'weight', 'target'].includes(screen)) {
    await page.waitForFunction(() => {
      const ruler = document.querySelector('.screen.active .ruler');
      const rect = ruler?.getBoundingClientRect();
      return rect && rect.width > 0 && rect.height > 0;
    }, null, { timeout: 10000 });
  }
  await page.evaluate(async () => { if (document.fonts?.ready) await document.fonts.ready; });
  await page.waitForTimeout(180); // let fitScreen and its delayed font re-check settle
  return { context, page };
}

async function metrics(page) {
  return page.evaluate(() => {
    const ruler = document.querySelector('.screen.active .ruler');
    const rect = ruler.getBoundingClientRect();
    return {
      screen: document.querySelector('.screen.active')?.dataset.screen,
      value: Number(ruler.getAttribute('aria-valuenow')),
      touchAction: getComputedStyle(ruler).touchAction,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      fit: document.querySelector('#app')?.dataset.fit,
    };
  });
}

async function watchPointerEvents(page, selector) {
  await page.evaluate((query) => {
    const ruler = document.querySelector(query);
    window.__entryRulerEvents = [];
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
      ruler.addEventListener(type, (event) => window.__entryRulerEvents.push({
        type, pointerType: event.pointerType, value: Number(ruler.getAttribute('aria-valuenow')),
      }));
    }
  }, selector);
}

async function pointerResult(page, selector) {
  return page.evaluate((query) => {
    const ruler = document.querySelector(query);
    const events = window.__entryRulerEvents || [];
    return {
      value: Number(ruler.getAttribute('aria-valuenow')),
      dragging: ruler.classList.contains('dragging'),
      pointerMoves: events.filter((event) => event.type === 'pointermove').length,
      pointerUps: events.filter((event) => event.type === 'pointerup').length,
      pointerCancels: events.filter((event) => event.type === 'pointercancel').length,
    };
  }, selector);
}

async function dragTouch(page, cdp, selector, deltaX, {
  steps = 8, deltaY = 0, pauseMs = 8, finish = 'touchEnd', settleMs = 40,
} = {}) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, `${selector} must be visible`);
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y, radiusX: 4, radiusY: 4, force: 1 }],
  });
  for (let index = 1; index <= steps; index++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{
        x: x + Math.round(deltaX * index / steps),
        y: y + Math.round(deltaY * index / steps),
        radiusX: 4, radiusY: 4, force: 1,
      }],
    });
    await page.waitForTimeout(pauseMs);
  }
  const endEvent = finish === 'touchCancel' ? 'pointercancel' : 'pointerup';
  await cdp.send('Input.dispatchTouchEvent', { type: finish, touchPoints: [] });
  const valueAtRelease = await page.evaluate(({ query, type }) => {
    const events = window.__entryRulerEvents || [];
    const ending = [...events].reverse().find((event) => event.type === type);
    return ending?.value ?? Number(document.querySelector(query).getAttribute('aria-valuenow'));
  }, { query: selector, type: endEvent });
  await page.waitForTimeout(settleMs);
  return { ...await pointerResult(page, selector), valueAtRelease };
}

async function dragMouse(page, selector, deltaX) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, `${selector} must be visible`);
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + deltaX, y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(30);
  return pointerResult(page, selector);
}

try {
  const rendered = [];
  for (const [width, height] of [[390, 844], [1280, 800]]) {
    for (const screen of ['height', 'weight']) {
      const mobile = width < 768;
      const { context, page } = await openScreen(width, height, screen, { mobile });
      try {
        const selector = `#ruler${screen === 'height' ? 'H' : 'W'}`;
        const before = await metrics(page);
        rendered.push({ viewport: `${width}x${height}`, ...before });
        if (shotDir) {
          await page.screenshot({ path: join(shotDir, `${width}x${height}-${screen}.webp`) });
        }
        assert.equal(before.touchAction, 'pan-y', `${screen} ruler must retain horizontal pointer drags while leaving vertical page scrolling available`);

        await watchPointerEvents(page, selector);
        if (mobile) {
          const cdp = await context.newCDPSession(page);
          await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
          if (screen === 'height') {
            assert.equal(before.value, 165);
            let after = await dragTouch(page, cdp, selector, -70);
            assert.equal(after.value, 170, '70px left-drag maps to five centimeters at 14px/cm');
            assert.ok(after.pointerMoves >= 6, 'the whole touch gesture should reach the ruler');
            assert.equal(after.pointerCancels, 0, 'a horizontal touch drag must not be cancelled by browser panning');
            assert.equal(after.pointerUps, 1);
            assert.equal(after.dragging, false, 'the ruler releases its drag state');

            after = await dragTouch(page, cdp, selector, 14, { steps: 4 });
            assert.equal(after.value, 169, 'the ruler accepts a second drag immediately');
            assert.equal(after.pointerCancels, 0);

            await page.locator(selector).focus();
            await page.keyboard.press('End');
            assert.equal(Number(await page.locator(selector).getAttribute('aria-valuenow')), 250);
            after = await dragTouch(page, cdp, selector, -14, { steps: 4 });
            assert.equal(after.value, 250, 'dragging beyond the upper limit remains clamped');
            after = await dragTouch(page, cdp, selector, 14, { steps: 4 });
            assert.equal(after.value, 249, 'the ruler remains draggable after reaching its upper limit');

            await page.locator(selector).focus();
            await page.keyboard.press('Home');
            assert.equal(Number(await page.locator(selector).getAttribute('aria-valuenow')), 120);
            after = await dragTouch(page, cdp, selector, 14, { steps: 4 });
            assert.equal(after.value, 120, 'dragging beyond the lower limit remains clamped');
            after = await dragTouch(page, cdp, selector, -14, { steps: 4 });
            assert.equal(after.value, 121, 'the ruler remains draggable after reaching its lower limit');
          } else {
            assert.equal(before.value, 65.5);
            let after = await dragTouch(page, cdp, selector, -2, { steps: 2 });
            assert.equal(after.value, 65.6, 'a 2px drag selects one 0.1kg increment');
            assert.equal(after.pointerMoves, 2);
            assert.equal(after.pointerCancels, 0);
            assert.equal(after.pointerUps, 1);
            assert.equal(after.dragging, false);
            after = await dragTouch(page, cdp, selector, -2, { steps: 2 });
            assert.equal(after.value, 65.7, 'small consecutive drags accumulate precisely instead of sticking');

            await page.locator(selector).focus();
            await page.keyboard.press('End');
            after = await dragTouch(page, cdp, selector, -22, { steps: 4 });
            assert.equal(after.value, 250, 'weight remains clamped at its upper limit');
            after = await dragTouch(page, cdp, selector, 22, { steps: 4 });
            assert.equal(after.value, 249, 'weight is still adjustable after reaching the upper limit');

            await page.locator(selector).focus();
            await page.keyboard.press('Home');
            after = await dragTouch(page, cdp, selector, 22, { steps: 4 });
            assert.equal(after.value, 30, 'weight remains clamped at its lower limit');
            after = await dragTouch(page, cdp, selector, -22, { steps: 4 });
            assert.equal(after.value, 31, 'weight is still adjustable after reaching the lower limit');
          }
          await cdp.detach();
        } else {
          const deltaX = screen === 'height' ? -28 : -4;
          const after = await dragMouse(page, selector, deltaX);
          assert.equal(after.value, screen === 'height' ? 167 : 65.7);
          assert.ok(after.pointerMoves >= 6);
          assert.equal(after.pointerCancels, 0);
          assert.equal(after.pointerUps, 1);
          assert.equal(after.dragging, false);
        }
      } finally {
        await context.close();
      }
    }
  }

  // Normal-motion release stays precise: momentum is limited to one display step.
  {
    const { context, page } = await openScreen(390, 844, 'weight', { mobile: true, reducedMotion: 'no-preference' });
    try {
      const selector = '#rulerW';
      await watchPointerEvents(page, selector);
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      const afterFlick = await dragTouch(page, cdp, selector, -70, {
        steps: 8, pauseMs: 40, settleMs: 250,
      });
      assert.equal(afterFlick.pointerCancels, 0);
      assert.equal(afterFlick.pointerUps, 1);
      assert.ok(Math.abs(afterFlick.value - afterFlick.valueAtRelease) <= 0.1 + 1e-9,
        `weight drifted more than one 0.1kg step after release (${afterFlick.valueAtRelease} → ${afterFlick.value})`);
      assert.equal(afterFlick.dragging, false);

      const afterCancel = await dragTouch(page, cdp, selector, -44, {
        steps: 8, pauseMs: 20, finish: 'touchCancel', settleMs: 250,
      });
      assert.equal(afterCancel.pointerCancels, 1, 'a cancelled touch is reported once');
      assert.equal(afterCancel.dragging, false, 'cancellation clears the dragging state');
      assert.equal(afterCancel.value, afterCancel.valueAtRelease, 'cancellation must stop without fling momentum');
      await cdp.detach();
    } finally {
      await context.close();
    }
  }

  // Gender defaults are normal-proportion baselines, and the slider widens/thins from them.
  for (const { gender, expected } of [{ gender: 'male', expected: 70 }, { gender: 'female', expected: 50 }]) {
    const state = { gender, age: 27, height: 170, weight: null, weightEdited: false, step: 'weight' };
    const { context, page } = await openScreen(390, 844, 'weight', {
      mobile: true, state, demo: false,
    });
    try {
      const initial = await page.evaluate(() => ({
        value: Number(document.querySelector('#rulerW').getAttribute('aria-valuenow')),
        width: new DOMMatrix(getComputedStyle(document.querySelector('#weightMascot')).transform).a,
        src: document.querySelector('#weightMascot').getAttribute('src'),
      }));
      assert.equal(initial.value, expected, `${gender} default weight`);
      assert.ok(Math.abs(initial.width - 1) < 0.0001, `${gender} default figure should use normal width`);
      assert.ok(initial.src.endsWith(`onboarding-body-${gender}.webp`), `${gender} uses its matching body art`);

      await page.locator('#rulerW').focus();
      for (let index = 0; index < 10; index++) await page.keyboard.press('PageUp');
      await page.waitForTimeout(280);
      const heavier = await page.evaluate(() => ({
        value: Number(document.querySelector('#rulerW').getAttribute('aria-valuenow')),
        width: new DOMMatrix(getComputedStyle(document.querySelector('#weightMascot')).transform).a,
      }));
      assert.equal(heavier.value, expected + 10);
      assert.ok(heavier.width > initial.width + 0.05, `${gender} figure should visibly widen as weight increases`);

      for (let index = 0; index < 20; index++) await page.keyboard.press('PageDown');
      await page.waitForTimeout(280);
      const thinner = await page.evaluate(() => ({
        value: Number(document.querySelector('#rulerW').getAttribute('aria-valuenow')),
        width: new DOMMatrix(getComputedStyle(document.querySelector('#weightMascot')).transform).a,
      }));
      assert.equal(thinner.value, expected - 10);
      assert.ok(thinner.width < initial.width - 0.05, `${gender} figure should visibly slim as weight decreases`);
    } finally { await context.close(); }
  }

  // A stored male default is not mistaken for a manually edited weight when gender changes.
  {
    const state = { gender: 'male', age: 27, height: 170, weight: 70, weightEdited: false, step: 'gender' };
    const { context, page } = await openScreen(390, 844, 'gender', { mobile: true, state, demo: false });
    try {
      await page.locator('.gender-card[data-gender="female"]').click();
      const switched = await page.evaluate(() => ({
        value: Number(document.querySelector('#rulerW').getAttribute('aria-valuenow')),
        width: new DOMMatrix(getComputedStyle(document.querySelector('#weightMascot')).transform).a,
        src: document.querySelector('#weightMascot').getAttribute('src'),
      }));
      assert.equal(switched.value, 50, 'changing gender without editing weight selects the female default');
      assert.ok(Math.abs(switched.width - 1) < 0.0001, 'new gender default remains normal width');
      assert.ok(switched.src.endsWith('onboarding-body-female.webp'));
    } finally { await context.close(); }
  }

  // The displayed figures are bound to the same values as the accessible rulers.
  {
    const { context, page } = await openScreen(390, 844, 'height', { mobile: true });
    try {
      const figure = page.locator('#heightMascot');
      await figure.evaluate((img) => img.decode());
      await page.waitForTimeout(260);
      const initial = await page.evaluate(() => ({
        value: Number(document.querySelector('#rulerH').getAttribute('aria-valuenow')),
        label: document.querySelector('#hVal .num').textContent,
        height: parseFloat(getComputedStyle(document.querySelector('#heightMascot')).height),
        src: document.querySelector('#heightMascot').getAttribute('src'),
      }));
      assert.match(initial.src, /onboarding-body-(male|female)\.webp$/);
      assert.equal(await figure.evaluate((img) => img.naturalWidth), 1024);
      await page.locator('#rulerH').focus();
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(260);
      const taller = await page.evaluate(() => ({
        value: Number(document.querySelector('#rulerH').getAttribute('aria-valuenow')),
        label: document.querySelector('#hVal .num').textContent,
        height: parseFloat(getComputedStyle(document.querySelector('#heightMascot')).height),
      }));
      assert.equal(taller.value, initial.value + 1);
      assert.notEqual(taller.label, initial.label, 'height value and visible numeral stay synchronized');
      assert.ok(taller.height > initial.height, 'increasing height visibly enlarges the grounded character');
    } finally { await context.close(); }
  }
  {
    const { context, page } = await openScreen(390, 844, 'weight', { mobile: true });
    try {
      const figure = page.locator('#weightMascot');
      await figure.evaluate((img) => img.decode());
      await page.waitForTimeout(260);
      const initial = await page.evaluate(() => ({
        value: Number(document.querySelector('#rulerW').getAttribute('aria-valuenow')),
        label: document.querySelector('#wVal .num').textContent,
        width: new DOMMatrix(getComputedStyle(document.querySelector('#weightMascot')).transform).a,
        units: document.querySelector('.screen.active .unit-lbl').textContent,
        src: document.querySelector('#weightMascot').getAttribute('src'),
      }));
      assert.match(initial.units, /کیلوگرم/);
      assert.match(initial.src, /onboarding-body-(male|female)\.webp$/);
      await page.locator('#rulerW').focus();
      for (let index = 0; index < 20; index++) await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(260);
      const heavier = await page.evaluate(() => ({
        value: Number(document.querySelector('#rulerW').getAttribute('aria-valuenow')),
        label: document.querySelector('#wVal .num').textContent,
        width: new DOMMatrix(getComputedStyle(document.querySelector('#weightMascot')).transform).a,
      }));
      assert.equal(heavier.value, initial.value + 2, 'weight remains adjustable in exact 0.1kg increments');
      assert.notEqual(heavier.label, initial.label, 'weight value and visible numeral stay synchronized');
      assert.ok(heavier.width > initial.width, 'increasing weight visibly widens the character silhouette');
    } finally { await context.close(); }
  }

  {
    const { context, page } = await openScreen(390, 844, 'height', { mobile: true });
    page.on('pageerror', (error) => pageErrors.push(`gender imagery: ${error.message}`));
    try {
      await page.locator('#btnBack').click();
      await page.waitForSelector('.screen.active[data-screen="age"]');
      await page.locator('#btnBack').click();
      await page.waitForSelector('.screen.active[data-screen="gender"]');
      for (const [gender, expected] of [['male', 'male'], ['female', 'female']]) {
        await page.locator(`.gender-card[data-gender="${gender}"]`).click();
        const src = await page.locator('#heightMascot').getAttribute('src');
        assert.ok(src.endsWith(`onboarding-body-${expected}.webp`), `${gender} selection loads the matching generated body illustration`);
      }
    } finally { await context.close(); }
  }

  // Runtime orientation / resize check on weight ruler
  {
    const { context, page } = await openScreen(390, 844, 'weight', { mobile: true });
    page.on('pageerror', (error) => pageErrors.push(`ruler resize: ${error.message}`));
    try {
      const beforeVal = await page.locator('#rulerW').getAttribute('aria-valuenow');
      await page.setViewportSize({ width: 667, height: 375 });
      await page.waitForTimeout(260);
      const afterVal = await page.locator('#rulerW').getAttribute('aria-valuenow');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.equal(afterVal, beforeVal, 'weight ruler preserves selected value across orientation change');
      assert.ok(overflow <= 1, 'weight ruler introduces no horizontal overflow in landscape');
    } finally { await context.close(); }
  }

  assert.deepEqual(pageErrors, [], `unexpected onboarding page errors: ${pageErrors.join(' | ')}`);
  console.log(`entry ruler: PASS — touch/mouse drag, 0.1kg precision, repeated gestures, both range limits, bounded settle, and clean cancellation\n${JSON.stringify(rendered, null, 2)}`);
  if (shotDir) console.log(`visual references: ${shotDir}`);
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
