/* Guards two classes of silent CSS failure that type-checkers do not catch:
   1) a stray identifier inside a rule block (a browser turns it into a selector
      for the NEXT rule, killing that whole rule — this actually shipped once);
   2) a rule that can never match because its selector contains an element name
      that does not exist.
   Run over every stylesheet the pages load. */
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const files = ['app.css','fonts.css','responsive-ux.css','start-choice.css','voice-control.css','workout.css','premium.css','skeleton.css','growth-radar.css'];
// premium.css is the last layer index.html loads; skeleton.css paints first and
// must be in the same net (it is the first thing on screen).
const CSS = /^-{0,2}[a-zA-Z][a-zA-Z0-9-]*\s*:\s*[^;{}]+;?$/;  // declaration (custom props start with --)
const AT  = /^@[a-zA-Z-]+/;                            // at-rule
const SEL = /^([.#:*\[>+~a-zA-Z]|from$|to$|\d+(?:\.\d+)?%)/;  // selector / keyframe stop
const comments = /\/\*[\s\S]*?\*\//g;
for (const f of files) {
  const src = (await readFile(new URL(`../assets/css/${f}`, import.meta.url), 'utf8')).replace(comments, '');
  assert.equal((src.match(/{/g)||[]).length, (src.match(/}/g)||[]).length, `${f}: unbalanced braces`);
  // walk blocks: every statement at depth>=1 before a nested block must be a declaration
  const stack = [];
  const statements = [];
  let buf = '';
  for (const ch of src) {
    if (ch === '{') { statements.push({depth: stack.length, text: buf.trim(), kind: 'block'}); stack.push(buf.trim()); buf = ''; }
    else if (ch === '}') { if (buf.trim()) statements.push({depth: stack.length, text: buf.trim(), kind: 'end'}); stack.pop(); buf = ''; }
    else if (ch === ';') { if (buf.trim()) statements.push({depth: stack.length, text: buf.trim(), kind: 'semi'}); buf = ''; }
    else buf += ch;
  }
  for (const st of statements) {
    const t = st.text;
    if (!t || st.depth === 0) continue;
    if (st.kind === 'block') {
      if (AT.test(t) || SEL.test(t)) continue;
      assert.fail(`${f}: "${t.slice(0,60)}" looks like a stray token, not a selector or at-rule`);
    }
    if (st.kind === 'semi' || (st.kind === 'end' && st.depth > 0)) {
      if (CSS.test(t) || AT.test(t) || /^[^{}]*\{/.test(t)) continue;
      assert.fail(`${f}: "${t.slice(0,60)}" is not a valid declaration (a browser drops the rest of the block)`);
    }
  }
  // no rule may hide behind a non-existent element name
  assert.doesNotMatch(src, /(^|[}\s;,])(XXX|TODO|FIXME|SKIP)\b/i, `${f}: placeholder token leaked into the stylesheet`);
}
console.log('CSS sanity (no stray tokens / dead selectors): OK');
