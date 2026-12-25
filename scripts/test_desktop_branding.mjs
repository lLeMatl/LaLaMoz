/* Guards two desktop findings from the owner's audit:

   9) the same header showed THREE brand marks (desktop sidebar block, the sticky
      header, and the console title), and several strings still carried the old
      hyphen display name («مرکز کنترل -», «- CORE»). The brand must appear once
      per screen, and no label may be a bare hyphen.
   3) after onboarding the dashboard was an empty room: one grey sentence and no
      way forward. It now offers ONE clear action («ثبت هدف») plus a second,
      non-duplicate path (write a quest in the field above).

   Text-only: asserts the source contracts, so it runs without a browser. */

import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const read = (p) => readFile(new URL('../' + p, import.meta.url), 'utf8');
const js = await read('assets/js/app.js');
const css = await read('assets/css/app.css');

/* ── 9a. one brand per screen ── */
/* the sidebar block must not repeat the wordmark */
const sidebar = js.match(/className:"sticky top-0 hidden h-screen[\s\S]{0,900}?<\/nav>|className:"sticky top-0 hidden h-screen[\s\S]{0,700}/);
assert.ok(sidebar, 'desktop sidebar not found');
assert.ok(
  !/children:"LaLaMoz"/.test(sidebar[0]),
  'the desktop sidebar repeats the LaLaMoz wordmark (header already shows it)',
);
assert.match(sidebar[0], /SECTIONS/, 'the sidebar needs its own section label instead of the brand');

/* ── 9b. no hyphen placeholders left as visible copy ── */
for (const bad of ['"مرکز کنترل -"', '"- CORE"', '"- —"']) {
  assert.ok(!js.includes(bad), `placeholder copy still shipped: ${bad}`);
}
/* the greeting and focus fallbacks must be real Persian, not an instruction */
/* The bundle stores Persian either raw or as \\uXXXX escapes (sometimes escaped
   twice). Build both forms of the expected string and accept either — this keeps
   the assertion about *copy*, not about the minifier's escaping style. */
const hasCopy = (source, fa) => {
  /* decode the whole file once, then compare plain text — no escaping games */
  const plain = source.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  return plain.includes(fa);
};
assert.ok(hasCopy(js, 'مرکز کنترل'), 'greeting fallback lost');
assert.ok(hasCopy(js, 'برنامهٔ امروز آماده است'), 'focus fallback should be neutral, not an instruction');

/* ── 3. the empty dashboard is a starting point, not a dead end ── */
assert.ok(!js.includes('className:"aop-today-empty text-[12px] text-mute"'), 'the bare grey sentence is back');
assert.match(js, /aop-start-here/, 'the start-here block is missing');
/* exactly ONE primary action inside the empty state */
const startBlock = js.match(/className:"aop-today-empty aop-start-here"[\s\S]{0,1200}/);
assert.ok(startBlock, 'start-here block not found next to the today-quests card');
const primaries = (startBlock[0].match(/variant:"primary"/g) || []).length;
assert.equal(primaries, 1, `the empty state must offer exactly one primary action, found ${primaries}`);
assert.match(startBlock[0], /children:"ثبت هدف"/, 'the primary action must be «ثبت هدف»');
assert.match(startBlock[0], /onClick:\(\)=>t\("goals"\)/, '«ثبت هدف» must route to goals');
/* and a second, different path — not a second identical button */
assert.match(startBlock[0], /aop-start-here-hint/, 'the second path (write a quest above) is missing');

/* the block is styled and its button is touch-sized */
const style = css.match(/\.aop-start-here\{([^}]*)\}/);
assert.ok(style, '.aop-start-here has no styles');
assert.match(css, /\.aop-start-here-actions \.btn\{min-height:44px\}/, 'the start-here button must be 44px tall');

/* ── 5. mobile and desktop navigation agree (Quick Access order) ── */
const bottom = js.match(/aop-bottom-five",children:\[([^\]]*)\]\.map/);
assert.ok(bottom, 'bottom navigation not found');
const ids = [...bottom[1].matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
assert.deepEqual(
  ids,
  ['home', 'quests', 'goals', 'player', 'health'],
  `the bottom nav is home، ماموریت‌ها، اهداف، بازیکن، سلامت — «بازیکن» must stay and «ورزش با وزن بدن» must not take its slot, found ${ids}`,
);

assert.ok(!ids.includes('workout'), '«ورزش با وزن بدن» must not be a bottom-nav item');
assert.ok(ids.includes('player'), '«بازیکن» must stay in the bottom nav');

console.log('PASS — desktop branding: one brand, no hyphen copy, empty dashboard starts somewhere, nav order matches');
