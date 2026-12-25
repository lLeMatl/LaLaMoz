/* Run with scripts/with-local-chromium.sh node scripts/test_quick_access_responsive.mjs */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright-core')); } catch {
  console.log('SKIP quick access responsive: playwright-core unavailable'); process.exit(0);
}
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
try {
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [320, 400], [1280, 800]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
    await page.setContent('<html lang="fa" dir="rtl"><body><button class="aop-menu-trigger">منو</button></body></html>');
    await page.addStyleTag({ path: 'assets/css/app.css' });
    await page.addStyleTag({ path: 'assets/css/quick-access.css' });
    await page.addScriptTag({ path: 'assets/js/quick-access.js' });
    await page.locator('.aop-menu-trigger').click();
    const menu = page.locator('#aopQuickAccess');
    assert.equal(await menu.locator('.aop-qa-foot').count(), 0);
    assert.doesNotMatch(await menu.innerText(), /همه‌چیز مرتب|همگام‌سازی: محلی/);
    assert.equal(await menu.locator('.aop-qa-tile').count(), 8);
    assert.equal(await menu.locator('.aop-qa-mini').count(), 5);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}x${height}: horizontal overflow`);
    for (const button of await menu.locator('button').all()) {
      await button.scrollIntoViewIfNeeded();
      const result = await button.evaluate(el => {
        const r = el.getBoundingClientRect(), sheet = el.closest('.aop-qa-sheet').getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return { w: r.width, h: r.height, within: r.top >= sheet.top - 1 && r.bottom <= sheet.bottom + 1, hit: el.contains(document.elementFromPoint(x, y)) };
      });
      assert.ok(result.w >= 44 && result.h >= 44 && result.within && result.hit, `${width}x${height} ${await button.getAttribute('aria-label')}: ${JSON.stringify(result)}`);
    }
    await page.keyboard.press('Escape');
    assert.equal(await menu.evaluate(el => el.classList.contains('is-open')), false);
    await page.close();
  }
  console.log('PASS quick access responsive');
} finally { await browser.close(); }
