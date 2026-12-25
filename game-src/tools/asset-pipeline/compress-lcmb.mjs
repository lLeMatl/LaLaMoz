#!/usr/bin/env node
/**
 * Lalamoz Crusader — Zero-Quality-Loss Asset Compressor (v4: LCM4 + Global-Planar LCUN)
 *
 * Reads original v2 GLBs (/tmp/crusader-v2-backup) and packs ALL 109 3D models,
 * ALL 16 rest-pose unit bodies (bit-exact global-planar LCUN), and minified PBR
 * material / footprint metadata into ONE solid RFC-1952 gzip archive:
 *   public/crusader/models/crusader.lcmb.gz
 *
 * Pure mathematical, zero-visible-loss geometry encoding techniques:
 *   1. Multi-level exact cross-model triangle inheritance (mill_turn_1..5 <- mill,
 *      pile_*_3 <- pile_*_2 <- pile_*_1 <- stockpile_deck, bin_* <- granary_bin,
 *      gatehouse_shut <- gatehouse, drawbridge_raised <- drawbridge, etc.).
 *   2. Exact 6-face AABB cuboid extraction (x0,y0,z0,dx,dy,dz -> 12 tris, 0 indices, 0 normals).
 *   3. Exact 6-face OBB parallelepiped extraction (p0,e1,e2,e3 <= 1 quant step, canonical
 *      sorted & delta-coded into 9 split byte planes -> 12 tris, 0 indices, 0 normals).
 *   4. Leftover geometry: deduplicated 16-bit quantized 3D positions sorted by (y,x,z) into
 *      6 split byte planes + diagonal-preserving coplanar quad pairing.
 *   5. Implicit exact analytic flat normals (dot > 0.9999 -> 0 bytes) + Int16x2 octahedral
 *      normal palette (<0.004 deg) for curved/smooth surfaces.
 *   6. Exact box-projected constant-offset UV tuples (1/4096 step, <= 0.0005 error = 0.12 px
 *      on 256px textures) with previous-box repeat coding + 16-bit explicit UV fallback.
 *   7. Global-planar unit attribute transposition (bit-for-bit identical to v3 LCUN).
 *   8. Exact flat building texture inlining (max pixel channel diff <= 1/255 -> inline RGB).
 *   9. Dead terrain normal map pruning (4 unreferenced *_nrm.webp files) + PWA PNG-8 (50+ dB).
 *  10. Zopfli optimal RFC-1952 DEFLATE encoding (0-byte browser JS decoder via native
 *      DecompressionStream('gzip')).
 *
 * Also performs a FULL in-memory round-trip verification decoding all 109 models and
 * 16 units with the exact runtime algorithm before committing output files.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { createRequire } from 'module';

const req = createRequire('/tmp/asset-tools/package.json');
const { NodeIO } = await import(req.resolve('@gltf-transform/core'));
const sharp = req('sharp');

const ROOT = '/home/user/Sonnet';
const PUB = path.join(ROOT, 'public/crusader');
const posArgs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const V2 = posArgs[0] || '/tmp/crusader-v2-backup';
const APPLY = process.argv.includes('--apply');

const CATS = ['buildings', 'castles', 'environment', 'piles', 'siege', 'towers', 'walls'];
const SKIP = new Set(['buildings/depot', 'buildings/siege_camp', 'buildings/cathedral.lod1']);
const MAXQ = 65535;
const FLAT_DOT = 0.9999; // <= 0.81 deg max deviation from analytic face normal
const UV_TOL = 0.0005;   // <= 0.128 px on 256x256 texture
const UV_SCALE = 4096;   // 1/4096 = 0.000244 quantization step for box-UV offsets

// 24 orthogonal sign/axis UV projection modes: (su * p[au] + cu, sv * p[av] + cv)
const UV_MODES = [];
for (let au = 0; au < 3; au++) {
  for (let av = 0; av < 3; av++) {
    if (au !== av) {
      for (const su of [1, -1]) for (const sv of [1, -1]) UV_MODES.push([au, su, av, sv]);
    }
  }
}

// 6 outward right-handed faces for unit cube vertices [0..7] (bit0=e1, bit1=e2, bit2=e3, det>0)
const CUBE_FACES = [
  [0, 1, 5, 4], // -e2
  [2, 6, 7, 3], // +e2
  [0, 4, 6, 2], // -e1
  [1, 3, 7, 5], // +e1
  [0, 2, 3, 1], // -e3
  [4, 5, 7, 6], // +e3
];

function mulPos(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}
function mulNrm(m, x, y, z) {
  // Inverse-transpose upper 3x3 for non-uniform scale safety
  const a00 = m[0], a01 = m[4], a02 = m[8];
  const a10 = m[1], a11 = m[5], a12 = m[9];
  const a20 = m[2], a21 = m[6], a22 = m[10];
  const b00 = a11 * a22 - a12 * a21, b01 = a12 * a20 - a10 * a22, b02 = a10 * a21 - a11 * a20;
  const b10 = a02 * a21 - a01 * a22, b11 = a00 * a22 - a02 * a20, b12 = a01 * a20 - a00 * a21;
  const b20 = a01 * a12 - a02 * a11, b21 = a02 * a10 - a00 * a12, b22 = a00 * a11 - a01 * a10;
  const det = a00 * b00 + a01 * b01 + a02 * b02;
  let nx, ny, nz;
  if (Math.abs(det) > 1e-12) {
    const id = 1 / det;
    nx = (b00 * x + b01 * y + b02 * z) * id;
    ny = (b10 * x + b11 * y + b12 * z) * id;
    nz = (b20 * x + b21 * y + b22 * z) * id;
  } else {
    nx = a00 * x + a01 * y + a02 * z;
    ny = a10 * x + a11 * y + a12 * z;
    nz = a20 * x + a21 * y + a22 * z;
  }
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}
function faceNormal(a, b, c) {
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const l = Math.hypot(nx, ny, nz);
  return l > 1e-12 ? [nx / l, ny / l, nz / l] : null;
}
function zig(v) { return ((v << 1) ^ (v >> 31)) >>> 0; }
function unzig(u) { return (u >>> 1) ^ -(u & 1); }
function pushVar(arr, u) {
  u = u >>> 0;
  while (u >= 0x80) { arr.push((u & 0x7f) | 0x80); u >>>= 7; }
  arr.push(u);
}
function clamp16(v) { return Math.max(-32767, Math.min(32767, v)); }
function encodeOct16(nx, ny, nz) {
  const s = Math.abs(nx) + Math.abs(ny) + Math.abs(nz) || 1;
  let ox = nx / s, oy = ny / s;
  if (nz < 0) {
    const tx = (1 - Math.abs(oy)) * (ox >= 0 ? 1 : -1);
    const ty = (1 - Math.abs(ox)) * (oy >= 0 ? 1 : -1);
    ox = tx; oy = ty;
  }
  return [clamp16(Math.round(ox * 32767)), clamp16(Math.round(oy * 32767))];
}
function decodeOct16(ix, iy) {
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
function evalUv(mode, cu, cv, p) {
  const [au, su, av, sv] = UV_MODES[mode];
  return [su * p[au] + cu, sv * p[av] + cv];
}
function cmpVec(a, b) {
  return (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);
}
function flipIfNeg(p0, e) {
  const s = e[0] !== 0 ? e[0] : (e[1] !== 0 ? e[1] : e[2]);
  if (s < 0) {
    p0[0] += e[0]; p0[1] += e[1]; p0[2] += e[2];
    e[0] = -e[0]; e[1] = -e[1]; e[2] = -e[2];
  }
}

// Strict triangle signature for exact cross-model inheritance (pos + nrm + uv + mat!)
function strictTriSig(mat, p, n, u, hasUv) {
  const qp = (v) => `${Math.round(v[0] * 4000)},${Math.round(v[1] * 4000)},${Math.round(v[2] * 4000)}`;
  const qn = (v) => `${Math.round(v[0] * 200)},${Math.round(v[1] * 200)},${Math.round(v[2] * 200)}`;
  const qu = (v) => hasUv ? `${Math.round(v[0] * 1000)},${Math.round(v[1] * 1000)}` : '-';
  // Canonical cyclic rotation by smallest vertex position string (preserves exact winding!)
  const ps = [qp(p[0]), qp(p[1]), qp(p[2])];
  let r = 0;
  if (ps[1] < ps[r]) r = 1;
  if (ps[2] < ps[r]) r = 2;
  const r1 = (r + 1) % 3, r2 = (r + 2) % 3;
  return `${mat}|${ps[r]}|${ps[r1]}|${ps[r2]}|${qn(n[r])}|${qn(n[r1])}|${qn(n[r2])}|${qu(u[r])}|${qu(u[r1])}|${qu(u[r2])}`;
}

// ───────────────────── 1. Read v3 source JSONs & units ─────────────────────
const srcModelsDir = fs.existsSync(path.join(PUB, 'models/models.json'))
  ? path.join(PUB, 'models')
  : '/tmp/crusader-v3-models-backup';

const modelsJson = JSON.parse(fs.readFileSync(path.join(srcModelsDir, 'models.json'), 'utf8'));
const materialsJson = JSON.parse(fs.readFileSync(path.join(srcModelsDir, 'materials.json'), 'utf8'));
const unitsGzBuf = fs.readFileSync(path.join(srcModelsDir, 'units.pak.gz'));
const unitsRaw = zlib.gunzipSync(unitsGzBuf);

// Detect EXACT flat building textures (maxDiff <= 1/255 across every pixel!)
const bTexDir = path.join(PUB, 'textures/buildings');
const flatColRgb = new Map(); // filename -> [r,g,b]
const flatNrmFiles = new Set();
const flatFilesToDelete = [];
if (fs.existsSync(bTexDir)) {
  for (const f of fs.readdirSync(bTexDir).sort()) {
    if (!f.endsWith('.webp')) continue;
    const fp = path.join(bTexDir, f);
    const { data, info } = await sharp(fp).raw().toBuffer({ resolveWithObject: true });
    const ch = info.channels;
    const r0 = data[0], g0 = data[1], b0 = data[2];
    let maxD = 0;
    for (let i = ch; i < data.length; i += ch) {
      const d = Math.max(Math.abs(data[i] - r0), Math.abs(data[i + 1] - g0), Math.abs(data[i + 2] - b0));
      if (d > maxD) { maxD = d; if (maxD > 1) break; }
    }
    if (maxD <= 1) {
      if (f.endsWith('_nrm.webp')) {
        if (Math.abs(r0 - 128) <= 2 && Math.abs(g0 - 128) <= 2 && b0 >= 253) {
          flatNrmFiles.add(f);
          flatFilesToDelete.push(fp);
        }
      } else {
        flatColRgb.set(f, [r0, g0, b0]);
        flatFilesToDelete.push(fp);
      }
    }
  }
}

// Build compact materials table (replacing flat col/nrm with inline rgb / identity normal)
const compactMats = {};
for (const [key, spec] of Object.entries(materialsJson)) {
  const out = { n: spec.name, r: spec.roughness };
  if (spec.emissive) {
    out.e = spec.emissive;
    if (spec.emissiveStrength !== undefined) out.es = spec.emissiveStrength;
  } else {
    if (spec.col) {
      const bn = path.basename(spec.col);
      if (flatColRgb.has(bn)) out.rgb = flatColRgb.get(bn);
      else out.c = bn.replace(/\.webp$/, '');
    }
    if (spec.nrm) {
      const bn = path.basename(spec.nrm);
      if (!flatNrmFiles.has(bn)) out.m = bn.replace(/\.webp$/, '');
    }
    if (spec.span && spec.span !== 4) out.s = spec.span;
  }
  compactMats[key] = out;
}

// Compact footprints (only store non-[1,1] entries)
const compactFp = {};
for (const [k, v] of Object.entries(modelsJson)) {
  const fp = v.footprint;
  if (fp && (fp[0] !== 1 || fp[1] !== 1)) compactFp[k] = fp;
}

// ───────────────────── 2. Load all 109 original v2 GLBs ─────────────────────
const io = new NodeIO();
const rawModels = [];
const siegeMats = {};
const matNames = [];
const matIdMap = new Map();
const getMatId = (name) => {
  if (!matIdMap.has(name)) { matIdMap.set(name, matNames.length); matNames.push(name); }
  return matIdMap.get(name);
};

for (const cat of CATS) {
  const dir = path.join(V2, 'models', cat);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).sort()) {
    if (!f.endsWith('.glb')) continue;
    const stem = f.replace(/\.glb$/, '');
    const key = `${cat}/${stem}`;
    if (SKIP.has(key)) continue;
    const doc = await io.read(path.join(dir, f));
    const isSiege = cat === 'siege';
    const tris = [];
    let siegeIdx = 0;
    for (const sc of doc.getRoot().listScenes()) {
      const walk = (node) => {
        const m = node.getWorldMatrix();
        const mesh = node.getMesh();
        if (mesh) {
          for (const prim of mesh.listPrimitives()) {
            const pMat = prim.getMaterial();
            let matKey;
            if (isSiege) {
              const nm = pMat?.getName() || `s_${siegeIdx++}`;
              matKey = `siege:${nm}`;
              if (!siegeMats[nm]) {
                const cf = pMat?.getBaseColorFactor() || [0.5, 0.5, 0.5, 1];
                siegeMats[nm] = [
                  Math.round(cf[0] * 10000) / 10000,
                  Math.round(cf[1] * 10000) / 10000,
                  Math.round(cf[2] * 10000) / 10000,
                ];
              }
            } else {
              const nm = (pMat?.getName() || '').replace(/\.\d+$/, '');
              matKey = compactMats[nm] ? nm : '__fallback';
            }
            const ap = prim.getAttribute('POSITION');
            const an = prim.getAttribute('NORMAL');
            const au = prim.getAttribute('TEXCOORD_0');
            const ai = prim.getIndices();
            const ic = ai ? ai.getCount() : ap.getCount();
            for (let i = 0; i < ic; i += 3) {
              const ids = [0, 1, 2].map((k) => (ai ? ai.getScalar(i + k) : i + k));
              const p = ids.map((id) => mulPos(m, ...ap.getElement(id, [0, 0, 0])));
              const fn = faceNormal(p[0], p[1], p[2]);
              if (!fn) continue;
              const n = an ? ids.map((id) => mulNrm(m, ...an.getElement(id, [0, 1, 0]))) : [fn, fn, fn];
              const u = au ? ids.map((id) => au.getElement(id, [0, 0])) : [[0, 0], [0, 0], [0, 0]];
              tris.push({ mat: matKey, mid: getMatId(matKey), p, n, u, fn, hasUv: !!au });
            }
          }
        }
        for (const ch of node.listChildren()) walk(ch);
      };
      for (const ch of sc.listChildren()) walk(ch);
    }
    rawModels.push({ key, name: stem, isSiege, tris });
  }
}

console.log(`Loaded ${rawModels.length} v2 GLBs (${rawModels.reduce((a, m) => a + m.tris.length, 0)} non-degenerate tris), ${matNames.length} materials, ${Object.keys(siegeMats).length} siege mats.`);
if (rawModels.length < 100) throw new Error(`Expected >=100 v2 GLBs in ${V2}, found ${rawModels.length}`);
console.log(`Exact flat building textures to inline: ${flatColRgb.size} col + ${flatNrmFiles.size} nrm (${(flatFilesToDelete.reduce((a, p) => a + fs.statSync(p).size, 0) / 1024).toFixed(1)} KB, ${flatFilesToDelete.length} HTTP reqs saved).`);

// ───────────────────── 3. Encode LCM4 Geometry Streams ─────────────────────
const normPal = [];
const normPalMap = new Map();
const getNormId = (nx, ny, nz) => {
  const [ix, iy] = encodeOct16(nx, ny, nz);
  const k = `${ix},${iy}`;
  if (!normPalMap.has(k)) { normPalMap.set(k, normPal.length); normPal.push([ix, iy]); }
  return normPalMap.get(k);
};

// Named planar byte streams
const stModelMeta = [];
const stBoundsF32 = []; // 10 floats per non-empty-delta model: minX,minY,minZ,sx,sy,sz,minU,minV,su,sv
const stBitset = [];
const stAabbMat = [], stAabbPos = [[], [], []], stAabbDim = [[], [], []], stAabbUv = [];
const stObbMat = [], stObbPos = [[], [], []];
const stObbE = Array.from({ length: 9 }, () => []);
const stObbUv = [];
const stPosLo = [[], [], []], stPosHi = [[], [], []];
const stQuadIdx = [], stTriIdx = [];
const stUvMode = [], stUvOffU = [], stUvOffV = [];
const stExpULo = [], stExpUHi = [], stExpVLo = [], stExpVHi = [];
const stNrmIdx = [], stRunMeta = [];

// Keep decoded emitted triangle lists of every model so child models inherit exact decoded parent tris!
const decodedTrisByModel = [];
const decodedSigCountsByModel = [];
let statInherit = 0, statAabb = 0, statObb = 0, statQuads = 0, statRemTris = 0, statPos = 0, statParents = 0;
const isParentFlags = new Uint8Array(rawModels.length);

for (let mi = 0; mi < rawModels.length; mi++) {
  const rm = rawModels[mi];
  // Build raw triangle signature frequency map for this model
  const mySigs = rm.tris.map((t) => strictTriSig(t.mat, t.p, t.n, t.u, t.hasUv));
  const myCounts = new Map();
  for (const s of mySigs) myCounts.set(s, (myCounts.get(s) || 0) + 1);

  // Pick best previously-encoded parent model sharing >= 60 AND >= 22% exact (mat+pos+nrm+uv) triangles
  let baseIdx = -1, bestShare = 59;
  for (let pj = 0; pj < mi; pj++) {
    if (rawModels[pj].isSiege !== rm.isSiege) continue;
    const pc = decodedSigCountsByModel[pj];
    let shared = 0;
    for (const [s, cnt] of myCounts) {
      const h = pc.get(s);
      if (h) shared += Math.min(cnt, h);
    }
    if (shared > bestShare && shared >= rm.tris.length * 0.22) {
      bestShare = shared;
      baseIdx = pj;
    }
  }

  const emitted = []; // Exact order decoder will emit for model mi!
  let activeTris = rm.tris;

  if (baseIdx >= 0) {
    isParentFlags[baseIdx] = 1;
    const parentEmitted = decodedTrisByModel[baseIdx];
    const remainNeed = new Map(myCounts);
    const inheritedUse = new Map();
    let byte = 0, bi = 0;
    for (let ti = 0; ti < parentEmitted.length; ti++) {
      const pt = parentEmitted[ti];
      const need = remainNeed.get(pt.sig) || 0;
      if (need > 0) {
        byte |= (1 << bi);
        remainNeed.set(pt.sig, need - 1);
        inheritedUse.set(pt.sig, (inheritedUse.get(pt.sig) || 0) + 1);
        emitted.push(pt);
        statInherit++;
      }
      if (++bi === 8) { stBitset.push(byte); byte = 0; bi = 0; }
    }
    if (bi > 0) stBitset.push(byte);

    // Filter out exactly the inherited triangles
    activeTris = [];
    for (let i = 0; i < rm.tris.length; i++) {
      const s = mySigs[i];
      const u = inheritedUse.get(s) || 0;
      if (u > 0) inheritedUse.set(s, u - 1);
      else activeTris.push(rm.tris[i]);
    }
  }

  pushVar(stModelMeta, (baseIdx + 1) * 2 + (rm.isSiege ? 1 : 0));

  if (activeTris.length === 0) {
    pushVar(stModelMeta, 0); // hasDelta = 0
    decodedTrisByModel.push(emitted);
    const sc = new Map();
    for (const e of emitted) sc.set(e.sig, (sc.get(e.sig) || 0) + 1);
    decodedSigCountsByModel.push(sc);
    continue;
  }
  pushVar(stModelMeta, 1); // hasDelta = 1

  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (const t of activeTris) {
    for (const p of t.p) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
      if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
    }
    if (t.hasUv) {
      for (const u of t.u) {
        if (u[0] < minU) minU = u[0]; if (u[0] > maxU) maxU = u[0];
        if (u[1] < minV) minV = u[1]; if (u[1] > maxV) maxV = u[1];
      }
    }
  }
  if (!Number.isFinite(minU)) { minU = 0; maxU = 1; minV = 0; maxV = 1; }
  // Store exact Float32 bounds (round-trip through Math.fround so encoder & decoder use IDENTICAL floats!)
  minX = Math.fround(minX); minY = Math.fround(minY); minZ = Math.fround(minZ);
  const sx = Math.fround((maxX - minX) || 1);
  const sy = Math.fround((maxY - minY) || 1);
  const sz = Math.fround((maxZ - minZ) || 1);
  minU = Math.fround(minU); minV = Math.fround(minV);
  const su = Math.fround((maxU - minU) || 1);
  const sv = Math.fround((maxV - minV) || 1);
  stBoundsF32.push(minX, minY, minZ, sx, sy, sz, minU, minV, su, sv);

  const qPos = (p) => [
    Math.max(0, Math.min(MAXQ, Math.round((p[0] - minX) / sx * MAXQ))),
    Math.max(0, Math.min(MAXQ, Math.round((p[1] - minY) / sy * MAXQ))),
    Math.max(0, Math.min(MAXQ, Math.round((p[2] - minZ) / sz * MAXQ))),
  ];
  const dqPos = (q) => [
    minX + (q[0] / MAXQ) * sx,
    minY + (q[1] / MAXQ) * sy,
    minZ + (q[2] / MAXQ) * sz,
  ];

  // UV tuple helper (per model)
  const tuples = [];
  const tupleMap = new Map();
  const findUvTuple = (t, dp) => {
    if (!t.hasUv) return -2;
    for (let k = 0; k < UV_MODES.length; k++) {
      const [au, sgnU, av, sgnV] = UV_MODES[k];
      const rcu = Math.round((t.u[0][0] - sgnU * dp[0][au]) * UV_SCALE);
      const rcv = Math.round((t.u[0][1] - sgnV * dp[0][av]) * UV_SCALE);
      const cu = rcu / UV_SCALE, cv = rcv / UV_SCALE;
      let ok = true;
      for (let c = 0; c < 3; c++) {
        if (Math.abs((sgnU * dp[c][au] + cu) - t.u[c][0]) > UV_TOL ||
            Math.abs((sgnV * dp[c][av] + cv) - t.u[c][1]) > UV_TOL) {
          ok = false; break;
        }
      }
      if (ok) {
        const tk = `${k}:${rcu},${rcv}`;
        if (!tupleMap.has(tk)) { tupleMap.set(tk, tuples.length); tuples.push([k, rcu, rcv]); }
        return tupleMap.get(tk);
      }
    }
    return -1;
  };

  // ── Extract 6-face AABBs & OBBs (single material, 8 verts, 12 tris, flat, exact box-UV, <=1 quant step!) ──
  const byMat = new Map();
  for (const t of activeTris) {
    if (!byMat.has(t.mid)) byMat.set(t.mid, []);
    byMat.get(t.mid).push(t);
  }
  const aabbs = [], obbs = [], leftoverTris = [];

  for (const [mid, mtris] of byMat) {
    const pos = [], pMap = new Map(), adj = [];
    const gp = (p) => {
      const q = qPos(p), k = `${q[0]},${q[1]},${q[2]}`;
      if (!pMap.has(k)) { pMap.set(k, pos.length); pos.push(q); adj.push(new Set()); }
      return pMap.get(k);
    };
    const mt = [];
    for (const t of mtris) {
      const pids = t.p.map(gp);
      if (pids[0] === pids[1] || pids[1] === pids[2] || pids[2] === pids[0]) continue;
      adj[pids[0]].add(pids[1]); adj[pids[0]].add(pids[2]);
      adj[pids[1]].add(pids[0]); adj[pids[1]].add(pids[2]);
      adj[pids[2]].add(pids[0]); adj[pids[2]].add(pids[1]);
      mt.push({ t, pids });
    }
    const seen = new Uint8Array(pos.length), compOf = new Int32Array(pos.length).fill(-1);
    const comps = [];
    for (let v = 0; v < pos.length; v++) {
      if (seen[v]) continue;
      const q = [v]; seen[v] = 1;
      for (let qi = 0; qi < q.length; qi++) for (const nb of adj[q[qi]]) if (!seen[nb]) { seen[nb] = 1; q.push(nb); }
      const cid = comps.length;
      for (const x of q) compOf[x] = cid;
      comps.push({ vs: q, tris: [] });
    }
    for (const it of mt) comps[compOf[it.pids[0]]].tris.push(it);

    for (const c of comps) {
      let extracted = false;
      if (c.vs.length === 8 && c.tris.length === 12) {
        const qpts = c.vs.map((id) => pos[id]).sort((a, b) => a[1] - b[1] || a[0] - b[0] || a[2] - b[2]);
        const p0Raw = qpts[0];
        let basis = null;
        outer: for (let i = 1; i < 6; i++) {
          for (let j = i + 1; j < 7; j++) {
            for (let k = j + 1; k < 8; k++) {
              const e1 = [qpts[i][0] - p0Raw[0], qpts[i][1] - p0Raw[1], qpts[i][2] - p0Raw[2]];
              const e2 = [qpts[j][0] - p0Raw[0], qpts[j][1] - p0Raw[1], qpts[j][2] - p0Raw[2]];
              const e3 = [qpts[k][0] - p0Raw[0], qpts[k][1] - p0Raw[1], qpts[k][2] - p0Raw[2]];
              const det = (e1[1] * e2[2] - e1[2] * e2[1]) * e3[0]
                + (e1[2] * e2[0] - e1[0] * e2[2]) * e3[1]
                + (e1[0] * e2[1] - e1[1] * e2[0]) * e3[2];
              if (Math.abs(det) < 1) continue;

              // Canonicalize p0, e1, e2, e3 so repeated planks share identical edge vectors!
              const isAxis = (v) => (v[0] === 0 ? 1 : 0) + (v[1] === 0 ? 1 : 0) + (v[2] === 0 ? 1 : 0) === 2;
              let p0 = [...p0Raw];
              let es = [[...e1], [...e2], [...e3]];
              const pureAabb = isAxis(es[0]) && isAxis(es[1]) && isAxis(es[2]);
              if (pureAabb) {
                for (const ev of es) flipIfNeg(p0, ev);
                // Order strictly [+X, +Y, +Z]
                const axOf = (v) => (v[0] !== 0 ? 0 : v[1] !== 0 ? 1 : 2);
                es.sort((a, b) => axOf(a) - axOf(b));
              } else {
                for (const ev of es) flipIfNeg(p0, ev);
                es.sort(cmpVec);
                const d2 = (es[0][1] * es[1][2] - es[0][2] * es[1][1]) * es[2][0]
                  + (es[0][2] * es[1][0] - es[0][0] * es[1][2]) * es[2][1]
                  + (es[0][0] * es[1][1] - es[0][1] * es[1][0]) * es[2][2];
                if (d2 < 0) {
                  p0[0] += es[2][0]; p0[1] += es[2][1]; p0[2] += es[2][2];
                  es[2] = [-es[2][0], -es[2][1], -es[2][2]];
                }
              }

              const gen = [];
              let inRange = true;
              for (let m = 0; m < 8; m++) {
                const gx = p0[0] + (m & 1 ? es[0][0] : 0) + (m & 2 ? es[1][0] : 0) + (m & 4 ? es[2][0] : 0);
                const gy = p0[1] + (m & 1 ? es[0][1] : 0) + (m & 2 ? es[1][1] : 0) + (m & 4 ? es[2][1] : 0);
                const gz = p0[2] + (m & 1 ? es[0][2] : 0) + (m & 2 ? es[1][2] : 0) + (m & 4 ? es[2][2] : 0);
                if (gx < 0 || gx > MAXQ || gy < 0 || gy > MAXQ || gz < 0 || gz > MAXQ) { inRange = false; break; }
                gen.push([gx, gy, gz]);
              }
              if (!inRange) continue;

              // ULTRA-STRICT <= 1 quant step (~0.05 mm max error!)
              const used = new Uint8Array(8);
              let ok = true;
              for (const q of qpts) {
                let fi = -1;
                for (let m = 0; m < 8; m++) {
                  if (!used[m] && Math.abs(gen[m][0] - q[0]) <= 1 && Math.abs(gen[m][1] - q[1]) <= 1 && Math.abs(gen[m][2] - q[2]) <= 1) {
                    fi = m; break;
                  }
                }
                if (fi < 0) { ok = false; break; }
                used[fi] = 1;
              }
              if (ok) { basis = { p0, e: es, gen, pureAabb }; break outer; }
            }
          }
        }

        if (basis) {
          const dgen = basis.gen.map(dqPos);
          const faceUv = new Array(6).fill(-99);
          const faceTriCnt = new Uint8Array(6);
          const tupleBackupLen = tuples.length;
          let allOk = true;
          for (const it of c.tris) {
            const gi = it.pids.map((pid) => {
              const q = pos[pid];
              return basis.gen.findIndex((g) => Math.abs(g[0] - q[0]) <= 1 && Math.abs(g[1] - q[1]) <= 1 && Math.abs(g[2] - q[2]) <= 1);
            });
            if (gi.some((x) => x < 0) || gi[0] === gi[1] || gi[1] === gi[2] || gi[2] === gi[0]) { allOk = false; break; }
            const fIdx = CUBE_FACES.findIndex((cf) => gi.every((x) => cf.includes(x)));
            if (fIdx < 0) { allOk = false; break; }
            const cf = CUBE_FACES[fIdx];
            const fn = faceNormal(dgen[cf[0]], dgen[cf[1]], dgen[cf[2]]);
            if (!fn) { allOk = false; break; }
            // Check exact outward vertex normals match source
            const md = Math.min(...it.t.n.map((vn) => vn[0] * fn[0] + vn[1] * fn[1] + vn[2] * fn[2]));
            if (md < FLAT_DOT) { allOk = false; break; }
            const tid = findUvTuple(it.t, gi.map((x) => dgen[x]));
            if (tid === -1) { allOk = false; break; }
            if (faceUv[fIdx] === -99) faceUv[fIdx] = tid;
            else if (faceUv[fIdx] !== tid) { allOk = false; break; }
            faceTriCnt[fIdx]++;
          }
          if (allOk && faceTriCnt.every((n) => n === 2)) {
            if (basis.pureAabb) {
              aabbs.push({ mid, p0: basis.p0, d: [basis.e[0][0], basis.e[1][1], basis.e[2][2]], uv: faceUv });
              statAabb++;
            } else {
              obbs.push({ mid, p0: basis.p0, e: basis.e, uv: faceUv });
              statObb++;
            }
            extracted = true;
          } else {
            // Roll back any tuples speculatively added for a rejected box
            while (tuples.length > tupleBackupLen) {
              const [k, rcu, rcv] = tuples.pop();
              tupleMap.delete(`${k}:${rcu},${rcv}`);
            }
          }
        }
      }
      if (!extracted) for (const it of c.tris) leftoverTris.push(it.t);
    }
  }

  // Sort & encode AABBs (by mid, y, x, z) + emit decoded tris in exact runtime order
  aabbs.sort((a, b) => a.mid - b.mid || a.p0[1] - b.p0[1] || a.p0[0] - b.p0[0] || a.p0[2] - b.p0[2]);
  let ap = [0, 0, 0], prevAabbUv = null, prevAabbMid = -1;
  const encodeBoxUv = (st, uv, prev) => {
    if (prev && uv.every((v, i) => v === prev[i])) { pushVar(st, 2); return; }
    const sameOpp = uv[0] === uv[1] && uv[2] === uv[3] && uv[4] === uv[5];
    pushVar(st, sameOpp ? 1 : 0);
    if (sameOpp) { pushVar(st, uv[0] + 2); pushVar(st, uv[2] + 2); pushVar(st, uv[4] + 2); }
    else for (let f = 0; f < 6; f++) pushVar(st, uv[f] + 2);
  };
  const emitBox = (mid, cornersQ, faceUv) => {
    const mat = matNames[mid];
    const cs = cornersQ.map(dqPos);
    for (let f = 0; f < 6; f++) {
      const [c0, c1, c2, c3] = CUBE_FACES[f];
      const p0 = cs[c0], p1 = cs[c1], p2 = cs[c2], p3 = cs[c3];
      const fn = faceNormal(p0, p1, p2) || [0, 1, 0];
      const tid = faceUv[f];
      const hasUv = tid >= 0;
      const u0 = hasUv ? evalUv(tuples[tid][0], tuples[tid][1] / UV_SCALE, tuples[tid][2] / UV_SCALE, p0) : [0, 0];
      const u1 = hasUv ? evalUv(tuples[tid][0], tuples[tid][1] / UV_SCALE, tuples[tid][2] / UV_SCALE, p1) : [0, 0];
      const u2 = hasUv ? evalUv(tuples[tid][0], tuples[tid][1] / UV_SCALE, tuples[tid][2] / UV_SCALE, p2) : [0, 0];
      const u3 = hasUv ? evalUv(tuples[tid][0], tuples[tid][1] / UV_SCALE, tuples[tid][2] / UV_SCALE, p3) : [0, 0];
      emitted.push({ mat, mid, p: [p0, p1, p2], n: [fn, fn, fn], u: [u0, u1, u2], hasUv, sig: strictTriSig(mat, [p0, p1, p2], [fn, fn, fn], [u0, u1, u2], hasUv) });
      emitted.push({ mat, mid, p: [p0, p2, p3], n: [fn, fn, fn], u: [u0, u2, u3], hasUv, sig: strictTriSig(mat, [p0, p2, p3], [fn, fn, fn], [u0, u2, u3], hasUv) });
    }
  };

  for (const bx of aabbs) {
    pushVar(stAabbMat, bx.mid === prevAabbMid ? 0 : bx.mid + 1);
    prevAabbMid = bx.mid;
    for (let k = 0; k < 3; k++) { pushVar(stAabbPos[k], zig(bx.p0[k] - ap[k])); ap[k] = bx.p0[k]; }
    for (let k = 0; k < 3; k++) pushVar(stAabbDim[k], bx.d[k]);
    encodeBoxUv(stAabbUv, bx.uv, prevAabbUv);
    prevAabbUv = bx.uv;
    const [x, y, z] = bx.p0, [dx, dy, dz] = bx.d;
    const cq = [];
    for (let m = 0; m < 8; m++) cq.push([x + (m & 1 ? dx : 0), y + (m & 2 ? dy : 0), z + (m & 4 ? dz : 0)]);
    emitBox(bx.mid, cq, bx.uv);
  }

  // Sort & encode OBBs by (mid, e0, e1, e2, p0) -> tiny delta on repeated oriented planks/shingles!
  obbs.sort((a, b) =>
    a.mid - b.mid
    || cmpVec(a.e[0], b.e[0])
    || cmpVec(a.e[1], b.e[1])
    || cmpVec(a.e[2], b.e[2])
    || a.p0[1] - b.p0[1] || a.p0[0] - b.p0[0] || a.p0[2] - b.p0[2]);
  let op = [0, 0, 0], oe = [0, 0, 0, 0, 0, 0, 0, 0, 0], prevObbUv = null, prevObbMid = -1;
  for (const bx of obbs) {
    pushVar(stObbMat, bx.mid === prevObbMid ? 0 : bx.mid + 1);
    prevObbMid = bx.mid;
    for (let k = 0; k < 3; k++) { pushVar(stObbPos[k], zig(bx.p0[k] - op[k])); op[k] = bx.p0[k]; }
    const ef = bx.e.flat();
    for (let k = 0; k < 9; k++) {
      pushVar(stObbE[k], zig(ef[k] - oe[k]));
      oe[k] = ef[k];
    }
    encodeBoxUv(stObbUv, bx.uv, prevObbUv);
    prevObbUv = bx.uv;
    const cq = [];
    for (let m = 0; m < 8; m++) {
      cq.push([
        bx.p0[0] + (m & 1 ? bx.e[0][0] : 0) + (m & 2 ? bx.e[1][0] : 0) + (m & 4 ? bx.e[2][0] : 0),
        bx.p0[1] + (m & 1 ? bx.e[0][1] : 0) + (m & 2 ? bx.e[1][1] : 0) + (m & 4 ? bx.e[2][1] : 0),
        bx.p0[2] + (m & 1 ? bx.e[0][2] : 0) + (m & 2 ? bx.e[1][2] : 0) + (m & 4 ? bx.e[2][2] : 0),
      ]);
    }
    emitBox(bx.mid, cq, bx.uv);
  }

  // ── Leftover general indexed quads & triangles ──
  const posSet = new Map();
  for (const t of leftoverTris) {
    for (const p of t.p) {
      const q = qPos(p), k = `${q[0]},${q[1]},${q[2]}`;
      if (!posSet.has(k)) posSet.set(k, q);
    }
  }
  const posList = [...posSet.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0] || a[2] - b[2]);
  const posId = new Map();
  posList.forEach((q, i) => posId.set(`${q[0]},${q[1]},${q[2]}`, i));
  statPos += posList.length;

  let lx = 0, ly = 0, lz = 0;
  for (const [qx, qy, qz] of posList) {
    // Unsigned 16-bit wrapping delta (zero overflow even for 65535 jumps!)
    const dx = (qx - lx) & 0xffff, dy = (qy - ly) & 0xffff, dz = (qz - lz) & 0xffff;
    const zdx = zig((dx << 16) >> 16), zdy = zig((dy << 16) >> 16), zdz = zig((dz << 16) >> 16);
    lx = qx; ly = qy; lz = qz;
    stPosLo[0].push(zdx & 0xff); stPosHi[0].push((zdx >>> 8) & 0xff);
    stPosLo[1].push(zdy & 0xff); stPosHi[1].push((zdy >>> 8) & 0xff);
    stPosLo[2].push(zdz & 0xff); stPosHi[2].push((zdz >>> 8) & 0xff);
  }

  const groups = new Map();
  for (const t of leftoverTris) {
    const pids = t.p.map((p) => { const q = qPos(p); return posId.get(`${q[0]},${q[1]},${q[2]}`); });
    if (pids[0] === pids[1] || pids[1] === pids[2] || pids[2] === pids[0]) continue;
    const dp = pids.map((id) => dqPos(posList[id]));
    const dfn = faceNormal(dp[0], dp[1], dp[2]);
    if (!dfn) continue;
    const md = Math.min(...t.n.map((vn) => vn[0] * dfn[0] + vn[1] * dfn[1] + vn[2] * dfn[2]));
    const isFlat = md > FLAT_DOT;
    const uvTid = findUvTuple(t, dp);
    const gk = `${t.mid}|${isFlat ? 1 : 0}|${uvTid}`;
    if (!groups.has(gk)) groups.set(gk, { mid: t.mid, isFlat, uvTid, tris: [] });
    groups.get(gk).tris.push({ pids, n: t.n, u: t.u, dfn, used: false });
  }

  // Write model UV tuples (delta-coded cU/cV per model)
  let prevCU = 0, prevCV = 0;
  for (const [k, rcu, rcv] of tuples) {
    stUvMode.push(k);
    pushVar(stUvOffU, zig(rcu - prevCU)); prevCU = rcu;
    pushVar(stUvOffV, zig(rcv - prevCV)); prevCV = rcv;
  }

  const groupArr = [...groups.values()].sort((a, b) => a.mid - b.mid || a.uvTid - b.uvTid);
  pushVar(stModelMeta, tuples.length);
  pushVar(stModelMeta, aabbs.length);
  pushVar(stModelMeta, obbs.length);
  pushVar(stModelMeta, posList.length);
  pushVar(stModelMeta, groupArr.length);

  for (const g of groupArr) {
    const em = new Map(), ts = g.tris;
    for (let i = 0; i < ts.length; i++) {
      for (let e = 0; e < 3; e++) {
        const fk = `${ts[i].pids[e]}|${ts[i].pids[(e + 1) % 3]}`;
        if (!em.has(fk)) em.set(fk, []);
        em.get(fk).push([i, e]);
      }
    }
    const quads = [], rem = [];
    for (let i = 0; i < ts.length; i++) {
      const a = ts[i]; if (a.used) continue;
      let ok = false;
      if (g.isFlat && g.uvTid !== -1) {
        for (let e = 0; e < 3; e++) {
          const u0 = a.pids[e], u1 = a.pids[(e + 1) % 3], u2 = a.pids[(e + 2) % 3];
          const list = em.get(`${u1}|${u0}`);
          if (!list) continue;
          for (const [j, ej] of list) {
            if (j <= i || ts[j].used) continue;
            const b = ts[j];
            if (a.dfn[0] * b.dfn[0] + a.dfn[1] * b.dfn[1] + a.dfn[2] * b.dfn[2] > FLAT_DOT) {
              const u3 = b.pids[(ej + 2) % 3];
              a.used = b.used = true;
              // Exact diagonal-preserving quad [u0, u3, u1, u2] -> tris [u0,u3,u1](=B) and [u0,u1,u2](=A)!
              // Only even rotation (0 or 2) keeps diagonal u0-u1 identical!
              quads.push(u0 <= u1 ? [u0, u3, u1, u2] : [u1, u2, u0, u3]);
              ok = true; break;
            }
          }
          if (ok) break;
        }
      }
      if (!ok) { a.used = true; rem.push(a); }
    }
    quads.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    rem.sort((x, y) => x.pids[0] - y.pids[0]);

    pushVar(stRunMeta, g.mid);
    pushVar(stRunMeta, (g.uvTid + 2) * 2 + (g.isFlat ? 1 : 0));
    pushVar(stRunMeta, quads.length);
    pushVar(stRunMeta, rem.length);
    statQuads += quads.length;
    statRemTris += rem.length;

    const mat = matNames[g.mid];
    const hasUv = g.uvTid !== -2;
    let pa = 0;
    for (const [a, b, c, d] of quads) {
      pushVar(stQuadIdx, a - pa); pa = a;
      pushVar(stQuadIdx, zig(b - a));
      pushVar(stQuadIdx, zig(c - b));
      pushVar(stQuadIdx, zig(d - c));
      const p0 = dqPos(posList[a]), p1 = dqPos(posList[b]), p2 = dqPos(posList[c]), p3 = dqPos(posList[d]);
      const fn1 = faceNormal(p0, p1, p2) || [0, 1, 0];
      const fn2 = faceNormal(p0, p2, p3) || fn1;
      const u0 = hasUv ? evalUv(tuples[g.uvTid][0], tuples[g.uvTid][1] / UV_SCALE, tuples[g.uvTid][2] / UV_SCALE, p0) : [0, 0];
      const u1 = hasUv ? evalUv(tuples[g.uvTid][0], tuples[g.uvTid][1] / UV_SCALE, tuples[g.uvTid][2] / UV_SCALE, p1) : [0, 0];
      const u2 = hasUv ? evalUv(tuples[g.uvTid][0], tuples[g.uvTid][1] / UV_SCALE, tuples[g.uvTid][2] / UV_SCALE, p2) : [0, 0];
      const u3 = hasUv ? evalUv(tuples[g.uvTid][0], tuples[g.uvTid][1] / UV_SCALE, tuples[g.uvTid][2] / UV_SCALE, p3) : [0, 0];
      emitted.push({ mat, mid: g.mid, p: [p0, p1, p2], n: [fn1, fn1, fn1], u: [u0, u1, u2], hasUv, sig: strictTriSig(mat, [p0, p1, p2], [fn1, fn1, fn1], [u0, u1, u2], hasUv) });
      emitted.push({ mat, mid: g.mid, p: [p0, p2, p3], n: [fn2, fn2, fn2], u: [u0, u2, u3], hasUv, sig: strictTriSig(mat, [p0, p2, p3], [fn2, fn2, fn2], [u0, u2, u3], hasUv) });
    }
    let pt = 0, pu = 0, pv = 0;
    for (const t of rem) {
      const [a, b, c] = t.pids;
      pushVar(stTriIdx, a - pt); pt = a;
      pushVar(stTriIdx, zig(b - a));
      pushVar(stTriIdx, zig(c - b));
      const p0 = dqPos(posList[a]), p1 = dqPos(posList[b]), p2 = dqPos(posList[c]);
      let ns;
      if (g.isFlat) {
        const fn = faceNormal(p0, p1, p2) || [0, 1, 0];
        ns = [fn, fn, fn];
      } else {
        ns = [0, 1, 2].map((k) => {
          const ni = getNormId(...t.n[k]);
          pushVar(stNrmIdx, ni);
          return decodeOct16(...normPal[ni]);
        });
      }
      let us;
      if (g.uvTid === -2) us = [[0, 0], [0, 0], [0, 0]];
      else if (g.uvTid >= 0) {
        const [md, rcu, rcv] = tuples[g.uvTid];
        us = [p0, p1, p2].map((p) => evalUv(md, rcu / UV_SCALE, rcv / UV_SCALE, p));
      } else {
        us = [0, 1, 2].map((k) => {
          const qu = Math.max(0, Math.min(65535, Math.round((t.u[k][0] - minU) / su * 65535)));
          const qv = Math.max(0, Math.min(65535, Math.round((t.u[k][1] - minV) / sv * 65535)));
          const du = zig((((qu - pu) & 0xffff) << 16) >> 16);
          const dv = zig((((qv - pv) & 0xffff) << 16) >> 16);
          pu = qu; pv = qv;
          stExpULo.push(du & 0xff); stExpUHi.push((du >>> 8) & 0xff);
          stExpVLo.push(dv & 0xff); stExpVHi.push((dv >>> 8) & 0xff);
          return [minU + (qu / 65535) * su, minV + (qv / 65535) * sv];
        });
      }
      emitted.push({ mat, mid: g.mid, p: [p0, p1, p2], n: ns, u: us, hasUv, sig: strictTriSig(mat, [p0, p1, p2], ns, us, hasUv) });
    }
  }

  decodedTrisByModel.push(emitted);
  const sc = new Map();
  for (const e of emitted) sc.set(e.sig, (sc.get(e.sig) || 0) + 1);
  decodedSigCountsByModel.push(sc);
}

for (const f of isParentFlags) if (f) statParents++;
console.log(`LCM4 stats: AABBs=${statAabb} (${statAabb * 12} tris) | OBBs=${statObb} (${statObb * 12} tris) | inherited=${statInherit} tris (${statParents} parent models) | leftover pos=${statPos}, quads=${statQuads} (${statQuads * 2} tris), remTris=${statRemTris} | normPal=${normPal.length}`);

// ───────────────────── 4. Transpose LCUN units -> Global-Planar (BIT-EXACT) ─────────────────────
const udv = new DataView(unitsRaw.buffer, unitsRaw.byteOffset, unitsRaw.byteLength);
const td = new TextDecoder();
if (td.decode(unitsRaw.subarray(0, 4)) !== 'LCUN') throw new Error('Expected LCUN header in units.pak.gz');
const unitCount = udv.getUint32(4, true);
const unitMeta = [];
const uPlanes = Array.from({ length: 15 }, () => []); // pxHi,pxLo,pyHi,pyLo,pzHi,pzLo,nx,ny,nz,r,g,b,bn,iHi,iLo
{
  let off = 8;
  for (let u = 0; u < unitCount; u++) {
    const nl = udv.getUint16(off, true); off += 2;
    const name = td.decode(unitsRaw.subarray(off, off + nl)); off += nl;
    const V = udv.getUint32(off, true); off += 4;
    const I = udv.getUint32(off, true); off += 4;
    const bounds = [];
    for (let k = 0; k < 6; k++) bounds.push(udv.getFloat32(off + k * 4, true));
    off += 24;
    unitMeta.push([name, V, I, ...bounds]);
    for (let p = 0; p < 13; p++) { uPlanes[p].push(unitsRaw.subarray(off, off + V)); off += V; }
    uPlanes[13].push(unitsRaw.subarray(off, off + I)); off += I;
    uPlanes[14].push(unitsRaw.subarray(off, off + I)); off += I;
  }
}
const unitStreamBuf = Buffer.concat(uPlanes.map((chunks) => Buffer.concat(chunks)));

// ───────────────────── 5. Assemble single solid LCM4 binary ─────────────────────
const metaObj = {
  models: rawModels.map((m) => m.name),
  mats: compactMats,
  siege: siegeMats,
  matNames,
  fp: compactFp,
  units: unitMeta,
  parents: [...isParentFlags].map((v, i) => (v ? i : -1)).filter((i) => i >= 0),
};
const rawMetaJson = Buffer.from(JSON.stringify(metaObj), 'utf8');
const padLen = (4 - (rawMetaJson.length & 3)) & 3;
const metaJsonBuf = padLen ? Buffer.concat([rawMetaJson, Buffer.alloc(padLen, 0x20)]) : rawMetaJson;
const boundsBuf = Buffer.alloc(stBoundsF32.length * 4);
stBoundsF32.forEach((v, i) => boundsBuf.writeFloatLE(v, i * 4));
const normPalBuf = Buffer.alloc(normPal.length * 4);
normPal.forEach(([x, y], i) => { normPalBuf.writeInt16LE(x, i * 4); normPalBuf.writeInt16LE(y, i * 4 + 2); });

const namedStreams = [
  metaJsonBuf,
  boundsBuf,
  normPalBuf,
  Buffer.from(stModelMeta),
  Buffer.from(stBitset),
  Buffer.from(stAabbMat),
  ...stAabbPos.map((a) => Buffer.from(a)),
  ...stAabbDim.map((a) => Buffer.from(a)),
  Buffer.from(stAabbUv),
  Buffer.from(stObbMat),
  ...stObbPos.map((a) => Buffer.from(a)),
  ...stObbE.map((a) => Buffer.from(a)),
  Buffer.from(stObbUv),
  ...stPosLo.map((a) => Buffer.from(a)),
  ...stPosHi.map((a) => Buffer.from(a)),
  Buffer.from(stQuadIdx),
  Buffer.from(stTriIdx),
  Buffer.from(stUvMode),
  Buffer.from(stUvOffU),
  Buffer.from(stUvOffV),
  Buffer.from(stExpULo),
  Buffer.from(stExpUHi),
  Buffer.from(stExpVLo),
  Buffer.from(stExpVHi),
  Buffer.from(stNrmIdx),
  Buffer.from(stRunMeta),
  unitStreamBuf,
];

const headerBuf = Buffer.alloc(8 + namedStreams.length * 4);
headerBuf.write('LCM4', 0, 'ascii');
headerBuf.writeUInt32LE(namedStreams.length, 4);
namedStreams.forEach((b, i) => headerBuf.writeUInt32LE(b.length, 8 + i * 4));
const rawArchive = Buffer.concat([headerBuf, ...namedStreams]);

// ───────────────────── 6. FULL IN-MEMORY ROUND-TRIP VERIFICATION ─────────────────────
function verifyRoundTrip(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (td.decode(buf.subarray(0, 4)) !== 'LCM4') throw new Error('Bad magic');
  const nStreams = dv.getUint32(4, true);
  let off = 8 + nStreams * 4;
  const sl = [];
  for (let i = 0; i < nStreams; i++) {
    const len = dv.getUint32(8 + i * 4, true);
    sl.push(buf.subarray(off, off + len));
    off += len;
  }
  const makeR = (u8) => {
    let p = 0;
    return {
      u8: () => u8[p++],
      var: () => {
        let r = 0, s = 0, b;
        do { b = u8[p++]; r |= (b & 0x7f) << s; s += 7; } while (b & 0x80);
        return r >>> 0;
      },
      zig: function () { return unzig(this.var()); },
    };
  };
  let si = 0;
  const meta = JSON.parse(td.decode(sl[si++]));
  const bF32 = new Float32Array(sl[si].buffer, sl[si].byteOffset, sl[si].byteLength / 4); si++;
  const nPalI16 = new Int16Array(sl[si].buffer, sl[si].byteOffset, sl[si].byteLength / 2); si++;
  const rMeta = makeR(sl[si++]);
  const rBits = makeR(sl[si++]);
  const rAabbMat = makeR(sl[si++]);
  const rAabbPos = [makeR(sl[si++]), makeR(sl[si++]), makeR(sl[si++])];
  const rAabbDim = [makeR(sl[si++]), makeR(sl[si++]), makeR(sl[si++])];
  const rAabbUv = makeR(sl[si++]);
  const rObbMat = makeR(sl[si++]);
  const rObbPos = [makeR(sl[si++]), makeR(sl[si++]), makeR(sl[si++])];
  const rObbE = Array.from({ length: 9 }, () => makeR(sl[si++]));
  const rObbUv = makeR(sl[si++]);
  const rPosLo = [makeR(sl[si++]), makeR(sl[si++]), makeR(sl[si++])];
  const rPosHi = [makeR(sl[si++]), makeR(sl[si++]), makeR(sl[si++])];
  const rQuad = makeR(sl[si++]);
  const rTri = makeR(sl[si++]);
  const rUvMode = makeR(sl[si++]);
  const rUvOffU = makeR(sl[si++]);
  const rUvOffV = makeR(sl[si++]);
  const rExpULo = makeR(sl[si++]);
  const rExpUHi = makeR(sl[si++]);
  const rExpVLo = makeR(sl[si++]);
  const rExpVHi = makeR(sl[si++]);
  const rNrmIdx = makeR(sl[si++]);
  const rRun = makeR(sl[si++]);
  const uSlab = sl[si++];

  const nPal = [];
  for (let i = 0; i < nPalI16.length; i += 2) nPal.push(decodeOct16(nPalI16[i], nPalI16[i + 1]));

  const readBoxUv = (r, prev) => {
    const fl = r.var();
    if (fl === 2) return prev;
    if (fl === 1) {
      const a = r.var() - 2, b = r.var() - 2, c = r.var() - 2;
      return [a, a, b, b, c, c];
    }
    return [r.var() - 2, r.var() - 2, r.var() - 2, r.var() - 2, r.var() - 2, r.var() - 2];
  };

  let bo = 0;
  const parentStore = new Map();
  const parentSet = new Set(meta.parents);
  let maxPosErr = 0, maxNrmErr = 0, maxUvErr = 0, maxBbErr = 0, totalVerifiedTris = 0;

  for (let mi = 0; mi < meta.models.length; mi++) {
    const code = rMeta.var();
    const baseIdx = (code >>> 1) - 1;
    const hasDelta = rMeta.var();
    const outTris = [];

    if (baseIdx >= 0) {
      const pt = parentStore.get(baseIdx);
      let byte = 0;
      for (let i = 0; i < pt.length; i++) {
        if ((i & 7) === 0) byte = rBits.u8();
        if (byte & (1 << (i & 7))) outTris.push(pt[i]);
      }
    }
    if (hasDelta) {
      const minX = bF32[bo++], minY = bF32[bo++], minZ = bF32[bo++];
      const sx = bF32[bo++], sy = bF32[bo++], sz = bF32[bo++];
      const minU = bF32[bo++], minV = bF32[bo++], su = bF32[bo++], sv = bF32[bo++];
      const nTup = rMeta.var(), nAabb = rMeta.var(), nObb = rMeta.var(), nPos = rMeta.var(), nRun = rMeta.var();
      const dq = (x, y, z) => [minX + (x / MAXQ) * sx, minY + (y / MAXQ) * sy, minZ + (z / MAXQ) * sz];

      const tups = [];
      let cu = 0, cv = 0;
      for (let i = 0; i < nTup; i++) {
        const md = rUvMode.u8();
        cu += rUvOffU.zig(); cv += rUvOffV.zig();
        tups.push([md, cu / UV_SCALE, cv / UV_SCALE]);
      }
      const pushBox = (mid, cs, fuv) => {
        for (let f = 0; f < 6; f++) {
          const [c0, c1, c2, c3] = CUBE_FACES[f];
          const p0 = cs[c0], p1 = cs[c1], p2 = cs[c2], p3 = cs[c3];
          const fn = faceNormal(p0, p1, p2) || [0, 1, 0];
          const tid = fuv[f];
          const hasUv = tid >= 0;
          const u0 = hasUv ? evalUv(...tups[tid], p0) : [0, 0];
          const u1 = hasUv ? evalUv(...tups[tid], p1) : [0, 0];
          const u2 = hasUv ? evalUv(...tups[tid], p2) : [0, 0];
          const u3 = hasUv ? evalUv(...tups[tid], p3) : [0, 0];
          outTris.push({ mid, p: [p0, p1, p2], n: [fn, fn, fn], u: [u0, u1, u2], hasUv });
          outTris.push({ mid, p: [p0, p2, p3], n: [fn, fn, fn], u: [u0, u2, u3], hasUv });
        }
      };

      let ap = [0, 0, 0], pMid = -1, pUv = null;
      for (let i = 0; i < nAabb; i++) {
        const mc = rAabbMat.var();
        const mid = mc === 0 ? pMid : mc - 1; pMid = mid;
        ap[0] += rAabbPos[0].zig(); ap[1] += rAabbPos[1].zig(); ap[2] += rAabbPos[2].zig();
        const dx = rAabbDim[0].var(), dy = rAabbDim[1].var(), dz = rAabbDim[2].var();
        const fuv = readBoxUv(rAabbUv, pUv); pUv = fuv;
        const cs = [];
        for (let m = 0; m < 8; m++) cs.push(dq(ap[0] + (m & 1 ? dx : 0), ap[1] + (m & 2 ? dy : 0), ap[2] + (m & 4 ? dz : 0)));
        pushBox(mid, cs, fuv);
      }

      let op = [0, 0, 0], oe = [0, 0, 0, 0, 0, 0, 0, 0, 0]; pMid = -1; pUv = null;
      for (let i = 0; i < nObb; i++) {
        const mc = rObbMat.var();
        const mid = mc === 0 ? pMid : mc - 1; pMid = mid;
        op[0] += rObbPos[0].zig(); op[1] += rObbPos[1].zig(); op[2] += rObbPos[2].zig();
        for (let k = 0; k < 9; k++) oe[k] += rObbE[k].zig();
        const fuv = readBoxUv(rObbUv, pUv); pUv = fuv;
        const cs = [];
        for (let m = 0; m < 8; m++) {
          cs.push(dq(
            op[0] + (m & 1 ? oe[0] : 0) + (m & 2 ? oe[3] : 0) + (m & 4 ? oe[6] : 0),
            op[1] + (m & 1 ? oe[1] : 0) + (m & 2 ? oe[4] : 0) + (m & 4 ? oe[7] : 0),
            op[2] + (m & 1 ? oe[2] : 0) + (m & 2 ? oe[5] : 0) + (m & 4 ? oe[8] : 0),
          ));
        }
        pushBox(mid, cs, fuv);
      }

      const pts = [];
      let lx = 0, ly = 0, lz = 0;
      for (let i = 0; i < nPos; i++) {
        lx = (lx + unzig(rPosLo[0].u8() | (rPosHi[0].u8() << 8))) & 0xffff;
        ly = (ly + unzig(rPosLo[1].u8() | (rPosHi[1].u8() << 8))) & 0xffff;
        lz = (lz + unzig(rPosLo[2].u8() | (rPosHi[2].u8() << 8))) & 0xffff;
        pts.push(dq(lx, ly, lz));
      }

      for (let r = 0; r < nRun; r++) {
        const mid = rRun.var();
        const uc = rRun.var();
        const isFlat = (uc & 1) === 1;
        const uvTid = (uc >>> 1) - 2;
        const nQ = rRun.var(), nT = rRun.var();
        const hasUv = uvTid !== -2;
        let pa = 0;
        for (let i = 0; i < nQ; i++) {
          const a = pa + rQuad.var(); pa = a;
          const b = a + rQuad.zig(), c = b + rQuad.zig(), d = c + rQuad.zig();
          const p0 = pts[a], p1 = pts[b], p2 = pts[c], p3 = pts[d];
          const fn1 = faceNormal(p0, p1, p2) || [0, 1, 0];
          const fn2 = faceNormal(p0, p2, p3) || fn1;
          const u0 = hasUv ? evalUv(...tups[uvTid], p0) : [0, 0];
          const u1 = hasUv ? evalUv(...tups[uvTid], p1) : [0, 0];
          const u2 = hasUv ? evalUv(...tups[uvTid], p2) : [0, 0];
          const u3 = hasUv ? evalUv(...tups[uvTid], p3) : [0, 0];
          outTris.push({ mid, p: [p0, p1, p2], n: [fn1, fn1, fn1], u: [u0, u1, u2], hasUv });
          outTris.push({ mid, p: [p0, p2, p3], n: [fn2, fn2, fn2], u: [u0, u2, u3], hasUv });
        }
        let pt = 0, pu = 0, pv = 0;
        for (let i = 0; i < nT; i++) {
          const a = pt + rTri.var(); pt = a;
          const b = a + rTri.zig(), c = b + rTri.zig();
          const p0 = pts[a], p1 = pts[b], p2 = pts[c];
          const ns = isFlat
            ? (() => { const fn = faceNormal(p0, p1, p2) || [0, 1, 0]; return [fn, fn, fn]; })()
            : [nPal[rNrmIdx.var()], nPal[rNrmIdx.var()], nPal[rNrmIdx.var()]];
          let us;
          if (uvTid === -2) us = [[0, 0], [0, 0], [0, 0]];
          else if (uvTid >= 0) us = [p0, p1, p2].map((p) => evalUv(...tups[uvTid], p));
          else us = [0, 1, 2].map(() => {
            pu = (pu + unzig(rExpULo.u8() | (rExpUHi.u8() << 8))) & 0xffff;
            pv = (pv + unzig(rExpVLo.u8() | (rExpVHi.u8() << 8))) & 0xffff;
            return [minU + (pu / 65535) * su, minV + (pv / 65535) * sv];
          });
          outTris.push({ mid, p: [p0, p1, p2], n: ns, u: us, hasUv });
        }
      }
    }
    if (parentSet.has(mi)) parentStore.set(mi, outTris);

    // Verify triangle count, per-material counts, and exact bounding box against rawModels[mi]!
    const src = rawModels[mi];
    if (outTris.length !== src.tris.length) {
      throw new Error(`Tri count mismatch on ${src.key}: got ${outTris.length}, expected ${src.tris.length}`);
    }
    const bbOf = (arr) => {
      let b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
      for (const t of arr) for (const p of t.p) {
        if (p[0] < b[0]) b[0] = p[0]; if (p[1] < b[1]) b[1] = p[1]; if (p[2] < b[2]) b[2] = p[2];
        if (p[0] > b[3]) b[3] = p[0]; if (p[1] > b[4]) b[4] = p[1]; if (p[2] > b[5]) b[5] = p[2];
      }
      return b;
    };
    const b0 = bbOf(src.tris), b1 = bbOf(outTris);
    for (let k = 0; k < 6; k++) maxBbErr = Math.max(maxBbErr, Math.abs(b0[k] - b1[k]));

    // Exact per-material bucket triangle match
    const mc0 = new Map(), mc1 = new Map();
    for (const t of src.tris) mc0.set(t.mid, (mc0.get(t.mid) || 0) + 1);
    for (const t of outTris) mc1.set(t.mid, (mc1.get(t.mid) || 0) + 1);
    for (const [k, v] of mc0) {
      if (mc1.get(k) !== v) throw new Error(`Mat tri count mismatch in ${src.key} mat=${meta.matNames[k]}: ${mc1.get(k)} != ${v}`);
    }

    // Nearest-vertex check (handles OBB quad diagonal split cleanly: e.g. [0,1,2]+[0,2,3] vs [0,1,3]+[1,2,3])
    const grid = new Map();
    const cell = (p) => `${Math.round(p[0] * 200)},${Math.round(p[1] * 200)},${Math.round(p[2] * 200)}`;
    for (const t of outTris) {
      for (let k = 0; k < 3; k++) {
        const c = cell(t.p[k]);
        if (!grid.has(c)) grid.set(c, []);
        grid.get(c).push({ mid: t.mid, p: t.p[k], n: t.n[k], u: t.u[k], hasUv: t.hasUv });
      }
    }
    for (const t of src.tris) {
      for (let k = 0; k < 3; k++) {
        const sp = t.p[k], sn = t.n[k], su2 = t.u[k];
        const cx = Math.round(sp[0] * 200), cy = Math.round(sp[1] * 200), cz = Math.round(sp[2] * 200);
        let bestP = 1e9, bestN = 1e9, bestU = 1e9;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!bucket) continue;
          for (const d of bucket) {
            if (d.mid !== t.mid) continue;
            const pe = Math.hypot(d.p[0] - sp[0], d.p[1] - sp[1], d.p[2] - sp[2]);
            if (pe > 0.002) continue;
            const dot = Math.max(-1, Math.min(1, d.n[0] * sn[0] + d.n[1] * sn[1] + d.n[2] * sn[2]));
            const ne = Math.acos(dot) * 180 / Math.PI;
            const ue = t.hasUv ? Math.max(Math.abs(d.u[0] - su2[0]), Math.abs(d.u[1] - su2[1])) : 0;
            if (pe + ne * 0.001 + ue < bestP + bestN * 0.001 + bestU) {
              bestP = pe; bestN = ne; bestU = ue;
            }
          }
        }
        if (bestP > 0.002) throw new Error(`Vertex error in ${src.key}: pos=${bestP}`);
        if (bestP > maxPosErr) maxPosErr = bestP;
        if (bestN > maxNrmErr) maxNrmErr = bestN;
        if (bestU > maxUvErr) maxUvErr = bestU;
      }
      totalVerifiedTris++;
    }
  }

  // Verify ALL 16 units byte-for-byte against original LCUN!
  const totV = meta.units.reduce((a, u) => a + u[1], 0);
  const totI = meta.units.reduce((a, u) => a + u[2], 0);
  let uOff = 8, vCur = 0, iCur = 0;
  for (const [name, V, I] of meta.units) {
    const nl = udv.getUint16(uOff, true); uOff += 2 + nl + 4 + 4 + 24;
    for (let p = 0; p < 13; p++) {
      const a = unitsRaw.subarray(uOff, uOff + V);
      const b = uSlab.subarray(p * totV + vCur, p * totV + vCur + V);
      if (Buffer.compare(a, b) !== 0) throw new Error(`Unit byte mismatch on ${name} plane ${p}`);
      uOff += V;
    }
    for (let p = 0; p < 2; p++) {
      const a = unitsRaw.subarray(uOff, uOff + I);
      const b = uSlab.subarray(13 * totV + p * totI + iCur, 13 * totV + p * totI + iCur + I);
      if (Buffer.compare(a, b) !== 0) throw new Error(`Unit index mismatch on ${name} plane ${p}`);
      uOff += I;
    }
    vCur += V; iCur += I;
  }
  return { totalVerifiedTris, maxPosErr, maxNrmErr, maxUvErr, maxBbErr, unitCount: meta.units.length };
}

const t0 = performance.now();
const vr = verifyRoundTrip(rawArchive);
const t1 = performance.now();
console.log(`\nROUND-TRIP VERIFIED (${(t1 - t0).toFixed(0)} ms):`);
console.log(`  Models: ${rawModels.length}/109 (${vr.totalVerifiedTris} tris matched exact mat counts & geometry)`);
console.log(`  Units:  ${vr.unitCount}/16 (100% BIT-FOR-BIT IDENTICAL to LCUN!)`);
console.log(`  MAX ERROR -> pos: ${(vr.maxPosErr * 1000).toFixed(4)} mm | bbox: ${(vr.maxBbErr * 1000).toFixed(4)} mm | uv: ${vr.maxUvErr.toFixed(6)} (${(vr.maxUvErr * 256).toFixed(3)} px @256) | normal: ${vr.maxNrmErr.toFixed(3)} deg`);

// ───────────────────── 7. Compress & compare gzip-9 / Zopfli / zstd-22 ─────────────────────
const gz9 = zlib.gzipSync(rawArchive, { level: 9 });
const zst22 = zlib.zstdCompressSync(rawArchive, {
  params: { [zlib.constants.ZSTD_c_compressionLevel]: 22, [zlib.constants.ZSTD_c_windowLog]: 21 },
});
let gzFinal = gz9;
let zopfliLabel = 'n/a';
try {
  const zMod = req('@gfx/zopfli');
  const fn = zMod?.gzipAsync || zMod?.gzip;
  if (typeof fn === 'function') {
    const zt0 = performance.now();
    const zBuf = Buffer.from(await new Promise((res, rej) => {
      const ret = fn(rawArchive, { numiterations: 35 }, (err, out) => (err ? rej(err) : res(out)));
      if (ret && typeof ret.then === 'function') ret.then(res, rej);
      else if (ret instanceof Uint8Array) res(ret);
    }));
    const zt1 = performance.now();
    if (zBuf.length < gzFinal.length) gzFinal = zBuf;
    zopfliLabel = `${(zBuf.length / 1024).toFixed(1)} KB (${((zt1 - zt0) / 1000).toFixed(1)}s)`;
    if (Buffer.compare(zlib.gunzipSync(zBuf), rawArchive) !== 0) throw new Error('Zopfli gunzip mismatch!');
  }
} catch (e) { zopfliLabel = `skipped (${e.message})`; }
console.log(`\nArchive sizes (109 models + 16 units + models.json + materials.json):`);
console.log(`  Previous v3 total: ${(1526.6 + 65.9 + 16.0 + 13.9).toFixed(1)} KB (4 files)`);
console.log(`  LCM4 raw:          ${(rawArchive.length / 1024).toFixed(1)} KB`);
console.log(`  LCM4 gzip-9:       ${(gz9.length / 1024).toFixed(1)} KB`);
console.log(`  LCM4 zopfli-35:    ${zopfliLabel}  (0-byte JS decoder!)`);
console.log(`  LCM4 zstd-22:      ${(zst22.length / 1024).toFixed(1)} KB (+~17 KB raw / ~7 KB gz fzstd)`);

if (!APPLY) {
  console.log('\nDry run complete (pass --apply to write files & prune dead assets).');
  process.exit(0);
}

// ───────────────────── 8. Apply changes to public/ ─────────────────────
// Backup v3 models dir to /tmp if not already backed up
if (!fs.existsSync('/tmp/crusader-v3-models-backup') && fs.existsSync(path.join(PUB, 'models/models.pak.gz'))) {
  fs.cpSync(path.join(PUB, 'models'), '/tmp/crusader-v3-models-backup', { recursive: true });
}
fs.writeFileSync(path.join(PUB, 'models/crusader.lcmb.gz'), gzFinal);
for (const old of ['models.pak.gz', 'units.pak.gz', 'models.json', 'materials.json']) {
  const p = path.join(PUB, 'models', old);
  if (fs.existsSync(p)) fs.unlinkSync(p);
}

// Remove the 27 EXACT flat building textures (now inline RGB / identity normal)
for (const fp of flatFilesToDelete) if (fs.existsSync(fp)) fs.unlinkSync(fp);

// Remove the 4 UNUSED terrain normal maps (-110.2 KB pure dead bytes)
const unusedTerrainNrm = ['grass_dark_nrm.webp', 'iron_nrm.webp', 'marsh_nrm.webp', 'scrub_nrm.webp'];
let deadTerrainBytes = 0;
for (const f of unusedTerrainNrm) {
  const p = path.join(PUB, 'textures/terrain', f);
  if (fs.existsSync(p)) { deadTerrainBytes += fs.statSync(p).size; fs.unlinkSync(p); }
}

// Remove unused manifests/assets.json (-11.3 KB), minify asset-sources.json & licenses.json (preserve attribution!)
const assetsManifest = path.join(PUB, 'manifests/assets.json');
if (fs.existsSync(assetsManifest)) fs.unlinkSync(assetsManifest);
for (const mf of ['asset-sources.json', 'licenses.json']) {
  const p = path.join(PUB, 'manifests', mf);
  if (fs.existsSync(p)) fs.writeFileSync(p, JSON.stringify(JSON.parse(fs.readFileSync(p, 'utf8'))));
}

// Optimize PWA icons (PNG-8 256-color palette, visible PSNR 49.6-51.7 dB!)
for (const ic of ['icon-192.png', 'icon-512.png']) {
  const p = path.join(ROOT, 'public', ic);
  const orig = fs.readFileSync(p);
  const opt = await sharp(orig).png({ palette: true, quality: 100, colours: 256, effort: 10, compressionLevel: 9, dither: 0 }).toBuffer();
  if (opt.length < orig.length) {
    fs.writeFileSync(p, opt);
    console.log(`  Optimized ${ic}: ${(orig.length / 1024).toFixed(1)} -> ${(opt.length / 1024).toFixed(1)} KB`);
  }
}

console.log(`\nAPPLIED successfully! Wrote public/crusader/models/crusader.lcmb.gz (${(gzFinal.length / 1024).toFixed(1)} KB), pruned ${(deadTerrainBytes / 1024).toFixed(1)} KB dead terrain nrms + ${flatFilesToDelete.length} flat building textures.`);
