/* سیاست محصول: ورود به سایت فقط با حساب است و «ساخت حساب» همان
 * آنبوردینگ است — نام + شمارهٔ موبایل + رمز، بدون کد یک‌بارمصرف.
 *
 * چیزهایی که این تست نگه می‌دارد:
 *  - هیچ چیپ/پنل/مودال حسابِ گوشهٔ صفحه و هیچ چیپِ نام کاربری وجود ندارد.
 *  - auth-ui.js (کارت ورود) هرگز روی صفحهٔ آنبوردینگ لود نمی‌شود.
 *  - رمز فقط در ورودیِ گذرای آنبوردینگ می‌آید و هیچ فرم ثبت‌نامی جدا از آن نیست.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const pages = ['index.html', 'aop-entry.html'];

test('the old gate/auth stylesheet pair is gone; the entry page never loads the login card', () => {
  assert.equal(existsSync(join(ROOT, 'assets/js/auth-gate.js')), false, 'auth-gate.js must not exist');
  assert.equal(existsSync(join(ROOT, 'assets/css/auth.css')), false, 'auth.css must not exist');
  for (const page of pages) {
    const html = read(page);
    assert.doesNotMatch(html, /auth-gate\.js|auth\.css/, page + ' still loads the old gate');
  }
  // آنبوردینگ خودش حساب می‌سازد؛ کارت ورود فقط برای نشستِ گم‌شدهٔ صفحهٔ اصلی است.
  assert.doesNotMatch(read('aop-entry.html'), /auth-ui\.js/, 'entry must not load the login card');
  assert.match(read('index.html'), /auth-ui\.js\?v=\d+/, 'main shell loads the login card');
});

test('no account chip / panel / username badge is referenced anywhere', () => {
  const files = ['index.html', 'aop-entry.html', 'assets/js/app.js', 'assets/js/account-sync.js'];
  for (const file of files) {
    const src = read(file);
    for (const id of ['aop-account-chip', 'aop-account-panel', 'aop-form-login', 'aop-form-register']) {
      assert.equal(src.includes(id), false, file + ' still references ' + id);
    }
  }
});

test('the main shell resumes sync silently, with no UI', () => {
  const sync = read('assets/js/account-sync.js');
  assert.match(sync, /data-aop-shell/, 'only the main shell runs it');
  assert.match(sync, /AOPApi\.me\(\)/, 'resumes only for an existing session');
  assert.doesNotMatch(sync, /createElement|innerHTML/, 'it must not build any DOM');
  assert.doesNotMatch(sync, /showGate|dialog|role="alert"/, 'no dialogs, no alerts');
  const index = read('index.html');
  assert.match(index, /account-sync\.js\?v=\d+/, 'cache-busted script tag');
});

test('onboarding is the signup surface: required name + phone + password, no code', () => {
  const entry = read('aop-entry.html');
  assert.match(entry, /<body data-aop-shell="entry"/, 'entry shell marker');
  assert.match(entry, /id="btnStart"/, 'onboarding start button exists');
  assert.match(entry, /syncToApp/, 'onboarding writes the app state');
  assert.match(entry, /id="fName"/, 'name field');
  assert.match(entry, /id="fPhone"[^>]*type="tel"/, 'phone field');
  assert.match(entry, /id="fPassword"[^>]*type="password"[^>]*required/, 'required password field');
  assert.match(entry, /api\.loginByPhone\(\{ display_name: name, phone_number: phone, password \}\)/, 'password is submitted with the phone');
  assert.match(entry, /ensureAccount\(\)/, 'finishing onboarding creates or logs into the account');
  assert.doesNotMatch(entry, /localStorage\.setItem\([^\n]*password|S\.password\s*=/i, 'password is never stored in app state');
  assert.doesNotMatch(entry, /id="[^"]*otp|name="otp|کد تأیید را وارد/i, 'no one-time-code step in onboarding');
});

test('the main shell asks for an account when the session is missing', () => {
  const ui = read('assets/js/auth-ui.js');
  assert.match(ui, /requireSession/, 'session probe exists');
  assert.match(ui, /gateMainShell/, 'shell is shielded until a session exists');
  assert.match(ui, /api\.health/, 'a backend-less host is never locked');
  assert.doesNotMatch(ui, /localStorage\.setItem\(\s*['"]aop\.auth/, 'no credential is ever persisted');
  assert.doesNotMatch(ui, /console\.(log|info|debug|warn)\([^)]*password/i, 'passwords never reach the console');
});
