/**
 * LaLaMoz Crusader — asset pipeline (development-time only, never shipped).
 *
 *   FIEFDOM=/tmp/fiefdom OUT=./public/crusader NODE_PATH=/tmp/asset-tools/node_modules node tools/asset-pipeline/build-assets.mjs
 *
 * Requires: @gltf-transform/core @gltf-transform/functions meshoptimizer sharp
 *
 * CRITICAL FIX (v2):
 *   Fiefdom GLBs store placeholder materials that share identical default PBR factors
 *   and are distinguished solely by `material.name` (hashed key into materials.json).
 *   Running default `dedup()` previously collapsed ALL materials in every model into ONE!
 *   Here we strictly exclude `PropertyType.MATERIAL` from `dedup()`, preserving all
 *   referenced baked PBR colour + normal + emissive materials on every mesh.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { weld, prune, dedup, simplify, getBounds } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

const FIEFDOM = process.env.FIEFDOM || '/tmp/fiefdom';
const OUT = process.env.OUT || path.resolve('public/crusader');
const SRC = path.join(FIEFDOM, 'public/assets');

await MeshoptSimplifier.ready;
const io = new NodeIO();

const CATS = {
  castles: ['keep'],
  buildings: [
    'hovel', 'woodcutter', 'quarry', 'iron_mine', 'wheat_farm',
    'mill', 'mill_turn_1', 'mill_turn_2', 'mill_turn_3', 'mill_turn_4', 'mill_turn_5',
    'bakery', 'dairy_farm', 'apple_orchard', 'pig_farm', 'slaughterhouse', 'hunter', 'well',
    'market', 'stockpile_deck', 'granary_bin', 'armoury',
    'blacksmith', 'armourer', 'fletcher', 'poleturner',
    'barracks', 'stables', 'engineers_guild', 'mercenary_post', 'tunnelers_guild', 'siege_camp', 'oil_smelter',
    'church', 'chapel', 'cathedral', 'inn', 'pharmacy',
    'statue', 'garden', 'shrine', 'maypole', 'depot', 'hops_farm', 'brewery', 'campfire',
  ],
  walls: [
    'wall', 'gatehouse', 'gatehouse_shut', 'drawbridge', 'drawbridge_raised',
    'moat', 'moat_undug', 'stairs', 'killing_pit',
    'pitch_ditch', 'pitch_fire_1', 'pitch_fire_2', 'pitch_fire_3',
  ],
  towers: ['tower', 'round_tower', 'lookout_tower', 'perimeter_turret'],
  piles: [
    'pile_wood_1', 'pile_wood_2', 'pile_wood_3',
    'pile_stone_1', 'pile_stone_2', 'pile_stone_3',
    'pile_iron_1', 'pile_iron_2', 'pile_iron_3',
    'pile_wheat_1', 'pile_wheat_2', 'pile_wheat_3',
    'pile_flour_1', 'pile_flour_2', 'pile_flour_3',
    'pile_pigs_1', 'pile_pigs_2', 'pile_pigs_3',
    'pile_hops_1', 'pile_hops_2', 'pile_hops_3',
    'pile_ale_1', 'pile_ale_2', 'pile_ale_3',
    'bin_bread_1', 'bin_bread_2', 'bin_bread_3',
    'bin_apples_1', 'bin_apples_2', 'bin_apples_3',
    'bin_cheese_1', 'bin_cheese_2', 'bin_cheese_3',
    'bin_meat_1', 'bin_meat_2', 'bin_meat_3',
  ],
  environment: ['oak', 'palm', 'olive_tree', 'dead_tree', 'bush', 'rock', 'pond'],
};

const ICON_SPRITES = [
  'keep', 'wall', 'gatehouse', 'drawbridge', 'moat', 'stairs', 'killing_pit', 'pitch_ditch',
  'perimeter_turret', 'lookout_tower', 'tower', 'round_tower',
  'woodcutter', 'quarry', 'iron_mine', 'blacksmith', 'fletcher', 'armourer', 'poleturner', 'oil_smelter',
  'stockpile_deck', 'granary_bin', 'armoury',
  'wheat_farm', 'mill', 'bakery', 'dairy_farm', 'apple_orchard', 'pig_farm', 'slaughterhouse', 'hunter', 'well',
  'hops_farm', 'brewery',
  'hovel', 'market', 'chapel', 'church', 'cathedral', 'inn', 'pharmacy',
  'garden', 'statue', 'shrine', 'maypole', 'campfire',
  'barracks', 'stables', 'engineers_guild', 'mercenary_post', 'tunnelers_guild', 'siege_camp',
];

const UNITS = [
  'peasant', 'spearman', 'archer', 'swordsman', 'pikeman', 'maceman', 'lord', 'engineer', 'ladderman',
  'arabian_swordsman', 'crossbowman', 'slinger', 'assassin', 'slave', 'fire_thrower', 'tunneler',
];
const SIEGE = ['ram', 'catapult', 'ballista', 'siege_tower'];
const TERRAIN = ['sand', 'scrub', 'grass', 'grass_dark', 'rock', 'cliff', 'marsh', 'iron', 'water'];

const footprints = JSON.parse(fs.readFileSync(path.join(SRC, 'models/models.json'), 'utf8'));
const materials = JSON.parse(fs.readFileSync(path.join(SRC, 'models/materials.json'), 'utf8'));
const usedMats = new Set();
const assets = [];
const mk = (p) => fs.mkdirSync(p, { recursive: true });
const size = (p) => fs.statSync(p).size;

function stats(doc) {
  let tris = 0;
  const mats = new Set();
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      tris += (idx ? idx.getCount() : prim.getAttribute('POSITION').getCount()) / 3;
      const m = prim.getMaterial();
      if (m) mats.add(m.getName().replace(/\.\d+$/, ''));
    }
  }
  const b = getBounds(doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0]);
  return { tris: Math.round(tris), mats: [...mats], min: b.min, max: b.max };
}

// 1. Clean old generated textures/lod files before rebuilding
for (const sub of ['textures/buildings', 'textures/terrain', 'sprites/icons', 'models/piles']) {
  fs.rmSync(path.join(OUT, sub), { recursive: true, force: true });
}

// 2. Process all Fiefdom GLBs preserving EVERY material key
for (const [cat, names] of Object.entries(CATS)) {
  mk(path.join(OUT, 'models', cat));
  for (const name of names) {
    const src = path.join(SRC, 'models', name + '.glb');
    if (!fs.existsSync(src)) { console.warn('MISSING', name); continue; }
    const doc = await io.read(src);
    const orig = stats(doc);
    // CRITICAL: NEVER pass PropertyType.MATERIAL to dedup()!
    await doc.transform(
      weld({ tolerance: 0.0001 }),
      dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }),
      prune({ keepAttributes: true, keepLeaves: true }),
    );
    const dst = path.join(OUT, 'models', cat, name + '.glb');
    await io.write(dst, doc);
    const s0 = stats(doc);
    if (s0.mats.length < orig.mats.length) {
      throw new Error(`Material loss on ${name}: ${orig.mats.length} -> ${s0.mats.length}`);
    }
    let lod1Tris = null;
    let lod1Bytes = 0;
    const dstLod = path.join(OUT, 'models', cat, name + '.lod1.glb');
    if (fs.existsSync(dstLod)) fs.unlinkSync(dstLod);

    if (s0.tris >= 1200 && cat !== 'piles' && !name.startsWith('mill_turn_')) {
      const lod = await io.read(dst);
      await lod.transform(
        simplify({ simplifier: MeshoptSimplifier, ratio: 0.32, error: 0.04, lockBorder: cat === 'walls' }),
        prune({ keepAttributes: true, keepLeaves: true }),
      );
      const s1 = stats(lod);
      if (s1.tris > 0 && s1.tris <= s0.tris * 0.72 && s1.mats.length === s0.mats.length) {
        await io.write(dstLod, lod);
        lod1Tris = s1.tris;
        lod1Bytes = size(dstLod);
      }
    }

    s0.mats.forEach((m) => usedMats.add(m));
    assets.push({
      id: `${cat}/${name}`, name, type: 'model3d', category: cat, format: 'glb',
      source: 'fiefdom', sourcePath: `public/assets/models/${name}.glb`, license: 'AGPL-3.0-only',
      footprint: footprints[name]?.footprint ?? [1, 1],
      bounds: { min: s0.min.map((v) => +v.toFixed(3)), max: s0.max.map((v) => +v.toFixed(3)) },
      triangles: { original: orig.tris, optimized: s0.tris, lod1: lod1Tris },
      materials: s0.mats,
      bytes: { original: size(src), optimized: size(dst), lod1: lod1Bytes },
      changes: [
        'weld vertices',
        'dedup accessors (preserving all distinct named PBR materials)',
        'prune unused nodes',
        ...(lod1Tris ? ['LOD1 meshopt simplify 32% (all materials preserved)'] : []),
      ],
      optimization: lod1Tris ? 'optimized+lod' : 'optimized',
    });
  }
}
console.log(`Processed ${assets.length} Fiefdom GLBs; unique material keys: ${usedMats.size}`);

// 3. Register Forma-generated siege engines (keep existing GLBs untouched)
mk(path.join(OUT, 'models/siege'));
for (const name of SIEGE) {
  const p = path.join(OUT, 'models/siege', name + '.glb');
  if (!fs.existsSync(p)) { console.warn('MISSING siege', name); continue; }
  const doc = await io.read(p);
  const s = stats(doc);
  assets.push({
    id: `siege/${name}`, name, type: 'model3d', category: 'siege', format: 'glb', source: 'forma',
    sourcePath: `tools/forma/${name}.forma`,
    license: 'project-original (generated with Forma, GPL-3.0 tool; output is not a derivative)',
    bounds: { min: s.min.map((v) => +v.toFixed(3)), max: s.max.map((v) => +v.toFixed(3)) },
    triangles: { optimized: s.tris }, materials: s.mats, bytes: { optimized: size(p) },
    changes: ['authored in Forma-Pipe CSG, exported GLB, weld+prune'], optimization: 'optimized',
  });
}

// 4. All referenced baked PBR material tiles (colour + normal + emissive)
mk(path.join(OUT, 'textures/buildings'));
const outMats = {};
let matBytes = 0;
for (const key of [...usedMats].sort()) {
  const spec = materials[key];
  if (!spec) { console.warn('NO MATERIAL SPEC FOR', key); continue; }
  const o = { ...spec };
  if (spec.col && spec.nrm) {
    const c = path.join(SRC, 'models', spec.col);
    const n = path.join(SRC, 'models', spec.nrm);
    const meta = await sharp(c).metadata();
    const targetCol = Math.min(meta.width || 512, 512);
    const targetNrm = Math.min(meta.width || 256, 256);
    const cOut = path.join(OUT, 'textures/buildings', key + '_col.webp');
    const nOut = path.join(OUT, 'textures/buildings', key + '_nrm.webp');
    await sharp(c).resize(targetCol).webp({ quality: 82 }).toFile(cOut);
    await sharp(n).resize(targetNrm).webp({ quality: 78 }).toFile(nOut);
    o.col = `textures/buildings/${key}_col.webp`;
    o.nrm = `textures/buildings/${key}_nrm.webp`;
    const optB = size(cOut) + size(nOut);
    matBytes += optB;
    assets.push({
      id: `textures/buildings/${key}`, name: spec.name, type: 'texture', category: 'buildings', format: 'webp',
      source: 'fiefdom', sourcePath: `public/assets/models/${spec.col}`, license: 'AGPL-3.0-only',
      resolution: { original: [meta.width, meta.height], col: targetCol, nrm: targetNrm },
      bytes: { original: size(c) + size(n), optimized: optB },
      changes: [`colour tile <=${targetCol}px webp q82`, `normal map <=${targetNrm}px webp q78`],
      optimization: 'compressed',
    });
  }
  outMats[key] = o;
}
fs.writeFileSync(path.join(OUT, 'models/materials.json'), JSON.stringify(outMats));
console.log(`Exported ${Object.keys(outMats).length} materials (${(matBytes / 1024 / 1024).toFixed(2)} MB)`);

// 5. All 9 terrain colour + normal tiles (including water!)
mk(path.join(OUT, 'textures/terrain'));
let terBytes = 0;
for (const t of TERRAIN) {
  const c = path.join(SRC, 'ground', t + '_col.webp');
  const n = path.join(SRC, 'ground', t + '_nrm.webp');
  if (fs.existsSync(c)) {
    const o = path.join(OUT, 'textures/terrain', t + '.webp');
    await sharp(c).resize(512).webp({ quality: 84 }).toFile(o);
    terBytes += size(o);
    assets.push({
      id: `textures/terrain/${t}`, name: `${t}_col`, type: 'texture', category: 'terrain', format: 'webp',
      source: 'fiefdom', sourcePath: `public/assets/ground/${t}_col.webp`, license: 'AGPL-3.0-only',
      resolution: { original: [1024, 1024], optimized: [512, 512] },
      bytes: { original: size(c), optimized: size(o) },
      changes: ['resized 1024->512', 'webp q84'], optimization: 'compressed',
    });
  }
  if (fs.existsSync(n)) {
    const oN = path.join(OUT, 'textures/terrain', t + '_nrm.webp');
    await sharp(n).resize(384).webp({ quality: 78 }).toFile(oN);
    terBytes += size(oN);
    assets.push({
      id: `textures/terrain/${t}_nrm`, name: `${t}_nrm`, type: 'texture', category: 'terrain-normal', format: 'webp',
      source: 'fiefdom', sourcePath: `public/assets/ground/${t}_nrm.webp`, license: 'AGPL-3.0-only',
      resolution: { original: [512, 512], optimized: [384, 384] },
      bytes: { original: size(n), optimized: size(oN) },
      changes: ['resized 512->384', 'webp q78 normal map for PBR terrain relief'], optimization: 'compressed',
    });
  }
}
console.log(`Exported terrain col+nrm textures (${(terBytes / 1024 / 1024).toFixed(2)} MB)`);

// 6. Trimmed transparent building & siege icon thumbnails (Fiefdom original procedural Blender renders, NO Mixamo/0AD)
mk(path.join(OUT, 'sprites/icons'));
let iconBytes = 0;
let iconCount = 0;
for (const name of ICON_SPRITES) {
  const candidates = [
    path.join(SRC, 'sprites', `${name}_0.png`),
    path.join(SRC, 'sprites', `${name}.png`),
  ];
  const src = candidates.find((p) => fs.existsSync(p));
  if (!src) { console.warn('NO ICON SPRITE FOR', name); continue; }
  const dst = path.join(OUT, 'sprites/icons', `${name}.webp`);
  try {
    await sharp(src)
      .trim({ threshold: 10 })
      .resize(104, 104, { fit: 'inside', withoutEnlargement: false })
      .extend({ top: 4, bottom: 4, left: 4, right: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 84, alphaQuality: 90 })
      .toFile(dst);
    iconBytes += size(dst);
    iconCount++;
    assets.push({
      id: `sprites/icons/${name}`, name, type: 'sprite-icon', category: 'ui-icons', format: 'webp',
      source: 'fiefdom', sourcePath: `public/assets/sprites/${path.basename(src)}`, license: 'AGPL-3.0-only',
      resolution: { optimized: [112, 112] },
      bytes: { original: size(src), optimized: size(dst) },
      changes: ['trimmed transparent margins', 'resized to 104px fit inside 112px square', 'webp q84'],
      optimization: 'compressed',
    });
  } catch (err) {
    console.warn('ICON ERR', name, err.message);
  }
}
// Catapult procedural sprite icon (pure Blender geometry, no Mixamo)
const catSpr = path.join(SRC, 'sprites', 'catapult_attack_2_0.png');
if (fs.existsSync(catSpr)) {
  const dst = path.join(OUT, 'sprites/icons', 'catapult.webp');
  await sharp(catSpr).trim({ threshold: 10 }).resize(104, 104, { fit: 'inside' }).webp({ quality: 84 }).toFile(dst);
  iconBytes += size(dst);
  iconCount++;
}
console.log(`Exported ${iconCount} icon sprites (${(iconBytes / 1024).toFixed(1)} KB)`);

// 7. Units (rest pose only; NO Mixamo/0AD clips)
mk(path.join(OUT, 'models/units'));
for (const u of UNITS) {
  const j = JSON.parse(fs.readFileSync(path.join(SRC, 'units', u + '.json'), 'utf8'));
  const meta = { verts: j.verts, indices: j.indices, height: j.height };
  fs.writeFileSync(path.join(OUT, 'models/units', u + '.json'), JSON.stringify(meta));
  fs.copyFileSync(path.join(SRC, 'units', u + '.bin'), path.join(OUT, 'models/units', u + '.bin'));
  assets.push({
    id: `units/${u}`, name: u, type: 'model3d-rest-pose', category: 'units', format: 'bin(pos,nrm,rgba,bone,u32 idx)',
    source: 'fiefdom', sourcePath: `public/assets/units/${u}.bin`, license: 'AGPL-3.0-only (mesh); animation clips NOT imported',
    triangles: { optimized: j.indices / 3 }, bytes: { optimized: size(path.join(OUT, 'models/units', u + '.bin')) },
    changes: ['stripped Mixamo/0AD clip tables', 'bone ids re-mapped to rigid articulated parts; shader animation state machine is project-original'],
    optimization: 'rig-remapped',
  });
}

// 8. Runtime models.json + manifests
const rt = {};
for (const a of assets) {
  if (a.type !== 'model3d') continue;
  rt[a.name] = {
    footprint: a.footprint ?? [1, 1],
    bounds: a.bounds,
    category: a.category,
    lod1: !!a.triangles.lod1,
    tris: a.triangles.optimized,
    mats: a.materials.length,
  };
}
fs.writeFileSync(path.join(OUT, 'models/models.json'), JSON.stringify(rt));

const total = assets.reduce((s, a) => s + (a.bytes?.optimized ?? 0) + (a.bytes?.lod1 ?? 0), 0);
mk(path.join(OUT, 'manifests'));
fs.writeFileSync(path.join(OUT, 'manifests/assets.json'), JSON.stringify({
  generated: new Date().toISOString(),
  version: 2,
  totalBytes: total,
  count: assets.length,
  uniqueMaterials: Object.keys(outMats).length,
  assets,
}, null, 1));

fs.writeFileSync(path.join(OUT, 'manifests/asset-sources.json'), JSON.stringify({
  repositories: [
    {
      id: 'fiefdom',
      url: 'https://github.com/halvar20000/fiefdom',
      status: 'USED',
      note: '106 glTF building/wall/tower/pile/windmill/environment models, all referenced baked PBR col+nrm+emissive material tiles, 9 terrain col+nrm tiles (including water), rendered building icon sprites, and 16 rest-pose unit bodies. All optimized without material deduplication loss.',
    },
    {
      id: 'forma',
      url: 'https://github.com/wrong-nebula/forma',
      status: 'USED (as tool)',
      note: 'forma-3d npm WASM CLI used at development time to author siege engines (ram, catapult, ballista, siege_tower). Not needed at runtime.',
    },
    {
      id: 'OpenSHC',
      url: 'https://github.com/sourcehold/OpenSHC',
      status: 'STUDIED, nothing imported',
      note: 'C++ reimplementation notes; contains no art. Original game data is proprietary and was not imported. Referenced for mechanics and unit/building roster.',
    },
    {
      id: 'open-shc',
      url: 'https://github.com/AdsGames/open-shc',
      status: 'STUDIED, nothing imported',
      note: 'Requires proprietary Stronghold Crusader folder; repo ships no art and has no LICENSE file.',
    },
    {
      id: 'stone-kingdoms',
      url: 'https://github.com/stone-kingdoms/stone-kingdoms',
      status: 'UNAVAILABLE',
      note: 'Repository is empty (0 commits) at time of verification.',
    },
    {
      id: 'siegeturn',
      url: 'https://github.com/Gyeboorovsky/siegeturn',
      status: 'STUDIED, nothing imported',
      note: 'MIT code; ships only a thumbnail image and no 3D/sprite assets. Referenced for wall-scaling / siege design.',
    },
  ],
}, null, 1));

fs.writeFileSync(path.join(OUT, 'manifests/licenses.json'), JSON.stringify({
  projectLicense: 'AGPL-3.0-only',
  reason: 'Imported meshes, PBR material tiles, terrain textures, unit rest-pose bodies, and building icon sprites from Fiefdom are AGPL-3.0-only; combined work is distributed under AGPL-3.0 with full source.',
  components: [
    { name: 'Fiefdom models, textures, building sprites, unit rest-pose meshes', license: 'AGPL-3.0-only', holder: 'halvar20000', url: 'https://github.com/halvar20000/fiefdom' },
    { name: 'Forma (dev-time CAD tool only)', license: 'GPL-3.0', holder: 'wrong-nebula', url: 'https://github.com/wrong-nebula/forma' },
    { name: 'three.js', license: 'MIT', url: 'https://threejs.org' },
    { name: 'Excluded: Mixamo clips (Adobe terms) and 0 A.D. clips (CC BY-SA 3.0)', license: 'not imported', note: 'Procedural shader-driven articulated animation is original to this project.' },
  ],
}, null, 1));

console.log(`DONE! Total manifest entries: ${assets.length}, total bytes: ${(total / 1024 / 1024).toFixed(2)} MB`);
