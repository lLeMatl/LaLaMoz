/* Static guards for three onboarding defects the owner reported, each of which
   is invisible to a DOM-less unit test unless we assert the source contract:

   1) the value ruler disappeared the moment the «مقادیر را تأیید می‌کنم» panel
      appeared — the user could no longer adjust age/height/weight after being
      asked to confirm them. It may only yield on genuinely short viewports.
   2) ± were single-shot: reaching 120→250 cm took a hundred taps.
      Hold-to-repeat must exist, with the agreed timing (400ms then 80ms).
   3) the step counter read «۸ / ۴» because a bare «number / number» string is
      re-ordered by bidi in an RTL line. It must read «۴ از ۸».

   Text-only: runs in CI without a browser. */

import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const html = await readFile(new URL('../aop-entry.html', import.meta.url), 'utf8');

/* ── 1. the ruler stays while the confirm panel is open ── */
const hideRules = [...html.matchAll(/^[^\n]*body-confirm:not\(\[hidden\]\)\)[^\n]*ruler[^\n]*$/gm)].map((m) => m[0].trim());
assert.ok(hideRules.length > 0, 'expected a rule that mentions the ruler and the confirm panel');
for (const rule of hideRules) {
  assert.match(
    rule,
    /display\s*:\s*none/,
    'sanity: this scan is for display:none rules',
  );
}
/* every display:none rule for the ruler must sit inside a max-height media query */
const shortViewportGuard = /@media\s*\(\s*max-height\s*:\s*(\d+)px\s*\)\s*\{[\s\S]{0,300}?body-confirm:not\(\[hidden\]\)\)\s*\.ruler\s*\{\s*display\s*:\s*none/;
const guard = html.match(shortViewportGuard);
assert.ok(guard, 'the ruler must only be hidden on short viewports (inside @media (max-height: …))');
assert.ok(
  Number(guard[1]) <= 560,
  `the short-viewport cutoff is too large (${guard[1]}px) — the ruler would vanish on normal phones`,
);
/* and no hide rule may sit outside a max-height media block anywhere in the file */
{
  const css = html.slice(html.indexOf('<style'), html.indexOf('</style>'));
  let depth = 0;
  let mediaDepths = [];            // stack of brace depths opened by @media
  let pendingMedia = false;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '{') {
      depth++;
      if (pendingMedia) { mediaDepths.push(depth); pendingMedia = false; }
      continue;
    }
    if (c === '}') {
      if (mediaDepths.length && mediaDepths[mediaDepths.length - 1] === depth) mediaDepths.pop();
      depth--;
      continue;
    }
    if (c === '@' && css.startsWith('@media', i)) pendingMedia = true;
    if (css.startsWith('.ruler', i) && /^\.ruler\s*\{[^}]*display\s*:\s*none/.test(css.slice(i))) {
      const inShortMedia = mediaDepths.some((d) => d > 0) &&
        /@media[^{]*max-height\s*:\s*(\d+)px/.test(css.slice(0, i));
      assert.ok(inShortMedia, 'ruler is hidden outside a max-height media query');
    }
  }
}

/* ── 2. hold-to-repeat on the ± buttons ── */
assert.match(html, /function holdRepeat\s*\(/, 'holdRepeat() helper is missing');
for (const id of ['hMinus', 'hPlus', 'wMinus', 'wPlus', 'tMinus', 'tPlus']) {
  assert.match(
    html,
    new RegExp(`holdRepeat\\(\\s*\\$\\("#${id}"\\)`),
    `${id} is not wired to hold-to-repeat`,
  );
  /* a click listener may still exist for bookkeeping (markBodyTouched), but it
     must no longer move the ruler — that path is holdRepeat's job */
  const clickMovesRuler = new RegExp(
    `\\$\\("#${id}"\\)\\.addEventListener\\("click"\\s*,\\s*\\(\\)\\s*=>\\s*ruler[A-Z]\\.set`,
  );
  assert.doesNotMatch(html, clickMovesRuler, `${id} still moves the ruler from a single click`);
}
/* the agreed curve: first repeat after 400ms, then every 80ms, accelerating */
assert.match(html, /\},\s*400\)/, 'the first repeat must wait 400ms');
assert.match(html, /\},\s*80\)/, 'repeats must fire every 80ms');
assert.match(html, /pointerdown/, 'holding must be detected via pointerdown');
assert.match(html, /pointerup|pointercancel/, 'releasing must stop the repeat');
assert.match(html, /window\.clearInterval\(repeatTimer\)/, 'the repeat interval is never cleared');

/* ── 3. the step counter reads «۴ از ۸» ── */
assert.doesNotMatch(
  html,
  /counter\.textContent\s*=\s*`\$\{fa\([^`]*\)\}\s*\/\s*\$\{fa\([^`]*\)\}`/,
  'the step counter went back to the bidi-broken «number / number» form',
);
assert.match(
  html,
  /counter\.textContent\s*=\s*`\$\{fa\(step\)\}\s*از\s*\$\{fa\(total\)\}`/,
  'the step counter must read «۴ از ۸»',
);

console.log('PASS — entry fixes: ruler stays, ± repeat on hold, step counter reads «۴ از ۸»');
