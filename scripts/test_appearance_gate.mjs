import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

/* «ظاهر سیستم» after onboarding.
   The brief: a freshly onboarded user must NOT land on the dashboard first.
   They land on the APPEARANCE page (aop-appearance.html), personalise colours,
   confirm, and only then does the dashboard open — with an entrance animation.
   APPEARANCE must still live inside Settings as well (already covered by
   scripts/test_appearance_custom.mjs).

   These assertions pin the shape of that flow, the one-time flag that makes it
   run exactly once, and the two guarantees that keep it from becoming a trap:
   a fallback when the preview cannot be built, and no effect at all for a user
   who already confirmed. */

const gate = await readFile('assets/js/appearance-gate.js', 'utf8');
const page = await readFile('aop-appearance.html', 'utf8');
const entry = await readFile('aop-entry.html', 'utf8');
const html = await readFile('index.html', 'utf8');
const custom = await readFile('assets/js/appearance-custom.js', 'utf8');
const engine = await readFile('assets/js/appearance.js', 'utf8');
const css = await readFile('assets/css/appearance.css', 'utf8');

const vm = await import('node:vm');

/* 1) everything parses (both run as plain blocking scripts) */
vm.compileFunction(gate, [], {filename: 'appearance-gate.js'});
vm.compileFunction(custom, [], {filename: 'appearance-custom.js'});
vm.compileFunction(engine, [], {filename: 'appearance.js'});

/* 2) onboarding hands over to the APPEARANCE page, not to the dashboard */
assert.match(entry, /const APPEARANCE_URL = "\.\/aop-appearance\.html";/,
  'the onboarding shell must know the appearance page');
assert.match(entry, /const APPEARANCE_ONBOARD_KEY = "aop\.appearance\.onboarded\.v1";/,
  'the one-time flag must have a stable key');
assert.match(entry,
  /appearanceDone = localStorage\.getItem\(APPEARANCE_ONBOARD_KEY\) === "1"[\s\S]*?APP_URL = appearanceDone \? APP_URL : APPEARANCE_URL;[\s\S]*?location\.replace\(APP_URL\)/,
  'enterApp() must route to the appearance page until a theme has been confirmed');

/* 3) the appearance page: same builder, own shell, and it confirms on the way out */
assert.match(page, /assets\/js\/appearance\.js\?v=\d+/, 'the page must load the preset engine');
assert.match(page, /assets\/js\/appearance-custom\.js\?v=\d+/, 'the page must load the builder');
assert.match(page, /id="apgGo"[\s\S]*?تایید و ورود به برنامه/, 'the confirm button must exist');
assert.match(page, /id="apgSkip"/, 'a user must always be able to leave the page');
assert.match(page, /aop\.appearance\.onboarded\.v1/, 'the page records that a theme was picked');
assert.match(page, /AopAppearance\.mount\(/, 'the page must mount the preset cards itself');
assert.match(page, /AopAppearanceCustom\.confirm\(/, 'the previewed palette must be committed on confirm');
assert.match(page, /aop\.gate\.enter\.v1/, 'the page stamps the hand-off for the entrance animation');
assert.match(page, /location\.replace\(TARGET \+ "\?fromAppearance=1"\)/, 'the hand-off must land on the dashboard');
assert.match(page, /mountFailed|نمونه‌ها بارگذاری نشدند/, 'a broken preview must never trap the user');

/* 4) the app-side gate: one-time redirect + entrance animation, nothing else */
assert.match(html, /assets\/js\/appearance-gate\.js\?v=\d+/, 'index.html must load the gate');
const gateIdx = html.indexOf('<script src="./assets/js/appearance-gate.js?v=');
const appIdx = html.indexOf('<script src="./assets/js/app.js?v=');
assert.ok(gateIdx > 0 && appIdx > 0 && gateIdx < appIdx, 'the gate must run before the app bundle');
assert.match(gate, /location\.replace\(GATE_URL\)/, 'the safety net must send the user to the page');
assert.match(gate, /aop\.gate\.guard\.v1/, 'the safety net needs a per-session guard');
assert.match(gate, /skipAppearanceGate/, 'the safety net needs an explicit escape hatch');
assert.match(gate, /skip-entry/, 'the existing ?skip-entry QA bypass must keep working');
assert.match(gate, /aop-enter-sweep/, 'the entrance animation must be the slim sweep');
assert.ok(!/aop-enter-veil/.test(gate), 'no second full-screen loading veil (the app has its own boot splash)');
assert.match(gate, /prefers-reduced-motion/, 'the entrance must respect reduced motion');
assert.match(css, /@keyframes aop-enter-sweep/, 'the sweep keyframes must exist');
assert.match(css, /@keyframes aop-enter-rise/, 'the dashboard rise must exist');

/* 5) the palette hand-off is real: the builder can be confirmed from a host */
assert.match(custom, /confirm: function \(\)/, 'the builder must expose confirm()');
assert.match(custom, /__aopCommit/, 'the panel must expose its commit()');
assert.match(engine, /mount: function \(host\)/, 'the preset engine must be mountable into a host');
assert.match(engine, /buildPreview\(t, t\.id === "dawn"\)/, 'the full-width third card needs the tall preview');

/* 6) the guard that keeps a preset/custom accent from being overwritten by
      app.js must not react to the app's own accent map in a loop */
assert.match(custom, /guardAgainstAppAccent/, 'the custom palette needs a post-mount guard');
assert.match(custom, /if \(guarding\) return;/, 'the guard must not re-enter itself');
assert.ok(!/"#7CC7EE", "#7CA8E8", "#DFC184", "#3BE8FF"/.test(engine),
  'appearance.js must not treat app.js accents as "someone else" (that looped)');

/* 7) nothing in this flow touches the app state schema beyond the onboarded gate */
assert.ok(!/aop\.state\.v1"[^)]*setItem/.test(gate), 'the gate must not write app state');

console.log('appearance gate: OK');
