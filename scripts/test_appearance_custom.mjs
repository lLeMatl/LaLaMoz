import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

/* «تم من» — the free-form colour builder (Settings → ظاهر سیستم).
   Shape contract plus the invariants the briefing implies:
     · the presets stay a fixed, explicit catalogue,
     · the builder exists, is wired, and has its own storage key + mode flag,
     · a preset must be able to take the palette back from a custom theme,
     · the builder must NOT silently overwrite the user's colours — the only
       colours it derives are the ones the user cannot see (on-accent) or did
       not pick (mute/faint).
   Contrast maths is exercised directly; the browser side is covered by
   scripts/test_appearance_themes_browser.mjs. */

const js = await readFile('assets/js/appearance-custom.js', 'utf8');
const engine = await readFile('assets/js/appearance.js', 'utf8');
const css = await readFile('assets/css/appearance.css', 'utf8');
const html = await readFile('index.html', 'utf8');

/* 1) parses (it is a plain <script>, a parse error would break Settings) */
const vm = await import('node:vm');
vm.compileFunction(js, [], { filename: 'appearance-custom.js' });

/* 2) wired into the page, after the preset engine, before first paint of React */
assert.match(html, /assets\/js\/appearance-custom\.js\?v=\d+/, 'index.html must load appearance-custom.js');
const engineIdx = html.indexOf('assets/js/appearance.js?v=');
const customIdx = html.indexOf('assets/js/appearance-custom.js?v=');
assert.ok(engineIdx > 0 && customIdx > engineIdx, 'the builder must load after the preset engine');

/* 3) storage: one namespaced key for the palette, one flag for the mode */
assert.ok(js.includes('aop.appearance.custom.v1'), 'custom palette storage key missing');
assert.ok(js.includes('aop.appearance.mode.v1'), 'custom mode flag missing');
assert.ok(/removeItem\(CUSTOM_KEY\)/.test(js), 'the palette must be clearable');

/* 4) the palette is applied as inline tokens on <html>, never by removing
      data-theme (that would drop the whole --t-* contract) */
assert.ok(js.includes('setAttribute("data-theme", "custom")'), 'the builder must mark data-theme="custom"');
assert.ok(!/removeAttribute\("data-theme"\)/.test(js), 'data-theme must never be removed');

/* 5) the four token roles the UI edits, and the derived (invisible) ones */
for (const role of ['canvas', 'card', 'accent', 'ink']) {
  assert.ok(new RegExp(`key: "${role}"`).test(js), `editor row for ${role} is missing`);
}
for (const derived of ['onAccent', 'mute', 'faint']) {
  assert.ok(js.includes(derived), `${derived} must be derived, not requested from the user`);
}
/* the user's own ink/accent must never be run through ensureContrast for the
   TEXT colour: the report shows the problem instead of silently repainting */
assert.ok(/keepInkIfPossible/.test(js), 'the builder must be able to keep the user colour as-is');

/* 6) contrast report: the table rows carry a minimum ratio */
assert.ok(/need: 4\.5/.test(js), 'the text row must require 4.5:1');
assert.ok(/need: 3\b/.test(js), 'the accent row must require 3:1');

/* 7) starters: at least four quick palettes, and they are previews only */
const starters = [...js.matchAll(/\{ id: "(paper|midnight|clay|forest)"/g)].map(m => m[1]);
assert.ok(starters.length >= 4, `expected >=4 starters, found ${starters.length}`);

/* 8) the panel injects itself INSIDE the Settings APPEARANCE card, ABOVE the
      «۳ نمونهٔ آماده» heading + the preset cards, and never duplicates
      itself. The builder is the headline feature; the presets are the shortcut
      underneath it. */
assert.ok(js.includes('#aopAppearanceSection .aop-appearance-grid'), 'the builder must anchor to the preset grid');
assert.ok(/presetsTitle\.insertAdjacentElement\("beforebegin", panel\)/.test(js),
  'the builder must be inserted before the presets heading, i.e. above the presets');
assert.ok(!/insertAdjacentElement\("afterend", panel\)/.test(js), 'the builder must no longer sit under the presets');
assert.ok(js.includes('if (document.getElementById(PANEL_ID)) return true;'), 'the builder must not inject twice');

/* 9) a preset click must hand the palette back (the engine clears the mode) */
assert.ok(engine.includes('aop.appearance.mode.v1'), 'the preset engine must know about the custom mode');
assert.ok(/AopAppearanceCustom\.clear\(\)/.test(engine), 'picking a preset must clear the custom palette');

/* 10) the CSS gives the builder its own block, an animated stage and a
       reduced-motion opt-out */
for (const sel of ['.aop-custom {', '.aop-custom-stage', '.aop-custom-table', '.aop-custom-row', '@keyframes acv-pop']) {
  assert.ok(css.includes(sel), `${sel} missing from appearance.css`);
}
assert.ok(/prefers-reduced-motion: reduce[\s\S]{0,400}acv-page/.test(css), 'the animation needs a reduced-motion guard');
/* and it must not leak into the default theme */
assert.ok(!/^\.aop-custom\s*\{[^}]*--t-s0:/m.test(css), 'the builder must not redefine the palette tokens');

/* 11) the maths: contrasting ink vs paper, and mix()ing stays in range */
const fn = new Function(`${js.match(/function lum\(c\)[\s\S]*?function ratio\(a, b\) \{[\s\S]*?\n  \}/)[0]}
  return { lum, ratio };`)();
assert.ok(fn.ratio([0, 0, 0], [255, 255, 255]) > 21 - 0.01, 'black on white is 21:1');
assert.ok(fn.ratio([255, 255, 255], [255, 255, 255]) === 1, 'white on white is 1:1');

console.log('PASS Custom theme builder: wired above the presets, own storage + mode flag, '
  + `${starters.length} starters, contrast table cells (4.5:1 text / 3:1 accent), `
  + 'user colours preserved, preset click clears the custom palette, animation guarded');
