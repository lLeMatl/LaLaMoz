/* Guards the owner's audit item 2: "never two modals at once, and never
   back-to-back in the first seconds of entry".

   Three things enforced, all text-only:
   1) the microphone consent prompt is NOT auto-opened — it appears only after
      the user taps the voice button (it used to fire 1.2s after load);
   2) the guided tour asks first («راهنمای کوتاه را ببینیم؟») instead of
      starting itself, and its own blocking test refuses to fire while any other
      layer is open (fullscreen gate, install dialog, consent);
   3) «ادامه بدون تمام‌صفحه» is remembered for days, not just until the tab
      closes, so the gate cannot become a daily back-to-back prompt. */

import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const read = (p) => readFile(new URL('../' + p, import.meta.url), 'utf8');

const voice = await read('assets/js/voice-control.js');
const tour = await read('assets/js/site-tour.js');
const gate = await read('assets/js/fullscreen-gate.js');
const css = await read('assets/css/app.css');

/* ── 1. consent is tap-only ── */
assert.doesNotMatch(voice, /watchPrompt\(\)\s*;/, 'the auto-opening consent watcher is back');
assert.doesNotMatch(voice, /setTimeout\(\(\)\s*=>\s*\{[^}]*offerPrompt\(\)/, 'consent is scheduled by a timer again');
assert.match(voice, /function askConsentForTap\(\)/, 'the tap-driven consent path is missing');
assert.match(voice, /if\(needsConsent\(\)\)/, 'aop:voice-open must check consent before recording');
/* the tap handler must open consent, not skip it */
assert.match(voice, /if\(needsConsent\(\)\)\{[\s\S]{0,200}askConsentForTap\(\);/, 'voice-open no longer asks on first use');

/* ── 2. the tour asks first and respects every layer ── */
assert.match(tour, /function ask\(\)/, 'the tour must ask before starting');
assert.match(tour, /aop-tour-ask/, 'the ask banner is missing');
assert.match(tour, /data-ask="yes"/, 'the ask banner needs a yes button');
assert.match(tour, /data-ask="no"/, 'the ask banner needs a no button');
/* «نه» must be remembered, so the question never repeats */
assert.match(tour, /localStorage\.setItem\(key, 'seen'\)/, '"no" is not remembered');
/* blocked() covers the other layers */
for (const layer of [
  'aop-fullscreen-required',
  'aop-fullscreen-gate',
  'aop-install-dialog',
  'vc-consent-layer',
  'aop-site-tour',
]) {
  assert.ok(tour.includes(layer), `blocked() must consider ${layer}`);
}

/* the banner itself must be reachable and touch-friendly */
const askCss = css.match(/\.aop-tour-ask\{([^}]*)\}/);
assert.ok(askCss, '.aop-tour-ask has no styles');
assert.match(askCss[1], /position\s*:\s*fixed/, '.aop-tour-ask must not push layout');
const askBtn = css.match(/\.aop-tour-ask-actions button\{([^}]*)\}/);
assert.ok(askBtn, 'the ask buttons have no styles');
const h = askBtn[1].match(/min-height\s*:\s*(\d+)px/);
assert.ok(h && Number(h[1]) >= 44, 'the ask buttons must be at least 44px tall');

/* ── 3. the fullscreen skip survives days ── */
assert.match(gate, /aop\.fullscreen\.skipUntil\.v1/, 'the skip is not persisted in localStorage');
assert.match(gate, /PASS_DAYS\s*=\s*(\d+)/, 'the skip window has no length');
const days = Number(gate.match(/PASS_DAYS\s*=\s*(\d+)/)[1]);
assert.ok(days >= 3 && days <= 30, `the skip window must be "a few days", found ${days}`);
assert.match(gate, /hasPassed[\s\S]{0,300}localStorage\.getItem\(PASS_UNTIL_KEY\)/, 'hasPassed ignores the stored date');
assert.match(gate, /rememberPassed[\s\S]{0,300}localStorage\.setItem\(PASS_UNTIL_KEY/, 'rememberPassed does not store the date');
/* the old session key stays, so the same tab never re-asks */
assert.match(gate, /sessionStorage\.setItem\(PASS_KEY, '1'\)/, 'the session-level pass was removed');

console.log('PASS — entry layers: consent on tap only, tour asks first, fullscreen skip lasts days');
