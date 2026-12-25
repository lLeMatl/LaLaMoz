/* Skeleton Loading — the loading language of the platform.
   ---------------------------------------------------------------------------
   Two things are verified, because both shipped broken in other projects:

   1) The shell (index.html): every first paint is a *skeleton of the page*, not
      an empty gutter — the header buttons and the main cards have stand-ins,
      the geometry is hidden from assistive tech, the one live sentence still
      explains the wait, and the skeleton is a child of #root so React's mount
      replaces it (no leftover overlay over real content).
   2) The runtime layer (assets/js/skeleton.js + skeleton.css): the helper is
      inert without storage, deep links paint the right screen shape, and every
      skeleton animation is switched off under prefers-reduced-motion.

   Run: node scripts/test_skeleton.mjs   (jsdom is optional; the helper is also
   exercised through a tiny stub when jsdom is not installed, in which case the
   DOM half is reported as SKIPPED instead of passing silently.)
*/
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const ROOT = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8');
const html = read('index.html');
const css = read('assets/css/skeleton.css');
const js = read('assets/js/skeleton.js');
const jsCode = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* ── 1) the pre-paint shell ─────────────────────────────────────────────── */
assert.match(html, /<link rel="stylesheet" href="\.\/assets\/css\/skeleton\.css\?v=\d+" \/>/, 'skeleton.css must be linked from the shell');
assert.match(html, /<script src="\.\/assets\/js\/skeleton\.js\?v=\d+" defer><\/script>/, 'skeleton.js must be loaded (deferred)');
assert.match(html, /id="aop-skeleton"/, 'the pre-paint skeleton shell is missing');
assert.match(html, /<div class="aop-skel"[^>]*id="aop-skeleton"[^>]*aria-hidden="true"|id="aop-skeleton"[\s\S]{0,80}aria-hidden="true"/, 'skeleton geometry must be aria-hidden');

