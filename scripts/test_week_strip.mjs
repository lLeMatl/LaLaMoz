/* The health week strip, as the owner reported it:

   - it wrapped into 4 + 3 cells below 640px, which both looked broken and made
     the day order meaningless;
   - it showed "the last seven days", so the week did not start on Saturday and
     today could sit at the far end of the row.

   Contract now: Saturday-first, always one 7-column row, month label may only
   drop on very narrow phones (never the day name or number), and a 44px «امروز»
   control keeps today one tap away + visible as `is-today`.

   Text-only checks: the source of truth is app.js + app.css. */

import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const read = (p) => readFile(new URL('../' + p, import.meta.url), 'utf8');
const js = await read('assets/js/app.js');
const css = await read('assets/css/app.css');

/* ── 1. Saturday-first, seven days ── */
assert.match(
  js,
  /h=\(\(\)=>\{const j=\(new Date\(\)\.getDay\(\)\+1\)%7;/,
  'the week must be generated Saturday-first ((getDay()+1)%7)',
);
assert.doesNotMatch(
  js,
  /h=Array\.from\(\{length:7\},\(v,j\)=>A1\(j-6\)\)/,
  'the old "last seven days" window is back — the strip would no longer start on Saturday',
);

/* ── 2. no 4-column wrap at any width ── */
/* match only the rule body that starts with the selector, so a greedy [^}]* cannot
   hop into an unrelated later rule */
const stripRules = [...css.matchAll(/(?:^|[}\s])\.aop-day-strip\{([^}]*)\}/g)]
  .map((m) => (m[1].match(/grid-template-columns\s*:\s*([^;}]+)/) || [])[1])
  .filter(Boolean)
  .map((v) => v.trim());
/* exactly one rule sets the column count (the base rule, 7 columns). The phone
   rules deliberately inherit it and only change gap/padding — asserting that is
   what keeps a future 4-column override from sneaking back in. */
assert.equal(stripRules.length, 1, `only the base rule may set columns, found ${stripRules.length}: ${stripRules}`);
assert.match(stripRules[0], /^repeat\(\s*7\s*,/, `.aop-day-strip must be 7 columns, found: ${stripRules[0]}`);
const fourCol = /(?:^|[}\s])\.aop-day-strip\{([^}]*)repeat\(\s*[1-6]\s*,/m;
assert.doesNotMatch(css, fourCol, 'a .aop-day-strip rule can still produce fewer than 7 columns');

/* ── 3. touch targets ── */
const cell = css.match(/\.aop-day-strip \.aop-day\{[^}]*min-height:(\d+)px/);
assert.ok(cell, 'day cells must declare a min-height');
assert.ok(Number(cell[1]) >= 44, `day cells must be at least 44px tall, found ${cell[1]}px`);
const todayBtn = css.match(/\.aop-day-today\{[^}]*\}/) &&
  (() => { const body = css.match(/\.aop-day-today\{([^}]*)\}/)[1];
           return [null, body.match(/min-height:(\d+)px/)?.[1], body.match(/min-width:(\d+)px/)?.[1]]; })();
assert.ok(todayBtn, 'the «امروز» button is missing from the stylesheet');
assert.ok(Number(todayBtn[1]) >= 44 && Number(todayBtn[2]) >= 44,
  `«امروز» must be at least 44x44, found ${todayBtn[2]}x${todayBtn[1]}`);

/* ── 4. month may only hide on very narrow screens, never the weekday/number ── */
for (const m of css.matchAll(/@media\(max-width:(\d+)px\)\{[^@]*?\.aop-day-mo\{display:none/g)) {
  assert.ok(Number(m[1]) <= 359, `the month label is hidden at ${m[1]}px — too wide, the day loses its date`);
}
assert.doesNotMatch(css, /\.aop-day-strip \.aop-day-wd\s*\{[^}]*display\s*:\s*none/,
  'the weekday name must never be hidden');
assert.doesNotMatch(css, /\.aop-day-strip \.aop-day-num\s*\{[^}]*display\s*:\s*none/,
  'the day number must never be hidden');

/* ── 5. today is reachable and marked ── */
assert.match(js, /className:"aop-day-today"/, 'the «امروز» shortcut is missing from the strip');
assert.match(js, /isToday\?" is-today":""/, 'today is not marked with is-today');
assert.match(js, /"aria-current":isToday\?"date":void 0/, 'today must expose aria-current="date"');
assert.match(js, /onClick:\(\)=>r\(ur\(\)\)/, 'the «امروز» button must select today');

console.log('PASS — health week strip: Saturday-first, one 7-column row, today reachable');
