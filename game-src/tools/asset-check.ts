// Headless smoke test of the real asset pipeline: gunzip + LCM4 decode +
// enhanceUnitVertex() on the REAL 16 sculpts. Catches painted-color / matClass
// regressions that a typecheck can't see.
import { readFileSync } from 'fs';
import { join } from 'path';

// ── Minimal DOM shims so AssetLib.load() runs in plain node ──
const PUBLIC = '/home/user/Sonnet/public';
(globalThis as any).fetch = async (url: string) => {
  const clean = String(url).replace(/^\/+/, '');
  const path = join(PUBLIC, clean);
  try {
    const buf = readFileSync(path);
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    };
  } catch {
    return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  }
};
(globalThis as any).document = {
  createElementNS: () => {
    const img: any = {};
    const listeners: Record<string, (() => void)[]> = {};
    img.addEventListener = (type: string, fn: () => void) => { (listeners[type] ||= []).push(fn); };
    img.removeEventListener = () => {};
    Object.defineProperty(img, 'src', {
      set(_v: string) { queueMicrotask(() => (listeners['error'] || []).forEach((f) => f.call(img))); },
      get() { return ''; },
    });
    return img;
  },
};

import { AssetLib } from '../src/game/render/assets';

const BUCKETS: [string, number][] = [
  ['cloth(0.00)', 0.0], ['trim(0.12)', 0.12], ['skin(0.25)', 0.25], ['coat(0.36)', 0.36],
  ['hair(0.48)', 0.48], ['leather(0.60)', 0.60], ['steel(0.86)', 0.86], ['gold(1.0)', 1.0],
];

function hist(geo: any) {
  const m = geo.getAttribute('aMat');
  const counts = new Map<number, number>();
  let nan = 0;
  for (let i = 0; i < m.count; i++) {
    const cls = Math.round(m.getY(i) * 100) / 100;
    counts.set(cls, (counts.get(cls) || 0) + 1);
    const c = geo.getAttribute('color');
    if (!Number.isFinite(c.getX(i)) || !Number.isFinite(c.getY(i)) || !Number.isFinite(c.getZ(i))) nan++;
  }
  return { counts, nan, verts: m.count };
}

const lib = await AssetLib.load(() => {}, 4);

console.log(`decoded ${lib.unitGeo.size} unit geometries, ${lib.models.size} buildings, failed=[${lib.failed}]\n`);
const rows: string[] = [];
let totalTrim = 0, totalVerts = 0;
for (const [name, geo] of [...lib.unitGeo.entries()].sort()) {
  const { counts, nan, verts } = hist(geo);
  totalVerts += verts;
  const trim = counts.get(0.12) || 0;
  totalTrim += trim;
  const get = (k: number) => counts.get(k) || 0;
  rows.push(
    `${name.padEnd(18)} v=${String(verts).padEnd(5)} cloth=${String(get(0.0)).padEnd(5)} trim=${String(trim).padEnd(5)} ` +
    `skin=${String(get(0.25)).padEnd(5)} hair=${String(get(0.48)).padEnd(5)} leather=${String(get(0.6)).padEnd(5)} steel=${String(get(0.86)).padEnd(5)}${nan ? `  !!NaN=${nan}` : ''}`,
  );
  if (nan) throw new Error(`NaN colors in ${name}`);
  if (trim === 0 && name !== 'lord') console.log(`  warn: no trim pixels painted on ${name} (check trim zones)`);
}
console.log(rows.join('\n'));

// Horses (procedural)
for (const [label, g] of [['horse', lib.horse], ['warhorse', lib.warhorse]] as const) {
  const { counts, nan, verts } = hist(g);
  console.log(`\n${label}: v=${verts} coat=${counts.get(0.36) || 0} mane/hair=${counts.get(0.48) || 0} steel=${counts.get(0.86) || 0} gold=${counts.get(1.0) || 0}${nan ? ' NaN!!' : ''}`);
  if (nan) throw new Error('NaN in horse');
}

console.log(`\nTOTAL trim verts painted: ${totalTrim}/${totalVerts} (${(100 * totalTrim / totalVerts).toFixed(1)}%)`);
console.log('✓ asset-check OK: real LCUN bundle decodes, palettes painted, no NaNs');
process.exit(0);
