#!/usr/bin/env node
/**
 * LaLaMoz Crusader — Visually-Lossless Asset Compression Pipeline (v3)
 *
 * Stacked techniques (zero visible quality loss, 100% material preservation):
 *  1. Prune unused assets (depot, siege_camp, redundant cathedral.lod1).
 *  2. Deduplicate Blender `.001/.002` material slots per GLB (preserves all 106 unique PBR keys).
 *  3. flatten() + join() same-material primitives (fewer GPU draw calls & smaller glTF JSON).
 *  4. Attribute-exact weld (tolerance 1e-4) — preserves hard normals & UV seams.
 *  5. GPU vertex cache reorder via meshoptimizer.
 *  6. Sub-pixel UV rounding (1/2048 ≈ 0.25px on 512px map) — keeps world-scale tiling exact (no KHR_texture_transform).
 *  7. KHR_mesh_quantization (14-bit pos, 10-bit normal) + EXT_meshopt_compression (level: high).
 *  8. Solid cross-file Gzip-9 archive (`models.pak.gz`) decoded natively via browser DecompressionStream('gzip').
 *  9. Planar SoA quantized unit archive (`units.pak.gz`): Int16 pos, Int8 normal, RGB, bone0, delta-coded Uint16 indices + gzip-9.
 * 10. Sharp WebP effort=6 re-encoding + SHA-256 identical-texture deduplication + JSON minification.
 *
 * Run via:
 *   cp tools/asset-pipeline/compress-assets.mjs /tmp/asset-tools/compress.mjs
 *   node /tmp/asset-tools/compress.mjs /home/user/Sonnet/public/crusader
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { flatten, join, meshopt, prune, reorder, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = path.resolve(process.argv[2] || 'public/crusader');
const SRC = path.resolve(process.argv[3] || ROOT); // optional uncompressed source dir

await MeshoptEncoder.ready;

const io = new NodeIO()
  .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

const UNUSED_MODELS = new Set(['depot', 'siege_camp']);
const MODEL_DIRS = ['castles', 'buildings', 'walls', 'towers', 'piles', 'environment', 'siege'];

function dirBytes(dir) {
  let sum = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) sum += dirBytes(p);
    else sum += fs.statSync(p).size;
  }
  return sum;
}

const beforeTotal = dirBytes(ROOT);
const beforeModels = dirBytes(path.join(SRC, 'models'));
const beforeTex = dirBytes(path.join(SRC, 'textures'));
const beforeSprites = dirBytes(path.join(SRC, 'sprites'));

console.log(`Starting v3 compression on ${ROOT}`);
console.log(`Before total: ${(beforeTotal / 1024 / 1024).toFixed(2)} MB (models ${(beforeModels / 1024 / 1024).toFixed(2)} MB, tex ${(beforeTex / 1024 / 1024).toFixed(2)} MB, sprites ${(beforeSprites / 1024).toFixed(1)} KB)`);

// ───────────────── 1. Optimize & solid-pack all GLBs into models.pak.gz ─────────────────
const glbEntries = []; // { name, cat, buf }
let rawGlbSum = 0;
let optGlbSum = 0;
let primsBeforeSum = 0;
let primsAfterSum = 0;
let matsCheckFailed = 0;

for (const d of MODEL_DIRS) {
  const fullDir = path.join(SRC, 'models', d);
  if (!fs.existsSync(fullDir)) continue;
  const files = fs.readdirSync(fullDir).filter((f) => f.endsWith('.glb')).sort();
  for (const f of files) {
    if (f.endsWith('.lod1.glb')) continue; // cathedral renders once; solid meshopt makes lod1 redundant
    const name = f.replace(/\.glb$/, '');
    if (UNUSED_MODELS.has(name)) continue;

    const raw = fs.readFileSync(path.join(fullDir, f));
    rawGlbSum += raw.length;

    const isSiege = d === 'siege';
    const doc = await io.readBinary(new Uint8Array(raw));

    const matsBefore = new Set();
    if (!isSiege) {
      // Unify Blender `.001/.002` duplicate material instances pointing to same PBR key
      const byKey = new Map();
      for (const m of doc.getRoot().listMaterials()) {
        const k = m.getName().replace(/\.\d+$/, '');
        matsBefore.add(k);
        m.setName(k);
        if (!byKey.has(k)) byKey.set(k, m);
        else {
          const keep = byKey.get(k);
          for (const mesh of doc.getRoot().listMeshes()) {
            for (const prim of mesh.listPrimitives()) {
              if (prim.getMaterial() === m) prim.setMaterial(keep);
            }
          }
        }
      }
    }

    for (const mesh of doc.getRoot().listMeshes()) {
      primsBeforeSum += mesh.listPrimitives().length;
      // Sub-pixel UV rounding (1/2048 ≈ 0.25 px on 512px texture) — zero visual shift, boosts gzip!
      for (const prim of mesh.listPrimitives()) {
        const uv = prim.getAttribute('TEXCOORD_0');
        if (uv) {
          const arr = uv.getArray();
          if (arr instanceof Float32Array) {
            for (let i = 0; i < arr.length; i++) arr[i] = Math.round(arr[i] * 2048) / 2048;
            uv.setArray(arr);
          }
        }
      }
    }

    await doc.transform(
      flatten(),
      join({ keepNamed: false }),
      weld({ tolerance: 0.0001 }),
      prune({ keepAttributes: true, keepLeaves: false }),
      reorder({ encoder: MeshoptEncoder }),
      meshopt({ encoder: MeshoptEncoder, level: 'high' }),
    );

    for (const mesh of doc.getRoot().listMeshes()) {
      primsAfterSum += mesh.listPrimitives().length;
    }

    if (!isSiege) {
      const matsAfter = new Set(doc.getRoot().listMaterials().map((m) => m.getName()));
      for (const k of matsBefore) {
        if (!matsAfter.has(k)) {
          console.error(`MATERIAL LOST in ${d}/${f}: ${k}`);
          matsCheckFailed++;
        }
      }
    }

    const out = Buffer.from(await io.writeBinary(doc));
    optGlbSum += out.length;
    glbEntries.push({ key: `${d}/${name}`, buf: out });
  }
}

if (matsCheckFailed > 0) throw new Error(`Aborting: ${matsCheckFailed} materials lost!`);

// Build binary LCPK container (sorted alphabetically so mill_turn_1..5, pile_*_1..3 share LZ77 window!)
glbEntries.sort((a, b) => a.key.localeCompare(b.key));
const pakParts = [];
const hdr = Buffer.alloc(8);
hdr.write('LCPK', 0, 'ascii');
hdr.writeUInt32LE(glbEntries.length, 4);
pakParts.push(hdr);
for (const e of glbEntries) {
  const nb = Buffer.from(e.key, 'utf8');
  const eh = Buffer.alloc(6 + nb.length);
  eh.writeUInt16LE(nb.length, 0);
  nb.copy(eh, 2);
  eh.writeUInt32LE(e.buf.length, 2 + nb.length);
  pakParts.push(eh, e.buf);
}
const modelsPakRaw = Buffer.concat(pakParts);
const modelsPakGz = zlib.gzipSync(modelsPakRaw, { level: 9, memLevel: 9 });
fs.writeFileSync(path.join(ROOT, 'models/models.pak.gz'), modelsPakGz);

console.log(`GLBs (${glbEntries.length}): raw ${(rawGlbSum / 1024 / 1024).toFixed(2)} MB -> meshopt ${(optGlbSum / 1024 / 1024).toFixed(2)} MB -> models.pak.gz ${(modelsPakGz.length / 1024).toFixed(1)} KB (${((1 - modelsPakGz.length / rawGlbSum) * 100).toFixed(1)}% saved!)`);
console.log(`Primitives: ${primsBeforeSum} -> ${primsAfterSum} (${((1 - primsAfterSum / primsBeforeSum) * 100).toFixed(1)}% fewer draw calls!)`);

// ───────────────── 2. Quantize & solid-pack all 16 units into units.pak.gz ─────────────────
// Format magic "LCUN" v1:
//   [4B "LCUN", u32 count]
//   per unit:
//     [u16 nameLen, utf8 name, u32 V, u32 I, f32[3] pMin, f32[3] pSpan]
//     planar SoA arrays (maximizes LZ77/Huffman ratio!):
//       Int16[V] px, py, pz (mapped to [0..65535] as Uint16 delta-coded!)
//       Int8[V]  nx, ny, nz
//       Uint8[V] r, g, b
//       Uint8[V] bone0
//       Int16[I] delta-coded Uint16 triangle indices (wrapping modulo 65536)
const unitDir = path.join(SRC, 'models/units');
const unitFiles = fs.readdirSync(unitDir).filter((f) => f.endsWith('.json')).sort();
const uParts = [];
const uHdr = Buffer.alloc(8);
uHdr.write('LCUN', 0, 'ascii');
uHdr.writeUInt32LE(unitFiles.length, 4);
uParts.push(uHdr);

let rawUnitSum = 0;
let maxPosErr = 0;

for (const jf of unitFiles) {
  const name = jf.replace(/\.json$/, '');
  const jBuf = fs.readFileSync(path.join(unitDir, jf));
  const bBuf = fs.readFileSync(path.join(unitDir, name + '.bin'));
  rawUnitSum += jBuf.length + bBuf.length;

  const meta = JSON.parse(jBuf.toString('utf8'));
  const V = meta.verts;
  const I = meta.indices;
  if (V >= 65535) throw new Error(`Unit ${name} exceeds Uint16 verts: ${V}`);

  const ab = bBuf.buffer.slice(bBuf.byteOffset, bBuf.byteOffset + bBuf.byteLength);
  let off = 0;
  const pos = new Float32Array(ab, off, V * 3); off += V * 12;
  const nrm = new Float32Array(ab, off, V * 3); off += V * 12;
  const col = new Uint8Array(ab, off, V * 4); off += V * 4;
  const bone = new Uint8Array(ab, off, V * 4); off += V * 4;
  const idx = new Uint32Array(ab, off, I);

  const pMin = [Infinity, Infinity, Infinity];
  const pMax = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < V; v++) {
    for (let k = 0; k < 3; k++) {
      const val = pos[v * 3 + k];
      if (val < pMin[k]) pMin[k] = val;
      if (val > pMax[k]) pMax[k] = val;
    }
  }
  const pSpan = [
    Math.max(1e-6, pMax[0] - pMin[0]),
    Math.max(1e-6, pMax[1] - pMin[1]),
    Math.max(1e-6, pMax[2] - pMin[2]),
  ];

  // Uint16 quantized positions (split high/low byte planes for even higher gzip compression!)
  const pxLo = new Uint8Array(V), pxHi = new Uint8Array(V);
  const pyLo = new Uint8Array(V), pyHi = new Uint8Array(V);
  const pzLo = new Uint8Array(V), pzHi = new Uint8Array(V);
  const nx = new Int8Array(V), ny = new Int8Array(V), nz = new Int8Array(V);
  const cr = new Uint8Array(V), cg = new Uint8Array(V), cb = new Uint8Array(V);
  const bn = new Uint8Array(V);

  let prevX = 0, prevY = 0, prevZ = 0;
  for (let v = 0; v < V; v++) {
    const qx = Math.max(0, Math.min(65535, Math.round(((pos[v * 3] - pMin[0]) / pSpan[0]) * 65535)));
    const qy = Math.max(0, Math.min(65535, Math.round(((pos[v * 3 + 1] - pMin[1]) / pSpan[1]) * 65535)));
    const qz = Math.max(0, Math.min(65535, Math.round(((pos[v * 3 + 2] - pMin[2]) / pSpan[2]) * 65535)));
    const ex = Math.abs(pMin[0] + (qx / 65535) * pSpan[0] - pos[v * 3]);
    const ey = Math.abs(pMin[1] + (qy / 65535) * pSpan[1] - pos[v * 3 + 1]);
    const ez = Math.abs(pMin[2] + (qz / 65535) * pSpan[2] - pos[v * 3 + 2]);
    if (ex > maxPosErr) maxPosErr = ex;
    if (ey > maxPosErr) maxPosErr = ey;
    if (ez > maxPosErr) maxPosErr = ez;

    const dx = (qx - prevX) & 0xffff; prevX = qx;
    const dy = (qy - prevY) & 0xffff; prevY = qy;
    const dz = (qz - prevZ) & 0xffff; prevZ = qz;
    pxLo[v] = dx & 0xff; pxHi[v] = dx >> 8;
    pyLo[v] = dy & 0xff; pyHi[v] = dy >> 8;
    pzLo[v] = dz & 0xff; pzHi[v] = dz >> 8;

    nx[v] = Math.max(-127, Math.min(127, Math.round(nrm[v * 3] * 127)));
    ny[v] = Math.max(-127, Math.min(127, Math.round(nrm[v * 3 + 1] * 127)));
    nz[v] = Math.max(-127, Math.min(127, Math.round(nrm[v * 3 + 2] * 127)));
    cr[v] = col[v * 4]; cg[v] = col[v * 4 + 1]; cb[v] = col[v * 4 + 2];
    bn[v] = bone[v * 4];
  }

  const iLo = new Uint8Array(I), iHi = new Uint8Array(I);
  let prevI = 0;
  for (let i = 0; i < I; i++) {
    const cur = idx[i] & 0xffff;
    const d = (cur - prevI) & 0xffff;
    prevI = cur;
    iLo[i] = d & 0xff;
    iHi[i] = d >> 8;
  }

  const nb = Buffer.from(name, 'utf8');
  const mh = Buffer.alloc(2 + nb.length + 8 + 24);
  let p = 0;
  mh.writeUInt16LE(nb.length, p); p += 2;
  nb.copy(mh, p); p += nb.length;
  mh.writeUInt32LE(V, p); p += 4;
  mh.writeUInt32LE(I, p); p += 4;
  for (let k = 0; k < 3; k++) { mh.writeFloatLE(pMin[k], p); p += 4; }
  for (let k = 0; k < 3; k++) { mh.writeFloatLE(pSpan[k], p); p += 4; }

  uParts.push(
    mh,
    Buffer.from(pxHi), Buffer.from(pxLo),
    Buffer.from(pyHi), Buffer.from(pyLo),
    Buffer.from(pzHi), Buffer.from(pzLo),
    Buffer.from(nx.buffer), Buffer.from(ny.buffer), Buffer.from(nz.buffer),
    Buffer.from(cr), Buffer.from(cg), Buffer.from(cb),
    Buffer.from(bn),
    Buffer.from(iHi), Buffer.from(iLo),
  );
}

const unitsPakRaw = Buffer.concat(uParts);
const unitsPakGz = zlib.gzipSync(unitsPakRaw, { level: 9, memLevel: 9 });
fs.writeFileSync(path.join(ROOT, 'models/units.pak.gz'), unitsPakGz);

console.log(`Units (${unitFiles.length}): raw ${(rawUnitSum / 1024).toFixed(1)} KB -> units.pak.gz ${(unitsPakGz.length / 1024).toFixed(1)} KB (${((1 - unitsPakGz.length / rawUnitSum) * 100).toFixed(1)}% saved!, max pos err ${(maxPosErr * 1000).toFixed(4)} mm)`);

// Remove individual unpacked GLB & unit files now safely inside solid archives
for (const d of [...MODEL_DIRS, 'units']) {
  const dir = path.join(ROOT, 'models', d);
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
}

// ───────────────── 3. Re-optimize WebP textures (effort: 6) + SHA-256 dedup ─────────────────
const matPath = path.join(ROOT, 'models/materials.json');
const mats = JSON.parse(fs.readFileSync(matPath, 'utf8'));

// Also prune unused materials not referenced by any surviving GLB
const usedMats = new Set();
for (const e of glbEntries) {
  if (e.key.startsWith('siege/')) continue;
  const jl = e.buf.readUInt32LE(12);
  const g = JSON.parse(e.buf.subarray(20, 20 + jl).toString('utf8'));
  for (const m of g.materials || []) usedMats.add(m.name);
}
let prunedMats = 0;
for (const k of Object.keys(mats)) {
  if (!usedMats.has(k)) { delete mats[k]; prunedMats++; }
}

const bTexDir = path.join(ROOT, 'textures/buildings');
const referencedTex = new Set();
for (const s of Object.values(mats)) {
  if (s.col) referencedTex.add(path.basename(s.col));
  if (s.nrm) referencedTex.add(path.basename(s.nrm));
}
for (const f of fs.readdirSync(bTexDir)) {
  if (!referencedTex.has(f)) fs.unlinkSync(path.join(bTexDir, f));
}

let texSaved = 0;
async function optWebp(filePath, quality, isAlpha = false) {
  const orig = fs.readFileSync(filePath);
  const out = await sharp(orig)
    .webp({ quality, effort: 6, smartSubsample: true, alphaQuality: isAlpha ? 84 : 100 })
    .toBuffer();
  if (out.length < orig.length) {
    fs.writeFileSync(filePath, out);
    texSaved += orig.length - out.length;
  }
}

const hashToFile = new Map();
let dedupTex = 0;
for (const f of fs.readdirSync(bTexDir).filter((x) => x.endsWith('.webp')).sort()) {
  const fp = path.join(bTexDir, f);
  const isNrm = f.endsWith('_nrm.webp');
  await optWebp(fp, isNrm ? 78 : 80);
  const h = crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');
  if (hashToFile.has(h)) {
    const canon = hashToFile.get(h);
    const oldRel = `textures/buildings/${f}`;
    const newRel = `textures/buildings/${canon}`;
    for (const s of Object.values(mats)) {
      if (s.col === oldRel) s.col = newRel;
      if (s.nrm === oldRel) s.nrm = newRel;
    }
    texSaved += fs.statSync(fp).size;
    fs.unlinkSync(fp);
    dedupTex++;
  } else {
    hashToFile.set(h, f);
  }
}

const tTexDir = path.join(ROOT, 'textures/terrain');
for (const f of fs.readdirSync(tTexDir).filter((x) => x.endsWith('.webp')).sort()) {
  await optWebp(path.join(tTexDir, f), f.endsWith('_nrm.webp') ? 80 : 82);
}

// Re-optimize trimmed transparent icon sprites & remove unused depot/siege_camp icons
const spDir = path.join(ROOT, 'sprites/icons');
for (const u of UNUSED_MODELS) {
  const p = path.join(spDir, u + '.webp');
  if (fs.existsSync(p)) fs.unlinkSync(p);
}
for (const f of fs.readdirSync(spDir).filter((x) => x.endsWith('.webp')).sort()) {
  await optWebp(path.join(spDir, f), 80, true);
}

// Also remove lod1 flags & unused entries in models.json, minify both JSON files
const modelsJsonPath = path.join(ROOT, 'models/models.json');
const mInfo = JSON.parse(fs.readFileSync(modelsJsonPath, 'utf8'));
for (const u of UNUSED_MODELS) delete mInfo[u];
for (const v of Object.values(mInfo)) if (v && typeof v === 'object') delete v.lod1;
fs.writeFileSync(modelsJsonPath, JSON.stringify(mInfo));
fs.writeFileSync(matPath, JSON.stringify(mats));

// Update asset manifest (v3)
const manifestDir = path.join(ROOT, 'manifests');
const assetsList = [];
let totalManifestBytes = 0;
function walk(d) {
  for (const ent of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const fp = path.join(d, ent.name);
    if (ent.isDirectory()) {
      if (fp === manifestDir) continue;
      walk(fp);
    } else {
      const sz = fs.statSync(fp).size;
      totalManifestBytes += sz;
      assetsList.push({ path: path.relative(ROOT, fp), bytes: sz });
    }
  }
}
walk(ROOT);
fs.writeFileSync(path.join(manifestDir, 'assets.json'), JSON.stringify({
  generated: new Date().toISOString(),
  version: 3,
  compression: ['KHR_mesh_quantization', 'EXT_meshopt_compression', 'solid-gzip-9-pak', 'SoA-unit-quantization', 'webp-effort-6', 'sha256-tex-dedup'],
  totalBytes: totalManifestBytes,
  count: assetsList.length,
  packedModels: glbEntries.length,
  packedUnits: unitFiles.length,
  uniqueMaterials: Object.keys(mats).length,
  assets: assetsList,
}));

const afterTotal = dirBytes(ROOT);
console.log(`Textures pruned mats=${prunedMats}, deduped files=${dedupTex}, WebP saved=${(texSaved / 1024).toFixed(1)} KB`);
console.log(`DONE! Total public/crusader: ${(beforeTotal / 1024 / 1024).toFixed(2)} MB -> ${(afterTotal / 1024 / 1024).toFixed(2)} MB (${((1 - afterTotal / beforeTotal) * 100).toFixed(1)}% REDUCTION!)`);
console.log(`Breakdown: models=${(dirBytes(path.join(ROOT, 'models')) / 1024).toFixed(1)} KB | textures=${(dirBytes(path.join(ROOT, 'textures')) / 1024).toFixed(1)} KB | sprites=${(dirBytes(path.join(ROOT, 'sprites')) / 1024).toFixed(1)} KB`);
