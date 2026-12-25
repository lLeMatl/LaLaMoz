import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);
const entry = await readFile(resolve(root, 'aop-entry.html'), 'utf8');
const installCss = await readFile(resolve(root, 'assets/css/enamad.css'), 'utf8');
const onboardingCss = await readFile(resolve(root, 'assets/css/onboarding.css'), 'utf8');
const manifest = JSON.parse(await readFile(resolve(root, 'manifest.webmanifest'), 'utf8'));
const loginSerializer = await readFile(resolve(root, 'backend/apps/accounts/serializers.py'), 'utf8');
const phoneAccounts = await readFile(resolve(root, 'backend/apps/accounts/phone_accounts.py'), 'utf8');
const accountTests = await readFile(resolve(root, 'backend/apps/accounts/tests.py'), 'utf8');

assert.match(entry, /id="btnExistingLogin"[^>]*>ورود به حساب قبلی/,
  'welcome screen exposes a direct existing-account route');
assert.match(entry, /preserve_display_name:\s*true/,
  'the returning-user route explicitly requests a non-mutating login');
assert.match(entry, /await window\.AOPSync\.start\(session\.user\)/,
  'server profile state is hydrated before routing back to the main app');
assert.match(entry, /preserve_display_name:\s*true[\s\S]{0,2400}?aop\.onboarding\.epoch\.v1/,
  'returning login marks the onboarding epoch before redirect so index keeps the restored session');
assert.match(entry, /preserve_display_name:\s*true[\s\S]{0,2400}?if \(!restored\)/,
  'returning login verifies the restored state is actually onboarded before routing back');
assert.match(entry, /localStorage\.getItem\("aop\.state\.v1"\)[\s\S]{0,400}?restored = !!\(s &&/,
  'the pre-redirect guard reads aop.state.v1 exactly like the index boot gate');
assert.match(entry, /if \(!restored\) \{[\s\S]{0,400}?throw new Error\("بازیابی انجام نشد/,
  'an unrestored login fails loudly in the dialog instead of silently bouncing');
assert.ok(entry.indexOf('if (!restored)') < entry.indexOf('window.location.replace("./index.html")'),
  'the restore guard runs before the redirect (no silent loop through the welcome screen)');
assert.ok(entry.indexOf('passwordField.value = ""') > entry.indexOf('if (!restored)'),
  'the password is kept until restore is verified so a retry does not need retyping');
assert.match(entry, /err\.data[\s\S]{0,160}?err\.message/,
  'the dialog shows its own precise restore error instead of the generic credential hint');
assert.match(entry, /window\.location\.replace\("\.\/index\.html"\)/,
  'successful login returns to the main app without restarting onboarding');
assert.match(entry, /اطلاعات پروفایلت امن و بدون تغییر می‌ماند/,
  'the recovery form explains that profile data is preserved');
assert.match(entry, /aop-returning-login-mark/,
  'the login dialog uses its branded visual header');
assert.match(entry, /aop-returning-login-control--phone/,
  'the phone field has a dedicated visual treatment');
assert.match(onboardingCss, /\.aop-returning-login\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*50% auto auto 50%;[^}]*transform:\s*translate\(-50%,\s*-50%\)/s,
  'the login dialog is centered in the viewport');
assert.match(onboardingCss, /from\s*\{\s*opacity:\s*0;\s*transform:\s*translate\(-50%,\s*-46%\)/,
  'dialog entrance animation keeps its viewport centering');
assert.match(loginSerializer, /preserve_display_name\s*=\s*serializers\.BooleanField/,
  'API recognizes the no-mutation login mode');
assert.match(phoneAccounts, /def authenticate_phone_profile\([\s\S]*?raise PhoneProfileBadCredentials/,
  'returning login requires an existing profile and valid password');
assert.match(accountTests, /test_returning_user_login_preserves_profile_and_never_creates/,
  'backend regression covers profile preservation and unknown accounts');
assert.doesNotMatch(installCss, /\.aop-entry-install span\s*\{\s*display:\s*none/,
  'small screens keep the install label visible instead of reducing it to an unexplained icon');
assert.equal(manifest.display, 'standalone');
assert.equal(manifest.start_url, './index.html');
for (const icon of manifest.icons) {
  const cleanSrc = icon.src.split('?')[0].replace(/^\.\//, '');
  assert.ok(existsSync(resolve(root, cleanSrc)), `manifest icon exists: ${cleanSrc}`);
}
console.log('PASS returning-user route: direct login, non-mutating existing profile auth, state hydration, visible install action, manifest icon files');
