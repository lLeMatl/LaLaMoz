/* Pure geometry, selection logic, and static contract checks for the
   six-dimensional interactive growth radar (`assets/js/growth-radar.js`).
   No browser required — runs in CI's pre-install `Node tests — ESM` step. */
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const jsSrc = await readFile(new URL('../assets/js/growth-radar.js', import.meta.url), 'utf8');
/* Load the browser UMD script via Function in the current realm so it keeps the
   same Array prototype (for assert/strict) and works identically whether or not
   CI writes a temporary `package.json` with `"type": "module"`. */
const fakeWindow = {};
const fakeModule = { exports: {} };
vm.runInThisContext(`(function (window, globalThis, module, exports) {\n${jsSrc}\n})`, { filename: 'growth-radar.js' })(
  fakeWindow,
  fakeWindow,
  fakeModule,
  fakeModule.exports,
);
const radar = fakeWindow.AOPGrowthRadar || fakeModule.exports;

const AXES = ['mind', 'health', 'work', 'relationships', 'habits', 'wellbeing'];
const cfg = radar.DEFAULT_CONFIG;

/* ── 1. Exact 60-degree hexagonal symmetry ── */
assert.equal(AXES.length, 6);
for (let i = 0; i < 6; i++) {
  const expected = -Math.PI / 2 + i * (Math.PI / 3);
  assert.ok(Math.abs(radar.axisAngle(i, 6) - expected) < 1e-12, `axis ${i} must sit at ${-90 + i * 60}°`);
}
const top = radar.polarPoint(cfg.center, cfg.center, cfg.outerRadius, radar.axisAngle(0, 6));
const bottom = radar.polarPoint(cfg.center, cfg.center, cfg.outerRadius, radar.axisAngle(3, 6));
assert.ok(Math.abs(top.x - cfg.center) < 1e-9 && Math.abs(top.y - (cfg.center - cfg.outerRadius)) < 1e-9, 'axis 0 points straight up');
assert.ok(Math.abs(bottom.x - cfg.center) < 1e-9 && Math.abs(bottom.y - (cfg.center + cfg.outerRadius)) < 1e-9, 'axis 3 points straight down');

/* ── 2. Independent multi-select & normalization (canonical string[] order) ── */
assert.deepEqual(radar.normalizeSelection(['wellbeing', 'mind', 'mind', 'bogus', null, 42], AXES), ['mind', 'wellbeing']);
assert.deepEqual(radar.normalizeSelection(null, AXES), []);

let sel = [];
sel = radar.toggleSelection(sel, 'mind', AXES);
assert.deepEqual(sel, ['mind'], 'select 1');
sel = radar.toggleSelection(sel, 'work', AXES);
assert.deepEqual(sel, ['mind', 'work'], 'select 2 keeps first');
sel = radar.toggleSelection(sel, 'habits', AXES);
assert.deepEqual(sel, ['mind', 'work', 'habits'], 'select 3 keeps prior two');
for (const id of ['health', 'relationships', 'wellbeing']) sel = radar.toggleSelection(sel, id, AXES);
assert.deepEqual(sel, AXES, 'select all 6 in canonical order');
sel = radar.toggleSelection(sel, 'work', AXES);
assert.deepEqual(sel, ['mind', 'health', 'relationships', 'habits', 'wellbeing'], 'deselect removes only target');
sel = radar.toggleSelection(sel, 'unknown-axis', AXES);
assert.equal(sel.length, 5, 'unknown axis id is ignored safely');

/* ── 3. Binary radii (no arbitrary numeric scores) & non-degenerate polygons ── */
for (const subset of [[], ['mind'], ['mind', 'relationships'], ['mind', 'work', 'habits'], AXES]) {
  const radii = radar.targetRadiiFor(AXES, subset, cfg);
  assert.equal(radii.length, 6);
  for (let i = 0; i < 6; i++) {
    assert.equal(radii[i], subset.includes(AXES[i]) ? cfg.selectedRatio : cfg.unselectedRatio);
  }
  const pts = radar.buildPolygonPoints(radii, cfg).split(' ').map((pair) => pair.split(',').map(Number));
  assert.equal(pts.length, 6, 'polygon always emits 6 vertices');
  // Shoelace area must remain strictly positive even for 0, 1, or 2 opposite axes
  let area2 = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    area2 += x1 * y2 - x2 * y1;
  }
  assert.ok(Math.abs(area2) / 2 > 1000, `polygon stays visible & non-degenerate for ${subset.length} selected`);
}

