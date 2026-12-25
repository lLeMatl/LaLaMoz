import { T } from './data';

export function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(ix: number, iz: number, seed: number) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const sm = (t: number) => t * t * (3 - 2 * t);
function vnoise(x: number, z: number, seed: number) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = sm(x - ix), fz = sm(z - iz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed), c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
function fbm(x: number, z: number, seed: number, oct = 4) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += vnoise(x * f, z * f, seed + i * 17) * a; n += a; a *= 0.5; f *= 2; }
  return s / n;
}
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface Tree { x: number; z: number; k: number; wood: number }
export interface Decor { m: 'bush' | 'rock' | 'pond'; x: number; z: number; rot: number; s: number }
export const TREE_MODELS = ['oak', 'palm', 'olive_tree', 'dead_tree'];
const TREE_WOOD = [52, 40, 34, 18];
export const WATER_LEVEL = 0.0;

export class GameMap {
  size: number; seed: number;
  h: Float32Array; t: Uint8Array; dep: Uint16Array; road: Uint8Array;
  trees: Tree[] = [];
  starts: { x: number; z: number }[] = [];
  oases: { x: number; z: number; r: number }[] = [];

  constructor(size: number, seed: number) {
    this.size = size; this.seed = seed;
    this.h = new Float32Array((size + 1) * (size + 1));
    this.t = new Uint8Array(size * size);
    this.dep = new Uint16Array(size * size);
    this.road = new Uint8Array(size * size);
  }
  vi(x: number, z: number) { return z * (this.size + 1) + x; }
  idx(x: number, z: number) { return z * this.size + x; }
  inb(x: number, z: number) { return x >= 0 && z >= 0 && x < this.size && z < this.size; }
  hAt(x: number, z: number) {
    const n = this.size;
    x = Math.min(n - 1e-4, Math.max(0, x));
    z = Math.min(n - 1e-4, Math.max(0, z));
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
    const h = this.h, w = n + 1, i = iz * w + ix;
    if (fx + fz < 1) return h[i] + (h[i + 1] - h[i]) * fx + (h[i + w] - h[i]) * fz;
    return h[i + w + 1] + (h[i + w] - h[i + w + 1]) * (1 - fx) + (h[i + 1] - h[i + w + 1]) * (1 - fz);
  }
  tileType(x: number, z: number) { return this.t[this.idx(x, z)]; }
  tileSlope(x: number, z: number) {
    const a = this.h[this.vi(x, z)], b = this.h[this.vi(x + 1, z)], c = this.h[this.vi(x, z + 1)], d = this.h[this.vi(x + 1, z + 1)];
    return Math.max(a, b, c, d) - Math.min(a, b, c, d);
  }
  flatten(x0: number, z0: number, w: number, d: number) {
    let s = 0, n = 0;
    for (let z = z0; z <= z0 + d; z++) for (let x = x0; x <= x0 + w; x++) {
      if (x < 0 || z < 0 || x > this.size || z > this.size) continue;
      s += this.h[this.vi(x, z)]; n++;
    }
    const avg = s / Math.max(1, n);
    for (let z = z0; z <= z0 + d; z++) for (let x = x0; x <= x0 + w; x++) {
      if (x < 0 || z < 0 || x > this.size || z > this.size) continue;
      this.h[this.vi(x, z)] = avg;
    }
    return avg;
  }
  decor(): Decor[] {
    const r = mulberry(this.seed * 7 + 99), out: Decor[] = [];
    for (let z = 1; z < this.size - 1; z++) for (let x = 1; x < this.size - 1; x++) {
      const i = this.idx(x, z);
      const t = this.t[i], p = r();
      if (this.road[i] > 60) { r(); continue; }
      if (this.starts.some((s) => Math.hypot(s.x - x, s.z - z) < 7.5)) { r(); continue; }
      let m: Decor['m'] | null = null;
      if (t === T.Scrub && p < 0.055) m = 'bush';
      else if (t === T.Grass && p < 0.05) m = 'bush';
      else if (t === T.Fertile && p < 0.025) m = 'bush';
      else if (t === T.Sand && p < 0.01) m = 'rock';
      else if (t === T.Cliff && p < 0.45) m = 'rock';
      else if (t === T.Rock && p < 0.28) m = 'rock';
      else if (t === T.Iron && p < 0.22) m = 'rock';
      if (m) out.push({ m, x: x + 0.2 + r() * 0.6, z: z + 0.2 + r() * 0.6, rot: r() * Math.PI * 2, s: 0.65 + r() * 0.85 });
      else r();
    }
    return out;
  }
}

