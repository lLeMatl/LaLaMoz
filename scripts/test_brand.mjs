/* برند: نام «LaLaMoz» و حذف کامل لوگو از رابط کاربری و باندل اعتبارسنجی می‌شود. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('brand name is LaLaMoz in titles, manifest and PWA meta', () => {
  for (const page of ['index.html', 'aop-entry.html']) {
    const html = read(page);
    assert.match(html, /<title>LaLaMoz — /, page + ' title');
    assert.doesNotMatch(html, /<title>- —/, page + ' still has the hyphen title');
  }
  const index = read('index.html');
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

test('brand logo is gone from the UI and the bundle', () => {
  for (const file of ['index.html', 'aop-entry.html', 'assets/js/app.js', 'assets/js/auth-gate.js']) {
    assert.doesNotMatch(read(file), /aop-mark\.png/, file + ' still references the logo png');
  }
  assert.equal(existsSync(join(ROOT, 'assets/images/aop-mark.png')), false, 'logo file still shipped');
  assert.match(read('assets/js/app.js'), /function m2\([^)]*\)\{\s*\/\*[^*]*\*\/\s*return null/s, 'logo component must render nothing');
  assert.match(read('aop-entry.html'), /class="brand-word"[^>]*>LaLaMoz</, 'onboarding wordmark');
  assert.match(read('assets/js/auth-gate.js'), /aop-auth-wordmark/, 'auth gate wordmark');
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
  assert.match(index, /app\.css\?v=7[0-9]/);
  const css = read('assets/css/app.css');
  assert.doesNotMatch(css, /aop-brand-name\{display:none\}/, 'brand name must not be hidden under 480px');
});
