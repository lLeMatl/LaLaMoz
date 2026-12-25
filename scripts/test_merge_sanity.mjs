/* Guards the two regressions that a `git merge` actually shipped silently:

   1) a duplicated function body — a conflict-free merge kept BOTH copies of
      `showToast` / `maybeIssueToday` / `notifyPending` in commitment-daily.js
      (the second copy is dead code, but it hides the bug from readers and
      doubles any side effect added later);

   2) the «تعهد روزانه» tile coming back into Quick Access TILES — it must live
      only as the card that replaced «کارنامهٔ من»; the tiles row is 4x2 = 8.

   Pure text checks: no DOM, no browser, so this runs everywhere. */

import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const read = (p) => readFile(new URL('../' + p, import.meta.url), 'utf8');

/* ── 1. no duplicated function BODY in our own scripts ──
   Legitimate same-named helpers exist inside different branches (`attempt` is
   declared in three closures), so the check is: same NAME *and* identical body.
   A merge that keeps both copies of a function produces exactly that. */
const SELF_HOSTED = [
  'assets/js/quick-access.js',
  'assets/js/commitment-daily.js',
  'assets/js/voice-control.js',
  'assets/js/fullscreen-gate.js',
  'assets/js/dialog-accessibility.js',
];

/* Extract [name, body] pairs with brace matching (strings are skipped so a
   "}" inside a message never ends a body early). */
function extractFunctions(source) {
  const out = [];
  const decl = /function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g;
  let m;
  while ((m = decl.exec(source))) {
    let i = decl.lastIndex;
    let depth = 1;
    let quote = null;
    for (; i < source.length && depth > 0; i++) {
      const c = source[i];
      if (quote) {
        if (c === '\\') { i++; continue; }
        if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
    }
    const body = source.slice(decl.lastIndex, i - 1).replace(/\s+/g, ' ').trim();
    const line = source.slice(0, m.index).split('\n').length;
    if (body.length > 30) out.push({name: m[1], body, line});
  }
  return out;
}

for (const file of SELF_HOSTED) {
  const source = await read(file);
  const seen = new Map();
  for (const fn of extractFunctions(source)) {
    const key = fn.name + '\u0000' + fn.body;
    if (seen.has(key)) {
      assert.fail(
        `${file}: function ${fn.name}() has an identical duplicate body ` +
        `(lines ${seen.get(key)} and ${fn.line}) — a merge kept both copies`,
      );
    }
    seen.set(key, fn.line);
  }
}

/* ── 2. Quick Access tiles: exactly 8, and «تعهد روزانه» is NOT one of them ── */
const qa = await read('assets/js/quick-access.js');

const tilesBlock = qa.match(/var TILES = \[([\s\S]*?)\n[ \t]*\];/);
assert.ok(tilesBlock, 'quick-access.js: TILES array not found');
const tileIds = [...tilesBlock[1].matchAll(/\bid:\s*'([a-z-]+)'/g)].map((m) => m[1]);

assert.equal(tileIds.length, 8, `Quick Access must show 8 tiles (4x2), found ${tileIds.length}: ${tileIds}`);
assert.deepEqual(
  tileIds,
  ['home', 'quests', 'goals', 'health', 'workout', 'skills', 'mind', 'ai'],
  'Quick Access tile order changed unexpectedly',
);
assert.ok(
  !tileIds.includes('commitment'),
  '«تعهد روزانه» must not be a tile — it is the card that replaced «کارنامهٔ من»',
);

assert.ok(
  /data-go="magicbox"[\s\S]{0,400}تعهد روزانه/.test(qa),
  'the commitment card must replace «کارنامهٔ من» right after the magic-box card',
);
assert.ok(!/کارنامهٔ من|کارنامه من/.test(qa), '«کارنامهٔ من» must be gone from Quick Access');

/* ── 3. the commitment card keeps its data-go hook, and the tiles never do ── */
assert.ok(
  qa.includes('data-go="commitment"') || qa.includes("data-go=\\'commitment\\'") || /data-go.{0,4}commitment/.test(qa),
  'the commitment card must still carry data-go="commitment"',
);

/* ── 4. cache-busters referenced by index.html exist and are not stale-zero ── */
const index = await read('index.html');
for (const asset of ['quick-access.css', 'quick-access.js', 'commitment-daily.js']) {
  const m = index.match(new RegExp(asset.replace('.', '\\.') + '\\?v=(\\d+)'));
  assert.ok(m, `index.html must load ${asset} with a ?v= cache-buster`);
  assert.ok(Number(m[1]) >= 1, `${asset} has a zero cache-buster`);
}

console.log('PASS — merge sanity: no duplicated functions, 8 Quick Access tiles, commitment stays a card');