const rootBlock = /<div id="root">([\s\S]*?)<\/div>\s*<\/div>\s*<script>/.exec(html);
assert.ok(rootBlock, '#root block not found');
const rootMarkup = rootBlock[1];
assert.ok(rootMarkup.includes('id="aop-skeleton"'), 'skeleton must be inside #root so the mount replaces it');
assert.ok(rootMarkup.includes('id="aop-boot"'), 'boot card must stay inside #root');
assert.ok(/class="aop-skel-header"/.test(rootMarkup), 'header skeleton missing');
for (const cls of ['aop-sk--menu', 'aop-sk--chat', 'aop-sk--voice']) {
  assert.ok(rootMarkup.includes(cls), 'header button stand-in missing: ' + cls);
}
assert.ok((rootMarkup.match(/aop-skel-card/g) || []).length >= 3, 'main cards need skeleton stand-ins');
assert.ok((rootMarkup.match(/class="aop-sk /g) || []).length >= 20, 'not enough skeleton blocks to read as a page');
/* The loading sentence has to remain real text + a live region. */
assert.match(rootMarkup, /id="aop-boot"[^>]*role="status"[^>]*aria-live="polite"/, 'live loading status missing');
assert.match(rootMarkup, /در حال آماده‌سازی/, 'the loading sentence is missing');
assert.match(rootMarkup, /تلاش دوباره/, 'recovery link missing from the boot card');

/* ── 2) the stylesheet contract ─────────────────────────────────────────── */
assert.match(css, /@keyframes aop-skel-sweep/, 'the shimmer keyframes are missing');
assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]{0,200}\.aop-sk \{ animation: none/, 'skeletons must stop animating under prefers-reduced-motion');
assert.match(css, /var\(--t-s0/, 'skeleton surfaces must come from the appearance tokens (theme-safe)');
/* Colours may only appear as a fallback inside var(--token, #hex); a bare hex
   would ignore the APPEARANCE theme. */
const cssWithoutVarFallbacks = css.replace(/var\(--[a-z0-9-]+\s*,\s*#[0-9a-f]{3,8}\s*\)/gi, 'var(--tok)');
assert.doesNotMatch(cssWithoutVarFallbacks, /#[0-9a-f]{3,8}\b/i, 'skeleton.css must not hard-code colours outside a token fallback');
/* No rule may clip a real element: overflow:hidden here would hide a defect. */
assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /overflow:\s*hidden/, 'skeletons must never hide defects with overflow:hidden');

/* The card frame must exist under the name the markup (and the runtime layer)
   actually uses. This rule once shipped as `.aop-sk-card` — one letter short —
   so no card ever got its frame, padding, radius or column gap: the bars sat
   flush against the page edge and the "page" painted as a ragged pile. */
assert.match(css, /(^|[\s}])\.aop-skel-card\s*\{[^}]*display:\s*flex/, 'the .aop-skel-card frame rule is missing (name typo?) — skeleton cards lose padding/border/gap');
assert.match(css, /(^|[\s}])\.aop-skel-card\s*\{[^}]*padding:\s*var\(--skel-card-pad\)/, 'the card frame must keep its padding');
assert.doesNotMatch(css, /\.aop-sk-card[\s,{:]/, 'stray `.aop-sk-card` selector: the card class is `.aop-skel-card`');

/* The mobile hero must read like the real one: copy → actions → KPIs. */
assert.match(css, /\.aop-skel-hero-row\s*\{\s*display:\s*contents/, 'the phone hero must dissolve its row wrapper to re-order copy/actions/KPIs');
assert.match(css, /\.aop-skel-hero-copy\s*\{\s*order:\s*1[;\s}]/, 'hero copy must come first on a phone');
assert.match(css, /\.aop-skel-actions\s*\{\s*order:\s*2[;\s}]/, 'the action row must sit between the copy and the KPIs on a phone');
assert.match(css, /\.aop-skel-kpis\s*\{\s*order:\s*3[;\s}]/, 'the KPI trio must come last on a phone');
/* Explicit column counts (no `auto-fit` floor) so no breakpoint leaves an
   orphan tile or a two-column strip on a phone. */
assert.doesNotMatch(css, /\.aop-skel-checkin-grid\s*\{[^}]*auto-fit/, 'the check-in strip must use explicit column counts, not auto-fit');

/* ── 3) the runtime helper contract ────────────────────────────────────── */
assert.doesNotMatch(jsCode, /localStorage|sessionStorage/, 'the skeleton helper must not read or write storage');
assert.doesNotMatch(jsCode, /<script|innerHTML\s*=|insertAdjacentHTML/, 'the helper must not inject markup from strings');
assert.match(jsCode, /aop:skeleton-mark/, 'the mark integration point is missing');
assert.match(jsCode, /aop:skeleton-release/, 'the release integration point is missing');
assert.match(jsCode, /prefers-reduced-motion/, 'the helper must know about reduced motion');
assert.match(jsCode, /SHOW_AFTER_MS/, 'the "only if perceivable" delay is missing');
assert.doesNotMatch(jsCode, /aop-boot['"]?\)\.remove|#aop-boot['"]\)\.remove/, 'the skeleton layer must not remove the boot card');

/* ── 4) DOM behaviour (jsdom when available) ────────────────────────────── */
let JSDOM = null;
for (const base of [process.env.AOP_JSDOM_DIR, '.cache-browser', '/tmp/jsd', '/tmp', '.']) {
  if (!base) continue;
  try { ({ JSDOM } = createRequire(new URL('noop.js', new URL(String(base).startsWith('/') ? 'file://' + base + '/' : ROOT + base + '/')).href)('jsdom')); break; } catch { /* next */ }
}
if (!JSDOM) {
  console.log('skeleton: DOM behaviour SKIPPED (jsdom not installed)');
} else {
  const dom = new JSDOM('<!doctype html><html lang="fa" dir="rtl"><head></head><body></body></html>', {
    url: 'https://example.test/index.html#/stats',
    runScripts: 'outside-only',
  });
  const w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  /* Run the helper as a page script so `document`/`window` resolve exactly as in
     the browser (the file has no exports and expects a real document). */
  w.eval(js + '\n//# sourceURL=skeleton.js');
  const A = w.AOP.Skeleton;
  assert.ok(A, 'AOP.Skeleton was not published');
  for (const fn of ['mark', 'release', 'template', 'html', 'shapeOf']) assert.equal(typeof A[fn], 'function', fn + ' missing');
  assert.equal(A.shapeOf('#/stats'), 'stats');
  assert.equal(A.shapeOf('#/workout/plan'), 'workout');
  assert.equal(A.shapeOf('#/magicbox'), 'magicbox');
  assert.equal(A.shapeOf(''), 'home');
  assert.equal(A.shapeOf('#/nonsense'), 'home', 'unknown routes fall back to the home shape');
  const tpl = A.template('stats');
  assert.equal(tpl.getAttribute('aria-hidden'), 'true');
  assert.ok(tpl.querySelectorAll('.aop-sk').length >= 6, 'stats skeleton is empty');
  assert.ok(A.html('workout').includes('aop-sk--thumb'), 'the workout skeleton string is missing cards');
  /* mark → only after the perceivable delay; release always clears. */
  const box = w.document.createElement('div');
  A.mark(box);
  assert.equal(box.getAttribute('aria-busy'), 'true');
  assert.equal(box.classList.contains('is-skeleton'), false, 'skeleton must not flash instantly');
  A.release(box);
  assert.equal(box.getAttribute('aria-busy'), null);
  console.log('skeleton: DOM behaviour OK');
}

console.log('skeleton loading: OK — shell, stylesheet, helper and runtime contract verified');