/* ── 4. Exact-fit hexagonal sector wedges (never protrude outside outer hexagon) ── */
const apothem = cfg.outerRadius * Math.cos(Math.PI / 6);
for (let i = 0; i < 6; i++) {
  const verts = radar.buildHexWedgePoints(i, 6, cfg).split(' ').map((pair) => pair.split(',').map(Number));
  assert.equal(verts.length, 4, 'each hexagonal wedge is a 4-point kite');
  const dCenter = Math.hypot(verts[0][0] - cfg.center, verts[0][1] - cfg.center);
  const dPrev = Math.hypot(verts[1][0] - cfg.center, verts[1][1] - cfg.center);
  const dVert = Math.hypot(verts[2][0] - cfg.center, verts[2][1] - cfg.center);
  const dNext = Math.hypot(verts[3][0] - cfg.center, verts[3][1] - cfg.center);
  assert.ok(dCenter < 0.05);
  assert.ok(Math.abs(dPrev - apothem) < 0.1, `wedge ${i} prev midpoint sits on hex apothem`);
  assert.ok(Math.abs(dVert - cfg.outerRadius) < 0.1, `wedge ${i} tip sits on outer vertex`);
  assert.ok(Math.abs(dNext - apothem) < 0.1, `wedge ${i} next midpoint sits on hex apothem`);
}

/* ── 5. Hit-testing all 6 radial sectors ── */
for (let i = 0; i < 6; i++) {
  const a = radar.axisAngle(i, 6);
  const dx = Math.cos(a) * cfg.medallionRadius;
  const dy = Math.sin(a) * cfg.medallionRadius;
  assert.equal(radar.hitTestAxis(dx, dy, 6, cfg), i, `hitTest resolves medallion ${i}`);
}
assert.equal(radar.hitTestAxis(0, 0, 6, cfg), -1, 'dead center returns -1');
assert.equal(radar.hitTestAxis(999, 0, 6, cfg), -1, 'outside radar returns -1');

/* ── 6. Smooth interpolation & clean settle (interruption-safe) ── */
const from = [0.25, 0.25, 0.25, 0.25, 0.25, 0.25];
const to = [0.96, 0.25, 0.96, 0.25, 0.25, 0.25];
const mid = radar.stepRadii(from, to, 0.5);
assert.equal(mid.settled, false);
assert.ok(mid.radii[0] > 0.25 && mid.radii[0] < 0.96, 'mid-flight axis interpolates monotonically');
assert.equal(mid.radii[1], 0.25, 'unchanged axis stays still');
const done = radar.stepRadii(mid.radii, to, 1);
assert.equal(done.settled, true);
assert.deepEqual(done.radii, to);

/* ── 7. Static security, CSP & CSS contract checks ── */
const jsCode = jsSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
assert.doesNotMatch(jsCode, /\binnerHTML\b|\bouterHTML\b|\beval\s*\(|\bnew Function\b/, 'growth-radar.js must be DOM-safe & CSP-clean');
assert.match(jsSrc, /^\/\/ @ts-check/m, 'growth-radar.js keeps JSDoc type checking enabled');

const cssSrc = await readFile(new URL('../assets/css/growth-radar.css', import.meta.url), 'utf8');
assert.doesNotMatch(cssSrc, /!important/, 'growth-radar.css must not use !important');
assert.doesNotMatch(cssSrc, /transition\s*:\s*all\b/, 'growth-radar.css must not use transition: all');
assert.match(cssSrc, /prefers-reduced-motion:\s*reduce/, 'growth-radar.css honors prefers-reduced-motion');

const htmlSrc = await readFile(new URL('../aop-entry.html', import.meta.url), 'utf8');
assert.match(htmlSrc, /\.\/assets\/js\/growth-radar\.js\?v=\d+/, 'aop-entry.html loads cache-busted growth-radar.js');
assert.match(htmlSrc, /\.\/assets\/css\/growth-radar\.css\?v=\d+/, 'aop-entry.html loads cache-busted growth-radar.css');
assert.match(htmlSrc, /id="gameFocusRadar"[^>]*aria-hidden="true"/, 'radar SVG host stays aria-hidden to prevent duplicate focusable controls');

console.log('growth radar unit & contract checks: PASS — 60° symmetry, 0..6 binary polygons, exact hex wedges, interpolation, hit-test, CSP & CSS hygiene.');
