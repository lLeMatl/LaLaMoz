import * as THREE from 'three';
import { TILE_FILES } from '../data';
import { TRIM_COLORS } from './characters';

export const BASE = 'crusader/';

export interface ModelEntry {
  geo: THREE.BufferGeometry;
  mats: THREE.Material[];
  lod1?: THREE.BufferGeometry;
  h: number;
  fp: [number, number];
  radius: number;
  fallback?: boolean;
}
interface CompactMatSpec {
  n: string;
  r: number;
  c?: string;
  m?: string;
  rgb?: [number, number, number];
  s?: number;
  e?: number[];
  es?: number;
}
interface LcmMeta {
  models: string[];
  mats: Record<string, CompactMatSpec>;
  siege: Record<string, [number, number, number]>;
  matNames: string[];
  fp: Record<string, [number, number]>;
  units: [string, number, number, number, number, number, number, number, number][];
  parents: number[];
}

export const UNIT_BODIES = [
  'peasant', 'spearman', 'archer', 'swordsman', 'pikeman', 'maceman', 'lord',
  'engineer', 'ladderman', 'arabian_swordsman', 'crossbowman', 'slinger',
  'assassin', 'slave', 'fire_thrower', 'tunneler',
];

const METAL_RE = /iron|steel|metal|blade|sword|chain|brass|gold|bell|scale|anvil|hinge|portcullis|pot|cauldron|oil/i;
const FOLIAGE_RE = /leaf|leaves|frond|bush|hedge|foliage|canopy|crown|grass|hops|vine|bloom|flower/i;
const WIND_SWAY_RE = /^(?:Frond|OakLeaf|GardenLeaf|ScrubLeaf|HopLeaf|Wheat|Bloom\d*|PharmaLeaf\d*)$/i;
const WARM_GLOW_RE = /lamp|coal|ember|flame|hearth|torch|lantern|oven/i;
const ROOF_WARM_RE = /castle|stone|plaster|thatch|wheat|keep|deck/i;

