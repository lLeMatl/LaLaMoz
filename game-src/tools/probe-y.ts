// Probe: where does assassin/swordsman cloth actually live in Y? (find the right hem/collar bands)
import { readFileSync } from 'fs';
import { join } from 'path';

const PUBLIC = '/home/user/Sonnet/public';
(globalThis as any).fetch = async (url: string) => {
  const path = join(PUBLIC, String(url).replace(/^\/+/, ''));
  try {
    const buf = readFileSync(path);
    return { ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
  } catch { return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }; }
};
(globalThis as any).document = {
  createElementNS: () => {
    const img: any = {};
    const listeners: Record<string, (() => void)[]> = {};
    img.addEventListener = (t: string, fn: () => void) => { (listeners[t] ||= []).push(fn); };
    img.removeEventListener = () => {};
    Object.defineProperty(img, 'src', { set() { queueMicrotask(() => (listeners['error'] || []).forEach((f) => f.call(img))); }, get() { return ''; } });
    return img;
  },
};

import { AssetLib } from '../src/game/render/assets';
const lib = await AssetLib.load(() => {}, 4);
for (const name of ['assassin', 'swordsman', 'peasant']) {
  const geo = lib.unitGeo.get(name)!;
  const pos = geo.getAttribute('position');
  const mat = geo.getAttribute('aMat');
  const ys: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(mat.getY(i)) < 0.001) ys.push(pos.getY(i)); // cloth class
  }
  ys.sort((a, b) => a - b);
  const min = ys[0].toFixed(3), max = ys[ys.length - 1].toFixed(3);
  // y histogram of cloth in 0.02 bins
  const bins = new Map<number, number>();
  for (const y of ys) { const b = Math.floor(y / 0.02) * 0.02; bins.set(b, (bins.get(b) || 0) + 1); }
  const hist = [...bins.entries()].sort((a, b) => a[0] - b[0]).map(([b, n]) => `${b.toFixed(2)}:${n}`).join(' ');
  console.log(`\n${name} cloth verts=${ys.length} yRange=[${min}, ${max}]\n${hist}`);
}
process.exit(0);