export function generateMap(size: number, seed: number, teams: number): GameMap {
  const m = new GameMap(size, seed);
  const rnd = mulberry(seed);
  const N = size, W = N + 1;
  const solo = teams === 1;
  if (solo) {
    // Single living kingdom centered squarely at the heart of the land!
    m.starts.push({ x: Math.round(N * 0.5), z: Math.round(N * 0.5) });
    const baseAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
    for (const ba of baseAngles) {
      const a = ba + (rnd() - 0.5) * 0.28;
      const d = 16.5 + rnd() * 3.5;
      m.oases.push({
        x: Math.min(N - 9, Math.max(9, N * 0.5 + Math.cos(a) * d)),
        z: Math.min(N - 9, Math.max(9, N * 0.5 + Math.sin(a) * d)),
        r: 2.9 + rnd() * 0.9,
      });
    }
    for (let i = 0; i < 3; i++) {
      const a = rnd() * Math.PI * 2;
      const d = N * 0.34 + rnd() * (N * 0.08);
      m.oases.push({
        x: Math.min(N - 8, Math.max(8, N * 0.5 + Math.cos(a) * d)),
        z: Math.min(N - 8, Math.max(8, N * 0.5 + Math.sin(a) * d)),
        r: 2.2 + rnd() * 1.2,
      });
    }
  } else {
    const S = [[0.2, 0.78], [0.8, 0.22], [0.2, 0.22], [0.8, 0.78]];
    for (let i = 0; i < teams; i++) m.starts.push({ x: Math.round(S[i][0] * N), z: Math.round(S[i][1] * N) });

    // Oases: one lush oasis guaranteed near each keep, one central strategic grand oasis, plus wild springs
    for (const s of m.starts) {
      const cx = N / 2 - s.x, cz = N / 2 - s.z;
      const a = Math.atan2(cz, cx) + (rnd() - 0.5) * 1.35, d = 11.5 + rnd() * 2.2;
      m.oases.push({
        x: Math.min(N - 8, Math.max(8, s.x + Math.cos(a) * d)),
        z: Math.min(N - 8, Math.max(8, s.z + Math.sin(a) * d)),
        r: 3.1 + rnd() * 0.8,
      });
    }
    m.oases.push({ x: N * 0.5 + (rnd() - 0.5) * 8, z: N * 0.5 + (rnd() - 0.5) * 8, r: 3.6 + rnd() * 1.1 });
    for (let i = 0; i < 2 + Math.floor(N / 44); i++) {
      m.oases.push({ x: 9 + rnd() * (N - 18), z: 9 + rnd() * (N - 18), r: 2.2 + rnd() * 1.5 });
    }
  }

  // Sculpt wind-swept desert dunes + flat-topped sandstone mesas + keep plateaus + oasis basins
  for (let z = 0; z <= N; z++) for (let x = 0; x <= N; x++) {
    const duneWave = Math.sin((x * 0.09 + z * 0.06) + fbm(x * 0.04, z * 0.04, seed + 31, 3) * 3.2) * 0.65;
    let h = (fbm(x * 0.032, z * 0.032, seed) - 0.47) * 4.8 + (fbm(x * 0.09 + 50, z * 0.09, seed + 5) - 0.5) * 1.1 + duneWave;
    const mesa = fbm(x * 0.048 + 200, z * 0.048 + 200, seed + 9);
    if (mesa > 0.64) {
      const mVal = Math.min(1, (mesa - 0.64) * 5.2);
      h += smoothstep(0, 0.65, mVal) * 4.6;
    }
    for (const s of m.starts) {
      const d = Math.hypot(x - s.x, z - s.z);
      h += (0.85 - h) * smoothstep(solo ? 18 : 13, solo ? 10.5 : 6.5, d);
    }
    for (const o of m.oases) {
      const d = Math.hypot(x - o.x, z - o.z);
      const target = -0.85 + 1.35 * smoothstep(o.r * 0.5, o.r * 1.12, d);
      h += (target - h) * (1 - smoothstep(o.r * 2.1, o.r * 4.4, d));
    }
    m.h[z * W + x] = h;
  }

  // Terrain types
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const i = z * N + x;
    const h = (m.h[z * W + x] + m.h[z * W + x + 1] + m.h[(z + 1) * W + x] + m.h[(z + 1) * W + x + 1]) / 4;
    const slope = m.tileSlope(x, z);
    let moist = 0;
    for (const o of m.oases) {
      const d = Math.hypot(x + 0.5 - o.x, z + 0.5 - o.z) / (o.r * 4.4);
      moist = Math.max(moist, Math.exp(-d * d * 1.25));
    }
    const n2 = fbm(x * 0.11 + 300, z * 0.11, seed + 3);
    const n3 = fbm(x * 0.19, z * 0.19 + 400, seed + 4);
    let t: T = T.Sand;
    if (n2 > 0.55) t = T.Scrub;
    if (moist > 0.25) t = T.Grass;
    if (moist > 0.52) t = T.Fertile;
    if ((h > 2.5 || n3 > 0.75) && moist < 0.2) t = T.Rock;
    if ((slope > 1.05 || h > 4.2) && moist < 0.22) t = T.Cliff;
    if (h < WATER_LEVEL) t = T.Water;
    m.t[i] = t;
    if (t === T.Rock) m.dep[i] = 280;
  }

  // Keep zones: dry, flat, buildable
  const flatR = solo ? 13 : 10;
  for (const s of m.starts) {
    for (let z = s.z - flatR; z <= s.z + flatR; z++) for (let x = s.x - flatR; x <= s.x + flatR; x++) {
      if (!m.inb(x, z) || Math.hypot(x - s.x, z - s.z) > flatR) continue;
      const i = m.idx(x, z), t = m.t[i];
      if (t === T.Rock || t === T.Cliff || t === T.Water || t === T.Iron) { m.t[i] = T.Scrub; m.dep[i] = 0; }
    }
  }

  // Winding desert caravan roads connecting keeps (or 4 imperial horizon roads in solo center mode)
  const paintRoad = (ax: number, az: number, bx: number, bz: number, bend = 0.16) => {
    const mx = (ax + bx) * 0.5 + (rnd() - 0.5) * N * bend;
    const mz = (az + bz) * 0.5 + (rnd() - 0.5) * N * bend;
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) * 2.5);
    for (let s = 0; s <= steps; s++) {
      const u = s / Math.max(1, steps);
      const inv = 1 - u;
      const px = inv * inv * ax + 2 * inv * u * mx + u * u * bx;
      const pz = inv * inv * az + 2 * inv * u * mz + u * u * bz;
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
        const tx = Math.floor(px) + dx, tz = Math.floor(pz) + dz;
        if (!m.inb(tx, tz)) continue;
        const i = m.idx(tx, tz);
        if (m.t[i] === T.Water || m.t[i] === T.Cliff) continue;
        const dist = Math.hypot(tx + 0.5 - px, tz + 0.5 - pz);
        if (dist < 1.9) {
          const val = Math.round((1 - dist / 1.9) * 220);
          if (val > m.road[i]) m.road[i] = val;
        }
      }
    }
  };
  if (solo) {
    const s = m.starts[0];
    paintRoad(s.x, s.z, s.x, 3, 0.06);
    paintRoad(s.x, s.z, s.x, N - 4, 0.06);
    paintRoad(s.x, s.z, 3, s.z, 0.06);
    paintRoad(s.x, s.z, N - 4, s.z, 0.06);
  } else {
    for (let i = 0; i < m.starts.length; i++) {
      for (let j = i + 1; j < m.starts.length; j++) {
        if (m.starts.length <= 3 || j === i + 1 || (i === 0 && j === 3)) {
          paintRoad(m.starts[i].x, m.starts[i].z, m.starts[j].x, m.starts[j].z);
        }
      }
    }
  }

  // Guaranteed strategic stone & iron clusters near every keep
  const cluster = (cx: number, cz: number, r: number, type: T, amt: number) => {
    for (let z = Math.floor(cz - r - 1); z <= cz + r + 1; z++) for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
      if (!m.inb(x, z) || Math.hypot(x + 0.5 - cx, z + 0.5 - cz) > r) continue;
      if (rnd() < 0.14) continue;
      const i = m.idx(x, z);
      if (m.t[i] === T.Water) continue;
      m.t[i] = type; m.dep[i] = amt; m.road[i] = 0;
    }
  };
  const ring = (s: { x: number; z: number }, d: number, type: T, r: number, amt: number) => {
    for (let k = 0; k < 28; k++) {
      const a = rnd() * Math.PI * 2, cx = s.x + Math.cos(a) * d, cz = s.z + Math.sin(a) * d;
      if (cx < 5 || cz < 5 || cx > N - 5 || cz > N - 5) continue;
      if (m.oases.some((o) => Math.hypot(o.x - cx, o.z - cz) < o.r * 3 + r)) continue;
      cluster(cx, cz, r, type, amt); return;
    }
  };
  for (const s of m.starts) {
    ring(s, solo ? 15.5 : 14.5, T.Rock, solo ? 2.8 : 2.5, solo ? 600 : 360);
    ring(s, solo ? 20.5 : 19.5, T.Iron, solo ? 2.4 : 2.0, solo ? 520 : 300);
    ring(s, solo ? 24.5 : 23, T.Rock, solo ? 2.5 : 2.1, solo ? 550 : 320);
    if (solo) ring(s, 27, T.Iron, 2.2, 480);
  }
  for (let i = 0; i < 4; i++) cluster(8 + rnd() * (N - 16), 8 + rnd() * (N - 16), 2.1, T.Rock, 300);
  for (let i = 0; i < 3; i++) cluster(8 + rnd() * (N - 16), 8 + rnd() * (N - 16), 1.8, T.Iron, 280);

  // Trees (palms framing oases, olive & oak on lush grass, dead desert trunks in dunes)
  const used = new Uint8Array(N * N);
  const addTree = (x: number, z: number, k: number) => {
    const i = m.idx(x, z);
    if (used[i] || m.road[i] > 80) return;
    used[i] = 1;
    m.trees.push({ x: x + 0.5 + (rnd() - 0.5) * 0.34, z: z + 0.5 + (rnd() - 0.5) * 0.34, k, wood: TREE_WOOD[k] });
  };
  for (let z = 1; z < N - 1; z++) for (let x = 1; x < N - 1; x++) {
    const i = m.idx(x, z), t = m.t[i], p = rnd();
    if (m.starts.some((s) => Math.hypot(s.x - x, s.z - z) < 6.5)) continue;
    let near = 99;
    for (const o of m.oases) near = Math.min(near, Math.hypot(x - o.x, z - o.z) / o.r);
    if (t === T.Fertile && p < 0.045) addTree(x, z, rnd() < 0.45 ? 1 : rnd() < 0.5 ? 2 : 0);
    else if (t === T.Grass && p < 0.14) addTree(x, z, near < 3.8 ? 1 : rnd() < 0.45 ? 2 : 0);
    else if (t === T.Sand && near < 5.5 && p < 0.065) addTree(x, z, 1);
    else if ((t === T.Scrub && p < 0.02) || (t === T.Sand && p < 0.0045)) addTree(x, z, 3);
  }
  for (const s of m.starts) {
    for (let k = 0; k < 200 && m.trees.filter((t) => Math.hypot(t.x - s.x, t.z - s.z) < 18).length < 40; k++) {
      const a = rnd() * 6.283, d = 8 + rnd() * 9.5;
      const x = Math.floor(s.x + Math.cos(a) * d), z = Math.floor(s.z + Math.sin(a) * d);
      if (!m.inb(x, z)) continue;
      const t = m.t[m.idx(x, z)];
      if (t === T.Water || t === T.Rock || t === T.Cliff || t === T.Iron) continue;
      addTree(x, z, t === T.Fertile || t === T.Grass ? (rnd() < 0.55 ? 1 : 2) : 1);
    }
  }
  return m;
}

export const MINIMAP_COLORS = ['#dcb978', '#b89560', '#7ca146', '#4a7a2e', '#8c8376', '#5c5246', '#2173a6', '#695560'];
