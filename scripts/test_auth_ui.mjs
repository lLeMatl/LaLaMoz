/* Browser regression test for the current phone/password account gate.
 * Run with Puppeteer and Chromium: node scripts/test_auth_ui.mjs
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const require = createRequire(import.meta.url);
let puppeteer;
try { puppeteer = require('puppeteer'); }
catch { try { puppeteer = require('puppeteer-core'); } catch {} }
if (!puppeteer) {
  console.log('SKIP auth UI: Puppeteer unavailable');
  process.exit(process.env.REQUIRE_BROWSER_TESTS === '1' ? 1 : 0);
}

const html = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>
<main id="aop-main"><h1>پوستهٔ آزمون</h1><button type="button">ادامه</button></main>
<script>
window.__authCalls = [];
window.__authMode = 'success';
window.AOPApi = {
  health: () => Promise.resolve({ status: 'ok' }),
  me: () => Promise.reject({ status: 401 }),
  login: () => Promise.reject(new Error('legacy login must not be called')),
  loginByPhone: (payload) => {
    window.__authCalls.push(payload);
    return window.__authMode === 'error'
      ? Promise.reject({ status: 400, data: { detail: 'شماره یا رمز درست نیست.' } })
      : Promise.resolve({ user: { display_name: payload.display_name }, created: false });
  }
};
</script><script src="/assets/js/auth-ui.js"></script></body></html>`;

const MIME = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/__auth_fixture') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      return;
    }
    const file = resolve(ROOT, `.${decodeURIComponent(pathname)}`);
    if (!file.startsWith(ROOT + sep) || !existsSync(file)) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(await readFile(file));
  } catch { if (!res.headersSent) res.writeHead(500).end('error'); }
});
await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
let browser;
try {
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${server.address().port}/__auth_fixture`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.aop-auth-card', { visible: true, timeout: 5000 });
  await page.waitForFunction(() => !!document.activeElement?.closest('.aop-auth-card'), { timeout: 3000 });

  const initial = await page.evaluate(() => {
    const card = document.querySelector('.aop-auth-card');
    const phone = document.querySelector('#aop-auth-phone');
    const name = document.querySelector('#aop-auth-user');
    return {
      open: window.AOPAuthUI.isOpen(),
      role: card?.getAttribute('role'),
      modal: card?.getAttribute('aria-modal'),
      focusedInside: !!document.activeElement?.closest('.aop-auth-card'),
      name: !!name,
      phoneType: phone?.type,
      passFields: document.querySelectorAll('input[type=password]').length,
      passwordMinLength: document.querySelector('#aop-auth-password')?.minLength,
      tabsHidden: document.querySelector('.aop-auth-tabs')?.hidden,
      mainInert: document.querySelector('#aop-main')?.inert,
    };
  });
  assert.equal(initial.open, true, '401 on the main shell opens the account gate');
  assert.equal(initial.role, 'dialog');
  assert.equal(initial.modal, 'true');
  assert.equal(initial.focusedInside, true);
  assert.equal(initial.name, true);
  assert.equal(initial.phoneType, 'tel');
  assert.equal(initial.passFields, 1, 'account gate requires a password');
  assert.equal(initial.passwordMinLength, 8);
  assert.equal(initial.tabsHidden, true, 'legacy register/login tabs are not offered');
  assert.equal(initial.mainInert, true, 'the shell is shielded while the gate is open');

  await page.click('.aop-auth-submit');
  const validation = await page.$eval('.aop-auth-err', (e) => ({ hidden: e.hidden, text: e.textContent }));
  assert.equal(validation.hidden, false, 'empty submission is rejected visibly');
  assert.match(validation.text, /نام/);
  assert.equal(await page.evaluate(() => window.__authCalls.length), 0);

  await page.$eval('#aop-auth-user', (el) => { el.value = 'آرمان'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.$eval('#aop-auth-phone', (el) => { el.value = '۰۹۱۲ ۳۴۵ ۶۷۸۹'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.$eval('#aop-auth-password', (el) => { el.value = 'S3cure-pass!'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.evaluate(() => { window.__authMode = 'error'; });
  await page.click('.aop-auth-submit');
  await page.waitForFunction(() => !document.querySelector('.aop-auth-err').hidden, { timeout: 3000 });
  assert.match(await page.$eval('.aop-auth-err', (e) => e.textContent), /شماره یا رمز/);
  assert.equal(await page.$eval('.aop-auth-submit', (el) => el.disabled), false, 'submit is restored after API errors');
  assert.equal(await page.$eval('#aop-auth-password', (el) => el.value), '', 'password is cleared after API rejection');
  assert.equal(await page.evaluate(() => window.AOPAuthUI.isOpen()), true);

  await page.evaluate(() => { window.__authMode = 'success'; });
  await page.$eval('#aop-auth-password', (el) => { el.value = 'S3cure-pass!'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('.aop-auth-submit');
  await page.waitForFunction(() => !window.AOPAuthUI.isOpen() && !document.querySelector('#aop-main').inert, { timeout: 5000 });
  const calls = await page.evaluate(() => window.__authCalls);
  assert.equal(calls.length, 2, 'invalid response is retried once after user action');
  assert.deepEqual(calls[1], { display_name: 'آرمان', phone_number: '+989123456789', password: 'S3cure-pass!' }, 'phone digits normalize and password is sent to the login API');
  assert.equal(await page.$eval('#aop-auth-password', (el) => el.value), '', 'password is cleared after successful login');
  assert.equal(errors.length, 0, `no uncaught browser errors: ${errors.join(' | ')}`);
  console.log('auth UI: PASS — phone/password gate, session shield, validation, API retry, normalization, and transient password handling');
} finally {
  if (browser) await browser.close();
  await new Promise((resolveClose) => server.close(resolveClose));
}