/** Gentle GPU wind sway for palm fronds, olive/oak leaves, bushes, flowers, wheat & hops. */
function injectFoliageWind(mat: THREE.MeshStandardMaterial, uWindTime: { value: number }, amp: number, isTall: boolean) {
  const hMin = isTall ? 0.35 : 0.05;
  const hMax = isTall ? 2.15 : 0.65;
  const key = `wind_v1_${isTall ? 't' : 's'}_${amp.toFixed(3)}`;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWindTime = uWindTime;
    sh.vertexShader = 'uniform float uWindTime;\n' + sh.vertexShader;
    sh.vertexShader = sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      float wMask = smoothstep(${hMin.toFixed(2)}, ${hMax.toFixed(2)}, position.y);
      float wPhase = position.x * 1.9 + position.z * 2.3;
      #ifdef USE_INSTANCING
        wPhase += instanceMatrix[3].x * 0.41 + instanceMatrix[3].z * 0.37;
      #endif
      float wMain = sin(uWindTime * 1.45 + wPhase);
      float wGust = sin(uWindTime * 0.62 + wPhase * 0.35) * 0.55 + 0.55;
      float wFlutter = sin(uWindTime * 3.8 + position.y * 4.5 + wPhase * 1.7) * 0.22;
      float wAmt = ${(amp).toFixed(4)} * wMask * (wMain * wGust + wFlutter);
      transformed.x += wAmt;
      transformed.z += wAmt * 0.62;
      transformed.y -= abs(wAmt) * 0.14;`,
    );
  };
  mat.customProgramCacheKey = () => key;
}

const MAXQ = 65535;
const UV_SCALE = 4096;

// 24 orthogonal sign/axis UV projection modes matching compress-lcmb.mjs
const UV_MODES: [number, number, number, number][] = [];
for (let au = 0; au < 3; au++) {
  for (let av = 0; av < 3; av++) {
    if (au !== av) {
      for (const su of [1, -1]) for (const sv of [1, -1]) UV_MODES.push([au, su, av, sv]);
    }
  }
}

// 6 right-handed outward cube faces (bit0=e1, bit1=e2, bit2=e3, det>0)
const CUBE_FACES = [
  [0, 1, 5, 4],
  [2, 6, 7, 3],
  [0, 4, 6, 2],
  [1, 3, 7, 5],
  [0, 2, 3, 1],
  [4, 5, 7, 6],
] as const;

type Vec3 = [number, number, number];
type Vec2 = [number, number];
interface DecodedTri {
  mid: number;
  p0: Vec3; p1: Vec3; p2: Vec3;
  n0: Vec3; n1: Vec3; n2: Vec3;
  u0: Vec2; u1: Vec2; u2: Vec2;
}

class ByteReader {
  p = 0;
  constructor(private readonly u8: Uint8Array) {}
  byte(): number { return this.u8[this.p++]; }
  uvar(): number {
    let r = 0, s = 0, b: number;
    do { b = this.u8[this.p++]; r |= (b & 0x7f) << s; s += 7; } while (b & 0x80);
    return r >>> 0;
  }
  zig(): number {
    const u = this.uvar();
    return (u >>> 1) ^ -(u & 1);
  }
}

function unzig16(u: number): number { return (u >>> 1) ^ -(u & 1); }

function faceNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const l = Math.hypot(nx, ny, nz);
  return l > 1e-12 ? [nx / l, ny / l, nz / l] : [0, 1, 0];
}

function decodeOct16(ix: number, iy: number): Vec3 {
  let ox = ix / 32767, oy = iy / 32767;
  const nz = 1 - Math.abs(ox) - Math.abs(oy);
  if (nz < 0) {
    const tx = (1 - Math.abs(oy)) * (ox >= 0 ? 1 : -1);
    const ty = (1 - Math.abs(ox)) * (oy >= 0 ? 1 : -1);
    ox = tx; oy = ty;
  }
  const l = Math.hypot(ox, oy, nz) || 1;
  return [ox / l, oy / l, nz / l];
}

function evalUv(tup: [number, number, number], p: Vec3): Vec2 {
  const m = UV_MODES[tup[0]];
  return [m[1] * p[m[0]] + tup[1], m[3] * p[m[2]] + tup[2]];
}

function readBoxUv(r: ByteReader, prev: number[]): number[] {
  const fl = r.uvar();
  if (fl === 2) return prev;
  if (fl === 1) {
    const a = r.uvar() - 2, b = r.uvar() - 2, c = r.uvar() - 2;
    return [a, a, b, b, c, c];
  }
  return [r.uvar() - 2, r.uvar() - 2, r.uvar() - 2, r.uvar() - 2, r.uvar() - 2, r.uvar() - 2];
}

async function fetchGunzip(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const raw = await res.arrayBuffer();
  const u8 = new Uint8Array(raw);
  // If CDN/proxy already transparently gunzipped it (not gzip magic 1f 8b), return directly
  if (u8.length >= 2 && !(u8[0] === 0x1f && u8[1] === 0x8b)) return raw;
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([raw]).stream().pipeThrough(ds);
  return new Response(stream).arrayBuffer();
}

export class AssetLib {
  models = new Map<string, ModelEntry>();
  materials = new Map<string, THREE.Material>();
  nightEmissiveMats: { mat: THREE.MeshStandardMaterial; base: number }[] = [];
  uWindTime = { value: 0 };
  unitGeo = new Map<string, THREE.BufferGeometry>();
  terrainTex: THREE.Texture[] = [];
  terrainNrm: Record<'sand' | 'grass' | 'rock' | 'cliff', THREE.Texture> = {} as any;
  waterCol!: THREE.Texture;
  waterNrm!: THREE.Texture;
  horse!: THREE.BufferGeometry;
  warhorse!: THREE.BufferGeometry;
  failed: string[] = [];
  usingFallback = false;
  info: Record<string, { footprint: [number, number] }> = {};
  anisotropy = 4;

  static async load(onProgress: (p: number, label: string) => void, anisotropy: number): Promise<AssetLib> {
    const lib = new AssetLib();
    lib.anisotropy = anisotropy;
    const tl = new THREE.TextureLoader();

    onProgress(0.08, 'دریافت بسته فشرده سه‌بعدی...');
    let bundleAb: ArrayBuffer | null = null;
    try {
      bundleAb = await fetchGunzip(BASE + 'models/crusader.lcmb.gz');
    } catch {
      lib.usingFallback = true;
    }

    onProgress(0.28, 'بارگذاری بافت‌های PBR و زمین...');
    const coreTexPromises: Promise<void>[] = [];
    const texCache = new Map<string, THREE.Texture>();
    const loadTex = (path: string, srgb: boolean, span: number, awaitLoad = false) => {
      const cKey = `${path}|${srgb ? 1 : 0}|${span}`;
      const hit = texCache.get(cKey);
      if (hit) return hit;
      let resolveFn: (() => void) | null = null;
      if (awaitLoad) {
        coreTexPromises.push(new Promise<void>((res) => { resolveFn = res; }));
      }
      const t = tl.load(
        BASE + path,
        () => resolveFn?.(),
        undefined,
        () => resolveFn?.(),
      );
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(1 / span, 1 / span);
      t.anisotropy = anisotropy;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texCache.set(cKey, t);
      return t;
    };

    // Terrain colour + normal + oasis water maps (awaited before first frame)
    lib.terrainTex = TILE_FILES.map((f) => loadTex(`textures/terrain/${f}.webp`, true, 1, true));
    lib.terrainNrm = {
      sand: loadTex('textures/terrain/sand_nrm.webp', false, 1, true),
      grass: loadTex('textures/terrain/grass_nrm.webp', false, 1, true),
      rock: loadTex('textures/terrain/rock_nrm.webp', false, 1, true),
      cliff: loadTex('textures/terrain/cliff_nrm.webp', false, 1, true),
    };
    lib.waterCol = loadTex('textures/terrain/water.webp', true, 1, true);
    lib.waterNrm = loadTex('textures/terrain/water_nrm.webp', false, 1, true);

    // Unpack solid LCM4 archive (109 buildings + 16 units + all PBR metadata in ONE download!)
    if (bundleAb) {
      try {
        unpackLcm4(bundleAb, lib, loadTex, onProgress);
      } catch {
        lib.failed.push('crusader.lcmb.gz');
      }
    }

    await Promise.all(coreTexPromises);
    if (lib.failed.length > 0) lib.usingFallback = true;
    lib.horse = buildHorse(false);
    lib.warhorse = buildHorse(true);
    if (lib.unitGeo.size === 0) lib.unitGeo.set('peasant', buildFallbackBody());
    onProgress(1, 'سرزمین آماده است');
    return lib;
  }

  fallbackModel(_name: string, fp: [number, number], h = 1.3): ModelEntry {
    const g = new THREE.BoxGeometry(fp[0] * 0.9, h, fp[1] * 0.9);
    g.translate(fp[0] / 2, h / 2, -fp[1] / 2);
    g.computeBoundingSphere();
    return { geo: g, mats: [FALLBACK_MAT], h, fp, radius: g.boundingSphere!.radius, fallback: true };
  }

  get(name: string, fp?: [number, number]): ModelEntry {
    let e = this.models.get(name);
    if (!e) {
      e = this.fallbackModel(name, fp || this.info[name]?.footprint || [1, 1]);
      this.models.set(name, e);
    }
    return e;
  }

  /** Free all GPU geometries, materials & textures owned by this library on scene teardown. */
  dispose() {
    const texSet = new Set<THREE.Texture>();
    const collectTex = (m: THREE.Material) => {
      const std = m as THREE.MeshStandardMaterial;
      if (std.map) texSet.add(std.map);
      if (std.normalMap) texSet.add(std.normalMap);
      if (std.roughnessMap) texSet.add(std.roughnessMap);
      if (std.metalnessMap) texSet.add(std.metalnessMap);
      if (std.alphaMap) texSet.add(std.alphaMap);
    };
    const matSet = new Set<THREE.Material>();
    for (const m of this.materials.values()) {
      if (m && m !== FALLBACK_MAT) matSet.add(m);
    }
    for (const e of this.models.values()) {
      e.geo?.dispose();
      e.lod1?.dispose();
      for (const m of e.mats) if (m && m !== FALLBACK_MAT) matSet.add(m);
    }
    for (const m of matSet) {
      collectTex(m);
      m.dispose();
    }
    for (const g of this.unitGeo.values()) g.dispose();
    this.horse?.dispose();
    this.warhorse?.dispose();
    for (const t of this.terrainTex) if (t) texSet.add(t);
    for (const t of Object.values(this.terrainNrm)) if (t) texSet.add(t);
    if (this.waterCol) texSet.add(this.waterCol);
    if (this.waterNrm) texSet.add(this.waterNrm);
    for (const t of texSet) t.dispose();
    this.models.clear();
    this.materials.clear();
    this.nightEmissiveMats.length = 0;
    this.unitGeo.clear();
    this.terrainTex.length = 0;
  }
}

const FALLBACK_MAT = new THREE.MeshStandardMaterial({ color: 0xc2a06f, roughness: 0.9 });

/** Build ONE grouped indexed BufferGeometry with per-material draw groups & normal-map tangents. */
function buildModelEntry(
  tris: DecodedTri[],
  isSiege: boolean,
  matById: THREE.Material[],
  fp: [number, number],
): ModelEntry | null {
  if (!tris.length) return null;

  // Group triangles by material ID
  const byMat = new Map<number, DecodedTri[]>();
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    let arr = byMat.get(t.mid);
    if (!arr) { arr = []; byMat.set(t.mid, arr); }
    arr.push(t);
  }

  interface BucketGeo {
    mat: THREE.Material;
    pos: Float32Array;
    nrm: Float32Array;
    uv: Float32Array;
    tan: Float32Array | null;
    idx: Uint32Array;
  }
  const buckets: BucketGeo[] = [];
  let totalV = 0, totalI = 0, allHaveTan = !isSiege;

  for (const [mid, mtris] of byMat) {
    // Deduplicate identical (pos, nrm, uv) corners within the material bucket
    const vMap = new Map<string, number>();
    const posL: number[] = [];
    const nrmL: number[] = [];
    const uvL: number[] = [];
    const idx = new Uint32Array(mtris.length * 3);
    let vc = 0;

    const addV = (p: Vec3, n: Vec3, u: Vec2): number => {
      const k = `${p[0]}|${p[1]}|${p[2]}|${n[0]}|${n[1]}|${n[2]}|${u[0]}|${u[1]}`;
      let id = vMap.get(k);
      if (id === undefined) {
        id = vc++;
        vMap.set(k, id);
        posL.push(p[0], p[1], p[2]);
        nrmL.push(n[0], n[1], n[2]);
        uvL.push(u[0], u[1]);
      }
      return id;
    };

    for (let i = 0; i < mtris.length; i++) {
      const t = mtris[i];
      idx[i * 3] = addV(t.p0, t.n0, t.u0);
      idx[i * 3 + 1] = addV(t.p1, t.n1, t.u1);
      idx[i * 3 + 2] = addV(t.p2, t.n2, t.u2);
    }

    const pos = new Float32Array(posL);
    const nrm = new Float32Array(nrmL);
    const uv = new Float32Array(uvL);
    let tan: Float32Array | null = null;
    if (!isSiege) {
      try {
        const tmp = new THREE.BufferGeometry();
        tmp.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        tmp.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
        tmp.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        tmp.setIndex(new THREE.BufferAttribute(idx, 1));
        tmp.computeTangents();
        const ta = tmp.getAttribute('tangent') as THREE.BufferAttribute | undefined;
        if (ta) tan = new Float32Array(ta.array as Float32Array);
        else allHaveTan = false;
        tmp.dispose();
      } catch {
        allHaveTan = false;
      }
    }
    buckets.push({ mat: matById[mid] || FALLBACK_MAT, pos, nrm, uv, tan, idx });
    totalV += vc;
    totalI += idx.length;
  }

  const mPos = new Float32Array(totalV * 3);
  const mNrm = new Float32Array(totalV * 3);
  const mUv = new Float32Array(totalV * 2);
  const mTan = allHaveTan ? new Float32Array(totalV * 4) : null;
  const mIdx = totalV < 65535 ? new Uint16Array(totalI) : new Uint32Array(totalI);
  const mats: THREE.Material[] = [];
  const geo = new THREE.BufferGeometry();

  let vOff = 0, iOff = 0;
  for (let b = 0; b < buckets.length; b++) {
    const bk = buckets[b];
    const vc = bk.pos.length / 3;
    mPos.set(bk.pos, vOff * 3);
    mNrm.set(bk.nrm, vOff * 3);
    mUv.set(bk.uv, vOff * 2);
    if (mTan && bk.tan) mTan.set(bk.tan, vOff * 4);
    for (let i = 0; i < bk.idx.length; i++) mIdx[iOff + i] = bk.idx[i] + vOff;
    geo.addGroup(iOff, bk.idx.length, b);
    mats.push(bk.mat);
    vOff += vc;
    iOff += bk.idx.length;
  }

  geo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(mNrm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(mUv, 2));
  if (mTan) geo.setAttribute('tangent', new THREE.BufferAttribute(mTan, 4));
  geo.setIndex(new THREE.BufferAttribute(mIdx, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  const bb = geo.boundingBox!;
  return { geo, mats, h: bb.max.y, fp, radius: geo.boundingSphere!.radius };
}

/** Decode solid LCM4 bundle: PBR materials, 109 geometry models, and 16 global-planar LCUN units. */
function unpackLcm4(
  ab: ArrayBuffer,
  lib: AssetLib,
  loadTex: (path: string, srgb: boolean, span: number, awaitLoad?: boolean) => THREE.Texture,
  onProgress: (p: number, label: string) => void,
) {
  const u8 = new Uint8Array(ab);
  const dv = new DataView(ab);
  const td = new TextDecoder();
  if (td.decode(u8.subarray(0, 4)) !== 'LCM4') throw new Error('Invalid LCM4 magic');
  const nStreams = dv.getUint32(4, true);
  let off = 8 + nStreams * 4;
  const sl: Uint8Array[] = [];
  for (let i = 0; i < nStreams; i++) {
    const len = dv.getUint32(8 + i * 4, true);
    sl.push(u8.subarray(off, off + len));
    off += len;
  }

  let si = 0;
  const meta: LcmMeta = JSON.parse(td.decode(sl[si++]));
  const boundsSl = sl[si++];
  const boundsDv = new DataView(boundsSl.buffer, boundsSl.byteOffset, boundsSl.byteLength);
  const nPalSl = sl[si++];
  const nPalDv = new DataView(nPalSl.buffer, nPalSl.byteOffset, nPalSl.byteLength);

  // Build footprints lookup
  for (const [k, fp] of Object.entries(meta.fp)) lib.info[k] = { footprint: fp };

  // Build all 106 Fiefdom baked PBR materials (inlining exact flat RGBs & skipping flat identity nrms!)
  for (const [key, spec] of Object.entries(meta.mats)) {
    const isMetal = METAL_RE.test(spec.n);
    const isFoliage = FOLIAGE_RE.test(spec.n);
    const rough = isMetal
      ? Math.min(0.48, spec.r ?? 0.45)
      : Math.max(0.55, Math.min(0.98, spec.r ?? 0.86));
    const m = new THREE.MeshStandardMaterial({
      roughness: rough,
      metalness: isMetal ? 0.58 : 0.0,
      side: THREE.DoubleSide,
    });
    if (spec.e) {
      m.color.setRGB(0.15, 0.05, 0.0);
      m.emissive.setRGB(spec.e[0], spec.e[1], spec.e[2]);
      const baseEm = Math.min(2.8, Math.max(1.1, (spec.es ?? 2.2) / 2.2));
      m.emissiveIntensity = baseEm;
      m.roughness = 0.6;
      if (WARM_GLOW_RE.test(spec.n)) lib.nightEmissiveMats.push({ mat: m, base: baseEm });
    } else {
      const sp = spec.s ?? 4;
      if (spec.rgb) {
        m.color.setRGB(spec.rgb[0] / 255, spec.rgb[1] / 255, spec.rgb[2] / 255, THREE.SRGBColorSpace);
        if (isFoliage) { m.color.r *= 1.04; m.color.g *= 1.07; m.color.b *= 0.96; }
      } else if (spec.c) {
        m.map = loadTex(`textures/buildings/${spec.c}.webp`, true, sp, false);
        if (isFoliage) m.color.setRGB(1.04, 1.07, 0.96);
      }
      if (spec.m) {
        m.normalMap = loadTex(`textures/buildings/${spec.m}.webp`, false, sp, false);
        const ns = isFoliage ? 0.65 : ROOF_WARM_RE.test(spec.n) ? 1.15 : 0.95;
        m.normalScale.set(ns, ns);
      }
      if (WIND_SWAY_RE.test(spec.n)) {
        const isTall = /^(?:Frond|OakLeaf)$/i.test(spec.n);
        const amp = /^Frond$/i.test(spec.n) ? 0.068 : /^Wheat$/i.test(spec.n) ? 0.046 : isTall ? 0.048 : 0.026;
        injectFoliageWind(m, lib.uWindTime, amp, isTall);
      }
    }
    m.name = spec.n;
    lib.materials.set(key, m);
  }

  // Resolve material ID table (including siege embedded PBR materials)
  const matById: THREE.Material[] = meta.matNames.map((name) => {
    if (name.startsWith('siege:')) {
      const sk = name.slice(6);
      const isIron = /iron|metal/i.test(sk);
      const cf = meta.siege[sk] || [0.5, 0.5, 0.5];
      const m = new THREE.MeshStandardMaterial({
        roughness: isIron ? 0.45 : 0.82,
        metalness: isIron ? 0.62 : 0.04,
      });
      m.color.setRGB(cf[0], cf[1], cf[2]);
      if (!isIron) m.color.multiplyScalar(1.38);
      m.name = sk;
      return m;
    }
    return lib.materials.get(name) ?? FALLBACK_MAT;
  });

  // Decode smooth normal octahedral palette
  const nPalCount = nPalSl.byteLength / 4;
  const nPal: Vec3[] = new Array(nPalCount);
  for (let i = 0; i < nPalCount; i++) {
    nPal[i] = decodeOct16(nPalDv.getInt16(i * 4, true), nPalDv.getInt16(i * 4 + 2, true));
  }

  const rMeta = new ByteReader(sl[si++]);
  const rBits = new ByteReader(sl[si++]);
  const rAabbMat = new ByteReader(sl[si++]);
  const rAabbPos = [new ByteReader(sl[si++]), new ByteReader(sl[si++]), new ByteReader(sl[si++])];
  const rAabbDim = [new ByteReader(sl[si++]), new ByteReader(sl[si++]), new ByteReader(sl[si++])];
  const rAabbUv = new ByteReader(sl[si++]);
  const rObbMat = new ByteReader(sl[si++]);
  const rObbPos = [new ByteReader(sl[si++]), new ByteReader(sl[si++]), new ByteReader(sl[si++])];
  const rObbE = Array.from({ length: 9 }, () => new ByteReader(sl[si++]));
  const rObbUv = new ByteReader(sl[si++]);
  const rPosLo = [new ByteReader(sl[si++]), new ByteReader(sl[si++]), new ByteReader(sl[si++])];
  const rPosHi = [new ByteReader(sl[si++]), new ByteReader(sl[si++]), new ByteReader(sl[si++])];
  const rQuad = new ByteReader(sl[si++]);
  const rTri = new ByteReader(sl[si++]);
  const rUvMode = new ByteReader(sl[si++]);
  const rUvOffU = new ByteReader(sl[si++]);
  const rUvOffV = new ByteReader(sl[si++]);
  const rExpULo = new ByteReader(sl[si++]);
  const rExpUHi = new ByteReader(sl[si++]);
  const rExpVLo = new ByteReader(sl[si++]);
  const rExpVHi = new ByteReader(sl[si++]);
  const rNrmIdx = new ByteReader(sl[si++]);
  const rRun = new ByteReader(sl[si++]);
  const uSlab = sl[si++];

  const ZERO_UV: Vec2 = [0, 0];
  const parentSet = new Set(meta.parents);
  const parentStore = new Map<number, DecodedTri[]>();
  let bo = 0;
  const f32 = () => { const v = boundsDv.getFloat32(bo, true); bo += 4; return v; };

  onProgress(0.45, 'بازسازی مدل‌های سه‌بعدی قلعه...');
  for (let mi = 0; mi < meta.models.length; mi++) {
    const code = rMeta.uvar();
    const isSiege = (code & 1) === 1;
    const baseIdx = (code >>> 1) - 1;
    const hasDelta = rMeta.uvar();
    const outTris: DecodedTri[] = [];

    if (baseIdx >= 0) {
      const pt = parentStore.get(baseIdx)!;
      let byte = 0;
      for (let i = 0; i < pt.length; i++) {
        if ((i & 7) === 0) byte = rBits.byte();
        if (byte & (1 << (i & 7))) outTris.push(pt[i]);
      }
    }

    if (hasDelta) {
      const minX = f32(), minY = f32(), minZ = f32();
      const sx = f32(), sy = f32(), sz = f32();
      const minU = f32(), minV = f32(), su = f32(), sv = f32();
      const nTup = rMeta.uvar(), nAabb = rMeta.uvar(), nObb = rMeta.uvar(), nPos = rMeta.uvar(), nRun = rMeta.uvar();
      const dq = (x: number, y: number, z: number): Vec3 => [
        minX + (x / MAXQ) * sx,
        minY + (y / MAXQ) * sy,
        minZ + (z / MAXQ) * sz,
      ];

      const tups: [number, number, number][] = new Array(nTup);
      let cu = 0, cv = 0;
      for (let i = 0; i < nTup; i++) {
        const md = rUvMode.byte();
        cu += rUvOffU.zig(); cv += rUvOffV.zig();
        tups[i] = [md, cu / UV_SCALE, cv / UV_SCALE];
      }

      const pushBox = (mid: number, cs: Vec3[], fuv: number[]) => {
        for (let f = 0; f < 6; f++) {
          const cf = CUBE_FACES[f];
          const p0 = cs[cf[0]], p1 = cs[cf[1]], p2 = cs[cf[2]], p3 = cs[cf[3]];
          const fn = faceNormal(p0, p1, p2);
          const tid = fuv[f];
          const u0 = tid >= 0 ? evalUv(tups[tid], p0) : ZERO_UV;
          const u1 = tid >= 0 ? evalUv(tups[tid], p1) : ZERO_UV;
          const u2 = tid >= 0 ? evalUv(tups[tid], p2) : ZERO_UV;
          const u3 = tid >= 0 ? evalUv(tups[tid], p3) : ZERO_UV;
          outTris.push({ mid, p0, p1, p2, n0: fn, n1: fn, n2: fn, u0, u1, u2 });
          outTris.push({ mid, p0, p1: p2, p2: p3, n0: fn, n1: fn, n2: fn, u0, u1: u2, u2: u3 });
        }
      };

      // AABBs
      let ax = 0, ay = 0, az = 0, pMid = -1, pUv: number[] = [];
      for (let i = 0; i < nAabb; i++) {
        const mc = rAabbMat.uvar();
        const mid = mc === 0 ? pMid : mc - 1; pMid = mid;
        ax += rAabbPos[0].zig(); ay += rAabbPos[1].zig(); az += rAabbPos[2].zig();
        const dx = rAabbDim[0].uvar(), dy = rAabbDim[1].uvar(), dz = rAabbDim[2].uvar();
        pUv = readBoxUv(rAabbUv, pUv);
        const cs: Vec3[] = [
          dq(ax, ay, az), dq(ax + dx, ay, az), dq(ax, ay + dy, az), dq(ax + dx, ay + dy, az),
          dq(ax, ay, az + dz), dq(ax + dx, ay, az + dz), dq(ax, ay + dy, az + dz), dq(ax + dx, ay + dy, az + dz),
        ];
        pushBox(mid, cs, pUv);
      }

      // OBB parallelepipeds
      let ox = 0, oy = 0, oz = 0;
      const oe = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      pMid = -1; pUv = [];
      for (let i = 0; i < nObb; i++) {
        const mc = rObbMat.uvar();
        const mid = mc === 0 ? pMid : mc - 1; pMid = mid;
        ox += rObbPos[0].zig(); oy += rObbPos[1].zig(); oz += rObbPos[2].zig();
        for (let k = 0; k < 9; k++) oe[k] += rObbE[k].zig();
        pUv = readBoxUv(rObbUv, pUv);
        const cs: Vec3[] = new Array(8);
        for (let m = 0; m < 8; m++) {
          cs[m] = dq(
            ox + (m & 1 ? oe[0] : 0) + (m & 2 ? oe[3] : 0) + (m & 4 ? oe[6] : 0),
            oy + (m & 1 ? oe[1] : 0) + (m & 2 ? oe[4] : 0) + (m & 4 ? oe[7] : 0),
            oz + (m & 1 ? oe[2] : 0) + (m & 2 ? oe[5] : 0) + (m & 4 ? oe[8] : 0),
          );
        }
        pushBox(mid, cs, pUv);
      }

      // Leftover unique 3D positions
      const pts: Vec3[] = new Array(nPos);
      let lx = 0, ly = 0, lz = 0;
      for (let i = 0; i < nPos; i++) {
        lx = (lx + unzig16(rPosLo[0].byte() | (rPosHi[0].byte() << 8))) & 0xffff;
        ly = (ly + unzig16(rPosLo[1].byte() | (rPosHi[1].byte() << 8))) & 0xffff;
        lz = (lz + unzig16(rPosLo[2].byte() | (rPosHi[2].byte() << 8))) & 0xffff;
        pts[i] = dq(lx, ly, lz);
      }

      // Leftover quads & triangles
      for (let r = 0; r < nRun; r++) {
        const mid = rRun.uvar();
        const uc = rRun.uvar();
        const isFlat = (uc & 1) === 1;
        const uvTid = (uc >>> 1) - 2;
        const nQ = rRun.uvar(), nT = rRun.uvar();
        let pa = 0;
        for (let i = 0; i < nQ; i++) {
          const a = pa + rQuad.uvar(); pa = a;
          const b = a + rQuad.zig(), c = b + rQuad.zig(), d = c + rQuad.zig();
          const p0 = pts[a], p1 = pts[b], p2 = pts[c], p3 = pts[d];
          const fn1 = faceNormal(p0, p1, p2);
          const fn2 = faceNormal(p0, p2, p3);
          const u0 = uvTid >= 0 ? evalUv(tups[uvTid], p0) : ZERO_UV;
          const u1 = uvTid >= 0 ? evalUv(tups[uvTid], p1) : ZERO_UV;
          const u2 = uvTid >= 0 ? evalUv(tups[uvTid], p2) : ZERO_UV;
          const u3 = uvTid >= 0 ? evalUv(tups[uvTid], p3) : ZERO_UV;
          outTris.push({ mid, p0, p1, p2, n0: fn1, n1: fn1, n2: fn1, u0, u1, u2 });
          outTris.push({ mid, p0, p1: p2, p2: p3, n0: fn2, n1: fn2, n2: fn2, u0, u1: u2, u2: u3 });
        }
        let pt = 0, pu = 0, pv = 0;
        for (let i = 0; i < nT; i++) {
          const a = pt + rTri.uvar(); pt = a;
          const b = a + rTri.zig(), c = b + rTri.zig();
          const p0 = pts[a], p1 = pts[b], p2 = pts[c];
          let n0: Vec3, n1: Vec3, n2: Vec3;
          if (isFlat) { n0 = n1 = n2 = faceNormal(p0, p1, p2); }
          else { n0 = nPal[rNrmIdx.uvar()]; n1 = nPal[rNrmIdx.uvar()]; n2 = nPal[rNrmIdx.uvar()]; }
          let u0: Vec2, u1: Vec2, u2: Vec2;
          if (uvTid === -2) { u0 = u1 = u2 = ZERO_UV; }
          else if (uvTid >= 0) {
            const tp = tups[uvTid];
            u0 = evalUv(tp, p0); u1 = evalUv(tp, p1); u2 = evalUv(tp, p2);
          } else {
            const nextUv = (): Vec2 => {
              pu = (pu + unzig16(rExpULo.byte() | (rExpUHi.byte() << 8))) & 0xffff;
              pv = (pv + unzig16(rExpVLo.byte() | (rExpVHi.byte() << 8))) & 0xffff;
              return [minU + (pu / MAXQ) * su, minV + (pv / MAXQ) * sv];
            };
            u0 = nextUv(); u1 = nextUv(); u2 = nextUv();
          }
          outTris.push({ mid, p0, p1, p2, n0, n1, n2, u0, u1, u2 });
        }
      }
    }

    if (parentSet.has(mi)) parentStore.set(mi, outTris);
    const name = meta.models[mi];
    const entry = buildModelEntry(outTris, isSiege, matById, meta.fp[name] || [1, 1]);
    if (entry) lib.models.set(name, entry);
    else lib.failed.push(name);
  }
  parentStore.clear();

  // Unpack all 16 global-planar quantized units (bit-for-bit identical to LCUN)
  onProgress(0.9, 'آماده‌سازی پادشاه و شهروندان...');
  unpackGlobalPlanarUnits(meta.units, uSlab, lib.unitGeo);
}

// ───────────── global-planar quantized unit decoder (LCUN v2) ─────────────
export const PART = { torso: 0, armR: 1, armL: 2, legR: 3, legL: 4, horseA: 5, horseB: 6, cape: 7 };
const SHOULDER = 0.416, HIP = 0.282;
const KNOWN_BONES = new Set([0, 2, 4, 5, 8, 9, 10, 32, 33, 34, 55, 56, 57, 58, 60, 61, 62, 63]);

function hexRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

/**
 * Lift dark raw glTF linear-baked vertex colors into vibrant, natural sRGB hues
 * and classify per-vertex PBR properties (`tintMask`, `matClass`):
 *   matClass: 0.0=cloth, 0.12=cloth trim, 0.25=skin(SSS wrap), 0.36=horse coat,
 *             0.48=hair/beard/mane, 0.60=leather/wood, 0.86=steel, 1.0=gold
 * Per-person skin/hair/coat tones are applied later in the shader from the
 * CharacterStudio-style trait manifest (see characters.ts).
 */
const BARE_HEAD_UNITS = new Set(['peasant', 'slave', 'engineer', 'tunneler', 'slinger', 'ladderman']);
const OPEN_FACE_UNITS = new Set(['lord', 'peasant', 'slave', 'engineer', 'tunneler', 'slinger', 'ladderman', 'archer']);
const BELTED_UNITS = new Set([
  'peasant', 'lord', 'archer', 'crossbowman', 'slinger', 'engineer', 'arabian_swordsman', 'spearman', 'ladderman',
]);

function enhanceUnitVertex(
  unitName: string,
  r: number,
  g: number,
  b: number,
  x: number,
  y: number,
  z: number,
): [number, number, number, number, number] {
  const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

  // 1) Exact shared human skin (133, 92, 64) across all 16 sculpted units
  if (Math.abs(r - 133) <= 3 && Math.abs(g - 92) <= 3 && Math.abs(b - 64) <= 3) {
    // Head zone detailing: natural hair cap, Sultan's royal beard, subtle neck/brow depth
    if (y > 0.440 && Math.abs(x) < 0.048) {
      if (unitName === 'lord') {
        // Dark royal espresso hair on back & temples
        if (y > 0.456 && z < -0.005) return [44, 30, 22, 0.0, 0.48];
        if (y > 0.486 && Math.abs(x) > 0.024 && z < 0.008) return [48, 33, 24, 0.0, 0.48];
        // Distinguished royal trimmed Persian beard & jawline
        if (y > 0.443 && y < 0.467 && z > 0.004 && Math.abs(x) < 0.028) {
          const chinFade = y < 0.461 || Math.abs(x) < 0.015;
          if (chinFade) return [42, 28, 20, 0.0, 0.48];
        }
      } else if (BARE_HEAD_UNITS.has(unitName)) {
        // Natural dark warm chestnut hair cap (replaces bald clay heads!)
        const isCrown = y > 0.494;
        const isBack = y > 0.456 && z < -0.006;
        const isSide = y > 0.482 && Math.abs(x) > 0.023 && z < 0.007;
        const isSideburn = y > 0.462 && y < 0.488 && Math.abs(x) > 0.031 && z > -0.004 && z < 0.014;
        if (isCrown || isBack || isSide || isSideburn) {
          const darkShift = unitName === 'engineer' ? 14 : unitName === 'tunneler' ? -10 : 0;
          return [clamp(62 + darkShift), clamp(43 + darkShift), clamp(29 + darkShift), 0.0, 0.48];
        }
        // Painted mustache above the lip (3D beard mesh adds the chin for some, per-instance)
        if (y > 0.457 && y < 0.467 && z > 0.012 && Math.abs(x) > 0.003 && Math.abs(x) < 0.021) {
          return [58, 41, 28, 0.0, 0.48];
        }
      } else if (OPEN_FACE_UNITS.has(unitName)) {
        // Archer / desert swordsman: painted mustache + soft jaw shadow beard
        if (y > 0.497 || (y > 0.466 && z < -0.011)) {
          return [52, 37, 26, 0.0, 0.48];
        }
        if (y > 0.457 && y < 0.467 && z > 0.012 && Math.abs(x) > 0.003 && Math.abs(x) < 0.021) {
          return [54, 39, 27, 0.0, 0.48];
        }
        if (y > 0.444 && y < 0.457 && z > 0.010 && Math.abs(x) < 0.023) {
          return [96, 72, 56, 0.0, 0.48]; // sun-darkened jaw stubble tone (shader hair-tints it)
        }
      } else if (y > 0.497 || (y > 0.466 && z < -0.011)) {
        return [52, 37, 26, 0.0, 0.48];
      }

      // Warm sun-kissed Persian skin with gentle neck & brow sculpting
      let sr = 226, sg = 176, sb = 136;
      if (y < 0.455) { sr *= 0.85; sg *= 0.83; sb *= 0.81; } // chin/neck crease AO
      else if (z > 0.016 && y > 0.478 && y < 0.488 && Math.abs(x) > 0.005 && Math.abs(x) < 0.020) {
        sr *= 0.90; sg *= 0.88; sb *= 0.86; // soft eye-socket shade
      } else if (z > 0.021 && y >= 0.466 && y < 0.484 && Math.abs(x) < 0.006) {
        sr = Math.min(244, sr + 12); sg = Math.min(194, sg + 6); sb = Math.min(156, sb + 4); // nose-bridge highlight
      } else if (z > 0.020 && y > 0.466 && y < 0.479) {
        sr = Math.min(242, sr + 8); sg = Math.min(190, sg + 3); // warm cheek/nose bounce
      }
      return [sr, sg, sb, 0.0, 0.25];
    }
    // Hands & forearms: slightly warm-tanned natural skin
    return [218, 168, 129, 0.0, 0.25];
  }

  // 2) Exact boots / dark leather shoes (51, 38, 28)
  if (Math.abs(r - 51) <= 3 && Math.abs(g - 38) <= 3 && Math.abs(b - 28) <= 3) {
    return [96, 68, 46, 0.0, 0.60];
  }

  // 3) Exact steel blades / iron helmets / weapons (42, 41, 42) — previously pitch-black!
  if (Math.abs(r - 42) <= 3 && Math.abs(g - 41) <= 3 && Math.abs(b - 42) <= 3) {
    if (unitName === 'assassin') return [126, 134, 146, 0.0, 0.84];
    return [174, 183, 196, 0.0, 0.86];
  }

  // 4) Exact oiled walnut wood shafts / bows / ladders (65, 43, 24)
  if (Math.abs(r - 65) <= 3 && Math.abs(g - 43) <= 3 && Math.abs(b - 24) <= 3) {
    return [128, 87, 52, 0.0, 0.58];
  }

  // 5) Royal Gold crown / pauldrons / filigree on King
  if (
    (Math.abs(r - 219) <= 5 && Math.abs(g - 173) <= 5 && Math.abs(b - 61) <= 5) ||
    (Math.abs(r - 184) <= 5 && Math.abs(g - 148) <= 5 && Math.abs(b - 56) <= 5)
  ) {
    const hi = r > 200;
    return [hi ? 248 : 226, hi ? 208 : 184, hi ? 84 : 70, 0.0, 1.0];
  }

  // 6) Glowing flame on fire_thrower
  if (r > 240 && g > 120 && b < 60) {
    return [255, 168, 62, 0.0, 0.0];
  }

  // 7) Bright polished plate steel (e.g. swordsman armor)
  if (Math.abs(r - g) <= 8 && Math.abs(g - b) <= 8 && r >= 108) {
    const base = Math.min(226, r * 1.36);
    return [base - 2, base + 1, Math.min(234, base + 7), 0.0, 0.90];
  }

  // 8) Crisp woven waist belt accent separating tunic from trousers
  if (BELTED_UNITS.has(unitName) && y >= 0.278 && y <= 0.301 && Math.abs(x) < 0.056) {
    if (unitName === 'lord' && Math.abs(x) < 0.015 && z > 0.014) {
      return [246, 204, 80, 0.0, 1.0]; // gleaming royal gold belt buckle!
    }
    return [unitName === 'lord' ? 74 : 84, unitName === 'lord' ? 46 : 58, unitName === 'lord' ? 30 : 38, 0.0, 0.62];
  }

  // 9) Contrast cloth trim (matClass 0.12): collar band, sleeve cuffs & tunic hem.
  //    Fixed per-body colors from TRIM_COLORS so outfits read as tailored, not flat.
  {
    const ax = Math.abs(x);
    // Bands chosen against the REAL LCUN cloth vertex distribution (see tools/asset-check.ts):
    // skirt hem ~y0.13-0.15, waist sash ~y0.255-0.27, collar/neckline ~y0.40-0.415.
    const isHem = y >= 0.128 && y <= 0.152 && ax < 0.078;
    const isSash = y >= 0.255 && y <= 0.271 && ax < 0.062;
    const isCollar = y >= 0.400 && y <= 0.414 && ax < 0.048;
    if (isCollar || isSash || isHem) {
      const [tr, tg, tb] = hexRgb(TRIM_COLORS[unitName] ?? 0xd8c49a);
      const shade = isSash ? 0.82 : isHem ? 0.9 : 1.0;
      return [clamp(tr * shade), clamp(tg * shade), clamp(tb * shade), 0.0, 0.12];
    }
  }

  // 10) Fabric / tunics / trousers / cloaks — smooth tonal lift + crisp saturation
  let lr = Math.pow(Math.max(0.01, r / 255), 0.72) * 255;
  let lg = Math.pow(Math.max(0.01, g / 255), 0.72) * 255;
  let lb = Math.pow(Math.max(0.01, b / 255), 0.72) * 255;
  const lum = lr * 0.299 + lg * 0.587 + lb * 0.114;
  const sat = unitName === 'lord' ? 1.38 : unitName === 'assassin' ? 1.05 : 1.24;
  lr = clamp(lum + (lr - lum) * sat);
  lg = clamp(lum + (lg - lum) * sat);
  lb = clamp(lum + (lb - lum) * sat);

  // Cloth-only tint mask: protects skin, hair, boots, wood, steel & gold from muddy tinting!
  let tintMask = 0.0;
  if (unitName === 'peasant') {
    // Neutralized crisp ivory base so diverse 8-color citizen palette multiplies cleanly!
    const isUpperTunic = y >= 0.300 && !(Math.abs(r - 79) <= 4 && Math.abs(g - 64) <= 4 && Math.abs(b - 46) <= 4);
    if (isUpperTunic) {
      const shade = Math.min(238, Math.max(176, lum * 1.16));
      return [shade, shade * 0.985, shade * 0.955, 1.0, 0.0];
    }
    // Slightly varied natural wool trousers
    return [clamp(lr * 0.92), clamp(lg * 0.90), clamp(lb * 0.88), 0.22, 0.0];
  } else if (unitName === 'lord') {
    // Rich imperial amethyst-purple robe (untinted so King NEVER turns muddy yellow!)
    return [lr, lg, lb, 0.0, 0.0];
  } else if (y > 0.298) {
    // Subtle faction tint ONLY on soldiers' upper tunic/tabard fabric
    tintMask = unitName === 'assassin' ? 0.2 : 0.62;
  }
  return [lr, lg, lb, tintMask, 0.0];
}

/** Add subtle stylized almond eyes, brows & mouth flush against exposed human faces (zero uncanny clutter). */
function buildFaceAccents(isKing: boolean): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const eyeCol = 0x20150e;
  const browCol = isKing ? 0x2a1c14 : 0x3b281c;
  for (const sx of [-0.0105, 0.0105]) {
    const eye = new THREE.SphereGeometry(0.0038, 6, 5);
    eye.scale(1.18, 0.92, 0.55);
    eye.translate(sx, 0.4805, 0.0260);
    parts.push(tagGeo(eye, eyeCol, 0, [0, 0, 0], 0.0, 0.60, 1.0));

    const brow = new THREE.BoxGeometry(0.0082, 0.0021, 0.0020);
    brow.rotateZ(sx > 0 ? (isKing ? -0.10 : -0.04) : (isKing ? 0.10 : 0.04));
    brow.translate(sx, 0.4860, 0.0256);
    parts.push(tagGeo(brow, browCol, 0, [0, 0, 0], 0.0, 0.48, 1.0));
  }
  // Small calm mouth line under the nose (hidden naturally on the bearded King)
  if (!isKing) {
    const mouth = new THREE.BoxGeometry(0.0085, 0.0018, 0.0020);
    mouth.translate(0, 0.4615, 0.0250);
    parts.push(tagGeo(mouth, 0x7a4a36, 0, [0, 0, 0], 0.0, 0.25, 1.0));
  }
  return parts;
}

/** Build a sculpted flowing double-sided royal crimson-burgundy velvet cape + gold trim + crown ruby for Sultan Farhad Shah. */
function buildKingRegalia(): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];

  // Flowing multi-segment curved royal cape (aPart = 7.0 -> organic wind sway in shader!)
  const cols = 6, rows = 8;
  const pos: number[] = [];
  const col: number[] = [];
  const pa: number[] = [];
  const pv: number[] = [];
  const am: number[] = [];
  const idx: number[] = [];
  const tc = new THREE.Color();

  const pushLayer = (zOff: number, flip: boolean) => {
    const base = pos.length / 3;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows; // 0 = shoulders, 1 = hem
      const halfW = 0.056 + v * 0.044 + Math.sin(v * Math.PI) * 0.008;
      const y = 0.422 - v * 0.352;
      const zCenter = -0.049 - v * 0.052 - v * v * 0.016 + zOff;
      for (let c = 0; c <= cols; c++) {
        const u = (c / cols) * 2 - 1; // -1 .. +1
        const x = u * halfW;
        // Soft U-wrap around shoulders + subtle vertical drape folds
        const wrap = (1 - u * u) * -0.013 * (1 - v * 0.35);
        const fold = Math.sin(u * Math.PI * 2.0) * 0.0045 * v;
        pos.push(x, y, zCenter + wrap + fold);

        const isHem = r >= rows - 1 || (v > 0.12 && (c === 0 || c === cols));
        const isGoldBand = r === rows || (c === 0 || c === cols);
        if (isGoldBand) {
          tc.setRGB(246 / 255, 204 / 255, 82 / 255, THREE.SRGBColorSpace);
          am.push(0.0, 1.0, v);
        } else if (isHem) {
          tc.setRGB(214 / 255, 168 / 255, 62 / 255, THREE.SRGBColorSpace);
          am.push(0.0, 0.92, v);
        } else if (!flip) {
          // Outer plush imperial crimson velvet with vertical fold shade
          const s = 0.88 + 0.14 * (1 - v * 0.45) + Math.cos(u * Math.PI * 2.0) * 0.06;
          tc.setRGB(Math.min(1, (162 * s) / 255), Math.min(1, (28 * s) / 255), Math.min(1, (48 * s) / 255), THREE.SRGBColorSpace);
          am.push(0.0, 0.0, v);
        } else {
          // Deep royal plum-burgundy inner lining
          tc.setRGB(96 / 255, 24 / 255, 44 / 255, THREE.SRGBColorSpace);
          am.push(0.0, 0.0, v);
        }
        col.push(tc.r, tc.g, tc.b);
        pa.push(7.0);
        pv.push(0, 0.422, -0.049);
      }
    }
    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = base + r * stride + c;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        if (flip) {
          idx.push(a, b, d, b, e, d);
        } else {
          idx.push(a, d, b, b, d, e);
        }
      }
    }
  };
  pushLayer(-0.0025, false); // outer back face (normals point -Z)
  pushLayer(0.0025, true);   // inner front face (normals point +Z)

  const cape = new THREE.BufferGeometry();
  cape.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  cape.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
  cape.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(pa), 1));
  cape.setAttribute('aPivot', new THREE.BufferAttribute(new Float32Array(pv), 3));
  cape.setAttribute('aMat', new THREE.BufferAttribute(new Float32Array(am), 3));
  cape.setIndex(idx);
  cape.computeVertexNormals();
  parts.push(cape);

  // Golden imperial shoulder clasps anchoring the royal cape
  for (const sx of [-0.052, 0.052]) {
    const clasp = new THREE.SphereGeometry(0.0115, 8, 6);
    clasp.scale(1.15, 0.72, 1.15);
    clasp.translate(sx, 0.425, -0.022);
    parts.push(tagGeo(clasp, 0xf6cc52, 0, [0, 0, 0], 0.0, 1.0, 1.0));
  }

  // Crimson velvet inner royal crown cushion + gleaming front ruby gem
  const cap = new THREE.SphereGeometry(0.029, 10, 7);
  cap.scale(1.0, 0.65, 1.0);
  cap.translate(0, 0.512, -0.004);
  parts.push(tagGeo(cap, 0x9e1c30, 0, [0, 0, 0], 0.0, 0.0, 1.0));

  const ruby = new THREE.OctahedronGeometry(0.0056, 0);
  ruby.scale(0.9, 1.15, 0.65);
  ruby.translate(0, 0.514, 0.031);
  parts.push(tagGeo(ruby, 0xe11d48, 0, [0, 0, 0], 0.0, 0.95, 1.0));

  // Royal trimmed mustache & pointed chin beard accent for dignified Sultan silhouette
  const beard = new THREE.ConeGeometry(0.016, 0.022, 7);
  beard.rotateX(Math.PI);
  beard.scale(1.05, 0.85, 0.68);
  beard.translate(0, 0.449, 0.019);
  parts.push(tagGeo(beard, 0x2a1c14, 0, [0, 0, 0], 0.0, 0.48, 1.0));

  return parts;
}

/** Add signature sculpted right-hand tool (aPart=2) for units whose base mesh had empty hands. */
function buildUnitTool(unitName: string): THREE.BufferGeometry[] {
  const piv: [number, number, number] = [-0.052, SHOULDER, -0.010];
  const parts: THREE.BufferGeometry[] = [];
  if (unitName === 'tunneler') {
    const shaft = new THREE.CylinderGeometry(0.0055, 0.006, 0.18, 5);
    shaft.translate(-0.226, 0.455, -0.014);
    parts.push(tagGeo(shaft, 0x7c5332, 2, piv, 0.0, 0.58, 1.0));
    const head = new THREE.BoxGeometry(0.013, 0.016, 0.115);
    head.translate(-0.226, 0.538, -0.014);
    parts.push(tagGeo(head, 0xa8b4c4, 2, piv, 0.0, 0.86, 1.0));
  } else if (unitName === 'engineer') {
    const shaft = new THREE.CylinderGeometry(0.0055, 0.006, 0.16, 5);
    shaft.translate(-0.226, 0.446, -0.014);
    parts.push(tagGeo(shaft, 0x855a36, 2, piv, 0.0, 0.58, 1.0));
    const head = new THREE.BoxGeometry(0.022, 0.024, 0.052);
    head.translate(-0.226, 0.522, -0.014);
    parts.push(tagGeo(head, 0x9aa6b5, 2, piv, 0.0, 0.86, 1.0));
  }
  return parts;
}

function unpackGlobalPlanarUnits(
  units: LcmMeta['units'],
  slab: Uint8Array,
  out: Map<string, THREE.BufferGeometry>,
) {
  let totV = 0, totI = 0;
  for (const u of units) { totV += u[1]; totI += u[2]; }
  const i8 = new Int8Array(slab.buffer, slab.byteOffset, slab.byteLength);
  const kCol = new THREE.Color();

  let vCur = 0, iCur = 0;
  for (const [name, V, I, minX, minY, minZ, spX, spY, spZ] of units) {
    const pxHi = vCur, pxLo = totV + vCur;
    const pyHi = 2 * totV + vCur, pyLo = 3 * totV + vCur;
    const pzHi = 4 * totV + vCur, pzLo = 5 * totV + vCur;
    const nxOff = 6 * totV + vCur, nyOff = 7 * totV + vCur, nzOff = 8 * totV + vCur;
    const rOff = 9 * totV + vCur, gOff = 10 * totV + vCur, bOff = 11 * totV + vCur;
    const bnOff = 12 * totV + vCur;
    const iHi = 13 * totV + iCur, iLo = 13 * totV + totI + iCur;

    const pos = new Float32Array(V * 3);
    const nrm = new Float32Array(V * 3);
    const col = new Float32Array(V * 3);
    const part = new Float32Array(V);
    const piv = new Float32Array(V * 3);
    const matA = new Float32Array(V * 3);

    let qx = 0, qy = 0, qz = 0;
    for (let v = 0; v < V; v++) {
      qx = (qx + ((slab[pxHi + v] << 8) | slab[pxLo + v])) & 0xffff;
      qy = (qy + ((slab[pyHi + v] << 8) | slab[pyLo + v])) & 0xffff;
      qz = (qz + ((slab[pzHi + v] << 8) | slab[pzLo + v])) & 0xffff;
      const x = minX + (qx / 65535) * spX;
      const y = minY + (qy / 65535) * spY;
      const z = minZ + (qz / 65535) * spZ;
      pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;

      const nx = i8[nxOff + v] / 127, ny = i8[nyOff + v] / 127, nz = i8[nzOff + v] / 127;
      const nl2 = Math.hypot(nx, ny, nz) || 1;
      nrm[v * 3] = nx / nl2; nrm[v * 3 + 1] = ny / nl2; nrm[v * 3 + 2] = nz / nl2;

      const [er, eg, eb, tintMask, matClass] = enhanceUnitVertex(
        name, slab[rOff + v], slab[gOff + v], slab[bOff + v], x, y, z,
      );
      kCol.setRGB(er / 255, eg / 255, eb / 255, THREE.SRGBColorSpace);
      col[v * 3] = kCol.r; col[v * 3 + 1] = kCol.g; col[v * 3 + 2] = kCol.b;

      const b = slab[bnOff + v];
      let p = 0;
      if ((b >= 8 && b <= 10) || (!KNOWN_BONES.has(b) && y > 0.3 && Math.abs(x) > 0.055 && b !== 5)) p = x > 0 ? 1 : 2;
      else if (b >= 32 && b <= 34) p = 2;
      else if (b >= 55 && b <= 58) p = 3;
      else if (b >= 60 && b <= 63) p = 4;
      else if (!KNOWN_BONES.has(b) && y < 0.285 && y > 0.0) p = x >= 0 ? 3 : 4;
      part[v] = p;

      let w = 1.0;
      if (p === 1 || p === 2) {
        piv[v * 3] = p === 1 ? 0.052 : -0.052;
        piv[v * 3 + 1] = SHOULDER;
        piv[v * 3 + 2] = -0.010;
        // Smooth rounded deltoid bend across the upper-arm socket (prevents T-pose armpit pinching!)
        if (b === 8 || b === 32) {
          const ax = Math.abs(x);
          const t = Math.max(0, Math.min(1, (ax - 0.036) / 0.036));
          w = t * t * (3 - 2 * t);
        }
      } else if (p === 3 || p === 4) {
        piv[v * 3] = p === 3 ? 0.031 : -0.031;
        piv[v * 3 + 1] = HIP;
        piv[v * 3 + 2] = 0.0;
        if (y > 0.235) {
          const t = Math.max(0, Math.min(1, (0.288 - y) / 0.053));
          w = t * t * (3 - 2 * t);
        }
      }
      matA[v * 3] = tintMask;
      matA[v * 3 + 1] = matClass;
      matA[v * 3 + 2] = w;
    }

    const idx = new Uint16Array(I);
    let curI = 0;
    for (let i = 0; i < I; i++) {
      curI = (curI + ((slab[iHi + i] << 8) | slab[iLo + i])) & 0xffff;
      idx[i] = curI;
    }

    const baseGeo = new THREE.BufferGeometry();
    baseGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    baseGeo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    baseGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    baseGeo.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
    baseGeo.setAttribute('aPivot', new THREE.BufferAttribute(piv, 3));
    baseGeo.setAttribute('aMat', new THREE.BufferAttribute(matA, 3));
    baseGeo.setIndex(new THREE.BufferAttribute(idx, 1));

    const extras: THREE.BufferGeometry[] = [];
    if (OPEN_FACE_UNITS.has(name)) extras.push(...buildFaceAccents(name === 'lord'));
    if (name === 'lord') extras.push(...buildKingRegalia());
    if (name === 'tunneler' || name === 'engineer') extras.push(...buildUnitTool(name));

    const g = extras.length ? mergeSimpleGeos([baseGeo, ...extras]) : baseGeo;
    g.computeBoundingSphere();
    g.boundingSphere!.radius = 0.95;
    out.set(name, g);
    vCur += V; iCur += I;
  }
}

/** Tiny zero-dependency indexed BufferGeometry merger (replaces three/examples BufferGeometryUtils). */
function mergeSimpleGeos(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const attrs = ['position', 'normal', 'color', 'aPart', 'aPivot', 'aMat'] as const;
  let totV = 0, totI = 0;
  for (const g of parts) {
    totV += g.getAttribute('position').count;
    totI += g.index ? g.index.count : g.getAttribute('position').count;
  }
  const out = new THREE.BufferGeometry();
  for (const name of attrs) {
    const itemSize = parts[0].getAttribute(name).itemSize;
    const arr = new Float32Array(totV * itemSize);
    let off = 0;
    for (const g of parts) {
      const a = g.getAttribute(name).array as Float32Array;
      arr.set(a, off);
      off += a.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
  }
  const idx = totV < 65535 ? new Uint16Array(totI) : new Uint32Array(totI);
  let vOff = 0, iOff = 0;
  for (const g of parts) {
    const n = g.getAttribute('position').count;
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) idx[iOff++] = g.index.getX(i) + vOff;
    } else {
      for (let i = 0; i < n; i++) idx[iOff++] = vOff + i;
    }
    vOff += n;
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

function tagGeo(
  g: THREE.BufferGeometry,
  color: number,
  part: number,
  pivot: [number, number, number],
  tintMask = 0.0,
  matClass = 0.0,
  limbWeight = 1.0,
) {
  g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  const col = new THREE.Color().setHex(color, THREE.SRGBColorSpace);
  const c = new Float32Array(n * 3), pa = new Float32Array(n).fill(part), pv = new Float32Array(n * 3);
  const am = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
    pv.set(pivot, i * 3);
    am[i * 3] = tintMask; am[i * 3 + 1] = matClass; am[i * 3 + 2] = limbWeight;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setAttribute('aPart', new THREE.BufferAttribute(pa, 1));
  g.setAttribute('aPivot', new THREE.BufferAttribute(pv, 3));
  g.setAttribute('aMat', new THREE.BufferAttribute(am, 3));
  return g;
}

/** Sculpted original horse (desert stallion or armored knight charger). */
function buildHorse(armored: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const coat = armored ? 0x5d412e : 0x986135;
  const mane = armored ? 0x221710 : 0x321f13;
  const cloth = armored ? 0xe6dfd2 : 0xd6b278;
  const steel = 0xb4bfcc;

  const body = new THREE.CapsuleGeometry(0.105, 0.38, 5, 10);
  body.rotateX(Math.PI / 2); body.translate(0, 0.33, 0);
  parts.push(tagGeo(body, coat, 0, [0, 0, 0], 0.0, 0.36)); // 0.36 = horse coat (per-instance palette in shader)

  const chest = new THREE.SphereGeometry(0.11, 8, 6);
  chest.scale(0.95, 1.0, 1.15); chest.translate(0, 0.34, 0.19);
  parts.push(tagGeo(chest, armored ? steel : coat, 0, [0, 0, 0], 0.0, armored ? 0.88 : 0.36));

  const saddle = new THREE.BoxGeometry(0.225, armored ? 0.19 : 0.11, armored ? 0.44 : 0.24);
  saddle.translate(0, armored ? 0.31 : 0.37, -0.01);
  parts.push(tagGeo(saddle, cloth, 0, [0, 0, 0], 0.72, 0.0));

  const seat = new THREE.BoxGeometry(0.17, 0.04, 0.17);
  seat.translate(0, 0.44, -0.02);
  parts.push(tagGeo(seat, 0x4f311c, 0, [0, 0, 0], 0.0, 0.60));

  const neckPiv: [number, number, number] = [0, 0.36, 0.19];
  const neck = new THREE.CapsuleGeometry(0.058, 0.19, 4, 8);
  neck.rotateX(-0.82); neck.translate(0, 0.46, 0.25);
  parts.push(tagGeo(neck, armored ? steel : coat, 8, neckPiv, 0.0, armored ? 0.88 : 0.36));

  const maneBox = new THREE.BoxGeometry(0.032, 0.19, 0.045);
  maneBox.rotateX(-0.82); maneBox.translate(0, 0.5, 0.21);
  parts.push(tagGeo(maneBox, mane, 8, neckPiv, 0.0, 0.48));

  const head = new THREE.CapsuleGeometry(0.046, 0.14, 4, 8);
  head.rotateX(Math.PI / 2 - 0.38); head.translate(0, 0.54, 0.38);
  parts.push(tagGeo(head, coat, 8, neckPiv, 0.0, 0.36));

  if (armored) {
    const chanfron = new THREE.BoxGeometry(0.06, 0.035, 0.15);
    chanfron.rotateX(0.38); chanfron.translate(0, 0.57, 0.39);
    parts.push(tagGeo(chanfron, steel, 8, neckPiv, 0.0, 0.90));
    const goldTrim = new THREE.BoxGeometry(0.232, 0.03, 0.45);
    goldTrim.translate(0, 0.22, -0.01);
    parts.push(tagGeo(goldTrim, 0xf2c652, 0, [0, 0, 0], 0.0, 1.0));
  }

  for (const sx of [-0.028, 0.028]) {
    const ear = new THREE.ConeGeometry(0.015, 0.05, 5);
    ear.translate(sx, 0.61, 0.32);
    parts.push(tagGeo(ear, mane, 8, neckPiv, 0.0, 0.48));
  }

  const tailPiv: [number, number, number] = [0, 0.35, -0.25];
  const tail = new THREE.CapsuleGeometry(0.024, 0.18, 3, 6);
  tail.rotateX(0.42); tail.translate(0, 0.29, -0.34);
  parts.push(tagGeo(tail, mane, 9, tailPiv, 0.0, 0.48));

  const legs: [number, number, number][] = [
    [0.064, 0.22, 5], [-0.064, 0.22, 6],
    [0.064, -0.22, 6], [-0.064, -0.22, 5],
  ];
  for (const [x, z, p] of legs) {
    const l = new THREE.CylinderGeometry(0.03, 0.021, 0.28, 6);
    l.translate(x, 0.14, z);
    parts.push(tagGeo(l, coat, p, [x, 0.28, z], 0.0, 0.36));
    const hoof = new THREE.CylinderGeometry(0.023, 0.025, 0.04, 6);
    hoof.translate(x, 0.02, z);
    parts.push(tagGeo(hoof, 0x241912, p, [x, 0.28, z], 0.0, 0.60));
  }
  const g = mergeSimpleGeos(parts);
  g.computeBoundingSphere();
  g.boundingSphere!.radius = 0.85;
  return g;
}

function buildFallbackBody(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const torso = new THREE.BoxGeometry(0.1, 0.17, 0.06); torso.translate(0, 0.37, 0); parts.push(tagGeo(torso, 0xcab999, 0, [0, 0, 0], 1.0, 0.0));
  const head = new THREE.SphereGeometry(0.04, 8, 6); head.translate(0, 0.5, 0); parts.push(tagGeo(head, 0xe0ae86, 0, [0, 0, 0], 0.0, 0.25));
  const al = new THREE.BoxGeometry(0.17, 0.035, 0.035); al.translate(0.13, 0.41, 0); parts.push(tagGeo(al, 0xe0ae86, 1, [0.052, SHOULDER, 0], 0.0, 0.25));
  const ar = new THREE.BoxGeometry(0.17, 0.035, 0.035); ar.translate(-0.13, 0.41, 0); parts.push(tagGeo(ar, 0xe0ae86, 2, [-0.052, SHOULDER, 0], 0.0, 0.25));
  const ll = new THREE.BoxGeometry(0.04, 0.2, 0.04); ll.translate(0.03, 0.15, 0); parts.push(tagGeo(ll, 0x6b5642, 3, [0.03, HIP, 0], 0.0, 0.0));
  const lr = new THREE.BoxGeometry(0.04, 0.2, 0.04); lr.translate(-0.03, 0.15, 0); parts.push(tagGeo(lr, 0x6b5642, 4, [-0.03, HIP, 0], 0.0, 0.0));
  const g = mergeSimpleGeos(parts);
  g.computeBoundingSphere(); g.boundingSphere!.radius = 0.9;
  return g;
}

/**
 * Articulated hierarchical two-bone procedural animation & stylized PBR shader for human units,
 * King's cape, and horses.
 * States (aAnim.y):
 *   0=idle, 1=walk/sprint, 2=melee/hammer/chop, 3=death, 4=carry cargo,
 *   5=mounted/horse gallop, 6=bow/crossbow draw, 7=farm/harvest, 8=chat/greet/salute, 9=firefight splash
 * Right arm (aPart=2, x<0, side=-1) holds melee weapons/tools & draws bowstrings;
 * Left arm  (aPart=1, x>0, side=+1) holds shields & bows/crossbows.
 */
const ANIM_HEAD = /* glsl */ `
attribute float aPart; attribute vec3 aPivot; attribute vec4 aAnim; attribute vec3 aMat; attribute vec4 aStyle;
mat3 rotX(float a){float c=cos(a),s=sin(a);return mat3(1.,0.,0., 0.,c,s, 0.,-s,c);}
mat3 rotY(float a){float c=cos(a),s=sin(a);return mat3(c,0.,-s, 0.,1.,0., s,0.,c);}
mat3 rotZ(float a){float c=cos(a),s=sin(a);return mat3(c,s,0., -s,c,0., 0.,0.,1.);}
vec3 animPos; mat3 animNrmM;
void computeAnim(){
  float ph = aAnim.x, st = aAnim.y, amp = aAnim.z, fall = aAnim.w;
  float seed = aStyle.w;
  float tau = 6.2831853;
  float sw = sin(ph * tau);
  float cw = cos(ph * tau);
  float w = aMat.z;
  float ampC = min(amp, 1.45);

  vec3 p = position;
  mat3 nM = mat3(1.0);
  vec3 bob = vec3(0.0);

  // Shared upper-body waist lean & counter-twist (keeps shoulders, head & cape 100% watertight!)
  float leanX = 0.0, twistY = 0.0, swayZ = 0.0;
  if (st < 0.5) {
    swayZ = sin(ph * tau * 0.5 + seed * tau) * 0.022;
  } else if (st < 1.5) {
    leanX = 0.065 + 0.065 * ampC;
    twistY = sw * 0.11 * ampC;
    swayZ = -sw * 0.025 * min(1.0, ampC);
  } else if (st < 2.5) {
    float k = fract(ph);
    float strike = smoothstep(0.0, 0.72, pow(k, 2.2));
    twistY = mix(-0.24, 0.24, strike);
    leanX = mix(-0.07, 0.15, strike);
  } else if (st > 3.5 && st < 4.5) {
    leanX = -0.05; // slight counter-balance when cradling heavy cargo
    twistY = sw * 0.045 * ampC;
  } else if (st > 4.5 && st < 5.5) {
    leanX = 0.05 + 0.08 * ampC;
  } else if (st > 5.5 && st < 6.5) {
    twistY = -0.32; // archer stance: left bow shoulder angled toward target
    leanX = 0.05;
  } else if (st > 6.5 && st < 7.5) {
    leanX = 0.22 + abs(sw) * 0.06; // organic harvesting stoop
    twistY = sw * 0.14;
  } else if (st > 7.5 && st < 8.5) {
    // Chatting / greeting / saluting the King
    leanX = 0.04 + sin(ph * tau * 2.0) * 0.025;
    twistY = sin(ph * tau + seed * 3.14) * 0.08;
  } else if (st > 8.5) {
    // Bucket-brigade firefighting heave!
    float k = fract(ph);
    float heave = smoothstep(0.0, 0.65, pow(k, 2.0));
    leanX = mix(-0.18, 0.28, heave);
  }

  float side = (aPart == 1.0 || aPart == 3.0) ? 1.0 : -1.0;

  if (aPart > 0.5 && aPart < 2.5) {
    // Human arms (part 1 = left +X shield/bow, part 2 = right -X weapon/tool/draw)
    float a = 0.0, low = 1.06, yaw = 0.0, elb = 0.22;
    if (st < 0.5) {
      a = sw * 0.045 * side;
      low = 1.06 + sw * 0.018;
      elb = 0.24 + cw * 0.04;
    } else if (st < 1.5) {
      a = -sw * 0.72 * side * min(1.28, ampC);
      low = 1.02 - 0.04 * max(0.0, ampC - 1.0);
      elb = 0.28 + max(0.0, -sw * side) * 0.52 * min(1.25, ampC);
    } else if (st < 2.5) {
      // FIXED handedness: right arm (side < 0) swings weapon/tool; left arm (side > 0) braces shield!
      float k = fract(ph);
      float strike = smoothstep(0.0, 0.72, pow(k, 2.2));
      if (side < 0.0) {
        low = mix(0.18, 0.52, strike);
        a = mix(-2.45, -0.14, strike);
        yaw = mix(0.22, -0.26, strike);
        elb = mix(0.88, 0.16, strike);
      } else {
        low = 0.72;
        a = -0.62 + sin(k * tau) * 0.14;
        yaw = -0.22;
        elb = 0.62;
      }
    } else if (st > 3.5 && st < 4.5) {
      // Cradling visible 3D cargo bundle in both bent forearms
      low = 0.72;
      a = -0.74 + sw * 0.05;
      yaw = side * 0.28;
      elb = 0.88;
    } else if (st > 4.5 && st < 5.5) {
      // Mounted cavalry: left holds reins/shield, right holds weapon ready
      if (side < 0.0) { low = 0.58; a = -0.78 + sw * 0.10 * ampC; elb = 0.52; }
      else { low = 0.74; a = -0.92 + sw * 0.06 * ampC; elb = 0.68; }
    } else if (st > 5.5 && st < 6.5) {
      // FIXED archery: left arm (side > 0) holds bow steady; right arm (side < 0) draws string back!
      float k = fract(ph);
      float draw = k < 0.62 ? smoothstep(0.0, 0.58, k) : (1.0 - smoothstep(0.62, 0.76, k));
      if (side > 0.0) {
        low = 0.14; a = -1.46; yaw = -0.18; elb = 0.08;
      } else {
        low = 0.24; a = mix(-1.26, -0.58, draw); yaw = mix(0.12, 0.44, draw); elb = mix(0.35, 1.38, draw);
      }
    } else if (st > 6.5 && st < 7.5) {
      // Farming / sowing / orchard harvest
      low = 0.54;
      a = -0.88 + sw * 0.42 * side;
      elb = 0.46 + abs(sw) * 0.22;
    } else if (st > 7.5 && st < 8.5) {
      // Expressive conversation wave / royal salute (right hand gestures warmly!)
      if (side < 0.0) {
        low = 0.46 - max(0.0, sw) * 0.22;
        a = -1.18 + sin(ph * tau * 2.0) * 0.26;
        yaw = -0.16 + cw * 0.14;
        elb = 0.86 + sw * 0.22;
      } else {
        low = 0.96; a = -0.22 + sw * 0.08; elb = 0.42;
      }
    } else if (st > 8.5) {
      // Bucket-brigade water splash heave!
      float k = fract(ph);
      float heave = smoothstep(0.0, 0.65, pow(k, 2.0));
      low = 0.62;
      a = mix(-0.12, -1.68, heave);
      yaw = side * 0.24;
      elb = mix(0.75, 0.22, heave);
    }

    // Hierarchical forearm elbow bend before shoulder rotation (eb=1.0 across all shields/weapons >= 0.142!)
    float eb = smoothstep(0.104, 0.138, abs(position.x));
    if (eb > 0.001) {
      vec3 ep = vec3(side * 0.122, 0.408, -0.016);
      mat3 eR = rotY(-side * elb * eb);
      p = eR * (p - ep) + ep;
      nM = eR * nM;
    }
    mat3 sR = rotY(yaw * w) * rotX(a * w) * rotZ(-side * low * w);
    p = sR * (p - aPivot) + aPivot;
    nM = sR * nM;
    // Inherit full waist lean/twist so shoulders never separate from torso
    vec3 wp = vec3(0.0, 0.275, -0.006);
    mat3 tR = rotY(twistY) * rotX(leanX) * rotZ(swayZ);
    p = tR * (p - wp) + wp;
    nM = tR * nM;
  } else if (aPart > 2.5 && aPart < 4.5) {
    // Human legs with realistic knee flexion!
    float a = 0.0, knee = 0.0, splay = 0.0;
    if ((st > 0.5 && st < 1.5) || (st > 3.5 && st < 4.5)) {
      float str = min(1.25, ampC);
      a = sw * 0.78 * side * str;
      // Shin bends backward (+rotX) on leg lift / push-off
      knee = (0.08 + 0.56 * max(0.0, sin((ph - 0.14) * tau) * side)) * min(1.2, str);
    } else if (st > 4.5 && st < 5.5) {
      // Natural seated cavalry riding posture straddling horse barrel!
      a = -0.58;
      knee = 0.76;
      splay = side * 0.22;
    } else if (st > 5.5 && st < 6.5) {
      a = side * 0.14;
      knee = 0.10;
    } else if (st > 1.5 && st < 2.5) {
      float k = fract(ph);
      a = side * mix(0.10, 0.20, smoothstep(0.0, 0.72, pow(k, 2.2)));
      knee = 0.12;
    }
    float kb = 1.0 - smoothstep(0.118, 0.165, position.y);
    if (kb > 0.001 && knee > 0.001) {
      vec3 kp = vec3(aPivot.x, 0.142, 0.0);
      mat3 kR = rotX(knee * kb);
      p = kR * (p - kp) + kp;
      nM = kR * nM;
    }
    mat3 hR = rotZ(splay * w) * rotX(a * w);
    p = hR * (p - aPivot) + aPivot;
    nM = hR * nM;
  } else if (aPart > 4.5 && aPart < 6.5) {
    // Horse legs (gallop phase offset)
    float s2 = aPart == 5.0 ? 1.0 : -1.0;
    float a = sw * 0.90 * s2 * min(1.3, ampC);
    mat3 hR = rotX(a);
    p = hR * (p - aPivot) + aPivot;
    nM = hR * nM;
  } else if (aPart > 6.5 && aPart < 7.5) {
    // King's flowing royal velvet cape (inherits waist lean & billows naturally)
    float walkLift = (st > 0.5 && st < 1.5) ? 0.24 * ampC + abs(sw) * 0.09 * ampC : 0.04;
    float breeze = sin(ph * tau + position.x * 14.0 - w * 4.2) * (0.012 + 0.016 * ampC) * w * w;
    mat3 cR = rotX(-(walkLift + sw * 0.035) * w);
    p = cR * (p - aPivot) + aPivot + vec3(0.0, 0.0, -breeze);
    nM = cR * nM;
    vec3 wp = vec3(0.0, 0.275, -0.006);
    mat3 tR = rotY(twistY) * rotX(leanX) * rotZ(swayZ);
    p = tR * (p - wp) + wp;
    nM = tR * nM;
  } else if (aPart > 7.5 && aPart < 8.5) {
    // Horse neck & head: rhythmic gallop bob when moving, gentle nod when resting!
    float nod = ampC > 0.05 ? sin(ph * tau - 0.6) * 0.16 * min(1.2, ampC) : sin(ph * tau * 0.5 + seed * tau) * 0.06;
    float look = ampC < 0.05 ? sin(ph * tau * 0.35 + seed * 11.0) * 0.12 : 0.0;
    mat3 nR = rotY(look) * rotX(nod);
    p = nR * (p - aPivot) + aPivot;
    nM = nR * nM;
  } else if (aPart > 8.5) {
    // Horse tail: organic swish & gallop trail lift!
    float swish = sin(ph * tau * 0.8 + seed * 9.0) * (0.14 + 0.10 * min(1.0, ampC));
    float lift = 0.24 * min(1.2, ampC) + abs(sw) * 0.08 * min(1.0, ampC);
    mat3 tlR = rotY(swish) * rotX(lift);
    p = tlR * (p - aPivot) + aPivot;
    nM = tlR * nM;
  } else {
    // Torso, pelvis & head (aPart == 0)
    // Organic head look-around / attentive nod above neck (y > 0.440)
    float hw = smoothstep(0.436, 0.456, position.y);
    if (hw > 0.001 && (st < 0.5 || (st > 7.5 && st < 8.5))) {
      float hy = st < 0.5
        ? sin(ph * tau * 0.5 + seed * 12.56) * 0.24 * smoothstep(0.15, 0.85, sin(ph * tau * 0.25 + seed * 7.0) * 0.5 + 0.5)
        : sin(ph * tau * 1.0 + seed * 4.0) * 0.10;
      float hx = st < 0.5
        ? sin(ph * tau * 0.35 + seed * 5.0) * 0.05
        : sin(ph * tau * 2.0) * 0.11;
      vec3 np = vec3(0.0, 0.442, -0.004);
      mat3 hdR = rotY(hy * hw) * rotX(hx * hw);
      p = hdR * (p - np) + np;
      nM = hdR * nM;
    }
    if (st < 0.5) {
      float breath = smoothstep(0.28, 0.44, position.y);
      bob.y += sw * 0.0048 * breath;
    }
    // Smooth waist bend/twist across human torso (horses stay level because st==5 has pitch bob)
    float tw = smoothstep(0.265, 0.340, position.y);
    if (tw > 0.001 && !(st > 4.5 && st < 5.5 && abs(position.z) > 0.11)) {
      vec3 wp = vec3(0.0, 0.275, -0.006);
      mat3 tR = rotY(twistY * tw) * rotX(leanX * tw) * rotZ(swayZ * tw);
      p = tR * (p - wp) + wp;
      nM = tR * nM;
    }
  }

  // Vertical gait bounce
  if ((st > 0.5 && st < 1.5) || (st > 3.5 && st < 4.5)) bob.y += abs(sw) * 0.015 * min(1.3, ampC);
  if (st > 4.5 && st < 5.5) bob.y += abs(sw) * 0.019 * min(1.3, ampC);

  // Smooth eased death collapse
  if (st > 2.5 && st < 3.5) {
    float e = 1.0 - pow(1.0 - clamp(fall, 0.0, 1.0), 3.0);
    vec3 fp = vec3(0.0, 0.06, 0.0);
    mat3 fR = rotX(-1.52 * e);
    p = fR * (p - fp) + fp;
    nM = fR * nM;
    bob.y -= 0.025 * e;
  }

  animPos = p + bob;
  animNrmM = nM;
}`;

export function injectAnim(mat: THREE.Material, depth = false, uRimCol?: { value: THREE.Color }) {
  const rimU = uRimCol ?? { value: new THREE.Color(1.0, 0.90, 0.72) };
  mat.onBeforeCompile = (sh) => {
    if (!depth) sh.uniforms.uUnitRimCol = rimU;
    sh.vertexShader = ANIM_HEAD + (depth ? '\n' : '\nvarying float vMatClass;\nvarying float vVertAO;\nvarying float vHitFlash;\n') + sh.vertexShader;
    if (!depth) {
      sh.vertexShader = sh.vertexShader.replace(
        '#include <beginnormal_vertex>',
        'computeAnim(); vec3 objectNormal = animNrmM * vec3(normal);\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3(tangent.xyz);\n#endif',
      );
      sh.vertexShader = sh.vertexShader.replace(
        '#include <color_vertex>',
        `#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
          vColor = vec4( 1.0 );
        #endif
        #ifdef USE_COLOR_ALPHA
          vColor *= color;
        #elif defined( USE_COLOR )
          vColor.rgb *= color;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, aMat.x );
        #endif
        #ifdef USE_BATCHING_COLOR
          vColor *= getBatchingColor( getIndirectIndex( gl_DrawID ) );
        #endif
        // CharacterStudio-style trait palettes (characters.ts): aStyle.x = skin tone
        // or horse coat index, aStyle.y = hair/mane color index. Ratios are linear-space
        // conversions of SKIN_TONES / HAIR_COLORS / COAT_COLORS vs the sculpted base colors.
        if (aMat.y > 0.16 && aMat.y < 0.34) {
          float tone = floor(aStyle.x + 0.5);
          vec3 ratio = vec3(1.0);
          if (tone < 0.5) ratio = vec3(0.265, 0.180, 0.133);       // deep bronze
          else if (tone < 1.5) ratio = vec3(0.401, 0.269, 0.184);  // bronze
          else if (tone < 2.5) ratio = vec3(0.557, 0.402, 0.271);  // warm tan
          else if (tone > 3.5) ratio = vec3(1.146, 1.330, 1.428);  // light warm (3 = sculpted base)
          vColor.rgb *= ratio;
        } else if (aMat.y > 0.34 && aMat.y < 0.42) {
          float coat = floor(aStyle.x + 0.5);
          if (coat > 0.5 && coat < 1.5) vColor.rgb *= vec3(1.14, 0.84, 0.81);       // chestnut
          else if (coat > 1.5 && coat < 2.5) vColor.rgb *= vec3(0.10, 0.14, 0.28);  // black
          else if (coat > 2.5 && coat < 3.5) {                                       // dapple gray
            float lum = dot(vColor.rgb, vec3(0.3333));
            vColor.rgb = mix(vec3(lum * 1.55), vColor.rgb, 0.22);
          } else if (coat > 3.5) vColor.rgb *= vec3(2.00, 2.98, 3.14);               // palomino (0 = bay base)
        } else if (aMat.y > 0.42 && aMat.y < 0.53 && position.y > 0.25) {
          float hc = floor(aStyle.y + 0.5);
          vec3 target = vec3(0.042, 0.021, 0.012); // dark brown (sculpted base)
          if (hc < 0.5) target = vec3(0.024, 0.011, 0.007);       // espresso
          else if (hc > 1.5 && hc < 2.5) target = vec3(0.157, 0.060, 0.019); // chestnut
          else if (hc > 2.5 && hc < 3.5) target = vec3(0.278, 0.078, 0.021); // auburn
          else if (hc > 3.5 && hc < 4.5) target = vec3(0.438, 0.226, 0.078); // sandy
          else if (hc > 4.5) target = vec3(0.514, 0.468, 0.391);             // silver elder
          float shade = clamp(dot(vColor.rgb, vec3(0.3333)) / 0.027, 0.55, 1.45);
          vColor.rgb = target * shade;
        } else if (aMat.y > 0.08 && aMat.y < 0.16) {
          // Cloth trim: gentle per-person value shift so collar/cuffs/hem never look flat
          vColor.rgb *= 0.92 + fract(aStyle.w * 7.31) * 0.16;
        }
        vColor.rgb *= mix( 1.0, 0.72, clamp( aAnim.w, 0.0, 1.0 ) );
        vMatClass = aMat.y;
        vHitFlash = clamp( aStyle.z, 0.0, 1.0 );
        // Stylized overhead RTS vertical luminance gradient (grounded dark boots -> crisp bright torso/face)
        vVertAO = mix( 0.76, 1.08, smoothstep( 0.0, 0.47, position.y ) );`,
      );
      sh.fragmentShader = 'uniform vec3 uUnitRimCol;\nvarying float vMatClass;\nvarying float vVertAO;\nvarying float vHitFlash;\n' + sh.fragmentShader;
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.rgb *= vVertAO;',
      );
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = 0.84;
        if (vMatClass > 0.94) roughnessFactor = 0.20;
        else if (vMatClass > 0.76) roughnessFactor = 0.26;
        else if (vMatClass > 0.54) roughnessFactor = 0.50;
        else if (vMatClass > 0.40) roughnessFactor = 0.56;
        else if (vMatClass > 0.16) roughnessFactor = 0.62;
        else if (vMatClass > 0.08) roughnessFactor = 0.52;`,
      );
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <metalnessmap_fragment>',
        `float metalnessFactor = 0.02;
        if (vMatClass > 0.94) metalnessFactor = 0.88;
        else if (vMatClass > 0.76) metalnessFactor = 0.78;
        else if (vMatClass > 0.54) metalnessFactor = 0.06;`,
      );
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <opaque_fragment>',
        `// Warm subsurface wrap bounce on human skin (prevents harsh flat shadows on faces!)
        if (vMatClass > 0.16 && vMatClass < 0.34) {
          outgoingLight += diffuseColor.rgb * vec3(0.14, 0.08, 0.055) * (0.35 + 0.65 * max(uUnitRimCol.r, uUnitRimCol.b));
        }
        // Time-of-day aware Fresnel silhouette rim (warm sun by day, fiery sunset, pale moonlight at night!)
        float rimN = 1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
        float rimPow = pow(rimN, 2.9);
        float rimStr = vMatClass > 0.76 ? 0.28 : (vMatClass > 0.16 && vMatClass < 0.34 ? 0.14 : 0.105);
        outgoingLight += uUnitRimCol * rimPow * rimStr;
        // Brief crisp combat hit-flash feedback
        if (vHitFlash > 0.01) {
          outgoingLight = mix(outgoingLight, vec3(1.15, 0.46, 0.34), vHitFlash * 0.58);
        }
        #include <opaque_fragment>`,
      );
    } else {
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', 'computeAnim();\n#include <begin_vertex>');
    }
    sh.vertexShader = sh.vertexShader.replace(
      '#include <begin_vertex>',
      'vec3 transformed = animPos;',
    );
  };
  mat.customProgramCacheKey = () => 'anim_v5_chars_' + (depth ? 'd' : 'm');
}

export function injectFlagWave(mat: THREE.Material, uTime: { value: number }) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uFlagTime = uTime;
    sh.vertexShader = 'uniform float uFlagTime;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      if (position.x > 0.02) {
        float w = smoothstep(0.02, 0.36, position.x);
        transformed.z += sin(uFlagTime * 4.8 + position.x * 13.0 + position.y * 4.0) * 0.055 * w;
        transformed.y += cos(uFlagTime * 3.4 + position.x * 9.0) * 0.015 * w;
      }`,
    );
  };
  mat.customProgramCacheKey = () => 'flag_wave_v1';
}
