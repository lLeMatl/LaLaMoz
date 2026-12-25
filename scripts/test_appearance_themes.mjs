import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

/* APPEARANCE engine contract (Settings → ظاهر سیستم).
   The engine is a plain browser script, so this test guards its *shape* and the
   invariants that a refactor could silently break. The visual/contrast side is
   covered by scripts/test_system_palette.mjs. */

const js = await readFile('assets/js/appearance.js', 'utf8');
const css = await readFile('assets/css/appearance.css', 'utf8');
const html = await readFile('index.html', 'utf8');

/* 1) syntax: the file is loaded synchronously in <head>, a parse error would
   blank the whole app, so fail loudly here */
await import('node:vm').then(async ({ default: vm }) => {
  vm.compileFunction(js, [], { filename: 'appearance.js' });
});

/* 2) the shipped presets, with their exact palette swatches
      (sage/navy/dawn + samurai/ninja + Achaemenid palette).
      ninja («شب زغالی») is the DEFAULT theme since 2026-12-09, so it must be
      the first card and it must also be the palette behind [data-theme=system]. */
const PRESETS = [
  { id: 'ninja', swatches: ['#9FC6D8', '#151B21', '#0B0D10'] },
  { id: 'sage', swatches: ['#A8B5A0', '#C7D3C1', '#F2F5EF', '#FAFAF7'] },
  { id: 'navy', swatches: ['#24344D', '#FCF3B2'] },
  { id: 'dawn' },
  { id: 'samurai', swatches: ['#A3312A', '#FBF7EE'] },
  { id: 'achaemenid', swatches: ['#F3EBDD', '#235B8F', '#1B7775', '#76500A'] },
];
for (const p of PRESETS) {
  assert.ok(js.includes(`id: "${p.id}"`), `preset ${p.id} is missing from the engine`);
  assert.ok(css.includes(`html[data-theme="${p.id}"]`), `preset ${p.id} has no palette block`);
  for (const swatch of p.swatches || []) {
    assert.ok(js.toUpperCase().includes(swatch), `preset ${p.id} is missing swatch ${swatch}`);
  }
}
/* Keep theme-only component styling exhaustive: newly added light palettes
   must not inherit the dark hero image or heavy default card shadow. */
for (const id of ['sage', 'dawn', 'samurai', 'achaemenid']) {
  assert.ok(css.includes(`html[data-theme="${id}"] .aop-hero-bg`), `${id} hero image needs the light-theme treatment`);
  assert.ok(css.includes(`html[data-theme="${id}"] .frame`), `${id} frame needs the light-theme shadow treatment`);
}

/* the first preset IS the default: one palette, two declarations */
assert.equal((js.match(/id: "ninja"/g) || []).length, 1, 'ninja must be declared exactly once');
const firstPreset = js.slice(js.indexOf('var THEMES = ['), js.indexOf('id: "sage"'));
assert.ok(/id: "ninja"/.test(firstPreset), 'ninja must be the first preset card (the default)');

/* 3) exactly six presets — additions should be deliberate and tested */
const ids = [...js.matchAll(/id: "(sage|navy|dawn|samurai|ninja|achaemenid)",\s*\n\s*name:/g)].map(m => m[1]);
assert.equal(ids.length, 6, `expected 6 presets, found ${ids.length}: ${ids.join(', ')}`);

/* 3b) the DEFAULT (no saved theme) must be the ninja palette, not the old
      blue shell: every token the shell paints with comes from that block. */
function blockOf(id) {
  const start = css.indexOf(`html[data-theme="${id}"] {`);
  assert.ok(start >= 0, `missing html[data-theme="${id}"] block`);
  return css.slice(start, css.indexOf('\n}', start));
}
const systemBlock = blockOf('system');
const ninjaBlock = blockOf('ninja');
for (const token of ['--t-s0', '--t-s1', '--t-s2', '--t-s3', '--t-s4', '--t-line', '--t-line2',
  '--t-ink', '--t-mute', '--t-faint', '--t-on-accent', '--accent', '--gold', '--danger', '--success']) {
  const grab = (block) => {
    const m = block.match(new RegExp(`${token}\\s*:\\s*([^;]+);`));
    assert.ok(m, `${token} missing from a theme block`);
    return m[1].replace(/\s*!important\s*/, '').trim().toLowerCase();
  };
  assert.equal(grab(systemBlock), grab(ninjaBlock), `default theme and ninja disagree on ${token}`);
}
assert.ok(/--accent:\s*#9fc6d8/.test(systemBlock), 'the default accent must be katana steel #9FC6D8');
assert.ok(/--primary-fill:\s*var\(--accent\)/.test(systemBlock),
  'the default primary fill must be the steel accent, not a saturated cyan bar');
/* the default and legacy-custom-accent maps in the engine must agree */
assert.ok(/cyan: "#9FC6D8"/.test(js), 'the shell accent map must resolve "cyan" to the steel palette');

/* 4) persistence: one namespaced key, "system" clears it */
assert.ok(js.includes('aop.appearance.v1'), 'storage key missing');
assert.ok(/id === "system"[^\n]*removeItem/.test(js) || /removeItem\(KEY\)/.test(js), 'system must clear the saved theme');

/* 5) the engine must never remove data-theme: the token layer needs it */
assert.ok(!/removeAttribute\("data-theme"\)/.test(js), 'data-theme must not be removed (it would drop every --t-* token)');

/* 6) public surface used by the app and by the chart helpers */
for (const api of ['apply', 'get', 'list', 'refresh', 'color', 'legible', 'syncAppAccent']) {
  assert.ok(new RegExp(`${api}:`).test(js), `window.AopAppearance.${api} is missing`);
}
assert.ok(js.includes('window.AopAppearance = {'), 'window.AopAppearance is not exported');

/* 7) the app's own accent (cyan/blue/gold) must still work when no theme is set */
for (const key of ['cyan', 'blue', 'gold']) {
  assert.ok(js.includes(`${key}: "#`), `APP_ACCENT.${key} missing`);
}

/* 8) the script must be wired before first paint, and the CSS after the shell */
assert.ok(html.includes('./assets/js/appearance.js?v='), 'index.html must load appearance.js');
const cssIdx = html.indexOf('./assets/css/appearance.css');
const shadowIdx = html.indexOf('./assets/css/system-shadow.css');
assert.ok(cssIdx > shadowIdx, 'appearance.css must load after system-shadow.css so it can win with tokens');

/* 9) the panel is injected into the real Settings page, not a dialog */
assert.ok(js.includes('findAppearanceAnchor'), 'settings anchor lookup missing');
assert.ok(!/querySelector\('\[role="dialog"\]'\)/.test(js), 'must not target a dialog (Settings is a page)');

console.log(`PASS Appearance engine: ${ids.length} presets (${ids.join('/')}), ninja is the default, system==ninja tokens, exact swatches, single storage key, no data-theme removal, full public API, wired before first paint`);
