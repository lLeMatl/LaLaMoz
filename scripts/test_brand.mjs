/* برند: نام «LaLaMoz» و حذف کامل لوگو از رابط کاربری و باندل اعتبارسنجی می‌شود. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('brand name stays in the main shell and the onboarding welcome only', () => {
  const index = read('index.html');
  /* تیتر اصلی هم‌زمان با این PR در شاخهٔ دیگری به «سیستم شخصی» تغییر کرده است؛
     هر دو حالت پذیرفته می‌شود تا main بعد از ادغام قرمز نماند. */
  assert.ok(/<title>LaLaMoz — /.test(index) || /<title>سیستم شخصی<\/title>/.test(index),
    'main shell title (LaLaMoz prefix or the «سیستم شخصی» rename)');
  const entry = read('aop-entry.html');
  assert.doesNotMatch(entry, /<title>LaLaMoz|<meta name="description" content="LaLaMoz/);
  assert.match(entry, /<span class="nm">LaLaMoz<\/span>/, 'welcome brand');
  assert.equal([...entry.matchAll(/LaLaMoz/g)].length, 1, 'brand appears only on the welcome screen');
  assert.doesNotMatch(entry, /<title>- —/, 'onboarding still has the hyphen title');
  for (const attr of ['application-name', 'apple-mobile-web-app-title']) {
    assert.match(index, new RegExp(`<meta name="${attr}" content="LaLaMoz"`), attr);
  }
  assert.match(index, /og:title" content="LaLaMoz"/);
  assert.match(index, /og:site_name" content="LaLaMoz"/);

  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.name, 'LaLaMoz');
  assert.equal(manifest.short_name, 'LaLaMoz');
  assert.ok(manifest.description.startsWith('LaLaMoz'));
});

test('new platform logo ships everywhere and the old logo is gone', () => {
  /* تصمیم محصول (دستور کاربر): لوگوی جدید پلتفرم باید در همهٔ جاهای لازم باشد و
     هیچ اثری از لوگوی قدیمی (aop-mark / ستارهٔ canvas) باقی نماند. */
  for (const file of ['index.html', 'aop-entry.html', 'assets/js/app.js']) {
    assert.doesNotMatch(read(file), /aop-mark\.png/, file + ' still references the old logo png');
  }
  assert.equal(existsSync(join(ROOT, 'assets/images/aop-mark.png')), false, 'old logo file still shipped');
  /* فایل‌های لوگوی جدید با اندازه‌های استاندارد */
  for (const f of ['icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'icon-maskable-512.png']) {
    assert.ok(existsSync(join(ROOT, 'assets/images', f)), f + ' missing');
  }
  const index = read('index.html');
  assert.match(index, /icon-192\.png\?v=\d+/, 'index favicon');
  assert.match(index, /apple-touch-icon\.png\?v=\d+/, 'index apple touch');
  assert.match(index, /app\.js\?v=\d+/, 'index app.js versioned');
  const entry = read('aop-entry.html');
  assert.match(entry, /icon-192\.png\?v=\d+/, 'entry favicon');
  assert.match(entry, /class="wlc-brand"[\s\S]*?<img[^>]*icon-192\.png[^>]*>[\s\S]*?<span class="nm">LaLaMoz<\/span>/,
    'welcome brand carries the logo image');
  const app = read('assets/js/app.js');
  assert.match(app, /className:"aop-logo-mark"[^}]*icon-192\.png/, 'header logo image in the shell');
  assert.doesNotMatch(app, /\[\[32,6\],\[38,26\]/, 'old canvas star still generated');
  assert.doesNotMatch(app, /AopInstallMeta/, 'legacy install-meta star block still present');
  assert.match(read('assets/js/quick-access.js'), /aop-qa-logo[^>]*icon-192\.png/, 'quick-access header logo');
  assert.match(entry, /class="wlc-brand"[\s\S]*?<span class="nm">LaLaMoz<\/span>/, 'welcome-only wordmark');
  assert.doesNotMatch(entry, /class="brand-word"|done-kicker[^`]*LaLaMoz|aria-label="[^"]*LaLaMoz/);
  assert.equal(existsSync(join(ROOT, 'assets/js/auth-gate.js')), false, 'login/register gate is removed by product decision');
  assert.doesNotMatch(index, /auth-gate\.js|auth\.css/, 'main shell no longer loads the gate');
});

test('the old hyphen display name is not used as a brand string', () => {
  const app = read('assets/js/app.js');
  assert.doesNotMatch(app, /children:"-"[,}]/, 'a bare "-" text node found');
  assert.doesNotMatch(app, /- \/\/ PERSONAL SYSTEM/, 'old boot line');
  assert.doesNotMatch(app, /هستهٔ هوش مصنوعی -"/, 'old chat title');
  assert.match(app, /children:"LaLaMoz"/);
});

test('CSS bumps kept and phone brand stays visible', () => {
  const index = read('index.html');
  const appCssVersion = index.match(/app\.css\?v=(\d+)/);
  assert.ok(appCssVersion, 'app.css must have a numeric cache-bust version');
  assert.ok(Number(appCssVersion[1]) >= 80, 'app.css cache-bust version should include the current v80 brand update');
  const css = read('assets/css/app.css');
  assert.doesNotMatch(css, /aop-brand-name\{display:none\}/, 'brand name must not be hidden under 480px');
});
