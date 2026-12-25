/* Rendered layout and hit-testing checks for the AOP entry flow.
 *
 * Run: node scripts/test_entry_layout.mjs
 * Optional: LAYOUT_VIEWPORTS=320x568,844x390 LAYOUT_SCREENS=diet,goal ...
 * Playwright/Chromium are optional in the repository; set NODE_PATH and
 * CHROME_PATH to use an external local install when needed. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { withDeadline } from './lib/async-deadline.mjs';

const ROOT = normalize(join(fileURLToPath(new URL('.', import.meta.url)), '..'));
const DEFAULT_VIEWPORTS = [[320, 568], [360, 640], [390, 844], [430, 932], [667, 375], [768, 1024], [1280, 800], [844, 390]];
const DEFAULT_SCREENS = ['welcome', 'gender', 'age', 'height', 'weight', 'activity', 'goal', 'pace', 'target', 'diet', 'work', 'mind', 'rest', 'habits', 'social', 'name', 'done'];
const NO_CTA = new Set(["done"]); // صفحهٔ ویدئوی پایانی طبق مشخصات هیچ CTA دیده‌شده‌ای ندارد
const parseViewports = (value) => value
  ? value.split(',').map((item) => {
      const match = item.trim().match(/^(\d+)x(\d+)$/);
      if (!match) throw new Error(`Invalid LAYOUT_VIEWPORTS item: ${item}`);
      return match.slice(1).map(Number);
    })
  : DEFAULT_VIEWPORTS;
const VIEWPORTS = parseViewports(process.env.LAYOUT_VIEWPORTS);
const SCREENS = process.env.LAYOUT_SCREENS
  ? process.env.LAYOUT_SCREENS.split(',').map((item) => item.trim()).filter(Boolean)
  : DEFAULT_SCREENS;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json',
};

const require = createRequire(import.meta.url);
let playwright = null;
for (const name of ['playwright', 'playwright-core']) {
  try { playwright = require(name); break; } catch {}
}
const REQUIRE_BROWSER = process.env.REQUIRE_BROWSER_TESTS === '1';
if (!playwright?.chromium) {
  console.log('entry layout: SKIPPED (install Playwright and provide Chromium to run browser checks)');
  process.exit(REQUIRE_BROWSER ? 1 : 0);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    let relative = decodeURIComponent(url.pathname);
    if (relative.endsWith('/')) relative += 'index.html';
    const absolute = normalize(join(ROOT, relative));
    if (!absolute.startsWith(`${ROOT}${sep}`) && absolute !== ROOT) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const body = await readFile(absolute);
    res.writeHead(200, { 'Content-Type': MIME[extname(absolute)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const launchOptions = {
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
};
let browser;
try {
  browser = await playwright.chromium.launch(launchOptions);
} catch (error) {
  await new Promise((resolve) => server.close(resolve));
  console.log(`entry layout: SKIPPED (Chromium could not launch: ${String(error).split('\n')[0]})`);
  process.exit(REQUIRE_BROWSER ? 1 : 0);
}

const failures = [];
const pageErrors = [];
const ctaOverlaps = [];
const smallTargets = [];
const unhittableControls = [];
const horizontalOverflow = [];
const goalStabilityFailures = [];
const welcomeDialogFailures = [];
const welcomeInstallFailures = [];
const ruleChecks = [];
const cspStrictChecks = [];
const cases = VIEWPORTS.length * SCREENS.length;
const ctaPositions = {};
// FontFaceSet.ready also waits for a document-wide layout opportunity and can
// remain pending in headless Chromium despite the relevant faces having loaded.
// Load the actual self-hosted families/weights used by this page instead. A
// missing or failed face remains a test failure, not a fallback-font pass.
async function waitForFonts(page) {
  try {
    const loaded = await withDeadline(() => page.evaluate(async () => {
      if (!document.fonts) throw new Error('FontFaceSet unavailable');
      const samples = [
        ...[400, 700, 800].map(weight => ({font: `${weight} 16px Vazirmatn`, text: 'فارسی ۱۲۳ ABC'})),
        ...[400, 500, 600, 700].map(weight => ({font: `${weight} 16px "Chakra Petch"`, text: 'ABC 123'})),
      ];
      return Promise.all(samples.map(async ({font, text}) => {
        const faces = await document.fonts.load(font, text);
        return {font, count: faces.length, loaded: faces.every(face => face.status === 'loaded')};
      }));
    }), 10000, 'entry layout: font loading');
    const failed = loaded.filter(item => !item.count || !item.loaded);
    if (failed.length) throw new Error(`font faces missing or not loaded: ${JSON.stringify(failed)}`);
  } catch (error) {
    let detail = 'unavailable';
    try {
      detail = await withDeadline(() => page.evaluate(() => {
        if (!document.fonts) return 'FontFaceSet unavailable';
        return JSON.stringify({status: document.fonts.status, faces: [...document.fonts].filter(f => f.status === 'loading' || f.status === 'error').map(f => ({family: f.family, status: f.status})).slice(0, 12)});
      }), 2000, 'entry layout: font diagnostics');
    } catch { /* preserve the original timeout */ }
    throw new Error(`${error.message}; fonts=${detail}`);
  }
}

