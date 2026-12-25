import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

/* System/shadow palette contract.
   The colours used to be raw literals inside system-shadow.css. They are now
   design tokens declared once in appearance.css and only *aliased* by
   system-shadow.css, so this test checks both halves:
     1. system-shadow.css must not reintroduce a hard-coded brand colour,
     2. every theme's ink/mute/accent must clear WCAG AA on every surface step. */

const shadow = await readFile('assets/css/system-shadow.css', 'utf8');
const appearance = await readFile('assets/css/appearance.css', 'utf8');

function luminance(hex) {
  const a = hex.replace('#', '').match(/../g).map(v => parseInt(v, 16) / 255)
    .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return a[0] * 0.2126 + a[1] * 0.7152 + a[2] * 0.0722;
}
function contrast(a, b) {
  const v = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (v[1] + 0.05) / (v[0] + 0.05);
}

/* 1) no new literal brand colours in the shadow layer */
const BRAND_HEXES = ['#3be8ff', '#4f8bff', '#f2b33d', '#7cc7ee', '#ff4d6d', '#34d399'];
for (const hex of BRAND_HEXES) {
  assert.ok(!shadow.toLowerCase().includes(hex), `${hex} must come from a token, not system-shadow.css`);
}
/* and no self-referential custom properties anywhere (they silently resolve to
   nothing and blank the whole palette) */
for (const file of ['assets/css/system-shadow.css', 'assets/css/appearance.css', 'assets/css/app.css']) {
  const css = await readFile(file, 'utf8');
  const broken = [...css.matchAll(/(--[a-z0-9-]+)\s*:\s*var\(\1\)/g)].map(m => m[0]);
  assert.deepEqual(broken, [], `${file} has self-referential custom properties`);
}

/* 2) parse the four theme blocks out of appearance.css */
function themeTokens(id) {
  const start = appearance.indexOf(`html[data-theme="${id}"] {`);
  assert.ok(start >= 0, `missing html[data-theme="${id}"] block`);
  const body = appearance.slice(start, appearance.indexOf('\n}', start));
  const grab = (prop, fallback) => {
    const m = body.match(new RegExp(`--${prop}\\s*:\\s*(#[0-9a-fA-F]{6})`));
    if (!m) {
      assert.ok(fallback, `theme ${id} is missing --${prop}`);
      return fallback;
    }
    return m[1];
  };
  const tokens = {
    s0: grab('t-s0'), s1: grab('t-s1'), s2: grab('t-s2'), s3: grab('t-s3'), s4: grab('t-s4'),
    ink: grab('t-ink'), mute: grab('t-mute'),
    /* the system theme keeps the app accent (user choice), the three presets
       pin their own */
    accent: grab('accent', '#3be8ff'),
    gold: grab('gold', '#f2b33d'), violet: grab('shadow-violet', '#a99be8'), onAccent: grab('t-on-accent'),
  };
  return tokens;
}

/* every shipped preset must pass the same contrast gate — adding a preset
   without adding it here is how a 2.9:1 theme would ship unnoticed. */
const THEMES = ['system', 'sage', 'navy', 'dawn', 'samurai', 'ninja', 'achaemenid'];
const seen = [];
for (const id of THEMES) {
  const t = themeTokens(id);
  const surfaces = [t.s0, t.s1, t.s2, t.s3, t.s4];
  for (const surface of surfaces) {
    for (const key of ['ink', 'mute', 'accent', 'gold', 'violet']) {
      const ratio = contrast(t[key], surface);
      assert.ok(ratio >= 4.5, `${id}: ${key} ${t[key]} on ${surface} is ${ratio.toFixed(2)}:1 (needs 4.5)`);
      seen.push(ratio);
    }
    /* on-accent is the text drawn ON a solid accent fill */
    const onAccent = contrast(t.onAccent, t.accent);
    assert.ok(onAccent >= 4.5, `${id}: on-accent ${t.onAccent} on accent ${t.accent} is ${onAccent.toFixed(2)}:1`);
  }
}

/* Theme-aware modules must not retain fixed legacy cyan/gold/danger accents.
   They read semantic RGB tokens so a palette switch recolours states together. */
for (const file of ['assets/css/app.css', 'assets/css/workout.css', 'assets/css/start-choice.css',
  'assets/css/quick-access.css', 'assets/css/commitment.css']) {
  const source = await readFile(file, 'utf8');
  assert.doesNotMatch(source, /rgba\(\s*(?:54\s*,\s*205\s*,\s*230|242\s*,\s*179\s*,\s*61|255\s*,\s*209\s*,\s*102|255\s*,\s*77\s*,\s*109|42\s*,\s*59\s*,\s*95)\s*,/i,
    `${file} has a fixed accent/status color instead of theme tokens`);
}

/* 3) every preset is still shipped and the file is wired into the page */
for (const id of ['sage', 'navy', 'dawn', 'samurai', 'ninja', 'achaemenid']) {
  assert.ok(appearance.includes(`html[data-theme="${id}"]`), `theme ${id} missing`);
}
/* The ?v= number must be free to move: pinning it here once let a real
   cache-busting miss ship (users kept the old appearance.js and the theme
   picker never appeared). Assert the file is loaded, not its version. */
for (const file of ['index.html', 'aop-entry.html']) {
  const html = await readFile(file, 'utf8');
  assert.match(html, /assets\/css\/system-shadow\.css\?v=\d+/, `${file} must load system-shadow.css`);
  /* the entry page is the pre-app shell and keeps its own palette */
  if (file === 'index.html') {
    assert.match(html, /assets\/css\/appearance\.css\?v=\d+/, `${file} must load appearance.css`);
  }
}

const worst = Math.min(...seen);
console.log(`PASS Theme palette: ${THEMES.length} themes (${THEMES.join('/')}), ${THEMES.length * 5 * 5} text pairs >=4.5:1 (worst ${worst.toFixed(2)}:1), on-accent >=4.5:1, no literal brand colours in system-shadow.css`);