const CONTROL_SELECTOR = 'button,a,input:not([type="hidden"]),textarea,select,[role="button"],[role="radio"],[role="checkbox"],[role="slider"],[tabindex]:not([tabindex="-1"])';

try {
  for (const [width, height] of VIEWPORTS) {
    // Reduced motion makes this a deterministic final-layout assertion rather
    // than a measurement of the .screen entrance animation mid-flight.
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', bypassCSP: true });
    await context.addInitScript(() => sessionStorage.setItem('aop.fullscreen.passed.v1', '1'));
    for (const screen of SCREENS) {
      // qaHold=1: روی صفحهٔ done قانونِ «ورودِ خودکار تا ۵ ثانیه» نباید آرم شود،
      // وگرنه وسطِ اندازه‌گیری سند عوض می‌شود (CI با ویدئویِ بازنگ played: این را
      // به شکل «Execution context was destroyed» می‌دید). خودِ قانون در پایانِ
      // همین ران جدا سنجیده می‌شود، پس چیزی از دسترسِ تست بیرون نرفته است.
      const page = await context.newPage();
      const label = `${width}x${height} ${screen}`;
      console.log(`entry layout: checking ${label}`);
      page.on('pageerror', (error) => pageErrors.push(`${label}: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().includes('Failed to load resource')) {
          pageErrors.push(`${label}: ${message.text().slice(0, 220)}`);
        }
      });
      try {
        await page.goto(`${base}/aop-entry.html#step=${screen}&demo=1&qaHold=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForFunction((expected) => document.querySelector('.screen.active')?.dataset.screen === expected, screen, { timeout: 10000 });
        await withDeadline(() => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))), 10000, "entry layout: animation frames");
        await waitForFonts(page);
        // fitScreen retries (80ms debounce + 120ms font re-check) can leave a transient
        // data-fit tier for ~200ms; sample until it is stable so snapshots are deterministic.
        {
          const readFit = () => page.evaluate(() => document.getElementById('app')?.dataset.fit ?? null);
          let prevFit = await readFit();
          for (let i = 0; i < 10; i++) {
            await page.waitForTimeout(200);
            const nextFit = await readFit();
            if (nextFit === prevFit) break;
            prevFit = nextFit;
          }
        }
        // The app re-runs fitScreen after viewport/font events (debounced by 80ms).
        // Do not sample between the initial layout and that final sticky/scroll state.
        try {
          await page.waitForFunction(() => {
            const active = document.querySelector('.screen.active');
            const screens = document.querySelector('#screens');
            if (!active || !screens) return false;
            if (['welcome', 'done'].includes(active.dataset.screen)) return true;
            const readyToScroll = active.classList.contains('is-long')
              && getComputedStyle(screens).overflowY === 'auto';
            const fitsWithoutScroll = !active.classList.contains('is-long')
              && screens.scrollHeight <= screens.clientHeight + 1;
            return readyToScroll || fitsWithoutScroll;
          }, null, { timeout: 5000 });
        } catch (error) {
          const state = await page.evaluate(() => {
            const active = document.querySelector('.screen.active');
            const screens = document.querySelector('#screens');
            return {
              fit: document.querySelector('#app')?.dataset.fit,
              active: active?.dataset.screen,
              long: active?.classList.contains('is-long'),
              overflow: screens ? getComputedStyle(screens).overflowY : null,
              scroll: screens ? [screens.scrollHeight, screens.clientHeight] : null,
              screen: active ? [active.scrollHeight, active.clientHeight] : null,
            };
          });
          throw new Error(`${String(error).split(/\r?\n/)[0]}; layout=${JSON.stringify(state)}`);
        }
        await withDeadline(() => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))), 10000, "entry layout: animation frames");
        const result = await page.evaluate(({ viewportWidth, viewportHeight, noCta, controlSelector }) => {
          const box = (element) => {
            if (!element) return null;
            const rect = element.getBoundingClientRect();
            return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
          };
          const describe = (element) => ({
            tag: element?.tagName || '', id: element?.id || '',
            role: element?.getAttribute?.('role') || '',
            className: String(element?.className || ''),
          });
          const visible = (element) => {
            if (!element || element.closest('[hidden],[aria-hidden="true"]')) return false;
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return style.display !== 'none' && style.visibility !== 'hidden'
              && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
          };
          const hitAt = (element, x, y) => {
            const hit = document.elementFromPoint(x, y);
            return { ...describe(element), x, y, receivesPointer: !!hit && (hit === element || element.contains(hit)), hit: describe(hit) };
          };
          const active = document.querySelector('.screen.active');
          const screens = document.querySelector('#screens');
          const installButton = active?.dataset.screen === 'welcome' ? active.querySelector('.aop-entry-install') : null;
          const installBox = box(installButton);
          const brandBox = installButton ? box(active.querySelector('.welcome-brand-lockup')) : null;
          const titleElement = active?.dataset.screen === 'welcome' ? active.querySelector('.welcome-title') : null;
          const welcomeTitle = titleElement?.innerText.replace(/\s+/g, ' ').trim() || null;
          const titleRange = titleElement ? document.createRange() : null;
          if (titleRange) titleRange.selectNodeContents(titleElement);
          const titleRects = titleRange ? [...titleRange.getClientRects()].filter(r => r.width > 0 && r.height > 0) : [];
          const titleBox = titleElement?.getBoundingClientRect();
          const titleOneLine = titleRects.length > 0 && titleRects.every(r => Math.abs(r.top - titleRects[0].top) < 2 && r.left >= titleBox.left - 1 && r.right <= titleBox.right + 1);

          const welcomeCopyHasRemovedText = active?.dataset.screen === 'welcome'
            ? !!active.querySelector('.welcome-kicker,.welcome-subtitle')
            : false;
          const cta = active?.querySelector('.cta-area') || null;
          const ctaBox = box(cta);
          const ctaCss = cta ? getComputedStyle(cta) : null;
          const controls = [...(active?.querySelectorAll(controlSelector) || [])].filter(visible);
          const size = controls.map((element) => ({ ...describe(element), box: box(element) }))
            .filter((item) => item.box.width < 44 || item.box.height < 44);
          const screenBox = box(screens);
          const centerOf = (rect, clip) => {
            const left = Math.max(rect.left, clip.left);
            const right = Math.min(rect.right, clip.right);
            const top = Math.max(rect.top, clip.top);
            const bottom = Math.min(rect.bottom, clip.bottom);
            return right > left && bottom > top ? { x: (left + right) / 2, y: (top + bottom) / 2 } : null;
          };
          const viewportBox = { left: 0, top: 0, right: viewportWidth, bottom: viewportHeight };
          const activeClip = {
            left: Math.max(viewportBox.left, screenBox?.left ?? 0),
            right: Math.min(viewportBox.right, screenBox?.right ?? 0),
            top: Math.max(viewportBox.top, screenBox?.top ?? 0),
            bottom: Math.min(viewportBox.bottom, screenBox?.bottom ?? 0),
          };
          const unhittable = [];
          for (const element of controls) {
            const rect = box(element);
            const point = centerOf(rect, activeClip);
            if (point) {
              const hit = hitAt(element, point.x, point.y);
              if (!hit.receivesPointer) unhittable.push(hit);
            }
          }
          const overlapTests = [];
          if (ctaBox) {
            for (const element of controls.filter((item) => !cta?.contains(item))) {
              const rect = box(element);
              const intersection = {
                left: Math.max(rect.left, ctaBox.left, activeClip.left),
                right: Math.min(rect.right, ctaBox.right, activeClip.right),
                top: Math.max(rect.top, ctaBox.top, activeClip.top),
                bottom: Math.min(rect.bottom, ctaBox.bottom, activeClip.bottom),
              };
              if (intersection.right - intersection.left <= 1 || intersection.bottom - intersection.top <= 1) continue;
              const insetX = Math.min(2, (intersection.right - intersection.left) / 4);
              const insetY = Math.min(2, (intersection.bottom - intersection.top) / 4);
              const points = [
                [(intersection.left + intersection.right) / 2, (intersection.top + intersection.bottom) / 2],
                [intersection.left + insetX, intersection.top + insetY],
                [intersection.right - insetX, intersection.top + insetY],
                [intersection.left + insetX, intersection.bottom - insetY],
                [intersection.right - insetX, intersection.bottom - insetY],
              ];
              const hits = points.map(([x, y]) => hitAt(element, x, y));
              const blocked = hits.filter((hit) => !hit.receivesPointer);
              if (blocked.length) overlapTests.push({ ...describe(element), intersection, blocked });
            }
          }
          const ctaControls = [...(cta?.querySelectorAll(controlSelector) || [])].filter(visible);
          const ctaHitTests = ctaControls.map((element) => {
            const point = centerOf(box(element), viewportBox);
            return point ? hitAt(element, point.x, point.y) : { ...describe(element), receivesPointer: false, hit: null };
          }).filter((hit) => !hit.receivesPointer);
          const topbarControls = [...document.querySelectorAll('#topbar button,#topbar a,#topbar input,#topbar select')].filter(visible);
          const topbarSmall = topbarControls.map((element) => ({ ...describe(element), box: box(element) }))
            .filter((item) => item.box.width < 44 || item.box.height < 44);
          const topbarUnhittable = topbarControls.flatMap((element) => {
            const point = centerOf(box(element), viewportBox);
            if (!point) return [];
            const hit = hitAt(element, point.x, point.y);
            return hit.receivesPointer ? [] : [hit];
          });
          const documentWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
          const activityGrid = active?.querySelector('#activityGrid') || null;
          const heading = active?.querySelector('.q-head') || null;
          const accountHead = active?.dataset.screen === 'name' ? active.querySelector('.q-head') : null;
          const firstAccountField = active?.dataset.screen === 'name' ? active.querySelector('.identity-name-field') : null;
          const accountFieldGap = accountHead && firstAccountField
            ? firstAccountField.getBoundingClientRect().top - accountHead.getBoundingClientRect().bottom
            : null;
          const dietGrid = active?.dataset.screen === 'diet' ? active.querySelector('#dietGrid') : null;
          const dietColumnCount = dietGrid ? getComputedStyle(dietGrid).gridTemplateColumns.split(' ').length : null;
          const activityLayout = active?.dataset.screen === 'activity' && activityGrid && heading && cta
            ? (() => {
                const gridStyle = getComputedStyle(activityGrid);
                const actionStyle = getComputedStyle(cta);
                const margin = (value) => Number.parseFloat(value) || 0;
                const gridStart = margin(gridStyle.marginBlockStart);
                const gridEnd = margin(gridStyle.marginBlockEnd);
                const actionStart = margin(actionStyle.marginBlockStart);
                return {
                  gridStart,
                  gridEnd,
                  actionStart,
                  balanced: Math.abs(gridStart - gridEnd) <= 1 && Math.abs(actionStart) <= 1,
                };
              })()
            : null;
          const ctaReachable = !!(active?.classList.contains('is-long') && active.scrollHeight > active.clientHeight
            && ctaCss?.position === 'static' && ctaBox
            && ctaBox.bottom <= active.getBoundingClientRect().top + active.scrollHeight + 1);
          const ctaVisible = noCta || (!!ctaBox && ctaCss.display !== 'none' && ctaCss.visibility !== 'hidden'
            && Number(ctaCss.opacity) > 0 && ctaBox.top >= -1 && ctaBox.bottom <= viewportHeight + 1) || ctaReachable;
          return {
            activeName: active?.dataset.screen || null,
            fitTier: document.querySelector('#app')?.dataset.fit || '0',
            installButton: installBox && brandBox ? {
              ...installBox,
              centerX: (installBox.left + installBox.right) / 2,
              brandBottom: brandBox.bottom,
              title: welcomeTitle,
              titleOneLine,
              hasRemovedText: welcomeCopyHasRemovedText,
            } : null,
            activityLayout,
            accountFieldGap,
            dietColumnCount,
            ctaBox,
            ctaStyle: ctaCss ? { position: ctaCss.position, zIndex: ctaCss.zIndex, pointerEvents: ctaCss.pointerEvents, visibility: ctaCss.visibility } : null,
            ctaPosition: ctaCss?.position || 'none',
            isLong: active?.classList.contains('is-long') || false,
            ctaVisible,
            ctaReachable,
            ctaHitTests,
            small: size,
            topbarSmall,
            unhittable,
            topbarUnhittable,
            overlapTests,
            horizontalOverflow: documentWidth > viewportWidth + 1,
            screenOverflow: Math.max(0, (active?.scrollHeight || 0) - (active?.clientHeight || 0)),
          };
        }, { viewportWidth: width, viewportHeight: height, noCta: NO_CTA.has(screen), controlSelector: CONTROL_SELECTOR });

        const ctaPositionKey = `${result.ctaPosition}${result.isLong ? ' (is-long)' : ''}`;
        ctaPositions[ctaPositionKey] = (ctaPositions[ctaPositionKey] || 0) + 1;
        if (result.activeName !== screen) failures.push(`${label}: active screen was ${result.activeName}`);
        if (screen === 'activity' && !result.activityLayout?.balanced) {
          failures.push(`${label}: activity choices are not vertically centered between the question and footer (${JSON.stringify(result.activityLayout)})`);
        }
        if (screen === 'name' && result.accountFieldGap > 80) {
          failures.push(`${label}: account form is visually detached from its heading (${result.accountFieldGap.toFixed(1)}px gap)`);
        }
        if (screen === 'diet' && width <= 360 && result.dietColumnCount !== 2) {
          failures.push(`${label}: compact diet options should use two readable columns, got ${result.dietColumnCount}`);
        }
        if (screen === 'welcome') {
          const install = result.installButton;
          if (!install || install.left < -1 || install.top < -1 || install.right > width + 1 || install.bottom > height + 1) {
            welcomeInstallFailures.push(`${label}: install button is outside the viewport (${JSON.stringify(install)})`);
          } else if (Math.abs(install.centerX - width / 2) > 1 || install.top < install.brandBottom - 1) {
            welcomeInstallFailures.push(`${label}: install button is not centered below the brand lockup (${JSON.stringify(install)})`);
          }
          if (install?.title !== 'مسیرت از همین‌جا شروع می‌شه' || !install.titleOneLine || install.hasRemovedText) {
            welcomeInstallFailures.push(`${label}: welcome copy does not match the requested text (${JSON.stringify(install)})`);
          }
        }
        if (!result.ctaVisible) failures.push(`${label}: CTA is missing or outside the viewport and scroll flow (${JSON.stringify(result.ctaBox)})`);
        if (screen === 'diet' && width <= 360 && result.isLong && result.ctaPosition !== 'static') {
          failures.push(`${label}: long diet CTA must follow the remaining content instead of covering it`);
        }
        if (result.small.length || result.topbarSmall.length) smallTargets.push({ label, screen: result.small, topbar: result.topbarSmall });
        if (result.unhittable.length || result.topbarUnhittable.length || result.ctaHitTests.length) {
          unhittableControls.push({ label, fitTier: result.fitTier, isLong: result.isLong, ctaBox: result.ctaBox, screenOverflow: result.screenOverflow, screen: result.unhittable, topbar: result.topbarUnhittable, cta: result.ctaHitTests });
        }
        if (result.overlapTests.length) ctaOverlaps.push({ label, fitTier: result.fitTier, isLong: result.isLong, ctaBox: result.ctaBox, screenOverflow: result.screenOverflow, controls: result.overlapTests });
        if (result.horizontalOverflow) horizontalOverflow.push(label);
      } catch (error) {
        failures.push(`${label}: ${String(error).split('\n')[0]}`);
      } finally {
        await page.close();
      }
    }
    await context.close();
  }

  // On real touch-emulated phone viewports, changing a selected option must
  // not reveal/resize the chart or change the browser's visual viewport scale.
  for (const [width, height] of [[320, 568], [390, 844]]) {
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion: 'reduce', bypassCSP: true,
    });
    await context.addInitScript(() => {
      localStorage.removeItem('aop_onboarding_v1');
      sessionStorage.setItem('aop.fullscreen.passed.v1', '1');
    });
    const page = await context.newPage();
    const label = `${width}x${height} goal tap stability`;
    page.on('pageerror', (error) => pageErrors.push(`${label}: ${error.message}`));
    try {
      await page.goto(`${base}/aop-entry.html#step=goal&demo=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForFunction(() => document.querySelector('.screen.active')?.dataset.screen === 'goal', null, { timeout: 10000 });
      await withDeadline(() => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))), 10000, "entry layout: animation frames");
      await waitForFonts(page);
      {
        const readFit = () => page.evaluate(() => document.getElementById('app')?.dataset.fit ?? null);
        let prevFit = await readFit();
        for (let i = 0; i < 10; i++) {
          await page.waitForTimeout(200);
          const nextFit = await readFit();
          if (nextFit === prevFit) break;
          prevFit = nextFit;
        }
      }
      const snapshot = () => page.evaluate(() => {
        const rect = (selector) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const box = element.getBoundingClientRect();
          return { width: box.width, height: box.height };
        };
        return {
          scale: window.visualViewport?.scale ?? 1,
          fit: document.querySelector('#app')?.dataset.fit || '0',
          list: rect('#goalList'), chart: rect('#pathPreview'), cta: rect('#nextGoal'),
          touchAction: getComputedStyle(document.querySelector('#goalList .goal-card')).touchAction,
        };
      });
      const before = await snapshot();
      if (!(before.chart?.width > 0 && before.chart?.height > 0)) {
        goalStabilityFailures.push(`${label}: reserved chart area is not visible (${JSON.stringify(before.chart)})`);
      }
      if (before.touchAction !== 'manipulation') {
        goalStabilityFailures.push(`${label}: option tap behavior is ${before.touchAction}, not manipulation`);
      }
      for (const goal of ['lose', 'maintain', 'gain', 'fitness']) {
        await page.tap(`#goalList .goal-card[data-goal="${goal}"]`);
        await page.waitForTimeout(60);
        const after = await snapshot();
        if (Math.abs(after.scale - before.scale) > 0.001) {
          goalStabilityFailures.push(`${label} ${goal}: visual viewport scale changed ${before.scale} → ${after.scale}`);
        }
        for (const key of ['list', 'chart', 'cta']) {
          for (const dimension of ['width', 'height']) {
            if (Math.abs((after[key]?.[dimension] ?? 0) - (before[key]?.[dimension] ?? 0)) > 1) {
              goalStabilityFailures.push(`${label} ${goal}: ${key}.${dimension} changed ${before[key]?.[dimension]} → ${after[key]?.[dimension]}`);
            }
          }
        }
        if (after.fit !== before.fit) goalStabilityFailures.push(`${label} ${goal}: compact layout tier changed ${before.fit} → ${after.fit}`);
      }
    } catch (error) {
      goalStabilityFailures.push(`${label}: ${String(error).split('\n')[0]}`);
    } finally {
      await context.close();
    }
  }

  // The welcome explanation is a native dialog: opening it must not reflow the
  // welcome screen, lose the close control, or leave focus/ARIA state stuck.
  for (const [width, height, closeMode] of [[320, 568, 'header'], [390, 844, 'action'], [844, 390, 'backdrop'], [390, 844, 'escape']]) {
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion: 'reduce', bypassCSP: true,
    });
    await context.addInitScript(() => sessionStorage.setItem('aop.fullscreen.passed.v1', '1'));
    const page = await context.newPage();
    const label = `${width}x${height} welcome info dialog`;
    page.on('pageerror', (error) => pageErrors.push(`${label}: ${error.message}`));
    try {
      await page.goto(`${base}/aop-entry.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForFunction(() => document.querySelector('.screen.active')?.dataset.screen === 'welcome', null, { timeout: 10000 });
      await waitForFonts(page);
      await withDeadline(() => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))), 10000, "entry layout: animation frames");
      const snapshot = () => page.evaluate(() => {
        const rect = (element) => {
          if (!element) return null;
          const box = element.getBoundingClientRect();
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
        };
        const dialog = document.querySelector('#welcomeMore');
        const close = document.querySelector('#btnCloseWelcomeMore');
        const closeBox = rect(close);
        const closeHit = closeBox && document.elementFromPoint(
          closeBox.left + closeBox.width / 2, closeBox.top + closeBox.height / 2,
        );
        return {
          scale: window.visualViewport?.scale ?? 1,
          expanded: document.querySelector('#btnMore')?.getAttribute('aria-expanded'),
          dialogOpen: !!dialog?.open,
          rows: dialog?.querySelectorAll('.wlc-row').length || 0,
          screen: rect(document.querySelector('.screen.active')),
          dialog: rect(dialog),
          close: closeBox,
          closeHit: !!closeHit && (closeHit === close || close.contains(closeHit)),
          action: rect(document.querySelector('#btnCloseWelcomeMoreAction')),
          dialogScroll: dialog ? { client: dialog.clientHeight, scroll: dialog.scrollHeight } : null,
          contentScroll: (() => {
            const content = dialog?.querySelector('.wlc-dialog-content');
            return content ? { client: content.clientHeight, scroll: content.scrollHeight } : null;
          })(),
          document: { width: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), height: document.documentElement.scrollHeight },
          viewport: { width: innerWidth, height: innerHeight },
        };
      });
      const before = await snapshot();
      await page.tap('#btnMore');
      await page.waitForFunction(() => document.querySelector('#welcomeMore')?.open === true, null, { timeout: 5000 });
      await withDeadline(() => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))), 10000, "entry layout: animation frames");
      const opened = await snapshot();
      if (opened.expanded !== 'true' || !opened.dialogOpen || opened.rows !== 3) {
        welcomeDialogFailures.push(`${label}: dialog did not open with 3 explanation rows (${JSON.stringify(opened)})`);
      }
      if (!opened.dialog || opened.dialog.left < -1 || opened.dialog.right > width + 1
          || opened.dialog.top < -1 || opened.dialog.bottom > height + 1) {
        welcomeDialogFailures.push(`${label}: dialog is outside the viewport (${JSON.stringify(opened.dialog)})`);
      }
      if (!opened.closeHit || !opened.action || opened.action.bottom > height + 1) {
        welcomeDialogFailures.push(`${label}: a visible close action is not hittable (${JSON.stringify({ closeHit: opened.closeHit, action: opened.action })})`);
      }
      if (opened.screen?.width !== before.screen?.width || opened.screen?.height !== before.screen?.height) {
        welcomeDialogFailures.push(`${label}: opening the dialog resized the welcome screen`);
      }
      if (Math.abs(opened.scale - before.scale) > 0.001) welcomeDialogFailures.push(`${label}: viewport zoom changed`);
      if (opened.document.width > width + 1 || opened.document.height > height + 1) {
        welcomeDialogFailures.push(`${label}: opening the dialog expanded the document (${JSON.stringify(opened.document)})`);
      }
      if (closeMode === 'header') await page.tap('#btnCloseWelcomeMore');
      else if (closeMode === 'action') await page.tap('#btnCloseWelcomeMoreAction');
      else if (closeMode === 'escape') await page.keyboard.press('Escape');
      else await page.mouse.click(2, 2);
      await page.waitForFunction(() => document.querySelector('#welcomeMore')?.open === false
        && document.querySelector('#btnMore')?.getAttribute('aria-expanded') === 'false', null, { timeout: 5000 });
      const closed = await page.evaluate(() => ({
        expanded: document.querySelector('#btnMore')?.getAttribute('aria-expanded'),
        focus: document.activeElement?.id || '',
      }));
      if (closed.expanded !== 'false' || closed.focus !== 'btnMore') {
        welcomeDialogFailures.push(`${label}: close did not restore toggle state/focus (${JSON.stringify(closed)})`);
      }
    } catch (error) {
      welcomeDialogFailures.push(`${label}: ${String(error).split(/\r?\n/)[0]}`);
    } finally {
      await context.close();
    }
  }
  /* هاک‌های تست همه bypassCSP: true دارند، پس هیچ‌کدام ثابت نمی‌کنند صفحه زیرِ
     CSPِ خودش هم کار می‌کند. ویرایشِ هر <script> inline باید hashِ اعلام‌شده در
     متای CSP را هم عوض کند؛ اگر نشود، در پروداکشن کلِ اسکریپتِ راه‌اندازی
     مسدود می‌شود و صفحهٔ ورود می‌میرد، درحالی‌که همهٔ تست‌ها سبزند. این دودانه
     همان را زنده می‌پاید (بدونِ bypass): نه نقضِ CSP، نه اسکریپتِ بی‌اجرا.
     ثابتِ آن: با برگرداندنِ hashِ قدیمی، این assert قرمز می‌شود. */
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const strict = { violations: [], consoleErrors: [] };
    await ctx.addInitScript(() => {
      window.__cspViolations = [];
      window.addEventListener('securitypolicyviolation', (e) => window.__cspViolations.push(String(e.blockedURI || e.sample || e).slice(0, 90)));
    });
    const strictPage = await ctx.newPage();
    strictPage.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy/i.test(m.text())) strict.consoleErrors.push(m.text().slice(0, 140)); });
    await strictPage.goto(`${base}/aop-entry.html#step=done&demo=1&qaHold=1`, { waitUntil: 'domcontentloaded' });
    await strictPage.waitForTimeout(3000);
    const strictRan = await strictPage.evaluate(() => ({
      screens: document.querySelectorAll('.screen').length,
      active: !!document.querySelector('.screen.active'),
      violations: window.__cspViolations || [],
    })).catch(() => ({ screens: 0, active: false, violations: ['evaluate-errored'] }));
    cspStrictChecks.push(['اسکریپت inline زیرِ CSP اجرا شد', strictRan.active && strictRan.screens > 1]);
    cspStrictChecks.push(['هیچ نقضِ CSP نبود', strictRan.violations.length === 0 && strict.consoleErrors.length === 0, [...strictRan.violations, ...strict.consoleErrors].slice(0, 2).join(' | ')]);
    await strictPage.close();
    await ctx.close();
  }

  /* قانونِ done در برابرِ آزمونِ چیدمان: دو حالت، هر دو قطعی.
     ویدئو عمداً خراب سرو می‌شود تا همان شرطِ CI بازتولید شود (پخش نمی‌شود →
     تایمر ۵ ثانیه‌ای). با qaHold=1 ناوبری نباید بیفتد؛ بدونش باید بین ۴ تا
     ۵.۵ ثانیه بیفتد. اگه روزی qaHold گسترده‌تر از حدِ QA اثر کند، این قرمز می‌شود. */
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, bypassCSP: true });
    await ctx.addInitScript(() => sessionStorage.setItem('aop.fullscreen.passed.v1', '1'));
    await ctx.route('**/*.mp4', (route) => route.fulfill({ status: 200, contentType: 'video/mp4', body: 'not-a-video' }));
    const holdPage = await ctx.newPage();
    await holdPage.goto(`${base}/aop-entry.html#step=done&demo=1&qaHold=1`, { waitUntil: 'domcontentloaded' });
    let heldReached = true;
    await holdPage.waitForFunction(() => document.querySelector('.screen.active')?.dataset.screen === 'done', { timeout: 15000 }).catch(() => { heldReached = false; });
    await holdPage.waitForTimeout(6500);
    // اگر گاردِ qaHold روزی برداشته شود، همین‌جا قرمز می‌شود (نه TimeoutError خام:
    // همان‌طور که در منفی‌کنترل دیدیم، حذفِ گارد این waitForFunction را تا ۳۰s
    // در سندِ تازهٔ index.html بلوکه می‌کند و پیامِ اصلی گم می‌شود).
    ruleChecks.push([
      'qaHold=1 نباید ناوبری کند',
      heldReached && holdPage.url().includes('aop-entry.html') && String(await holdPage.evaluate(() => location.pathname)).includes('aop-entry'),
      `heldReached=${heldReached}`,
    ]);
    await holdPage.close();

    const rulePage = await ctx.newPage();
    await rulePage.goto(`${base}/aop-entry.html#step=done&demo=1`, { waitUntil: 'domcontentloaded' });
    let ruleReached = true;
    await rulePage.waitForFunction(() => document.querySelector('.screen.active')?.dataset.screen === 'done', { timeout: 15000 }).catch(() => { ruleReached = false; });
    // ساعت را از لحظهٔ رسیدن به done شروع کن، نه از goto: در رانِ منفی‌کنترل
    // رسیدنِ خودِ صفحه ~۲۵ ثانیه طول کشید و عددِ «۵ ثانیه» بی‌معنا شد.
    const armedAt = Date.now();
    let navigatedIn = null;
    try {
      await rulePage.waitForFunction(() => !location.pathname.endsWith('/aop-entry.html'), { timeout: 12000, polling: 100 });
      navigatedIn = Date.now() - armedAt;
    } catch { }
    ruleChecks.push([
      'بدون qaHold و با ویدئویِ بازنگ، ورودِ خودکار باید تا ~۵ ثانیه بیفتد',
      ruleReached && navigatedIn !== null && navigatedIn >= 3500 && navigatedIn <= 7000,
      `ruleReached=${ruleReached}, navigatedIn=${navigatedIn === null ? 'هرگز' : `${navigatedIn}ms`}`,
    ]);
    await rulePage.close();
    await ctx.close();
  }

  // Runtime orientation / resize check: rotating between portrait (390x844) and
  // short landscape (667x375) must keep zero horizontal overflow and no CTA overlap.
  if (!process.env.LAYOUT_SCREENS) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, bypassCSP: true });
    await ctx.addInitScript(() => sessionStorage.setItem('aop.fullscreen.passed.v1', '1'));
    const p = await ctx.newPage();
    p.on('pageerror', (err) => pageErrors.push(`orientation: ${err.message}`));
    for (const sc of ['game-math', 'game-reaction', 'diet']) {
      await p.setViewportSize({ width: 390, height: 844 });
      await p.goto(`${base}/aop-entry.html#step=${sc}&demo=1`, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await p.waitForSelector(`.screen.active[data-screen="${sc}"]`, { timeout: 10000 });
      for (const size of [{ width: 667, height: 375 }, { width: 844, height: 390 }, { width: 360, height: 640 }]) {
        await p.setViewportSize(size);
        await p.waitForTimeout(220);
        const check = await p.evaluate(() => {
          const active = document.querySelector('.screen.active');
          const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
          const screenOverflowX = active ? active.scrollWidth - active.clientWidth : 0;
          const cta = active?.querySelector(':scope > .cta-area');
          const ctaRect = cta ? cta.getBoundingClientRect() : null;
          let obscured = false;
          if (active && cta && ctaRect) {
            const ctaSticky = getComputedStyle(cta).position === 'sticky' && active.dataset.screen?.startsWith('game-');
            for (const el of active.querySelectorAll('button, input, [role="button"], [role="slider"]')) {
              if (!ctaSticky || el.closest('.cta-area') || el.hidden || !el.offsetParent) continue;
              const r = el.getBoundingClientRect();
              if (r.height < 4 || r.width < 4) continue;
              if (r.bottom > ctaRect.top + 2 && r.top < ctaRect.bottom) { obscured = true; break; }
            }
          }
          return { docOverflow, screenOverflowX, obscured };
        });
        if (check.docOverflow > 1 || check.screenOverflowX > 1) {
          failures.push(`orientation ${sc} -> ${size.width}x${size.height}: horizontal overflow (${check.docOverflow}/${check.screenOverflowX})`);
        }
        if (check.obscured) {
          failures.push(`orientation ${sc} -> ${size.width}x${size.height}: interactive control obscured by CTA`);
        }
      }
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

if (smallTargets.length) failures.push(`${smallTargets.length} case(s) have visible interactive targets below 44px`);
if (unhittableControls.length) failures.push(`${unhittableControls.length} case(s) have controls that fail elementFromPoint hit-testing`);
if (ctaOverlaps.length) failures.push(`${ctaOverlaps.length} case(s) have controls obscured where they intersect the CTA`);
if (horizontalOverflow.length) failures.push(`${horizontalOverflow.length} case(s) have horizontal overflow`);

// The core layout assertions are summarized in stdout; detailed failures are
// emitted as JSON so a failing viewport can be reproduced with LAYOUT_* filters.
console.log(`entry layout: ${cases} screen/viewport cases; goal tap stability failures=${goalStabilityFailures.length}; welcome dialog failures=${welcomeDialogFailures.length}; welcome install failures=${welcomeInstallFailures.length}; small targets=${smallTargets.length}; hit-test failures=${unhittableControls.length}; CTA-obscured controls=${ctaOverlaps.length}; horizontal overflow=${horizontalOverflow.length}; page errors=${pageErrors.length}`);
console.log(`computed CTA positions: ${JSON.stringify(ctaPositions)}`);
for (const [what, ok, extra] of cspStrictChecks) if (!ok) failures.push(`CSP (no bypass): ${what}${extra ? ` (${extra})` : ''}`);
console.log(`CSP (no bypass): ${cspStrictChecks.map(([what, ok, extra]) => `${ok ? '✓' : '✗'} ${what}${extra ? ` [${extra}]` : ''}`).join(' · ')}`);
for (const [what, ok, extra] of ruleChecks) if (!ok) failures.push(`done-screen rule: ${what}${extra ? ` (${extra})` : ''}`);
console.log(`done-screen rule: ${ruleChecks.map(([what, ok, extra]) => `${ok ? '✓' : '✗'} ${what}${extra ? ` [${extra}]` : ''}`).join(' · ')}`);
if (failures.length || goalStabilityFailures.length || welcomeDialogFailures.length || welcomeInstallFailures.length || pageErrors.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`);
  for (const failure of goalStabilityFailures) console.error(`FAIL ${failure}`);
  for (const failure of welcomeDialogFailures) console.error(`FAIL ${failure}`);
  for (const failure of welcomeInstallFailures) console.error(`FAIL ${failure}`);
  for (const detail of [...smallTargets, ...unhittableControls, ...ctaOverlaps]) console.error(JSON.stringify(detail));
  for (const error of pageErrors) console.error(`BROWSER ${error}`);
  process.exitCode = 1;
} else {
  console.log('PASS — final layout, 44px targets, and visible control hit-tests are clear.');
}
