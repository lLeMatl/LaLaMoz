import * as THREE from 'three';
import { BUILDINGS, MILL_FRAMES, PITCH_FRAMES, TEAM_COLORS, T, UNITS } from '../data';
import type { Res } from '../data';
import { MINIMAP_COLORS, TREE_MODELS } from '../map';
import type { TodMode } from '../save';
import type { Building, Sim, SimEvent, Unit } from '../sim';
import { AssetLib, injectAnim, injectFlagWave } from './assets';
import type { ModelEntry } from './assets';
import { FACE_VISIBLE_BODIES, HAIR_COLORS, traitsForUnit } from './characters';

/** Rich curated medieval Persian/desert citizen tunic palette (applied ONLY to cloth via aMat.x mask). */
const CITIZEN_TUNICS = [
  0xefe3cb, // warm ivory linen
  0x8ea67a, // olive sage
  0xd17e56, // terracotta clay
  0x6b88ae, // desert indigo
  0xe0b55e, // saffron ochre
  0x649a96, // dusty turquoise
  0xb86866, // madder rose
  0x9d7d99, // warm plum wool
  0xc99c6d, // camel sand
  0x7c9b78, // pistachio silk
];

/** Role-specific citizen tunic colors so jobs read effortlessly from overhead RTS camera! */
const JOB_TUNIC: Record<string, number> = {
  farm: 0xaab068, orchard: 0x8ea96b, hopsfarm: 0x7f9f6c, dairy: 0xd8c38d, pigfarm: 0xba926a, hunter: 0x6f855c,
  woodcutter: 0x6b8c66, quarry: 0x9b9284, ironmine: 0x6e737b,
  bakery: 0xf4ecdc, mill: 0xeadfc8, butcher: 0xb4625e,
  brewery: 0xc98a4a, inn: 0xb66852, market: 0xd8a84e,
  blacksmith: 0x5c5b63, armourer: 0x626b78, fletcher: 0x77946f, poleturner: 0x997c5b, oilsmelter: 0x7a5948,
  well: 0x549ea3, pharmacy: 0x6ca193,
  chapel: 0xefe7d6, church: 0xe6dcc7, cathedral: 0x9a7aa8, shrine: 0xe8d9b8,
};

/** Turban cloth accents for merchants, builders & varied desert townsfolk. */
const TURBAN_COLORS = [0xf2e8d2, 0xd8b468, 0x6994a8, 0xc87454, 0x89a07c, 0xa77892];

/** Visual resource cargo shape + tint color carried in workers' cradled hands. */
const CARGO_STYLE: Record<Res, { kind: 'log' | 'sack' | 'crate' | 'bucket'; color: number }> = {
  wood: { kind: 'log', color: 0x8c5a32 },
  stone: { kind: 'crate', color: 0xb8b0a0 },
  iron: { kind: 'crate', color: 0x5c6674 },
  gold: { kind: 'crate', color: 0xf2c249 },
  weapons: { kind: 'crate', color: 0x8594a8 },
  armor: { kind: 'crate', color: 0x9aa6b8 },
  wheat: { kind: 'sack', color: 0xe4bf58 },
  hops: { kind: 'sack', color: 0x7da452 },
  flour: { kind: 'sack', color: 0xf4eee0 },
  bread: { kind: 'sack', color: 0xd69648 },
  apples: { kind: 'sack', color: 0xd9564a },
  cheese: { kind: 'sack', color: 0xf2c952 },
  meat: { kind: 'sack', color: 0xb8504a },
  milk: { kind: 'bucket', color: 0xf3f0e6 },
  pigs: { kind: 'sack', color: 0xd8a490 },
  water: { kind: 'bucket', color: 0x3ea8c8 },
  ale: { kind: 'bucket', color: 0xc27832 },
};

/** Helper to stamp uniform vertex color onto a simple geometry so multi-color props merge cleanly. */
function colorGeo(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const n = g.getAttribute('position').count;
  const c = new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g;
}

/** Create a soft radial ambient-occlusion contact shadow texture for grounding humans onto desert sand. */
function makeContactShadowTex(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d')!;
  const rg = g.createRadialGradient(32, 32, 4, 32, 32, 30);
  rg.addColorStop(0.0, 'rgba(20, 12, 5, 0.46)');
  rg.addColorStop(0.55, 'rgba(20, 12, 5, 0.22)');
  rg.addColorStop(1.0, 'rgba(20, 12, 5, 0.0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv);
  t.needsUpdate = true;
  return t;
}

/** Crisp drawn vector golden crown silhouette for canvas overlays (zero emoji!). */
function drawVectorCrown(c: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  const hw = size * 0.62;
  const hh = size * 0.44;
  c.save();
  c.beginPath();
  c.moveTo(cx - hw * 0.85, cy + hh * 0.72);
  c.lineTo(cx - hw, cy - hh * 0.35);
  c.lineTo(cx - hw * 0.42, cy + hh * 0.14);
  c.lineTo(cx, cy - hh * 0.88);
  c.lineTo(cx + hw * 0.42, cy + hh * 0.14);
  c.lineTo(cx + hw, cy - hh * 0.35);
  c.lineTo(cx + hw * 0.85, cy + hh * 0.72);
  c.closePath();
  const grad = c.createLinearGradient(cx, cy - hh, cx, cy + hh);
  grad.addColorStop(0, '#fef08a');
  grad.addColorStop(0.55, '#f59e0b');
  grad.addColorStop(1, '#b45309');
  c.fillStyle = grad;
  c.fill();
  c.strokeStyle = 'rgba(255, 251, 235, 0.85)';
  c.lineWidth = Math.max(0.8, size * 0.075);
  c.lineJoin = 'round';
  c.stroke();
  // Base royal band & center ruby dot
  c.fillStyle = '#fde68a';
  c.fillRect(cx - hw * 0.82, cy + hh * 0.44, hw * 1.64, Math.max(1.4, size * 0.14));
  c.fillStyle = '#e11d48';
  c.beginPath();
  c.arc(cx, cy + hh * 0.12, Math.max(1.0, size * 0.095), 0, Math.PI * 2);
  c.fill();
  c.restore();
}

/** Crisp vector ladder glyph for scaled siege walls (zero emoji!). */
function drawVectorLadder(c: CanvasRenderingContext2D, cx: number, cy: number, h = 11) {
  const hw = 3.2;
  c.save();
  c.strokeStyle = '#fde047';
  c.lineWidth = 1.5;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(cx - hw, cy - h); c.lineTo(cx - hw, cy);
  c.moveTo(cx + hw, cy - h); c.lineTo(cx + hw, cy);
  for (let i = 1; i <= 3; i++) {
    const ry = cy - (h * i) / 4;
    c.moveTo(cx - hw, ry); c.lineTo(cx + hw, ry);
  }
  c.stroke();
  c.restore();
}

export interface Quality { shadow: number; pixel: number; maxDist: number; aa: boolean; shadows: boolean; lights: number }
export const QUALITY: Record<string, Quality> = {
  low: { shadow: 1024, pixel: 1, maxDist: 66, aa: false, shadows: false, lights: 0 },
  medium: { shadow: 2048, pixel: 1.4, maxDist: 98, aa: true, shadows: true, lights: 2 },
  high: { shadow: 4096, pixel: 2, maxDist: 138, aa: true, shadows: true, lights: 4 },
};

// ───────────────────────── instanced batch with per-instance LOD + frustum culling ─────────────────────────
interface Item { model: string; m: THREE.Matrix4; c: THREE.Color; r: number; x: number; y: number; z: number }
interface Slot { mesh: THREE.InstancedMesh; cap: number; n: number }
class Batch {
  group = new THREE.Group();
  slots = new Map<string, Slot>();
  items: Item[] = [];
  constructor(private resolve: (n: string) => ModelEntry, private shadow: boolean) { this.group.frustumCulled = false; }
  setShadow(on: boolean) {
    this.shadow = on;
    for (const s of this.slots.values()) s.mesh.castShadow = on;
  }
  private slot(key: string, e: ModelEntry, lod: boolean, need: number): Slot {
    let s = this.slots.get(key);
    if (s && need <= s.cap) return s;
    const cap = Math.max(32, need * 2);
    const mesh = new THREE.InstancedMesh(lod && e.lod1 ? e.lod1 : e.geo, e.mats.length > 1 ? e.mats : e.mats[0], cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = this.shadow;
    mesh.receiveShadow = true;
    if (s) { this.group.remove(s.mesh); s.mesh.dispose(); }
    this.group.add(mesh);
    s = { mesh, cap, n: 0 };
    this.slots.set(key, s);
    return s;
  }
  refresh(fr: THREE.Frustum, cam: THREE.Vector3, maxDist: number, lodDist: number) {
    const counts = this._counts; counts.clear();
    const pass = this._pass; pass.length = 0;
    const md2 = maxDist * maxDist, ld2 = lodDist * lodDist, sph = _sph;
    for (const it of this.items) {
      const dx = it.x - cam.x, dz = it.z - cam.z, d2 = dx * dx + dz * dz;
      if (d2 > md2) continue;
      sph.center.set(it.x, it.y, it.z); sph.radius = it.r;
      if (!fr.intersectsSphere(sph)) continue;
      const e = this.resolve(it.model), lod = !!e.lod1 && d2 > ld2, key = it.model + (lod ? '|1' : '');
      counts.set(key, (counts.get(key) || 0) + 1);
      pass.push({ it, key });
    }
    for (const [k, s] of this.slots) { s.n = 0; if (!counts.has(k)) { s.mesh.count = 0; s.mesh.visible = false; } }
    for (const [k, n] of counts) { const name = k.split('|')[0]; this.slot(k, this.resolve(name), k.endsWith('|1'), n); }
    for (const p of pass) {
      const s = this.slots.get(p.key)!;
      s.mesh.setMatrixAt(s.n, p.it.m);
      s.mesh.setColorAt(s.n, p.it.c);
      s.n++;
    }
    for (const s of this.slots.values()) {
      s.mesh.count = s.n;
      s.mesh.instanceMatrix.needsUpdate = true;
      if (s.mesh.instanceColor) s.mesh.instanceColor.needsUpdate = true;
      s.mesh.visible = s.n > 0;
    }
  }
  private _counts = new Map<string, number>();
  private _pass: { it: Item; key: string }[] = [];
  dispose() {
    for (const s of this.slots.values()) s.mesh.dispose();
    this.slots.clear();
    this.group.clear();
  }
}

// ───────────────────────── pooled soft billboard particles ─────────────────────────
class Particles {
  max = 640;
  pos = new Float32Array(this.max * 3);
  col = new Float32Array(this.max * 4);
  size = new Float32Array(this.max);
  vel = new Float32Array(this.max * 3);
  life = new Float32Array(this.max);
  maxLife = new Float32Array(this.max);
  grow = new Float32Array(this.max);
  base = new Float32Array(this.max);
  next = 0; points: THREE.Points; mat: THREE.ShaderMaterial;

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { scale: { value: 1 } },
      vertexShader: `
        attribute float aSize; attribute vec4 aColor; varying vec4 vC; uniform float scale;
        void main(){
          vC = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * scale / max(0.5, -mv.z), 0.0, 120.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec4 vC;
        void main(){
          float d = length(gl_PointCoord - 0.5);
          float a = 1.0 - smoothstep(0.08, 0.5, d);
          if(a < 0.01) discard;
          gl_FragColor = vec4(vC.rgb, vC.a * a);
        }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    for (let i = 0; i < this.max; i++) this.pos[i * 3 + 1] = -999;
  }
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, grow: number, r: number, g: number, b: number, a: number) {
    const i = this.next; this.next = (this.next + 1) % this.max;
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3);
    this.life[i] = life; this.maxLife[i] = life; this.base[i] = size; this.grow[i] = grow;
    this.col.set([r, g, b, a], i * 4);
  }
  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { this.size[i] = 0; continue; }
      this.life[i] -= dt;
      const k = 1 - Math.max(0, this.life[i]) / this.maxLife[i];
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] = this.base[i] * (1 + this.grow[i] * k);
      this.col[i * 4 + 3] *= Math.max(0, 1 - (dt * 1.45) / Math.max(0.25, this.maxLife[i]));
      if (this.life[i] <= 0) this.pos[i * 3 + 1] = -999;
    }
    const g = this.points.geometry;
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
  }
  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

interface FloatText { x: number; y: number; z: number; text: string; color: string; t: number; max: number }
interface CmdPing { x: number; z: number; color: string; t: number; max: number }
interface MapPing { x: number; z: number; t: number; max: number }
interface Bird { cx: number; cz: number; r: number; y: number; a: number; sp: number }

const SIEGE_NAMES = ['ram', 'catapult', 'ballista', 'siege_tower'];
const STOCK_PILE_ORDER: { res: Res; prefix: string; step: number }[] = [
  { res: 'wood', prefix: 'pile_wood', step: 35 },
  { res: 'stone', prefix: 'pile_stone', step: 28 },
  { res: 'iron', prefix: 'pile_iron', step: 16 },
  { res: 'wheat', prefix: 'pile_wheat', step: 18 },
  { res: 'flour', prefix: 'pile_flour', step: 16 },
  { res: 'pigs', prefix: 'pile_pigs', step: 10 },
  { res: 'hops', prefix: 'pile_hops', step: 14 },
  { res: 'ale', prefix: 'pile_ale', step: 12 },
];
const FOOD_BIN_ORDER: { res: Res; prefix: string; step: number }[] = [
  { res: 'bread', prefix: 'bin_bread', step: 22 },
  { res: 'apples', prefix: 'bin_apples', step: 18 },
  { res: 'cheese', prefix: 'bin_cheese', step: 12 },
  { res: 'meat', prefix: 'bin_meat', step: 14 },
];

const _m = new THREE.Matrix4(), _tMat = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _v = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0), _xAxis = new THREE.Vector3(1, 0, 0);
const _sph = new THREE.Sphere(), _euler = new THREE.Euler();
const _rc = new THREE.Raycaster(), _ndc = new THREE.Vector2();
const _c = new THREE.Color(), _tmp = new THREE.Color(), _tmp2 = new THREE.Color();
const WATER_Y = -0.14;
const _white = new THREE.Color(1, 1, 1), _ladderTint = new THREE.Color(0xffe08a);
const KING_GOLD_COL = new THREE.Color(0xfbbf24);
// Frozen sky/water palette constants — avoids per-frame THREE.Color allocations in lighting()
const SKY_TOP_DAY = new THREE.Color(0x3778c4), SKY_TOP_DUSK = new THREE.Color(0x4a3d6d), SKY_TOP_NIGHT = new THREE.Color(0x091024);
const SKY_MID_DAY = new THREE.Color(0xaacbe8), SKY_MID_DUSK = new THREE.Color(0xd88464), SKY_MID_NIGHT = new THREE.Color(0x0d162c);
const SKY_HOR_DAY = new THREE.Color(0xead7b4), SKY_HOR_DUSK = new THREE.Color(0xf09d62), SKY_HOR_NIGHT = new THREE.Color(0x131d36);
const WATER_NIGHT = new THREE.Color(0x0f263e);

function roundedRectPath(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  if (typeof c.roundRect === 'function') {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    return;
  }
  const rr = Math.min(r, w * 0.5, h * 0.5);
  c.beginPath();
  c.moveTo(x + rr, y);
  c.arcTo(x + w, y, x + w, y + h, rr);
  c.arcTo(x + w, y + h, x, y + h, rr);
  c.arcTo(x, y + h, x, y, rr);
  c.arcTo(x, y, x + w, y, rr);
  c.closePath();
}

function disposeMesh(o?: THREE.Object3D | null) {
  if (!o) return;
  const anyO = o as THREE.Mesh & { isInstancedMesh?: boolean; dispose?: () => void };
  if (anyO.isInstancedMesh && typeof anyO.dispose === 'function') anyO.dispose();
  if (anyO.geometry) anyO.geometry.dispose();
  const mat = anyO.material;
  if (Array.isArray(mat)) for (const mm of mat) mm?.dispose();
  else if (mat) mat.dispose();
}

export class Engine {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 0.4, 480);

  // 3-point Stronghold Crusader 2 warm desert lighting
  sun = new THREE.DirectionalLight(0xfff1d2, 3.6);
  hemi = new THREE.HemisphereLight(0xbcdfff, 0xd4a46a, 1.35);
  bounce = new THREE.DirectionalLight(0xe0ad6c, 1.05);
  fireLights: THREE.PointLight[] = [];

  // Procedural sky dome
  skyMesh!: THREE.Mesh;
  skyUniforms = {
    uTop: { value: new THREE.Color(0x3a79be) },
    uMid: { value: new THREE.Color(0xb6d2e8) },
    uHorizon: { value: new THREE.Color(0xe8d5b3) },
    uSunDir: { value: new THREE.Vector3(0.5, 0.6, -0.4) },
    uSunCol: { value: new THREE.Color(0xfff5d4) },
    uNight: { value: 0 },
    uTime: { value: 0 },
  };
  uFlagTime = { value: 0 };
  uWaterTime = { value: 0 };
  uWaterDay = { value: 1 };
  uBuildGrid = { value: 0 };
  lastDayLevel = 1;
  private dprScale = 1;
  private dprLowTicks = 0;
  private dprHighTicks = 0;

  sim!: Sim; lib: AssetLib; q: Quality;
  canvas: HTMLCanvasElement; overlay: HTMLCanvasElement; octx: CanvasRenderingContext2D;
  tx = 0; tz = 0; az = 0.78; pit = 0.86; dist = 25;
  ttx = 0; ttz = 0; taz = 0.78; tdist = 25; tpit = 0.86;
  previewMode = false;
  todMode: TodMode = 'auto';
  showFloats = true;
  showBubbles = true;
  bubbles: { unitId: number; x: number; z: number; speaker: string; text: string; isKing: boolean; t: number; max: number }[] = [];

  terrain!: THREE.Mesh; water!: THREE.Mesh; waterMat!: THREE.MeshStandardMaterial;
  terrainGeo!: THREE.BufferGeometry; ring!: THREE.LineLoop; floor!: THREE.Mesh;
  bBatch!: Batch; eBatch!: Batch; flagEntry!: ModelEntry;
  unitMeshes = new Map<string, THREE.InstancedMesh>();
  unitCap = new Map<string, number>();
  horseMesh!: THREE.InstancedMesh;
  warhorseMesh!: THREE.InstancedMesh;
  siegeMeshes = new Map<string, THREE.InstancedMesh>();
  unitShadows!: THREE.InstancedMesh;
  cargoLogMesh!: THREE.InstancedMesh;
  cargoSackMesh!: THREE.InstancedMesh;
  cargoCrateMesh!: THREE.InstancedMesh;
  cargoBucketMesh!: THREE.InstancedMesh;
  hatStrawMesh!: THREE.InstancedMesh;
  hatCapMesh!: THREE.InstancedMesh;
  hatTurbanMesh!: THREE.InstancedMesh;
  beardMesh!: THREE.InstancedMesh;
  hairLongMesh!: THREE.InstancedMesh;
  hairBunMesh!: THREE.InstancedMesh;
  plumeMesh!: THREE.InstancedMesh;
  pouchMesh!: THREE.InstancedMesh;
  scarfMesh!: THREE.InstancedMesh;
  workToolMesh!: THREE.InstancedMesh;
  teamDots!: THREE.InstancedMesh;
  rings!: THREE.InstancedMesh;
  arrows!: THREE.InstancedMesh;
  fireArrows!: THREE.InstancedMesh;
  bolts!: THREE.InstancedMesh;
  stones!: THREE.InstancedMesh;
  firePots!: THREE.InstancedMesh;
  birdMesh!: THREE.InstancedMesh;
  birds: Bird[] = [];
  lanternMesh: THREE.InstancedMesh | null = null;
  lanternMat: THREE.MeshBasicMaterial | null = null;
  lanternTex: THREE.CanvasTexture | null = null;
  particles = new Particles();

  ghosts: THREE.Mesh[] = [];
  ghostMats = new Map<string, { good: THREE.Material[]; bad: THREE.Material[] }>();
  ghostTip: { x: number; z: number; text: string; ok: boolean } | null = null;
  selBox!: THREE.LineSegments; selBoxGeo!: THREE.BufferGeometry;

  fr = new THREE.Frustum(); pv = new THREE.Matrix4();
  seenB = -1; seenT = -1; seenM = -1; itemT = 0; time = 0;
  selected = new Set<number>(); selBuilding = 0;
  burnT = 0; smokeT = 0; dustT = 0; trailT = 0; stepFxT = 0;
  minimapBase: HTMLCanvasElement | null = null; minimapV = -1;
  unsub: (() => void) | null = null;
  animMat!: THREE.MeshStandardMaterial; depthMat!: THREE.MeshDepthMaterial;
  uUnitRimCol = { value: new THREE.Color(1.0, 0.90, 0.72) };
  pmremRT: THREE.WebGLRenderTarget | null = null;
  contactShadowTex: THREE.CanvasTexture | null = null;
  contextLost = false;
  onContextChange?: (lost: boolean) => void;
  private onCtxLost: ((e: Event) => void) | null = null;
  private onCtxRestored: (() => void) | null = null;
  private hasAnimBld = false;
  private _fireCands: { x: number; y: number; z: number; d: number; str: number }[] = [];
  private _unitCounts = new Map<string, number>();
  private _siegeCounts = new Map<string, number>();
  w = 1; h = 1; dpr = 1;

  floats: FloatText[] = [];
  cmdPings: CmdPing[] = [];
  mapPings: MapPing[] = [];

  constructor(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement, lib: AssetLib, q: Quality) {
    this.canvas = canvas; this.overlay = overlay;
    const octx = overlay.getContext('2d');
    if (!octx) throw new Error('عدم پشتیبانی مرورگر از Canvas 2D');
    this.octx = octx;
    this.lib = lib; this.q = q;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: q.aa, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixel));
    this.renderer.shadowMap.enabled = q.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;

    this.onCtxLost = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.onContextChange?.(true);
    };
    this.onCtxRestored = () => {
      this.contextLost = false;
      this.buildEnvironment();
      this.seenM = this.seenB = this.seenT = -1;
      this.onContextChange?.(false);
    };
    canvas.addEventListener('webglcontextlost', this.onCtxLost, false);
    canvas.addEventListener('webglcontextrestored', this.onCtxRestored, false);

    this.scene.add(this.sun, this.sun.target, this.hemi, this.bounce, this.bounce.target);
    this.sun.castShadow = q.shadows;
    this.sun.shadow.mapSize.set(q.shadow, q.shadow);
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.028;
    this.sun.shadow.radius = 2;

    for (let i = 0; i < 4; i++) {
      const pl = new THREE.PointLight(0xff8c2b, 0, 12, 1.8);
      pl.visible = false;
      this.scene.add(pl);
      this.fireLights.push(pl);
    }

    this.scene.fog = new THREE.Fog(0xe4d2b1, 72, 260);
    this.scene.background = new THREE.Color(0xe4d2b1);

    this.buildEnvironment();
    this.buildSky();
    this.animMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.08 });
    injectAnim(this.animMat, false, this.uUnitRimCol);
    this.depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    injectAnim(this.depthMat, true);

    this.scene.add(this.particles.points);
    this.buildFlag();
    this.buildProjectiles();
    this.buildBirds();
    this.buildLanterns();
  }

  /** Soft additive golden hearth/lantern halos shown over occupied buildings at dusk & night. */
  private buildLanterns() {
    if (typeof document === 'undefined') return;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const g = cv.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
      grad.addColorStop(0.0, 'rgba(255, 240, 190, 0.95)');
      grad.addColorStop(0.28, 'rgba(255, 185, 86, 0.55)');
      grad.addColorStop(0.65, 'rgba(255, 130, 36, 0.16)');
      grad.addColorStop(1.0, 'rgba(255, 100, 15, 0.0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.lanternTex = tex;
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.lanternMat = mat;
    const geo = new THREE.PlaneGeometry(1.15, 1.15);
    const cap = 160;
    const im = new THREE.InstancedMesh(geo, mat, cap);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    im.instanceColor.setUsage(THREE.DynamicDrawUsage);
    im.count = 0;
    im.visible = false;
    im.frustumCulled = false;
    im.renderOrder = 6;
    this.lanternMesh = im;
    this.scene.add(im);
  }

  /** One-time procedural desert sky + sunlit sand + solar lobe PMREM IBL for realistic steel, gold & water reflections. */
  private buildEnvironment() {
    try {
      this.pmremRT?.dispose();
      this.pmremRT = null;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envScene = new THREE.Scene();
      const envGeo = new THREE.SphereGeometry(20, 24, 16);
      const envMat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          varying vec3 vDir;
          void main() {
            vec3 d = normalize(vDir);
            float h = d.y;
            vec3 zenith = vec3(0.24, 0.50, 0.84);
            vec3 midSky = vec3(0.72, 0.85, 0.96);
            vec3 horizon = vec3(0.98, 0.89, 0.74);
            vec3 sand = vec3(0.76, 0.58, 0.36);
            vec3 deepGround = vec3(0.45, 0.34, 0.22);
            vec3 col;
            if (h >= 0.0) {
              col = mix(horizon, midSky, smoothstep(0.0, 0.28, h));
              col = mix(col, zenith, smoothstep(0.22, 0.85, h));
            } else {
              float nh = -h;
              col = mix(horizon * 0.88, sand, smoothstep(0.0, 0.22, nh));
              col = mix(col, deepGround, smoothstep(0.22, 0.85, nh));
            }
            // Warm sun specular disc + soft desert atmospheric corona for gleaming steel & royal gold
            vec3 sunDir = normalize(vec3(0.55, 0.68, -0.45));
            float sd = max(dot(d, sunDir), 0.0001);
            col += vec3(1.0, 0.92, 0.72) * (pow(sd, 12.0) * 0.55 + pow(sd, 96.0) * 3.8);
            // Subtle cool sky fill opposite the sun for sculptural metallic bevel contrast
            vec3 opp = normalize(vec3(-0.6, 0.42, 0.55));
            col += vec3(0.32, 0.54, 0.82) * pow(max(dot(d, opp), 0.0001), 4.0) * 0.22;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      });
      envScene.add(new THREE.Mesh(envGeo, envMat));
      this.pmremRT = pmrem.fromScene(envScene, 0.035);
      this.scene.environment = this.pmremRT.texture;
      this.scene.environmentIntensity = 0.58;
      envGeo.dispose();
      envMat.dispose();
      pmrem.dispose();
    } catch {
      // Gracefully keep analytical lighting if PMREM is unavailable on minimal WebGL drivers
      this.scene.environment = null;
    }
  }

  applyQuality(q: Quality) {
    this.q = q;
    this.dprScale = 1;
    this.dprLowTicks = 0;
    this.dprHighTicks = 0;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixel));
    this.renderer.shadowMap.enabled = q.shadows;
    this.sun.castShadow = q.shadows;
    if (this.sun.shadow.mapSize.x !== q.shadow) {
      this.sun.shadow.mapSize.set(q.shadow, q.shadow);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.bBatch?.setShadow(q.shadows);
    this.eBatch?.setShadow(q.shadows);
    for (const m of this.unitMeshes.values()) m.castShadow = q.shadows;
    if (this.horseMesh) this.horseMesh.castShadow = q.shadows;
    if (this.warhorseMesh) this.warhorseMesh.castShadow = q.shadows;
    for (const m of this.siegeMeshes.values()) m.castShadow = q.shadows;
    for (let i = q.lights; i < this.fireLights.length; i++) this.fireLights[i].visible = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.resize(this.w, this.h);
  }

  buildSky() {
    const geo = new THREE.SphereGeometry(360, 24, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vDir;
        void main(){
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uTop, uMid, uHorizon, uSunDir, uSunCol;
        uniform float uNight, uTime;
        varying vec3 vDir;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vnoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float fbm(vec2 p){
          float a = 0.0;
          a += 0.55 * vnoise(p); p = p * 2.07 + vec2(13.1, 7.4);
          a += 0.30 * vnoise(p); p = p * 2.13 + vec2(5.7, 19.3);
          a += 0.15 * vnoise(p);
          return a;
        }
        void main(){
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
          col = mix(col, uTop, smoothstep(0.22, 0.88, h));
          vec3 sunD = normalize(uSunDir);
          float sunDot = max(dot(d, sunD), 0.0);
          col += uSunCol * (pow(sunDot, 220.0) * 1.4 + pow(sunDot, 14.0) * 0.28);

          // Soft drifting desert cirrus clouds tinted warm gold at dusk & pale silver at night
          if (d.y > 0.03) {
            vec2 cuv = d.xz / (d.y + 0.24) * 1.35 + vec2(uTime * 0.0085, uTime * 0.0032);
            float cl = fbm(cuv);
            float cMask = smoothstep(0.54, 0.82, cl) * smoothstep(0.03, 0.22, d.y) * (1.0 - smoothstep(0.68, 0.98, d.y));
            vec3 cDay = mix(vec3(0.98, 0.96, 0.91), uSunCol, 0.28 + pow(sunDot, 4.0) * 0.35);
            vec3 cNight = vec3(0.18, 0.24, 0.38);
            vec3 cCol = mix(cDay, cNight, uNight);
            col = mix(col, cCol, cMask * mix(0.42, 0.22, uNight));
          }

          // Warm horizon desert haze band
          float band = exp(-abs(d.y) * 11.0);
          col = mix(col, uHorizon, band * 0.55);

          // Subtle twinkling starfield + glowing crescent moon at night
          if (uNight > 0.04 && d.y > 0.06) {
            vec2 g = floor(d.xz / (d.y + 0.15) * 92.0);
            float r = hash(g);
            float st = step(0.991, r);
            float tw = 0.65 + 0.35 * sin(uTime * (1.6 + fract(r * 73.1) * 2.8) + r * 62.8);
            col += vec3(0.86, 0.91, 1.0) * st * tw * uNight * smoothstep(0.06, 0.28, d.y);

            // Crescent moon nestled in the opposite sky hemisphere
            vec3 moonD = normalize(vec3(-sunD.x * 0.85, max(0.28, -sunD.y * 0.72 + 0.34), -sunD.z * 0.85));
            float mDot = dot(d, moonD);
            float halo = pow(max(mDot, 0.0), 36.0) * 0.28;
            float disc = smoothstep(0.9986, 0.9992, mDot);
            vec3 cutD = normalize(moonD + vec3(0.022, 0.014, 0.0));
            float cut = smoothstep(0.9987, 0.9993, dot(d, cutD));
            float crescent = max(0.0, disc - cut * 0.92);
            col += vec3(0.76, 0.84, 0.98) * halo * uNight;
            col += vec3(0.98, 0.96, 0.88) * crescent * uNight * 1.45;
          }
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.skyMesh = new THREE.Mesh(geo, mat);
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);
  }

  buildFlag() {
    const pole = new THREE.CylinderGeometry(0.015, 0.018, 0.92, 6); pole.translate(0, 0.46, 0);
    const finial = new THREE.SphereGeometry(0.032, 6, 5); finial.translate(0, 0.93, 0);
    const cloth = new THREE.PlaneGeometry(0.42, 0.24, 6, 2); cloth.translate(0.21, 0.76, 0);
    for (const g of [pole, finial, cloth]) {
      const n = g.getAttribute('position').count;
      const c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        if (g === finial) { c[i * 3] = 0.95; c[i * 3 + 1] = 0.78; c[i * 3 + 2] = 0.3; }
        else if (g === pole) { c[i * 3] = 0.24; c[i * 3 + 1] = 0.17; c[i * 3 + 2] = 0.11; }
        else { c[i * 3] = 1; c[i * 3 + 1] = 1; c[i * 3 + 2] = 1; }
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      g.deleteAttribute('uv');
    }
    const merged = mergeMany([pole, finial, cloth]);
    merged.computeBoundingSphere();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, side: THREE.DoubleSide });
    injectFlagWave(mat, this.uFlagTime);
    this.flagEntry = { geo: merged, mats: [mat], h: 0.95, fp: [1, 1], radius: 1.1 };
  }

  buildProjectiles() {
    const ag = new THREE.CylinderGeometry(0.013, 0.013, 0.44, 4); ag.rotateX(Math.PI / 2);
    this.arrows = new THREE.InstancedMesh(ag, new THREE.MeshStandardMaterial({ color: 0x3b2a1a }), 200);
    this.arrows.count = 0; this.arrows.frustumCulled = false;

    const fg = new THREE.CylinderGeometry(0.018, 0.014, 0.48, 4); fg.rotateX(Math.PI / 2);
    this.fireArrows = new THREE.InstancedMesh(fg, new THREE.MeshStandardMaterial({ color: 0x221100, emissive: 0xff6a00, emissiveIntensity: 2.5 }), 120);
    this.fireArrows.count = 0; this.fireArrows.frustumCulled = false;

    const bg = new THREE.CylinderGeometry(0.026, 0.018, 0.68, 5); bg.rotateX(Math.PI / 2);
    this.bolts = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ color: 0x454e59, metalness: 0.65, roughness: 0.35 }), 64);
    this.bolts.count = 0; this.bolts.frustumCulled = false;

    this.stones = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.14, 1), new THREE.MeshStandardMaterial({ color: 0x7b7266, roughness: 0.96 }), 40);
    this.stones.count = 0; this.stones.frustumCulled = false; this.stones.castShadow = true;

    this.firePots = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.11, 0), new THREE.MeshStandardMaterial({ color: 0x3b1800, emissive: 0xff5a00, emissiveIntensity: 3.0 }), 48);
    this.firePots.count = 0; this.firePots.frustumCulled = false;

    // Soft ground ambient-occlusion contact shadows beneath every alive human & horse
    const shGeo = new THREE.PlaneGeometry(0.68, 0.68).rotateX(-Math.PI / 2);
    this.contactShadowTex = makeContactShadowTex();
    const shMat = new THREE.MeshBasicMaterial({
      map: this.contactShadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.unitShadows = new THREE.InstancedMesh(shGeo, shMat, 1100);
    this.unitShadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.unitShadows.count = 0; this.unitShadows.frustumCulled = false; this.unitShadows.renderOrder = 2;

    // Subtle ground faction ring beneath soldiers for effortless RTS readability
    const dotGeo = new THREE.RingGeometry(0.12, 0.165, 16).rotateX(-Math.PI / 2);
    this.teamDots = new THREE.InstancedMesh(dotGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.42, depthWrite: false }), 700);
    this.teamDots.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(700 * 3), 3);
    this.teamDots.count = 0; this.teamDots.frustumCulled = false; this.teamDots.renderOrder = 3;

    this.rings = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.2, 0.28, 20).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x57f292, transparent: true, opacity: 0.92, depthWrite: false }),
      500,
    );
    this.rings.count = 0; this.rings.frustumCulled = false; this.rings.renderOrder = 5;

    this.selBoxGeo = new THREE.BufferGeometry();
    this.selBoxGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 3), 3));
    this.selBox = new THREE.LineSegments(this.selBoxGeo, new THREE.LineBasicMaterial({ color: 0xffe08a }));
    this.selBox.visible = false; this.selBox.frustumCulled = false;

    // Instanced 3D carried resource props (logs, sacks/sheaves, stone/iron crates, oak water buckets)
    const propMat = () => new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.08 });
    const propVCMat = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.76, metalness: 0.10 });
    const mkProp = (geo: THREE.BufferGeometry, cap: number, mat: THREE.Material) => {
      const im = new THREE.InstancedMesh(geo, mat, cap);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      im.instanceColor.setUsage(THREE.DynamicDrawUsage);
      im.count = 0; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true;
      return im;
    };
    // 3 stacked timber logs bound together
    const mkMerged = (parts: THREE.BufferGeometry[]) => { const m = mergeMany(parts); for (const p of parts) p.dispose(); return m; };
    const log1 = new THREE.CylinderGeometry(0.055, 0.055, 0.44, 6).rotateZ(Math.PI / 2); log1.translate(0, -0.02, -0.05);
    const log2 = new THREE.CylinderGeometry(0.055, 0.055, 0.44, 6).rotateZ(Math.PI / 2); log2.translate(0, -0.02, 0.05);
    const log3 = new THREE.CylinderGeometry(0.055, 0.055, 0.44, 6).rotateZ(Math.PI / 2); log3.translate(0, 0.06, 0);
    this.cargoLogMesh = mkProp(mkMerged([log1, log2, log3]), 180, propMat());
    // Rounded tied burlap sack / produce basket
    const sackB = new THREE.SphereGeometry(0.145, 7, 6); sackB.scale(1.18, 0.88, 0.96);
    const sackTop = new THREE.ConeGeometry(0.065, 0.08, 6); sackTop.rotateX(Math.PI); sackTop.translate(0, 0.125, 0);
    this.cargoSackMesh = mkProp(mkMerged([sackB, sackTop]), 260, propMat());
    // Chiseled stone block / strapped supply crate
    const crateG = new THREE.BoxGeometry(0.28, 0.19, 0.22);
    this.cargoCrateMesh = mkProp(crateG, 180, propMat());
    // Oak water bucket (natural warm wood staves, iron rim hoop & bright liquid top!)
    const bBody = colorGeo(new THREE.CylinderGeometry(0.105, 0.082, 0.17, 7), 0x9b6b42);
    const bRim = colorGeo(new THREE.CylinderGeometry(0.112, 0.112, 0.022, 7), 0x5c6672); bRim.translate(0, 0.055, 0);
    const bTop = colorGeo(new THREE.CylinderGeometry(0.094, 0.094, 0.015, 7), 0x4cc9ec); bTop.translate(0, 0.082, 0);
    this.cargoBucketMesh = mkProp(mkMerged([bBody, bRim, bTop]), 160, propVCMat());

    // Instanced citizen job headgear (straw sun-hat, baker/priest cap, wrapped desert turban)
    const sBrim = colorGeo(new THREE.ConeGeometry(0.175, 0.045, 10), 0xebd08c); sBrim.translate(0, 0.01, 0);
    const sCrown = colorGeo(new THREE.CylinderGeometry(0.066, 0.082, 0.058, 9), 0xdab96a); sCrown.translate(0, 0.045, 0);
    this.hatStrawMesh = mkProp(mkMerged([sBrim, sCrown]), 260, propVCMat());

    const capG = new THREE.SphereGeometry(0.082, 8, 6); capG.scale(1.06, 0.72, 1.08); capG.translate(0, 0.022, 0);
    this.hatCapMesh = mkProp(capG, 220, propMat());

    const tWrap = new THREE.TorusGeometry(0.066, 0.030, 6, 10).rotateX(Math.PI / 2); tWrap.translate(0, 0.018, 0);
    const tTop = new THREE.SphereGeometry(0.068, 7, 5); tTop.scale(1.0, 0.65, 1.0); tTop.translate(0, 0.036, 0);
    this.hatTurbanMesh = mkProp(mkMerged([tWrap, tTop]), 320, propMat());

    // CharacterStudio-style trait accessories (characters.ts): 3D beard, hair styles,
    // soldier helmet plume, belt pouch & neck scarf — one InstancedMesh each, tinted per person.
    // Beard/pouch/scarf: body-local units anchored at the chin/waist/neck, scaled by the body scale.
    const bdJaw = new THREE.SphereGeometry(0.024, 7, 5); bdJaw.scale(1.05, 0.85, 0.95); bdJaw.translate(0, 0.002, 0.004);
    const bdChin = new THREE.ConeGeometry(0.020, 0.036, 7); bdChin.rotateX(Math.PI); bdChin.scale(1.1, 1, 0.8); bdChin.translate(0, -0.016, 0.010);
    const bdMust = new THREE.BoxGeometry(0.027, 0.006, 0.009); bdMust.translate(0, 0.009, 0.021);
    this.beardMesh = mkProp(mkMerged([bdJaw, bdChin, bdMust]), 240, propMat());

    // Hair styles & plume: hat-local units anchored at the head center, scaled like the job hats.
    const hlCap = new THREE.SphereGeometry(0.070, 7, 5); hlCap.scale(1.06, 0.66, 1.06); hlCap.translate(0, 0.030, -0.006);
    const hlBack = new THREE.BoxGeometry(0.128, 0.20, 0.045); hlBack.rotateX(0.08); hlBack.translate(0, -0.075, -0.068);
    this.hairLongMesh = mkProp(mkMerged([hlCap, hlBack]), 220, propMat());

    const hbBun = new THREE.SphereGeometry(0.034, 7, 6); hbBun.scale(1, 0.9, 1); hbBun.translate(0, 0.062, -0.010);
    const hbBand = new THREE.TorusGeometry(0.028, 0.011, 5, 9).rotateX(Math.PI / 2); hbBand.translate(0, 0.043, -0.008);
    this.hairBunMesh = mkProp(mkMerged([hbBun, hbBand]), 200, propMat());

    const plCrest = new THREE.ConeGeometry(0.036, 0.115, 6); plCrest.scale(0.38, 1, 1.7); plCrest.rotateX(-0.55); plCrest.translate(0, 0.112, -0.008);
    const plBase = new THREE.BoxGeometry(0.030, 0.022, 0.105); plBase.translate(0, 0.057, -0.004);
    this.plumeMesh = mkProp(mkMerged([plCrest, plBase]), 280, propMat());

    const poBody = new THREE.SphereGeometry(0.021, 7, 6); poBody.scale(1.15, 0.95, 0.78);
    const poFlap = new THREE.BoxGeometry(0.040, 0.015, 0.032); poFlap.translate(0, 0.015, 0.001);
    const poStrap = new THREE.TorusGeometry(0.020, 0.004, 5, 9).rotateX(Math.PI / 2); poStrap.translate(0, 0.019, 0);
    this.pouchMesh = mkProp(mkMerged([poBody, poFlap, poStrap]), 280, propMat());

    const scRing = new THREE.TorusGeometry(0.031, 0.012, 6, 11).rotateX(Math.PI / 2);
    const scTail = new THREE.BoxGeometry(0.019, 0.038, 0.007); scTail.rotateZ(0.18); scTail.translate(0.014, -0.020, 0.027);
    this.scarfMesh = mkProp(mkMerged([scRing, scTail]), 280, propMat());

    // Swinging iron work tool (axe/hammer/pick) held by active builders, woodcutters, miners & smiths
    const tShaft = colorGeo(new THREE.CylinderGeometry(0.014, 0.015, 0.42, 5), 0x8b5d34); tShaft.translate(0, 0.16, 0);
    const tHead = colorGeo(new THREE.BoxGeometry(0.038, 0.062, 0.165), 0xb8c4d4); tHead.translate(0, 0.35, 0.02);
    this.workToolMesh = mkProp(mkMerged([tShaft, tHead]), 260, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.55 }));

    this.scene.add(
      this.arrows, this.fireArrows, this.bolts, this.stones, this.firePots,
      this.unitShadows, this.teamDots, this.rings, this.selBox,
      this.cargoLogMesh, this.cargoSackMesh, this.cargoCrateMesh, this.cargoBucketMesh,
      this.hatStrawMesh, this.hatCapMesh, this.hatTurbanMesh, this.workToolMesh,
      this.beardMesh, this.hairLongMesh, this.hairBunMesh, this.plumeMesh, this.pouchMesh, this.scarfMesh,
    );
  }

  buildBirds() {
    // Simple crisp V-wing desert falcon silhouettes circling above oases
    const wingL = new THREE.PlaneGeometry(0.38, 0.14);
    wingL.rotateX(-Math.PI / 2); wingL.rotateZ(0.22); wingL.translate(-0.18, 0.04, 0);
    const wingR = new THREE.PlaneGeometry(0.38, 0.14);
    wingR.rotateX(-Math.PI / 2); wingR.rotateZ(-0.22); wingR.translate(0.18, 0.04, 0);
    const geo = mergeMany([wingL, wingR]);
    this.birdMesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0x2d2016, side: THREE.DoubleSide }), 16);
    this.birdMesh.frustumCulled = false;
    this.birdMesh.count = 0;
    this.scene.add(this.birdMesh);
  }

  private disposeWorldMeshes() {
    for (const o of [this.terrain, this.water, this.floor, this.ring]) {
      if (o) { this.scene.remove(o); disposeMesh(o); }
    }
    if (this.bBatch) { this.scene.remove(this.bBatch.group); this.bBatch.dispose(); }
    if (this.eBatch) { this.scene.remove(this.eBatch.group); this.eBatch.dispose(); }
    // Cloned unit/horse geometries + InstancedMesh GPU matrix/color buffers (shared animMat kept alive)
    for (const m of [...this.unitMeshes.values(), this.horseMesh, this.warhorseMesh]) {
      if (!m) continue;
      this.scene.remove(m);
      m.geometry.dispose();
      m.dispose();
    }
    // Siege meshes share lib geometries & materials — dispose only InstancedMesh buffers
    for (const m of this.siegeMeshes.values()) {
      this.scene.remove(m);
      m.dispose();
    }
    this.unitMeshes.clear();
    this.unitCap.clear();
    this.siegeMeshes.clear();
  }

  // ───────────────────────── world binding ─────────────────────────
  setSim(sim: Sim, preview = false) {
    this.unsub?.();
    this.sim = sim;
    this.previewMode = preview;
    this.floats.length = 0;
    this.bubbles.length = 0;
    this.cmdPings.length = 0;
    this.mapPings.length = 0;
    const N = sim.N;

    this.disposeWorldMeshes();
    this.terrain = undefined as unknown as THREE.Mesh;

    this.buildTerrain();
    this.buildWater(N);

    // Seamless warm desert floor extending to horizon fog
    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(1100, 1100).rotateX(-Math.PI / 2).translate(N / 2, -0.82, N / 2),
      new THREE.MeshStandardMaterial({ color: 0xcab07d, roughness: 0.98 }),
    );
    this.floor.receiveShadow = false;
    this.scene.add(this.floor);

    this.bBatch = new Batch((n) => (n === 'flag' ? this.flagEntry : this.lib.get(n)), this.q.shadows);
    this.eBatch = new Batch((n) => this.lib.get(n), this.q.shadows);
    this.scene.add(this.bBatch.group, this.eBatch.group);

    // Instanced animated unit bodies
    const mk = (geo: THREE.BufferGeometry, cap: number) => {
      const g = geo.clone();
      g.setAttribute('aAnim', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aStyle', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
      const m = new THREE.InstancedMesh(g, this.animMat, cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.customDepthMaterial = this.depthMat;
      m.castShadow = this.q.shadows; m.receiveShadow = true; m.frustumCulled = false; m.count = 0;
      this.scene.add(m);
      return m;
    };
    for (const [name, geo] of this.lib.unitGeo) {
      const cap = name === 'peasant' ? 700 : 280;
      this.unitMeshes.set(name, mk(geo, cap));
      this.unitCap.set(name, cap);
    }
    this.horseMesh = mk(this.lib.horse, 180);
    this.warhorseMesh = mk(this.lib.warhorse, 140);

    for (const n of SIEGE_NAMES) {
      const e = this.lib.get(n);
      const m = new THREE.InstancedMesh(e.geo, e.mats.length > 1 ? e.mats : e.mats[0], 48);
      m.castShadow = this.q.shadows; m.receiveShadow = true; m.frustumCulled = false; m.count = 0;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.scene.add(m);
      this.siegeMeshes.set(n, m);
    }

    // Spawn circling desert birds above oases
    this.birds = [];
    for (let i = 0; i < Math.min(12, sim.map.oases.length * 2); i++) {
      const o = sim.map.oases[i % sim.map.oases.length];
      this.birds.push({
        cx: o.x, cz: o.z,
        r: 5 + (i % 4) * 3.5,
        y: 8.5 + (i % 3) * 2.4,
        a: i * 1.7,
        sp: (i % 2 === 0 ? 1 : -1) * (0.24 + (i % 3) * 0.06),
      });
    }

    this.unsub = sim.on((e) => this.onEvent(e));
    this.seenB = this.seenT = this.seenM = -1;
    const k = sim.map.starts[0];
    this.ttx = this.tx = k.x;
    this.ttz = this.tz = k.z + 2;
    this.tdist = this.dist = preview ? 23 : 26;
    this.tpit = this.pit = preview ? 0.68 : 0.86;

    // Territory boundary ring (automatically shown while placing buildings!)
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 128; i++) pts.push(new THREE.Vector3(Math.cos((i / 128) * 6.28318), 0, Math.sin((i / 128) * 6.28318)));
    this.ring = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0xf7d07a, transparent: true, opacity: 0.55 }),
    );
    this.ring.visible = false;
    this.scene.add(this.ring);
  }

  buildWater(N: number) {
    const wc = this.lib.waterCol;
    const wn = this.lib.waterNrm;
    wc.repeat.set(1, 1);
    wn.repeat.set(1.25, 1.25);
    this.waterMat = new THREE.MeshStandardMaterial({
      color: 0x1c79a4,
      map: wc,
      normalMap: wn,
      normalScale: new THREE.Vector2(0.68, 0.68),
      transparent: true,
      depthWrite: false,
      opacity: 0.92,
      roughness: 0.10,
      metalness: 0.24,
      envMapIntensity: 1.45,
    });
    this.waterMat.onBeforeCompile = (sh) => {
      sh.uniforms.uWaterTime = this.uWaterTime;
      sh.uniforms.uWaterDay = this.uWaterDay;
      sh.vertexShader = `
        attribute float aDepth;
        varying float vWaterDepth;
        varying vec3 vWaterWPos;
      ` + sh.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvWaterDepth = aDepth; vWaterWPos = position;',
      );
      sh.fragmentShader = `
        uniform float uWaterTime;
        uniform float uWaterDay;
        varying float vWaterDepth;
        varying vec3 vWaterWPos;
      ` + sh.fragmentShader.replace(
        '#include <map_fragment>',
        `
        #include <map_fragment>
        {
          float dep = max(0.0, vWaterDepth);
          // Beer-Lambert absorption: crystal emerald-turquoise shallows fading to sapphire-teal center
          float deepK = 1.0 - exp(-dep * 2.45);
          vec3 shallowCol = mix(vec3(0.08, 0.22, 0.28), vec3(0.30, 0.78, 0.80), uWaterDay);
          vec3 deepCol = mix(vec3(0.03, 0.08, 0.16), vec3(0.08, 0.36, 0.54), uWaterDay);
          vec3 wTint = mix(shallowCol, deepCol, deepK);

          // Procedural subtle sun-caustic shimmer in oasis shallows (zero extra texture samplers)
          vec2 wp = vWaterWPos.xz;
          float caust = sin(wp.x * 3.1 + uWaterTime * 1.4) * cos(wp.y * 2.9 - uWaterTime * 1.15);
          wTint += vec3(0.06, 0.13, 0.12) * max(0.0, caust) * (1.0 - deepK) * uWaterDay;

          // Grazing-angle dielectric Fresnel sky reflection lift
          vec3 viewDirW = normalize(cameraPosition - vWaterWPos);
          float fres = pow(max(0.0001, 1.0 - max(viewDirW.y, 0.0)), 3.2);
          vec3 skyRefl = mix(vec3(0.09, 0.15, 0.28), vec3(0.68, 0.84, 0.94), uWaterDay);
          wTint = mix(wTint, skyRefl, fres * 0.42);

          // Animated lacy shoreline foam waves lapping wet desert sand
          float fNoise = sin(wp.x * 2.6 + wp.y * 1.9 + uWaterTime * 0.9) * 0.5
                       + sin(wp.x * 5.4 - wp.y * 4.3 - uWaterTime * 1.4) * 0.28;
          float shoreZone = 1.0 - smoothstep(0.0, 0.32, dep);
          float waveRing = smoothstep(0.45, 0.92, sin(dep * 28.0 - uWaterTime * 2.6 + fNoise * 2.2));
          float contactFoam = 1.0 - smoothstep(0.0, 0.075, dep);
          float foam = clamp((contactFoam * 0.72 + waveRing * shoreZone * 0.58) * (0.72 + 0.28 * fNoise), 0.0, 0.85);
          vec3 foamCol = mix(vec3(0.32, 0.40, 0.54), vec3(0.95, 0.94, 0.89), uWaterDay);

          diffuseColor.rgb = mix(diffuseColor.rgb * 0.32 + wTint * 0.88, foamCol, foam);
          // Soft alpha feather eliminates razor polygon seams where water meets sand
          float edgeFade = smoothstep(0.0, 0.12, vWaterDepth + 0.015);
          float bodyAlpha = mix(0.64, 0.93, clamp(deepK * 0.75 + fres * 0.45, 0.0, 1.0));
          diffuseColor.a = clamp(max(bodyAlpha, foam * 0.92) * edgeFade, 0.0, 0.96);
        }
        `,
      );
    };
    this.waterMat.customProgramCacheKey = () => 'crusader_oasis_water_v3';
    this.water = new THREE.Mesh(this.buildWaterGeo(N), this.waterMat);
    this.water.receiveShadow = true;
    this.water.renderOrder = 1;
    this.water.visible = (this.water.geometry.getAttribute('position')?.count ?? 0) > 0;
    this.scene.add(this.water);
  }

  /** Compact basin-only water mesh: skips all dry desert tiles (huge fill-rate savings) and stores exact vertex depth. */
  private buildWaterGeo(N: number): THREE.BufferGeometry {
    const m = this.sim.map, W = N + 1, cutoff = WATER_Y + 0.08;
    const pos: number[] = [], nrm: number[] = [], uv: number[] = [], dep: number[] = [], idx: number[] = [];
    const vMap = new Int32Array(W * W).fill(-1);
    const emitVert = (vx: number, vz: number) => {
      const vi = vz * W + vx;
      const existing = vMap[vi];
      if (existing >= 0) return existing;
      const outIdx = pos.length / 3;
      vMap[vi] = outIdx;
      pos.push(vx, WATER_Y, vz);
      nrm.push(0, 1, 0);
      uv.push(vx * 0.2, vz * 0.2);
      dep.push(WATER_Y - m.h[vi]);
      return outIdx;
    };
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) {
        const i = z * W + x;
        if (m.h[i] >= cutoff && m.h[i + 1] >= cutoff && m.h[i + W] >= cutoff && m.h[i + W + 1] >= cutoff) continue;
        const a = emitVert(x, z), b = emitVert(x + 1, z), c = emitVert(x, z + 1), d = emitVert(x + 1, z + 1);
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aDepth', new THREE.Float32BufferAttribute(dep, 1));
    if (idx.length) g.setIndex(idx);
    g.computeBoundingSphere();
    return g;
  }

  buildTerrain() {
    const sim = this.sim, N = sim.N, W = N + 1;
    if (this.terrain) this.terrain.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(W * W * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aW0', new THREE.BufferAttribute(new Float32Array(W * W * 4), 4));
    g.setAttribute('aW1', new THREE.BufferAttribute(new Float32Array(W * W * 4), 4));
    const idx = new Uint32Array(N * N * 6);
    let k = 0;
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const i = z * W + x;
      idx.set([i, i + W, i + 1, i + 1, i + W, i + W + 1], k);
      k += 6;
    }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.terrainGeo = g;
    this.updateTerrain();

    const mat = new THREE.MeshStandardMaterial({ roughness: 0.94, metalness: 0 });
    const tex = this.lib.terrainTex;
    const nrm = this.lib.terrainNrm;

    mat.onBeforeCompile = (sh) => {
      // 7 colour + 4 normal = 11 samplers (+ 1 shadowMap + 1 PMREM env = 13, safely under WebGL2 minimum of 16)
      sh.uniforms.tSand = { value: tex[0] };
      sh.uniforms.tScrub = { value: tex[1] };
      sh.uniforms.tGrass = { value: tex[2] };
      sh.uniforms.tFert = { value: tex[3] };
      sh.uniforms.tRock = { value: tex[4] };
      sh.uniforms.tCliff = { value: tex[5] };
      sh.uniforms.tIron = { value: tex[7] };
      sh.uniforms.tSandN = { value: nrm.sand };
      sh.uniforms.tGrassN = { value: nrm.grass };
      sh.uniforms.tRockN = { value: nrm.rock };
      sh.uniforms.tCliffN = { value: nrm.cliff };
      sh.uniforms.uBuildGrid = this.uBuildGrid;

      sh.vertexShader = `
        attribute vec4 aW0; attribute vec4 aW1;
        varying vec4 vW0; varying vec4 vW1;
        varying vec3 vWPos; varying vec3 vWNrm;
      ` + sh.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvW0 = aW0; vW1 = aW1; vWPos = position; vWNrm = normal;',
      );

      sh.fragmentShader = `
        uniform sampler2D tSand, tScrub, tGrass, tFert, tRock, tCliff, tIron;
        uniform sampler2D tSandN, tGrassN, tRockN, tCliffN;
        uniform float uBuildGrid;
        varying vec4 vW0; varying vec4 vW1;
        varying vec3 vWPos; varying vec3 vWNrm;
      ` + sh.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
          vec2 wp = vWPos.xz;
          vec2 uv1 = wp * 0.25;
          // Rotated secondary UV destroys periodic wallpaper repetition on vast dunes
          vec2 uvR = vec2(wp.x * 0.145 - wp.y * 0.105, wp.x * 0.105 + wp.y * 0.145) + vec2(0.41, 0.23);
          vec2 uvMacro = wp * 0.048 + vec2(0.17, 0.63);

          vec3 cSand = mix(texture2D(tSand, uv1).rgb, texture2D(tSand, uvR).rgb, 0.42);
          vec3 cScrub = mix(texture2D(tScrub, uv1).rgb, texture2D(tScrub, uvR).rgb, 0.35);
          vec3 cGrass = mix(texture2D(tGrass, uv1).rgb, texture2D(tGrass, uvR).rgb, 0.35);
          vec3 cFert = mix(texture2D(tFert, uv1).rgb, texture2D(tFert, uvR).rgb, 0.30);
          vec3 cRock = texture2D(tRock, uv1 * 0.95).rgb;
          vec3 cIron = texture2D(tIron, uv1 * 0.95).rgb;

          vec3 wN0 = normalize(vWNrm);
          float slope = 1.0 - clamp(wN0.y, 0.0, 1.0);
          // Lightweight triplanar projection on steep cliffs eliminates UV stretching on desert mesas
          vec3 cCliff = texture2D(tCliff, uv1 * 0.78).rgb;
          if (slope > 0.20) {
            vec3 an = abs(wN0);
            float hSum = max(0.001, an.x + an.z);
            vec3 cSide = (texture2D(tCliff, vWPos.zy * 0.34).rgb * an.x + texture2D(tCliff, vWPos.xy * 0.34).rgb * an.z) / hSum;
            cCliff = mix(cCliff, cSide, smoothstep(0.20, 0.52, slope));
          }

          // Height/luminance-modulated organic splat blend avoids muddy linear vertex transitions
          float bSand  = vW0.x * (0.28 + cSand.g * 0.72);
          float bScrub = vW0.y * (0.26 + cScrub.g * 0.74);
          float bGrass = vW0.z * (0.24 + cGrass.g * 0.86);
          float bFert  = vW0.w * (0.24 + cFert.g * 0.88);
          float bRock  = vW1.x * (0.22 + cRock.r * 0.95);
          float bCliff = vW1.y * (0.22 + cCliff.r * 0.95);
          float bIron  = vW1.z * (0.22 + (1.0 - cIron.b) * 0.90);
          float bInv = 1.0 / max(0.0001, bSand + bScrub + bGrass + bFert + bRock + bCliff + bIron);
          vec3 col = (cSand * bSand + cScrub * bScrub + cGrass * bGrass + cFert * bFert
                    + cRock * bRock + cCliff * bCliff + cIron * bIron) * bInv;

          // Expose rocky stratification on steep natural slopes
          col = mix(col, cCliff * 0.96, smoothstep(0.16, 0.42, slope) * 0.76);

          // Caravan desert road sandy compacted track (stored in vW1.w)
          float road = clamp(vW1.w, 0.0, 1.0);
          vec3 roadCol = mix(cSand * vec3(0.87, 0.79, 0.68), vec3(0.56, 0.44, 0.29), 0.38);
          col = mix(col, roadCol, road * 0.74);

          // Wet-sand shoreline ring around oasis water basins
          float wet = 1.0 - smoothstep(-0.22, 0.22, vWPos.y);
          col *= mix(1.0, 0.60, wet);

          // Macro desert brightness & warm dune color variation
          float macro = 0.86 + 0.28 * texture2D(tSand, uvMacro).g;
          col *= macro * 1.04;

          // Subtle crisp tile grid while in build placement mode
          if (uBuildGrid > 0.01) {
            vec2 gf = abs(fract(wp - 0.5) - 0.5) / max(vec2(0.001), fwidth(wp));
            float line = 1.0 - min(min(gf.x, gf.y), 1.0);
            col = mix(col, col + vec3(0.18, 0.15, 0.08), line * 0.32 * uBuildGrid);
          }

          diffuseColor.rgb *= col;
          `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
          #include <roughnessmap_fragment>
          {
            // Damp shoreline sand reflects sky/sunlight via PMREM IBL like a real oasis beach
            float wetR = 1.0 - smoothstep(-0.18, 0.20, vWPos.y);
            roughnessFactor = mix(roughnessFactor, 0.34, wetR * 0.85);
          }
          `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
          #include <normal_fragment_maps>
          {
            vec2 nuv = vWPos.xz * 0.25;
            vec2 nuvR = vec2(vWPos.x * 0.135 - vWPos.z * 0.095, vWPos.x * 0.095 + vWPos.z * 0.135);
            vec3 nSand = mix(texture2D(tSandN, nuv).xyz, texture2D(tSandN, nuvR).xyz, 0.35) * 2.0 - 1.0;
            vec3 nGrass = texture2D(tGrassN, nuv).xyz * 2.0 - 1.0;
            vec3 nRock = texture2D(tRockN, nuv * 0.95).xyz * 2.0 - 1.0;
            vec3 nCliff = texture2D(tCliffN, nuv * 0.78).xyz * 2.0 - 1.0;
            float wS = vW0.x + vW0.y;
            float wG = vW0.z + vW0.w;
            float wR = vW1.x + vW1.z;
            float wC = vW1.y;
            vec3 tn = nSand * wS + nGrass * wG + nRock * wR + nCliff * wC;
            float nStr = mix(0.70, 0.24, clamp(vW1.w, 0.0, 1.0));
            vec3 wN = normalize(vWNrm);
            vec3 wT = normalize(vec3(1.0, 0.0, 0.0) - wN * wN.x);
            vec3 wB = normalize(cross(wN, wT));
            vec3 pertW = normalize(wT * (tn.x * nStr) + wB * (tn.y * nStr) + wN * max(0.35, tn.z));
            normal = normalize(mat3(viewMatrix) * pertW);
          }
          `,
        );
    };
    mat.customProgramCacheKey = () => 'crusader_terrain_pbr_v3';
    this.terrain = new THREE.Mesh(g, mat);
    this.terrain.receiveShadow = true;
    this.terrain.frustumCulled = false;
    this.scene.add(this.terrain);
  }

  updateTerrain() {
    const sim = this.sim, m = sim.map, N = sim.N, W = N + 1, g = this.terrainGeo;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const w0 = g.getAttribute('aW0') as THREE.BufferAttribute;
    const w1 = g.getAttribute('aW1') as THREE.BufferAttribute;
    for (let z = 0; z <= N; z++) for (let x = 0; x <= N; x++) {
      const i = z * W + x;
      pos.setXYZ(i, x, m.h[i], z);
      const w = [0, 0, 0, 0, 0, 0, 0, 0];
      let n = 0, rd = 0;
      for (let dz = -1; dz <= 0; dz++) for (let dx = -1; dx <= 0; dx++) {
        const tx = x + dx, tz = z + dz;
        if (!m.inb(tx, tz)) continue;
        const ti = tz * N + tx;
        let t = m.t[ti]; if (t === T.Water) t = T.Sand;
        w[t]++; rd += m.road[ti] / 255; n++;
      }
      const inv = 1 / Math.max(1, n);
      w0.setXYZW(i, w[0] * inv, w[1] * inv, w[2] * inv, w[3] * inv);
      w1.setXYZW(i, w[4] * inv, w[5] * inv, w[7] * inv, rd * inv);
    }
    pos.needsUpdate = w0.needsUpdate = w1.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
    this.minimapV = -1;
  }

  // ───────────────────────── ground command feedback & events ─────────────────────────
  addCmdPing(x: number, z: number, color = '#4ade80') {
    this.cmdPings.push({ x, z, color, t: 0, max: 0.72 });
    if (this.cmdPings.length > 16) this.cmdPings.shift();
  }

  onEvent(e: SimEvent) {
    if (!this.sim) return;
    if (e.type === 'alert') {
      this.mapPings.push({ x: e.x, z: e.z, t: 0, max: 4.5 });
      if (this.mapPings.length > 8) this.mapPings.shift();
      return;
    }
    if (e.type === 'float' && e.text && this.showFloats && !this.previewMode) {
      const y = this.sim.groundY(e.x, e.z) + 1.1;
      if (_v.set(e.x, y, e.z).distanceTo(this.camera.position) < 62) {
        this.floats.push({ x: e.x, y, z: e.z, text: e.text, color: e.color || '#fde68a', t: 0, max: 1.45 });
        if (this.floats.length > 36) this.floats.shift();
      }
      return;
    }
    const y = this.sim.groundY(e.x, e.z) + 0.2, P = this.particles, r = Math.random;
    if (_v.set(e.x, y, e.z).distanceTo(this.camera.position) > 95) return;
    if (e.type === 'hit') {
      const boom = e.kind === 'boom';
      const n = boom ? 20 : 4;
      for (let i = 0; i < n; i++) {
        P.emit(
          e.x + (r() - 0.5) * (boom ? 0.8 : 0.3), y + 0.25, e.z + (r() - 0.5) * (boom ? 0.8 : 0.3),
          (r() - 0.5) * (boom ? 3.8 : 1.2), 0.6 + r() * (boom ? 3.2 : 1.1), (r() - 0.5) * (boom ? 3.8 : 1.2),
          0.7 + r() * 0.65, boom ? 38 : 14, 1.6,
          e.kind === 'flesh' ? 0.72 : 0.82, e.kind === 'flesh' ? 0.14 : 0.7, e.kind === 'flesh' ? 0.1 : 0.52, 0.82,
        );
      }
      if (boom) {
        for (let i = 0; i < 7; i++) {
          P.emit(e.x, y + 0.35, e.z, (r() - 0.5) * 1.8, 1.0 + r() * 1.6, (r() - 0.5) * 1.8, 0.45, 32, 0.8, 1.0, 0.62, 0.15, 0.95);
        }
      }
    } else if (e.type === 'fire') {
      for (let i = 0; i < 16; i++) {
        P.emit(
          e.x + (r() - 0.5) * 0.9, y + 0.15, e.z + (r() - 0.5) * 0.9,
          (r() - 0.5) * 1.6, 0.9 + r() * 2.0, (r() - 0.5) * 1.6,
          0.55 + r() * 0.45, 32, 1.0, 1.0, 0.45 + r() * 0.35, 0.08, 0.95,
        );
      }
    } else if (e.type === 'trap') {
      for (let i = 0; i < 8; i++) {
        P.emit(e.x, y + 0.1, e.z, (r() - 0.5) * 1.5, 0.8 + r() * 1.2, (r() - 0.5) * 1.5, 0.55, 18, 1.4, 0.78, 0.22, 0.14, 0.85);
      }
    } else if (e.type === 'die') {
      for (let i = 0; i < 6; i++) {
        P.emit(e.x, y, e.z, (r() - 0.5) * 0.9, 0.3 + r() * 0.5, (r() - 0.5) * 0.9, 1.25, 22, 2.0, 0.74, 0.64, 0.48, 0.52);
      }
    } else if (e.type === 'destroy') {
      const n = e.kind === 'quiet' ? 8 : 30;
      for (let i = 0; i < n; i++) {
        P.emit(
          e.x + (r() - 0.5) * 2.2, y + r() * 1.1, e.z + (r() - 0.5) * 2.2,
          (r() - 0.5) * 2.4, 0.6 + r() * 2.4, (r() - 0.5) * 2.4,
          1.5 + r(), 54, 2.3, 0.68, 0.58, 0.46, 0.68,
        );
      }
    } else if (e.type === 'build') {
      if (e.kind === 'festival') {
        // Golden royal festival sparks & lanterns rising over the plaza!
        for (let i = 0; i < 48; i++) {
          const gold = i % 3 === 0;
          const rose = i % 3 === 1;
          P.emit(
            e.x + (r() - 0.5) * 6.5, y + 0.5 + r() * 1.4, e.z + (r() - 0.5) * 6.5,
            (r() - 0.5) * 2.2, 1.8 + r() * 3.2, (r() - 0.5) * 2.2,
            1.8 + r() * 1.3, 28, 1.4,
            gold ? 1.0 : rose ? 1.0 : 0.45,
            gold ? 0.84 : rose ? 0.48 : 0.92,
            gold ? 0.22 : rose ? 0.25 : 0.72,
            0.95,
          );
        }
      } else {
        for (let i = 0; i < 10; i++) {
          P.emit(
            e.x + 1 + (r() - 0.5) * 2, y + 0.1, e.z + 1 + (r() - 0.5) * 2,
            (r() - 0.5) * 0.7, 0.45 + r() * 0.6, (r() - 0.5) * 0.7,
            1.05, 26, 2.1, 0.88, 0.79, 0.6, 0.48,
          );
        }
      }
    }
  }

  /** Attach a crisp floating Persian speech/thought bubble above a living unit or the King. */
  addBubble(unitId: number, x: number, z: number, speaker: string, text: string, isKing: boolean, dur = 7.2) {
    if (!text.trim()) return;
    // Animate speaking citizen or King gesturing while their bubble appears
    const speakerUnit = this.sim?.U.get(unitId);
    if (speakerUnit && speakerUnit.mode === 'idle') {
      speakerUnit.socialT = Math.max(speakerUnit.socialT || 0, Math.min(3.4, dur * 0.55));
    }
    // Replace any existing bubble on the same unit (or old king bubble)
    this.bubbles = this.bubbles.filter((b) => !(b.unitId === unitId || (isKing && b.isKing)));
    this.bubbles.push({ unitId, x, z, speaker, text: text.trim(), isKing, t: 0, max: dur });
    if (this.bubbles.length > 4) this.bubbles.shift();
  }

  /** Gentle cinema orbit around the centered kingdom. */
  orbitStep(dt: number, speed = 0.055) {
    this.taz += dt * speed;
  }

  // ───────────────────────── camera ─────────────────────────
  setView(cx: number, cz: number) { this.ttx = cx; this.ttz = cz; this.clampTarget(); }
  panScreen(dx: number, dy: number) {
    const k = this.tdist * 0.00215, s = Math.sin(this.az), c = Math.cos(this.az);
    this.ttx += (-dx * c - dy * s) * k;
    this.ttz += (dx * s - dy * c) * k;
    this.clampTarget();
  }
  panKeys(fx: number, fz: number, dt: number) {
    const sp = this.tdist * 0.92 * dt, s = Math.sin(this.az), c = Math.cos(this.az);
    this.ttx += (fx * c - fz * s) * sp;
    this.ttz += (-fx * s - fz * c) * sp;
    this.clampTarget();
  }
  clampTarget() {
    if (!this.sim) return;
    const N = this.sim.N;
    const margin = Math.min(5.5, N * 0.075);
    this.ttx = Math.min(N - margin, Math.max(margin, this.ttx));
    this.ttz = Math.min(N - margin, Math.max(margin, this.ttz));
  }
  rotate(d: number) { this.taz += d; }
  tilt(d: number) { this.tpit = Math.min(1.26, Math.max(0.38, this.tpit + d)); }
  zoom(f: number) { this.tdist = Math.min(92, Math.max(7.5, this.tdist * f)); }
  /** Zoom smoothly while keeping the ground point under (clientX, clientY) anchored like a modern RTS camera. */
  zoomAt(f: number, clientX: number, clientY: number) {
    const prev = this.tdist;
    const next = Math.min(92, Math.max(7.5, prev * f));
    if (Math.abs(next - prev) < 1e-4) return;
    const hit = this.groundAt(clientX, clientY);
    this.tdist = next;
    if (hit) {
      const ratio = 1 - next / prev;
      // Gentle bias when zooming in keeps cursor landmark framed without jarring jumps on steep hills
      const pull = Math.max(-0.35, Math.min(0.45, ratio));
      this.ttx += (hit.x - this.ttx) * pull;
      this.ttz += (hit.z - this.ttz) * pull;
      this.clampTarget();
    }
  }
  resize(w: number, h: number) {
    if (w < 2 || h < 2) return;
    this.w = w; this.h = h;
    const baseDpr = Math.min(window.devicePixelRatio || 1, this.q.pixel);
    const effDpr = Math.max(0.75, Math.min(baseDpr, baseDpr * this.dprScale));
    this.dpr = effDpr;
    this.renderer.setPixelRatio(effDpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.overlay.width = Math.round(w * baseDpr);
    this.overlay.height = Math.round(h * baseDpr);
    this.octx.setTransform(baseDpr, 0, 0, baseDpr, 0, 0);
    this.particles.mat.uniforms.scale.value = (h * effDpr) / 4.2;
  }

  /** Smoothly adapt WebGL pixel ratio on constrained GPUs so FPS stays fluid while keeping crisp 2D text overlay. */
  adaptDpr(fps: number) {
    if (this.w < 2 || this.h < 2 || !Number.isFinite(fps) || fps <= 0) return;
    if (fps < 27) {
      this.dprLowTicks++;
      this.dprHighTicks = 0;
      if (this.dprLowTicks >= 3 && this.dprScale > 0.72) {
        this.dprLowTicks = 0;
        this.dprScale = Math.max(0.72, +(this.dprScale - 0.12).toFixed(2));
        this.resize(this.w, this.h);
      }
    } else if (fps >= 52 && this.dprScale < 1) {
      this.dprHighTicks++;
      this.dprLowTicks = 0;
      if (this.dprHighTicks >= 5) {
        this.dprHighTicks = 0;
        this.dprScale = Math.min(1, +(this.dprScale + 0.08).toFixed(2));
        this.resize(this.w, this.h);
      }
    } else {
      this.dprLowTicks = 0;
      this.dprHighTicks = 0;
    }
  }

  /** Pick the living building under screen coordinates (cx, cy), if any. */
  buildingAt(cx: number, cy: number): Building | null {
    if (!this.sim) return null;
    const hit = this.groundAt(cx, cy);
    if (!hit) return null;
    let best: Building | null = null;
    let bestD = Infinity;
    for (const b of this.sim.B.values()) {
      const r = this.sim.rect(b);
      if (hit.x >= r.x0 - 0.35 && hit.x <= r.x1 + 0.35 && hit.z >= r.z0 - 0.35 && hit.z <= r.z1 + 0.35) {
        const bx = (r.x0 + r.x1) * 0.5, bz = (r.z0 + r.z1) * 0.5;
        const d = (hit.x - bx) ** 2 + (hit.z - bz) ** 2;
        if (d < bestD) { bestD = d; best = b; }
      }
    }
    return best;
  }

  // ───────────────────────── picking ─────────────────────────
  ndc(cx: number, cy: number) {
    const r = this.canvas.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return _ndc.set(0, 0);
    return _ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  }
  groundAt(cx: number, cy: number): { x: number; z: number } | null {
    if (!this.sim) return null;
    _rc.setFromCamera(this.ndc(cx, cy), this.camera);
    const o = _rc.ray.origin, d = _rc.ray.direction, m = this.sim.map;
    let prev = 0;
    for (let t = 0; t < 440; t += 0.65) {
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      if (x < -2 || z < -2 || x > m.size + 2 || z > m.size + 2) { prev = t; continue; }
      if (y < m.hAt(x, z)) {
        let a = prev, b = t;
        for (let i = 0; i < 10; i++) {
          const mid = (a + b) / 2, yy = o.y + d.y * mid;
          if (yy < m.hAt(o.x + d.x * mid, o.z + d.z * mid)) b = mid; else a = mid;
        }
        return { x: o.x + d.x * b, z: o.z + d.z * b };
      }
      prev = t;
    }
    return null;
  }
  project(x: number, y: number, z: number): { sx: number; sy: number; ok: boolean } {
    _v.set(x, y, z).project(this.camera);
    return { sx: (_v.x * 0.5 + 0.5) * this.w, sy: (-_v.y * 0.5 + 0.5) * this.h, ok: _v.z < 1 && _v.z > -1 };
  }
  unitAt(cx: number, cy: number, f: (u: Unit) => boolean, px = 22): Unit | null {
    const r = this.canvas.getBoundingClientRect(); let best: Unit | null = null, bd = px * px;
    for (const u of this.sim.U.values()) {
      if (u.mode === 'dead' || !f(u)) continue;
      const p = this.project(u.x, this.sim.groundY(u.x, u.z) + 0.45, u.z); if (!p.ok) continue;
      const dx = p.sx + r.left - cx, dy = p.sy + r.top - cy, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = u; }
    }
    return best;
  }
  unitsInRect(x0: number, y0: number, x1: number, y1: number, f: (u: Unit) => boolean): Unit[] {
    const r = this.canvas.getBoundingClientRect(), out: Unit[] = [];
    const ax = Math.min(x0, x1) - r.left, bx = Math.max(x0, x1) - r.left;
    const ay = Math.min(y0, y1) - r.top, by = Math.max(y0, y1) - r.top;
    for (const u of this.sim.U.values()) {
      if (u.mode === 'dead' || !f(u)) continue;
      const p = this.project(u.x, this.sim.groundY(u.x, u.z) + 0.45, u.z);
      if (p.ok && p.sx >= ax && p.sx <= bx && p.sy >= ay && p.sy <= by) out.push(u);
    }
    return out;
  }

  // ───────────────────────── placement ghost + build grid + territory ring ─────────────────────────
  setGhosts(list: { type: string; x: number; z: number; turn: number; ok: boolean }[], tip?: { x: number; z: number; text: string; ok: boolean } | null) {
    this.uBuildGrid.value = list.length > 0 ? 1 : 0;
    if (this.ring) this.ring.visible = list.length > 0;
    this.ghostTip = tip ?? null;
    while (this.ghosts.length < list.length && this.ghosts.length < 80) {
      const m = new THREE.Mesh(); m.visible = false; m.renderOrder = 4; this.scene.add(m); this.ghosts.push(m);
    }
    this.ghosts.forEach((m, i) => {
      const it = list[i];
      if (!it) { m.visible = false; return; }
      const def = BUILDINGS[it.type], e = this.lib.get(def.model, def.fp);
      let set = this.ghostMats.get(def.model);
      if (!set) {
        const mk = (c: number) => e.mats.map((mm) => {
          const cl = (mm as THREE.MeshStandardMaterial).clone();
          cl.transparent = true; cl.opacity = 0.66; cl.depthWrite = false;
          cl.emissive = new THREE.Color(c); cl.emissiveIntensity = 0.42;
          return cl;
        });
        set = { good: mk(0x1db954), bad: mk(0xd92626) };
        this.ghostMats.set(def.model, set);
      }
      m.geometry = e.geo;
      m.material = it.ok ? set.good : set.bad;
      m.visible = true;
      const [w, d] = def.fp, [ow, od] = it.turn & 1 ? [d, w] : [w, d];
      const y = this.sim.map.hAt(it.x + ow / 2, it.z + od / 2);
      _p.set(it.x + ow / 2, y + 0.02, it.z + od / 2);
      _q.setFromAxisAngle(_up, (it.turn * Math.PI) / 2);
      _m.compose(_p, _q, _s.set(1, 1, 1));
      _m.multiply(_tMat.makeTranslation(-w / 2, 0, d / 2));
      m.matrixAutoUpdate = false; m.matrix.copy(_m); m.matrixWorldNeedsUpdate = true;
    });
  }
  clearGhosts() {
    this.uBuildGrid.value = 0;
    if (this.ring) this.ring.visible = false;
    this.ghostTip = null;
    for (const g of this.ghosts) g.visible = false;
  }

  // ───────────────────────── building, spinning mill, pitch fire & visible stockpile piles ─────────────────────────
  buildingItems() {
    const out: Item[] = [], sim = this.sim;
    const stockDecks = new Map<number, Building[]>();
    const granBins = new Map<number, Building[]>();
    const millStep = Math.floor(this.time * 5.0);
    const fireStep = Math.floor(this.time * 8.0);
    let animBld = false;

    for (const b of sim.B.values()) {
      const def = BUILDINGS[b.type];
      let model = b.shut && def.modelAlt ? def.modelAlt : def.model;
      // Animated spinning windmill sails!
      if (b.type === 'mill' && b.prog >= 1 && (b.present > 0 || b.workers.length > 0 || this.previewMode)) {
        model = MILL_FRAMES[(millStep + b.id) % MILL_FRAMES.length];
        animBld = true;
      }
      const e = this.lib.get(model, def.fp);
      const [w, d] = def.fp, r = sim.rect(b), cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
      _p.set(cx, b.y, cz);
      _q.setFromAxisAngle(_up, (b.turn * Math.PI) / 2);
      const sy = b.prog < 1 ? 0.12 + 0.88 * b.prog : 1;
      _m.compose(_p, _q, _s.set(1, sy, 1));
      _m.multiply(_tMat.makeTranslation(-w / 2, 0, d / 2));
      const hpk = 0.58 + 0.42 * Math.min(1, b.hp / b.maxHp);
      const tc = _tmp.set(TEAM_COLORS[b.team]);
      // Subtle team accent on enemy buildings while keeping rich natural Fiefdom materials untouched!
      const c = new THREE.Color(1, 1, 1).lerp(tc, b.team === 0 ? 0.03 : 0.12).multiplyScalar(hpk * (b.prog < 1 ? 1.08 : 1));
      if (b.ladderUntil > sim.time) { c.lerp(_ladderTint, 0.25); animBld = true; }
      out.push({ model, m: _m.clone(), c, r: e.radius + 3, x: cx, y: b.y + 1, z: cz });

      // Active pitch ditch fire mesh!
      if (b.type === 'pitchditch' && b.pitchFire > 0) {
        animBld = true;
        const fm = PITCH_FRAMES[(fireStep + b.id) % PITCH_FRAMES.length];
        out.push({ model: fm, m: _m.clone(), c: _white, r: 2.5, x: cx, y: b.y + 0.5, z: cz });
      }

      // Waving faction banner
      if (def.flag && b.prog >= 1) {
        const fc = new THREE.Color(TEAM_COLORS[b.team]).multiplyScalar(1.15);
        _p.set(cx, b.y + def.flag, cz);
        _m.compose(_p, _q.setFromAxisAngle(_up, 0.4), _s.set(1, 1, 1));
        out.push({ model: 'flag', m: _m.clone(), c: fc, r: 2, x: cx, y: b.y + def.flag, z: cz });
      }

      // Collect stockpile & granary tiles for live 3D resource piles!
      if (b.prog >= 1 && b.type === 'stockpile') {
        let l = stockDecks.get(b.team); if (!l) { l = []; stockDecks.set(b.team, l); }
        l.push(b);
      } else if (b.prog >= 1 && b.type === 'granary') {
        let l = granBins.get(b.team); if (!l) { l = []; granBins.set(b.team, l); }
        l.push(b);
      }
    }

    // Render real 3D goods piles directly on stockpile decks!
    for (const [team, decks] of stockDecks) {
      const res = sim.teams[team]?.res; if (!res) continue;
      let idx = 0;
      for (const spec of STOCK_PILE_ORDER) {
        const amt = res[spec.res] || 0;
        if (amt < 4 || idx >= decks.length) continue;
        const lvl = amt >= spec.step * 2.5 ? 3 : amt >= spec.step ? 2 : 1;
        const b = decks[idx++];
        _p.set(b.x + 0.5, b.y + 0.06, b.z + 0.5);
        _m.compose(_p, _q.identity(), _s.set(0.95, 0.95, 0.95));
        _m.multiply(_tMat.makeTranslation(-0.5, 0, 0.5));
        out.push({ model: `${spec.prefix}_${lvl}`, m: _m.clone(), c: _white, r: 2, x: b.x + 0.5, y: b.y + 0.5, z: b.z + 0.5 });
      }
    }
    // Render real 3D food bins directly on granary decks!
    for (const [team, bins] of granBins) {
      const res = sim.teams[team]?.res; if (!res) continue;
      let idx = 0;
      for (const spec of FOOD_BIN_ORDER) {
        const amt = res[spec.res] || 0;
        if (amt < 4 || idx >= bins.length) continue;
        const lvl = amt >= spec.step * 2.2 ? 3 : amt >= spec.step ? 2 : 1;
        const b = bins[idx++];
        _p.set(b.x + 0.5, b.y + 0.05, b.z + 0.5);
        _m.compose(_p, _q.identity(), _s.set(0.96, 0.96, 0.96));
        _m.multiply(_tMat.makeTranslation(-0.5, 0, 0.5));
        out.push({ model: `${spec.prefix}_${lvl}`, m: _m.clone(), c: _white, r: 2, x: b.x + 0.5, y: b.y + 0.5, z: b.z + 0.5 });
      }
    }

    this.hasAnimBld = animBld;
    this.bBatch.items = out;
  }

  envItems() {
    const out: Item[] = [], sim = this.sim, m = sim.map;
    let seed = m.seed * 13 + 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const t of m.trees) {
      if (t.wood <= 0) continue;
      const name = TREE_MODELS[t.k], e = this.lib.get(name), s = 0.88 + rnd() * 0.46, y = m.hAt(t.x, t.z);
      const tint = 0.92 + rnd() * 0.14;
      _p.set(t.x, y, t.z); _q.setFromAxisAngle(_up, rnd() * 6.283);
      _m.compose(_p, _q, _s.set(s, s, s));
      _m.multiply(_tMat.makeTranslation(-0.55, 0, 0.55));
      out.push({ model: name, m: _m.clone(), c: new THREE.Color(tint, tint * 1.01, tint * 0.96), r: e.radius * s + 2.2, x: t.x, y: y + 1.1, z: t.z });
    }
    for (const d of m.decor()) {
      const name = d.m, e = this.lib.get(name), y = m.hAt(d.x, d.z);
      const tint = 0.9 + rnd() * 0.16;
      _p.set(d.x, y, d.z); _q.setFromAxisAngle(_up, d.rot);
      _m.compose(_p, _q, _s.set(d.s, d.s, d.s));
      _m.multiply(_tMat.makeTranslation(-0.5, 0, 0.5));
      out.push({ model: name, m: _m.clone(), c: new THREE.Color(tint, tint, tint * 0.96), r: e.radius * d.s + 1.6, x: d.x, y: y + 0.5, z: d.z });
    }
    this.eBatch.items = out;
  }

  // ───────────────────────── main frame ─────────────────────────
  frame(dt: number) {
    const sim = this.sim; if (!sim || this.contextLost) return;
    this.time += dt;
    this.uFlagTime.value = this.time;
    this.uWaterTime.value = this.time;
    this.skyUniforms.uTime.value = this.time;
    this.lib.uWindTime.value = this.time;

    if (this.previewMode) {
      this.taz += dt * 0.11;
    }

    const k = 1 - Math.pow(0.0005, dt);
    this.tx += (this.ttx - this.tx) * k;
    this.tz += (this.ttz - this.tz) * k;
    this.az += (this.taz - this.az) * k;
    this.dist += (this.tdist - this.dist) * k;
    this.pit += (this.tpit - this.pit) * k;

    const gy = sim.map.hAt(this.tx, this.tz), cp = Math.cos(this.pit), sp = Math.sin(this.pit);
    const camX = this.tx + Math.sin(this.az) * cp * this.dist;
    const camZ = this.tz + Math.cos(this.az) * cp * this.dist;
    // Terrain collision clearance prevents low-pitch camera clipping inside steep desert hills
    const camGround = sim.map.inb(Math.floor(camX), Math.floor(camZ)) ? sim.map.hAt(camX, camZ) : 0;
    const camY = Math.max(gy + sp * this.dist, camGround + 2.4);
    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(this.tx, gy + 0.3, this.tz);
    this.camera.updateMatrixWorld();
    this.skyMesh.position.copy(this.camera.position);

    this.pv.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.fr.setFromProjectionMatrix(this.pv);

    this.lighting(gy);

    if (sim.mV !== this.seenM) {
      this.seenM = sim.mV;
      this.updateTerrain();
      if (this.water) {
        this.water.geometry.dispose();
        this.water.geometry = this.buildWaterGeo(sim.N);
        this.water.visible = (this.water.geometry.getAttribute('position')?.count ?? 0) > 0;
      }
      this.seenT = -1;
    }
    this.itemT -= dt;
    // Fast refresh (~0.16s) when windmills/fires animate; slower (~0.85s) otherwise for stockpile/granary piles
    if (sim.bV !== this.seenB || this.itemT <= 0) {
      this.seenB = sim.bV;
      this.buildingItems();
      this.itemT = this.hasAnimBld ? 0.16 : 0.85;
    }
    if (sim.tV !== this.seenT) { this.seenT = sim.tV; this.envItems(); }

    this.bBatch.refresh(this.fr, this.camera.position, this.q.maxDist + this.dist * 0.55, 52);
    this.eBatch.refresh(this.fr, this.camera.position, Math.min(this.q.maxDist, 46 + this.dist * 1.7), 34);

    this.updateUnits();
    this.updateProjectiles(dt);
    this.updateBirds(dt);
    this.updateEffects(dt);
    this.updateFireLights();
    this.updateSelection();

    // Dual-offset oasis water animation + gentle wave-height breathing
    this.lib.waterCol.offset.set((this.time * 0.011) % 1, (this.time * 0.007) % 1);
    this.lib.waterNrm.offset.set((-this.time * 0.016) % 1, (this.time * 0.012) % 1);
    if (this.waterMat) {
      const ws = 0.64 + Math.sin(this.time * 1.35) * 0.08;
      this.waterMat.normalScale.set(ws, ws);
    }

    this.renderer.render(this.scene, this.camera);
    this.drawOverlay(dt);
  }

  effectiveTod(): number {
    if (this.todMode === 'day') return 0.42;
    if (this.todMode === 'golden') return 0.725;
    if (this.todMode === 'night') return 0.03;
    return this.sim.tod;
  }

  lighting(gy: number) {
    const t = this.effectiveTod();
    const ang = (t - 0.25) * Math.PI * 2;
    const s = Math.sin(ang);
    const day = THREE.MathUtils.smoothstep(s, -0.06, 0.34);
    const duskK = THREE.MathUtils.smoothstep(s, -0.16, 0.06) * (1 - THREE.MathUtils.smoothstep(s, 0.08, 0.42));
    const el = Math.max(0.24, s);
    const dir = _v.set(Math.cos(ang) * 0.85, el * 1.45, -0.55).normalize();

    // Texel-snapped shadow camera target prevents jagged shadow crawl during smooth panning!
    const ext = Math.min(72, 16 + this.dist * 0.96);
    const texel = (ext * 2) / Math.max(512, this.q.shadow);
    const sx = Math.round(this.tx / texel) * texel;
    const sz = Math.round(this.tz / texel) * texel;

    this.sun.position.set(sx + dir.x * 85, gy + dir.y * 85, sz + dir.z * 85);
    this.sun.target.position.set(sx, gy, sz);
    const sc = this.sun.shadow.camera;
    if (Math.abs(sc.right - ext) > 0.3) {
      sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext;
      sc.near = 2; sc.far = 260;
      sc.updateProjectionMatrix();
    }

    const warm = 1 - THREE.MathUtils.smoothstep(s, 0.14, 0.6);
    this.sun.color.setRGB(1.0, 0.94 - warm * 0.27, 0.81 - warm * 0.44).lerp(_c.setRGB(0.45, 0.56, 0.88), 1 - day);
    this.sun.intensity = 0.65 + day * 3.15;

    // Balanced warm desert sand bounce fill + crisp cool sky counterweight (rebalanced for PMREM IBL)
    this.bounce.position.set(this.tx - dir.x * 50, gy + 16, this.tz - dir.z * 50);
    this.bounce.target.position.set(this.tx, gy, this.tz);
    this.bounce.color.setRGB(0.92, 0.72, 0.46).lerp(_c.setRGB(0.18, 0.24, 0.42), 1 - day);
    this.bounce.intensity = 0.16 + day * 0.78 + duskK * 0.30;

    this.hemi.color.setRGB(0.74, 0.87, 1.0).lerp(_c.setRGB(0.24, 0.32, 0.56), 1 - day);
    this.hemi.groundColor.setRGB(0.86, 0.67, 0.44).lerp(_c.setRGB(0.1, 0.12, 0.2), 1 - day);
    this.hemi.intensity = 0.36 + day * 0.78;

    // Modulate PMREM sky/sun environment reflections with time of day
    if (this.scene.environment) {
      this.scene.environmentIntensity = 0.18 + day * 0.44 + duskK * 0.14;
    }

    // Update sky dome + fog smoothly (zero per-frame THREE.Color allocations!)
    this.skyUniforms.uTop.value.copy(SKY_TOP_NIGHT).lerp(SKY_TOP_DUSK, duskK).lerp(SKY_TOP_DAY, day);
    this.skyUniforms.uMid.value.copy(SKY_MID_NIGHT).lerp(SKY_MID_DUSK, duskK).lerp(SKY_MID_DAY, day);
    this.skyUniforms.uHorizon.value.copy(SKY_HOR_NIGHT).lerp(SKY_HOR_DUSK, duskK).lerp(SKY_HOR_DAY, day);
    this.skyUniforms.uSunDir.value.copy(dir);
    this.skyUniforms.uSunCol.value.copy(this.sun.color);
    this.skyUniforms.uNight.value = Math.max(0, 1 - day * 1.2 - duskK * 0.8);

    const fogC = this.skyUniforms.uHorizon.value;
    (this.scene.background as THREE.Color).copy(fogC);
    const fg = this.scene.fog as THREE.Fog;
    fg.color.copy(fogC);
    fg.near = 62 + this.dist * 0.7;
    fg.far = 195 + this.dist * 2.1;

    // Tint water deeper at night / warm turquoise in day + feed day factor to oasis water shader
    this.uWaterDay.value = Math.min(1, day + duskK * 0.35);
    if (this.waterMat) {
      this.waterMat.color.setHex(0x1c79a4).lerp(WATER_NIGHT, 1 - day);
    }
    // Time-of-day aware silhouette rim light on humans & armor (prevents bright yellow glow at night!)
    this.uUnitRimCol.value.setRGB(0.28, 0.38, 0.62)
      .lerp(_c.setRGB(1.0, 0.66, 0.34), duskK)
      .lerp(_c.setRGB(1.0, 0.91, 0.74), day);
    this.lastDayLevel = day;

    // Warm forge coals, lamps & hearth embers glow brighter as dusk & desert night descend
    const glowBoost = 1 + duskK * 0.45 + this.skyUniforms.uNight.value * 1.15;
    for (const em of this.lib.nightEmissiveMats) {
      em.mat.emissiveIntensity = Math.min(4.2, em.base * glowBoost);
    }
  }

  updateFireLights() {
    const maxL = this.q.lights;
    const nightAmt = this.skyUniforms.uNight.value;
    const duskGlow = Math.max(0, Math.min(1, (0.62 - this.lastDayLevel) * 2.1));
    const cands = this._fireCands;
    let count = 0;

    // Instanced golden lantern & hearth glow billboards at dusk / night
    const lMesh = this.lanternMesh;
    const lMat = this.lanternMat;
    let lCount = 0;
    const showLanterns = !!lMesh && !!lMat && duskGlow > 0.04;
    if (lMesh && lMat) {
      lMesh.visible = showLanterns;
      lMat.opacity = duskGlow * 0.78;
    }
    const camQ = this.camera.quaternion;

    for (const b of this.sim.B.values()) {
      if (b.prog < 1) continue;
      const isActiveFire = b.type === 'campfire' || b.pitchFire > 0 || b.burn > 0;
      const isWarmHearth =
        b.type === 'keep' || b.type === 'inn' || b.type === 'market' ||
        b.type === 'blacksmith' || b.type === 'bakery' || b.type === 'armourer' ||
        b.type === 'church' || b.type === 'cathedral' || b.type === 'chapel' ||
        b.type === 'shrine' || b.type === 'barracks' || b.type === 'hovel' || b.type === 'gate';

      if (showLanterns && lMesh && (isActiveFire || isWarmHearth) && lCount < 160) {
        const c = this.sim.center(b);
        const ld2 = (c.x - this.tx) ** 2 + (c.z - this.tz) ** 2;
        if (ld2 < 2400) {
          const flk = 0.88 + Math.sin(this.time * 5.2 + b.id * 2.7) * 0.12;
          const sz = (b.type === 'keep' || b.type === 'cathedral' ? 2.5 : b.type === 'campfire' || b.burn > 0 ? 2.0 : b.type === 'inn' || b.type === 'market' || b.type === 'church' ? 1.85 : 1.15) * flk;
          const hy = b.type === 'keep' ? 2.3 : b.type === 'cathedral' || b.type === 'church' ? 1.9 : b.type === 'campfire' ? 0.65 : b.type === 'hovel' ? 0.82 : 1.15;
          _p.set(c.x, b.y + hy, c.z);
          _m.compose(_p, camQ, _s.set(sz, sz, 1));
          lMesh.setMatrixAt(lCount, _m);
          if (isActiveFire) _c.setRGB(1.0, 0.56, 0.22);
          else if (b.type === 'keep' || b.type === 'cathedral' || b.type === 'church' || b.type === 'shrine') _c.setRGB(1.0, 0.86, 0.48);
          else _c.setRGB(1.0, 0.72, 0.34);
          lMesh.setColorAt(lCount, _c);
          lCount++;
        }
      }

      if (maxL > 0 && (isActiveFire || (nightAmt > 0.18 && (b.type === 'keep' || b.type === 'inn' || b.type === 'market' || b.type === 'blacksmith' || b.type === 'bakery' || b.type === 'church' || b.type === 'cathedral')))) {
        const c = this.sim.center(b);
        const rawD = (c.x - this.tx) ** 2 + (c.z - this.tz) ** 2;
        // Prioritize real fires over soft civic lanterns when slots are scarce
        const d = isActiveFire ? rawD : rawD + 220;
        if (rawD < 1600) {
          const y = b.y + (b.type === 'campfire' ? 0.9 : b.type === 'keep' ? 2.1 : 1.45);
          const str = b.pitchFire > 0 ? 11 : b.burn > 0 ? 9 : b.type === 'campfire' ? 6 : 3.2 * duskGlow;
          // Insertion-keep only top maxL closest lights (zero array allocations or full sort!)
          let pos = count;
          while (pos > 0 && cands[pos - 1].d > d) {
            if (pos < maxL) {
              if (!cands[pos]) cands[pos] = { x: 0, y: 0, z: 0, d: 0, str: 0 };
              cands[pos].x = cands[pos - 1].x; cands[pos].y = cands[pos - 1].y;
              cands[pos].z = cands[pos - 1].z; cands[pos].d = cands[pos - 1].d;
              cands[pos].str = cands[pos - 1].str;
            }
            pos--;
          }
          if (pos < maxL) {
            if (!cands[pos]) cands[pos] = { x: 0, y: 0, z: 0, d: 0, str: 0 };
            cands[pos].x = c.x; cands[pos].y = y; cands[pos].z = c.z; cands[pos].d = d; cands[pos].str = str;
            if (count < maxL) count++;
          }
        }
      }
    }

    if (showLanterns && lMesh) {
      lMesh.count = lCount;
      lMesh.instanceMatrix.needsUpdate = true;
      if (lMesh.instanceColor) lMesh.instanceColor.needsUpdate = true;
    }

    if (maxL <= 0) {
      for (const pl of this.fireLights) pl.visible = false;
      return;
    }
    const nightBoost = 0.45 + nightAmt * 1.85;
    for (let i = 0; i < this.fireLights.length; i++) {
      const pl = this.fireLights[i];
      if (i >= maxL || i >= count) { pl.visible = false; continue; }
      const ct = cands[i];
      pl.visible = true;
      pl.position.set(ct.x, ct.y, ct.z);
      pl.intensity = ct.str * nightBoost * (0.86 + Math.sin(this.time * 14 + i * 3.1) * 0.14);
    }
  }

  updateUnits() {
    const sim = this.sim;
    const counts = this._unitCounts; counts.clear();
    const siegeCounts = this._siegeCounts; siegeCounts.clear();
    let horses = 0, warhorses = 0, dots = 0, shadows = 0;
    let cLogs = 0, cSacks = 0, cCrates = 0, cBuckets = 0;
    let hStraw = 0, hCap = 0, hTurban = 0, wTools = 0;
    let aBeards = 0, aHairLong = 0, aHairBun = 0, aPlumes = 0, aPouches = 0, aScarves = 0;
    for (const m of this.unitMeshes.values()) m.count = 0;
    const maxD2 = (this.q.maxDist + this.dist) ** 2, sph = _sph;
    const cam = this.camera.position;
    const kingPulse = 1 + Math.sin(this.time * 2.8) * 0.09;

    for (const u of sim.U.values()) {
      const dx = u.x - cam.x, dz = u.z - cam.z;
      if (dx * dx + dz * dz > maxD2) continue;
      const def = UNITS[u.type], y = sim.groundY(u.x, u.z);
      sph.center.set(u.x, y + 0.45, u.z); sph.radius = 1.7;
      if (!this.fr.intersectsSphere(sph)) continue;

      const tCol = _tmp.set(TEAM_COLORS[u.team]);
      const isKing = u.type === 'king';
      const fall = Math.min(1, u.deadT / 0.85);
      // Continuous movement speed scale drives stride length, torso lean & elbow swing!
      const amp = u.mv > 0 ? u.mv : 0;
      const homeType = def.body === 'peasant' && u.home ? sim.B.get(u.home)?.type : undefined;

      // CharacterStudio-style appearance manifest (deterministic per unit id — see characters.ts)
      const traits = traitsForUnit(u.id, def.body, u.type);

      // Cloth-only instance color (skin, hair, leather, wood, steel & gold stay pure via aMat.x mask!)
      if (isKing) {
        _c.set(0xffffff);
      } else if (def.body === 'peasant') {
        if (u.mode === 'extinguish') _c.set(0x4c96b2);
        else if (u.mode === 'build') _c.set(0xc97b50);
        else if (homeType && JOB_TUNIC[homeType] !== undefined) _c.set(JOB_TUNIC[homeType]);
        else _c.set(CITIZEN_TUNICS[traits.tunicIndex]);
        // Personal variation: blend toward this citizen's own palette tunic so
        // coworkers share a job hue but never look like identical clones.
        _tmp2.set(CITIZEN_TUNICS[traits.tunicIndex]);
        _c.lerp(_tmp2, (u.mode === 'extinguish' || u.mode === 'build') ? 0.1 : 0.22);
      } else {
        _c.set(0xffffff).lerp(tCol, (def.role === 'civil' ? 0.14 : 0.3) + traits.tunicRoll * 0.1);
      }

      const ti = Math.floor(u.z) * sim.N + Math.floor(u.x);
      const onWall = sim.occ[ti] && BUILDINGS[sim.B.get(sim.occ[ti])?.type || '']?.kind === 'wall' ? 0.92 : 0;

      // Soft ambient-occlusion ground contact shadow beneath ALL alive humans & horses (subtle gait breath)
      if (u.mode !== 'dead' && !def.mesh && shadows < 1100) {
        const strideStretch = amp > 0 ? 1 + Math.abs(Math.sin(u.phase * 6.2831853)) * 0.14 * Math.min(1.2, amp) : 1;
        const sx = isKing ? 1.52 : def.horse ? 1.48 : 0.98;
        const sz = (def.horse ? 2.18 : sx) * strideStretch;
        _p.set(u.x, y + onWall + 0.022, u.z);
        _q.setFromAxisAngle(_up, def.horse || amp > 0 ? u.face : 0);
        _m.compose(_p, _q, _s.set(sx, 1, sz));
        this.unitShadows.setMatrixAt(shadows++, _m);
      }

      // Subtle faction ground disc beneath alive military units (breathing regal gold halo for the King)
      if (u.mode !== 'dead' && def.role !== 'civil' && dots < 700) {
        const ds = isKing ? 2.32 * kingPulse : def.role === 'siege' ? 3.2 : def.horse ? 1.8 : 1.15;
        _m.compose(_p.set(u.x, y + onWall + 0.036, u.z), _q.identity(), _s.set(ds, 1, ds));
        this.teamDots.setMatrixAt(dots, _m);
        this.teamDots.setColorAt(dots, isKing ? KING_GOLD_COL : tCol);
        dots++;
      }

      if (def.mesh) {
        const name = def.mesh, mesh = this.siegeMeshes.get(name)!, n = siegeCounts.get(name) || 0;
        if (n >= 48) continue;
        // Articulated siege recoil / ram-lunge animation when attacking!
        const recoil = u.atkT > 0 ? Math.sin((u.atkT / 0.45) * Math.PI) : 0;
        const fwd = name === 'ram' ? recoil * 0.42 : -recoil * 0.14;
        const px = u.x + Math.sin(u.face) * fwd, pz = u.z + Math.cos(u.face) * fwd;
        const sc = def.scale || 0.56;
        _p.set(px, y, pz);
        _q.setFromAxisAngle(_up, u.face + Math.PI);
        if (recoil > 0 && name === 'catapult') {
          _q2.setFromAxisAngle(_xAxis, recoil * 0.14);
          _q.multiply(_q2);
        }
        _m.compose(_p, _q, _s.set(sc, sc * (u.mode === 'dead' ? Math.max(0.2, 1 - fall * 0.8) : 1), sc));
        mesh.setMatrixAt(n, _m);
        siegeCounts.set(name, n + 1);
        continue;
      }

      const body = this.unitMeshes.has(def.body) ? def.body : 'peasant';
      const mesh = this.unitMeshes.get(body)!, n = counts.get(body) || 0;
      if (n >= (this.unitCap.get(body) || 0)) continue;
      // Organic height AND build variation (trait manifest) so nobody is a clone
      const seedHash = traits.seed;
      const hVar = isKing || def.horse ? 1.0 : traits.heightVar;
      const sc = isKing ? 2.62 : def.horse ? 1.88 : 2.20 * hVar; // vertical scale
      const scXZ = def.horse ? sc : sc * traits.widthVar; // broad shoulders / slim builds (King: majestic)
      const yy = y + onWall + (def.horse ? 0.32 * 1.88 : 0);
      _p.set(u.x, yy, u.z);
      _q.setFromAxisAngle(_up, u.face);
      _m.compose(_p, _q, _s.set(scXZ, sc, scXZ));
      mesh.setMatrixAt(n, _m);
      mesh.setColorAt(n, _c);
      const ph = u.phase % 1;
      (mesh.geometry.getAttribute('aAnim') as THREE.InstancedBufferAttribute).setXYZW(n, ph, u.st, amp, fall);
      // Trait palette indices: skin tone / hair color / hit-flash / seed (shader palettes)
      const hitFlash = u.hitT > 0 ? Math.min(1, u.hitT / 0.22) : 0;
      (mesh.geometry.getAttribute('aStyle') as THREE.InstancedBufferAttribute).setXYZW(n, traits.skinTone, traits.hairColor, hitFlash, seedHash);
      counts.set(body, n + 1);

      // ── Alive peasant 3D props: carried cargo bundles, job headgear & swinging work tools ──
      if (u.mode !== 'dead' && def.body === 'peasant') {
        const tau = 6.2831853;
        const sw = Math.sin(ph * tau);
        const sf = Math.sin(u.face), cf = Math.cos(u.face);
        const walkBob = (u.st === 1 || u.st === 4) ? Math.abs(sw) * 0.015 * Math.min(1.3, amp) * sc : 0;
        const breathBob = u.st === 0 ? sw * 0.0045 * sc : 0;

        // 1) Visible 3D carried resource cargo or firefighting water bucket!
        if (u.cargo || u.mode === 'extinguish') {
          let kind: 'log' | 'sack' | 'crate' | 'bucket' = 'bucket';
          let hex = 0x3ea8c8;
          if (u.cargo) {
            const rk = Object.keys(u.cargo)[0] as Res | undefined;
            if (rk && CARGO_STYLE[rk]) { kind = CARGO_STYLE[rk].kind; hex = CARGO_STYLE[rk].color; }
          }
          const isSplash = u.st === 9;
          const heave = isSplash ? THREE.MathUtils.smoothstep(Math.pow(ph, 2.0), 0.0, 0.65) : 0;
          const fwdDist = isSplash ? (0.16 + heave * 0.28) * sc : 0.165 * sc;
          const cy = yy + (isSplash ? (0.28 + Math.sin(heave * Math.PI) * 0.16) : 0.305) * sc + walkBob;
          _p.set(u.x + sf * fwdDist, cy, u.z + cf * fwdDist);
          _q.setFromAxisAngle(_up, u.face);
          if (isSplash) { _q2.setFromAxisAngle(_xAxis, heave * 1.15); _q.multiply(_q2); }
          const ps = hVar * 0.96;
          _m.compose(_p, _q, _s.set(ps, ps, ps));
          _tmp.set(hex);
          if (kind === 'log' && cLogs < 180) {
            this.cargoLogMesh.setMatrixAt(cLogs, _m); this.cargoLogMesh.setColorAt(cLogs++, _tmp);
          } else if (kind === 'crate' && cCrates < 180) {
            this.cargoCrateMesh.setMatrixAt(cCrates, _m); this.cargoCrateMesh.setColorAt(cCrates++, _tmp);
          } else if (kind === 'bucket' && cBuckets < 160) {
            // Preserve crisp warm oak staves & bright turquoise water top; lightly warm ale/milk
            this.cargoBucketMesh.setMatrixAt(cBuckets, _m);
            const bTint = u.cargo?.ale ? 0xffd6a0 : u.cargo?.milk ? 0xfaf7ef : 0xffffff;
            this.cargoBucketMesh.setColorAt(cBuckets++, _tmp.set(bTint));
          } else if (cSacks < 260) {
            this.cargoSackMesh.setMatrixAt(cSacks, _m); this.cargoSackMesh.setColorAt(cSacks++, _tmp);
          }
        }

        // 2) Job-specific citizen headwear synced with forward waist lean & head height
        const lean = u.st === 1 ? 0.065 + 0.065 * Math.min(1.45, amp)
          : u.st === 7 ? 0.22 + Math.abs(sw) * 0.06
          : u.st === 4 ? -0.05
          : u.st === 9 ? THREE.MathUtils.lerp(-0.18, 0.28, THREE.MathUtils.smoothstep(Math.pow(ph, 2.0), 0.0, 0.65))
          : 0.0;
        const headDy = 0.232; // offset above waist (0.275 -> 0.507)
        const hFwd = Math.sin(lean) * headDy * sc;
        const hY = yy + (0.275 + Math.cos(lean) * headDy) * sc + walkBob + breathBob;
        _p.set(u.x + sf * hFwd, hY, u.z + cf * hFwd);
        _q.setFromAxisAngle(_up, u.face);
        if (Math.abs(lean) > 0.01) { _q2.setFromAxisAngle(_xAxis, lean); _q.multiply(_q2); }
        const hs = hVar * 1.02;
        _m.compose(_p, _q, _s.set(hs, hs, hs));

        if (homeType && (homeType === 'farm' || homeType === 'orchard' || homeType === 'hopsfarm' || homeType === 'dairy' || homeType === 'pigfarm')) {
          if (hStraw < 260) {
            this.hatStrawMesh.setMatrixAt(hStraw, _m);
            this.hatStrawMesh.setColorAt(hStraw++, _tmp.set(0xffffff));
          }
        } else if (homeType && (homeType === 'bakery' || homeType === 'mill' || homeType === 'pharmacy' || homeType === 'chapel' || homeType === 'church' || homeType === 'cathedral')) {
          if (hCap < 220) {
            this.hatCapMesh.setMatrixAt(hCap, _m);
            this.hatCapMesh.setColorAt(hCap++, _tmp.set(homeType === 'cathedral' ? 0xe9d5ff : 0xfaf5eb));
          }
        } else if (
          u.mode === 'build' || u.mode === 'extinguish' ||
          homeType === 'market' || homeType === 'well' || homeType === 'inn' || homeType === 'brewery' ||
          (!homeType && traits.hairStyle === 'turban')
        ) {
          if (hTurban < 320) {
            this.hatTurbanMesh.setMatrixAt(hTurban, _m);
            const tHex = u.mode === 'extinguish' ? 0xbae6fd : homeType === 'market' ? 0xf5cf76 : TURBAN_COLORS[Math.abs(u.id * 5) % TURBAN_COLORS.length];
            this.hatTurbanMesh.setColorAt(hTurban++, _tmp.set(tHex));
          }
        } else if (traits.hairStyle === 'topknot') {
          // Hair-style trait: topknot bun over the painted cap hair (hat-local, scaled like hats)
          if (aHairBun < 200) {
            this.hairBunMesh.setMatrixAt(aHairBun, _m);
            this.hairBunMesh.setColorAt(aHairBun++, _tmp.set(HAIR_COLORS[traits.hairColor]));
          }
        } else if (traits.hairStyle === 'long') {
          // Hair-style trait: long back hair panel (hat-local, scaled like hats)
          if (aHairLong < 220) {
            this.hairLongMesh.setMatrixAt(aHairLong, _m);
            this.hairLongMesh.setColorAt(aHairLong++, _tmp.set(HAIR_COLORS[traits.hairColor]));
          }
        }
        // ('cap' = painted hair only, 'bald' = bare crown — both intentionally empty here)

        // 2b) Trait accessories: 3D beard, belt pouch & neck scarf
        if ((traits.facialHair === 'beard' || traits.facialHair === 'full') && aBeards < 240) {
          const chinDy = 0.183;
          const cFwd = Math.sin(lean) * chinDy * sc + 0.008 * scXZ;
          _p.set(u.x + sf * cFwd, yy + (0.275 + Math.cos(lean) * chinDy) * sc + walkBob + breathBob, u.z + cf * cFwd);
          _q.setFromAxisAngle(_up, u.face);
          if (Math.abs(lean) > 0.01) { _q2.setFromAxisAngle(_xAxis, lean); _q.multiply(_q2); }
          const bs = traits.facialHair === 'full' ? 1.12 : 1.0;
          _m.compose(_p, _q, _s.set(scXZ * bs, sc * bs, scXZ * bs));
          this.beardMesh.setMatrixAt(aBeards, _m);
          this.beardMesh.setColorAt(aBeards++, _tmp.set(HAIR_COLORS[traits.hairColor]));
        }
        if (traits.pouch && aPouches < 280) {
          const rx = -cf, rz = sf; // world right of the citizen
          _p.set(
            u.x + sf * 0.036 * scXZ + rx * 0.052 * scXZ,
            yy + 0.288 * sc + walkBob,
            u.z + cf * 0.036 * scXZ + rz * 0.052 * scXZ,
          );
          _q.setFromAxisAngle(_up, u.face);
          _m.compose(_p, _q, _s.set(scXZ, sc, scXZ));
          this.pouchMesh.setMatrixAt(aPouches, _m);
          this.pouchMesh.setColorAt(aPouches++, _tmp.set(traits.pouchColor));
        }
        if (traits.scarf && aScarves < 280) {
          const nDy = 0.162;
          const sFwd = Math.sin(lean) * nDy * sc;
          _p.set(u.x + sf * sFwd, yy + (0.275 + Math.cos(lean) * nDy) * sc + walkBob + breathBob, u.z + cf * sFwd);
          _q.setFromAxisAngle(_up, u.face);
          if (Math.abs(lean) > 0.01) { _q2.setFromAxisAngle(_xAxis, lean); _q.multiply(_q2); }
          _m.compose(_p, _q, _s.set(scXZ, sc, scXZ));
          this.scarfMesh.setMatrixAt(aScarves, _m);
          this.scarfMesh.setColorAt(aScarves++, _tmp.set(traits.scarfColor));
        }

        // 3) Swinging iron work tool (axe / hammer / pick) for active builders, choppers, miners & smiths
        const needsTool = (u.mode === 'build' && u.st === 2) ||
          (u.mode === 'work' && u.st === 2 && homeType &&
            ['woodcutter', 'quarry', 'ironmine', 'blacksmith', 'armourer', 'fletcher', 'poleturner'].includes(homeType));
        if (needsTool && wTools < 260) {
          const strike = THREE.MathUtils.smoothstep(Math.pow(ph, 2.2), 0.0, 0.72);
          const swingAng = THREE.MathUtils.lerp(-1.15, 1.38, strike);
          // Right hand sits on -X local side: world right = (-cf, +sf)
          const rx = -cf * 0.145 * sc, rz = sf * 0.145 * sc;
          const fOff = (0.09 + Math.sin(Math.max(0, strike) * Math.PI) * 0.12) * sc;
          const ty = yy + (0.43 - strike * 0.12) * sc;
          _p.set(u.x + rx + sf * fOff, ty, u.z + rz + cf * fOff);
          _q.setFromAxisAngle(_up, u.face);
          _q2.setFromAxisAngle(_xAxis, swingAng);
          _q.multiply(_q2);
          _m.compose(_p, _q, _s.set(hVar, hVar, hVar));
          this.workToolMesh.setMatrixAt(wTools, _m);
          this.workToolMesh.setColorAt(wTools++, _tmp.set(homeType === 'blacksmith' ? 0xffdfc4 : 0xffffff));
        }
      }

      // ── Soldier/engineer trait accessories: helmet plume, beard, pouch & scarf ──
      if (u.mode !== 'dead' && !isKing && !def.horse && def.body !== 'peasant') {
        const tau = 6.2831853;
        const sw = Math.sin(ph * tau);
        const sf = Math.sin(u.face), cf = Math.cos(u.face);
        const walkBob = (u.st === 1 || u.st === 4) ? Math.abs(sw) * 0.015 * Math.min(1.3, amp) * sc : 0;
        const breathBob = u.st === 0 ? sw * 0.0045 * sc : 0;
        const lean = u.st === 1 ? 0.065 + 0.065 * Math.min(1.45, amp) : u.st === 6 ? 0.05 : 0;

        if (traits.plume && aPlumes < 280) {
          // Helmet plume, hat-local anchor at the head center (same lean compensation as job hats)
          const headDy = 0.232;
          const pFwd = Math.sin(lean) * headDy * sc;
          const phY = yy + (0.275 + Math.cos(lean) * headDy) * sc + walkBob + breathBob;
          _p.set(u.x + sf * pFwd, phY, u.z + cf * pFwd);
          _q.setFromAxisAngle(_up, u.face);
          if (Math.abs(lean) > 0.01) { _q2.setFromAxisAngle(_xAxis, lean); _q.multiply(_q2); }
          const hs = hVar * 1.02;
          _m.compose(_p, _q, _s.set(hs, hs, hs));
          this.plumeMesh.setMatrixAt(aPlumes, _m);
          _tmp2.set(u.type === 'knight' ? 0xf2c652 : TEAM_COLORS[u.team]).lerp(_white, u.type === 'knight' ? 0.1 : 0.22);
          this.plumeMesh.setColorAt(aPlumes++, _tmp2);
        }
        if ((traits.facialHair === 'beard' || traits.facialHair === 'full') && FACE_VISIBLE_BODIES.has(def.body) && aBeards < 240) {
          const chinDy = 0.183;
          const cFwd = Math.sin(lean) * chinDy * sc + 0.008 * scXZ;
          _p.set(u.x + sf * cFwd, yy + (0.275 + Math.cos(lean) * chinDy) * sc + walkBob + breathBob, u.z + cf * cFwd);
          _q.setFromAxisAngle(_up, u.face);
          if (Math.abs(lean) > 0.01) { _q2.setFromAxisAngle(_xAxis, lean); _q.multiply(_q2); }
          const bs = traits.facialHair === 'full' ? 1.12 : 1.0;
          _m.compose(_p, _q, _s.set(scXZ * bs, sc * bs, scXZ * bs));
          this.beardMesh.setMatrixAt(aBeards, _m);
          this.beardMesh.setColorAt(aBeards++, _tmp.set(HAIR_COLORS[traits.hairColor]));
        }
        if (traits.pouch && aPouches < 280) {
          const rx = -cf, rz = sf;
          _p.set(u.x + sf * 0.036 * scXZ + rx * 0.052 * scXZ, yy + 0.288 * sc + walkBob, u.z + cf * 0.036 * scXZ + rz * 0.052 * scXZ);
          _q.setFromAxisAngle(_up, u.face);
          _m.compose(_p, _q, _s.set(scXZ, sc, scXZ));
          this.pouchMesh.setMatrixAt(aPouches, _m);
          this.pouchMesh.setColorAt(aPouches++, _tmp.set(traits.pouchColor));
        }
        if (traits.scarf && aScarves < 280) {
          const nDy = 0.162;
          const sFwd = Math.sin(lean) * nDy * sc;
          _p.set(u.x + sf * sFwd, yy + (0.275 + Math.cos(lean) * nDy) * sc + walkBob + breathBob, u.z + cf * sFwd);
          _q.setFromAxisAngle(_up, u.face);
          if (Math.abs(lean) > 0.01) { _q2.setFromAxisAngle(_xAxis, lean); _q.multiply(_q2); }
          _m.compose(_p, _q, _s.set(scXZ, sc, scXZ));
          this.scarfMesh.setMatrixAt(aScarves, _m);
          this.scarfMesh.setColorAt(aScarves++, _tmp.set(traits.scarfColor));
        }
      }

      if (def.horse) {
        _p.set(u.x, y, u.z);
        _q.setFromAxisAngle(_up, u.face);
        _m.compose(_p, _q, _s.set(1.88, 1.88, 1.88));
        const hc = _c.set(0xffffff).lerp(tCol, def.armoredHorse ? 0.24 : 0.1);
        if (def.armoredHorse && warhorses < 140) {
          this.warhorseMesh.setMatrixAt(warhorses, _m);
          this.warhorseMesh.setColorAt(warhorses, hc);
          (this.warhorseMesh.geometry.getAttribute('aAnim') as THREE.InstancedBufferAttribute).setXYZW(warhorses, ph, 5, amp, fall);
          (this.warhorseMesh.geometry.getAttribute('aStyle') as THREE.InstancedBufferAttribute).setXYZW(warhorses, traits.coat, traits.mane, hitFlash * 0.6, seedHash);
          warhorses++;
        } else if (horses < 180) {
          this.horseMesh.setMatrixAt(horses, _m);
          this.horseMesh.setColorAt(horses, hc);
          (this.horseMesh.geometry.getAttribute('aAnim') as THREE.InstancedBufferAttribute).setXYZW(horses, ph, 5, amp, fall);
          (this.horseMesh.geometry.getAttribute('aStyle') as THREE.InstancedBufferAttribute).setXYZW(horses, traits.coat, traits.mane, hitFlash * 0.6, seedHash);
          horses++;
        }
      }
    }

    for (const [name, mesh] of this.unitMeshes) {
      mesh.count = counts.get(name) || 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      (mesh.geometry.getAttribute('aAnim') as THREE.InstancedBufferAttribute).needsUpdate = true;
      (mesh.geometry.getAttribute('aStyle') as THREE.InstancedBufferAttribute).needsUpdate = true;
    }
    this.horseMesh.count = horses; this.horseMesh.instanceMatrix.needsUpdate = true;
    if (this.horseMesh.instanceColor) this.horseMesh.instanceColor.needsUpdate = true;
    (this.horseMesh.geometry.getAttribute('aAnim') as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.horseMesh.geometry.getAttribute('aStyle') as THREE.InstancedBufferAttribute).needsUpdate = true;

    this.warhorseMesh.count = warhorses; this.warhorseMesh.instanceMatrix.needsUpdate = true;
    if (this.warhorseMesh.instanceColor) this.warhorseMesh.instanceColor.needsUpdate = true;
    (this.warhorseMesh.geometry.getAttribute('aAnim') as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.warhorseMesh.geometry.getAttribute('aStyle') as THREE.InstancedBufferAttribute).needsUpdate = true;

    this.unitShadows.count = shadows; this.unitShadows.instanceMatrix.needsUpdate = true;

    for (const [im, cnt] of [
      [this.cargoLogMesh, cLogs], [this.cargoSackMesh, cSacks],
      [this.cargoCrateMesh, cCrates], [this.cargoBucketMesh, cBuckets],
      [this.hatStrawMesh, hStraw], [this.hatCapMesh, hCap],
      [this.hatTurbanMesh, hTurban], [this.workToolMesh, wTools],
      [this.beardMesh, aBeards], [this.hairLongMesh, aHairLong], [this.hairBunMesh, aHairBun],
      [this.plumeMesh, aPlumes], [this.pouchMesh, aPouches], [this.scarfMesh, aScarves],
    ] as const) {
      im.count = cnt;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.visible = cnt > 0;
    }

    this.teamDots.count = dots; this.teamDots.instanceMatrix.needsUpdate = true;
    if (this.teamDots.instanceColor) this.teamDots.instanceColor.needsUpdate = true;

    for (const [name, mesh] of this.siegeMeshes) {
      mesh.count = siegeCounts.get(name) || 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  updateProjectiles(dt: number) {
    let a = 0, fa = 0, bo = 0, s = 0, fp = 0;
    this.trailT -= dt;
    const emitTrail = this.trailT <= 0;
    if (emitTrail) this.trailT = 0.045;

    for (const p of this.sim.proj) {
      const k = Math.min(1, p.t / p.dur), kn = Math.min(1, k + 0.03);
      const nx = p.sx + (p.tx - p.sx) * kn, nz = p.sz + (p.tz - p.sz) * kn;
      const arc = p.kind === 'stone' ? 2.8 : p.kind === 'fire' ? 1.8 : p.kind === 'bolt' ? 0.28 : 0.85;
      const ny = p.sy + (this.sim.groundY(p.tx, p.tz) + 0.3 - p.sy) * kn + Math.sin(kn * Math.PI) * arc * Math.min(1.6, p.dur);
      _v.set(nx - p.x, ny - p.y, nz - p.z);
      if (_v.lengthSq() < 1e-8) _v.set(0, -1, 0);
      _m.lookAt(_p.set(0, 0, 0), _v.normalize(), _up);
      _q.setFromRotationMatrix(_m);

      if (p.kind === 'arrow' && a < 200) {
        _m.compose(_p.set(p.x, p.y, p.z), _q, _s.set(1, 1, 1));
        this.arrows.setMatrixAt(a++, _m);
      } else if (p.kind === 'fireArrow' && fa < 120) {
        _m.compose(_p.set(p.x, p.y, p.z), _q, _s.set(1.1, 1.1, 1.1));
        this.fireArrows.setMatrixAt(fa++, _m);
        if (emitTrail) this.particles.emit(p.x, p.y, p.z, 0, 0.25, 0, 0.25, 11, 0.5, 1.0, 0.55, 0.1, 0.85);
      } else if (p.kind === 'bolt' && bo < 64) {
        _m.compose(_p.set(p.x, p.y, p.z), _q, _s.set(1, 1, 1));
        this.bolts.setMatrixAt(bo++, _m);
      } else if (p.kind === 'stone' && s < 40) {
        _euler.set(this.time * 6, this.time * 4, 0);
        _q.setFromEuler(_euler);
        _m.compose(_p.set(p.x, p.y, p.z), _q, _s.set(1.15, 1.15, 1.15));
        this.stones.setMatrixAt(s++, _m);
        if (emitTrail) this.particles.emit(p.x, p.y, p.z, 0, 0.15, 0, 0.32, 16, 1.2, 0.72, 0.66, 0.55, 0.4);
      } else if (p.kind === 'fire' && fp < 48) {
        _m.compose(_p.set(p.x, p.y, p.z), _q, _s.set(1.2, 1.2, 1.2));
        this.firePots.setMatrixAt(fp++, _m);
        if (emitTrail) this.particles.emit(p.x, p.y, p.z, 0, 0.4, 0, 0.34, 19, 0.9, 1.0, 0.48, 0.08, 0.9);
      }
    }
    this.arrows.count = a; this.arrows.instanceMatrix.needsUpdate = true;
    this.fireArrows.count = fa; this.fireArrows.instanceMatrix.needsUpdate = true;
    this.bolts.count = bo; this.bolts.instanceMatrix.needsUpdate = true;
    this.stones.count = s; this.stones.instanceMatrix.needsUpdate = true;
    this.firePots.count = fp; this.firePots.instanceMatrix.needsUpdate = true;
  }

  updateBirds(dt: number) {
    let n = 0;
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      b.a += b.sp * dt;
      const x = b.cx + Math.cos(b.a) * b.r;
      const z = b.cz + Math.sin(b.a) * b.r;
      const flap = 1 + Math.sin(this.time * 4.5 + i * 2.1) * 0.22;
      _p.set(x, b.y + Math.sin(this.time * 0.9 + i) * 0.4, z);
      _q.setFromAxisAngle(_up, -b.a + (b.sp > 0 ? 0 : Math.PI));
      _m.compose(_p, _q, _s.set(1, flap, 1));
      this.birdMesh.setMatrixAt(n++, _m);
    }
    this.birdMesh.count = n;
    this.birdMesh.instanceMatrix.needsUpdate = true;
  }

  updateEffects(dt: number) {
    const P = this.particles, r = Math.random;
    // Fire & pitch flames
    this.burnT -= dt;
    if (this.burnT <= 0) {
      this.burnT = 0.14; let n = 0;
      for (const b of this.sim.B.values()) {
        if ((!b.burn && b.pitchFire <= 0) || n > 14) continue;
        const c = this.sim.center(b);
        if (_v.set(c.x, b.y, c.z).distanceTo(this.camera.position) > 78) continue;
        n++;
        const by = b.pitchFire > 0 ? b.y + 0.3 : b.y + 1.1;
        P.emit(c.x + (r() - 0.5) * 1.1, by + 0.4, c.z + (r() - 0.5) * 1.1, (r() - 0.5) * 0.25, 1.0 + r() * 0.8, (r() - 0.5) * 0.25, 1.3, 38, 2.4, 0.18, 0.17, 0.16, 0.58);
        if (r() < 0.72) {
          P.emit(c.x + (r() - 0.5) * 0.9, by, c.z + (r() - 0.5) * 0.9, (r() - 0.5) * 0.15, 0.9 + r() * 0.6, (r() - 0.5) * 0.15, 0.48, 30, 0.3, 1.0, 0.52 + r() * 0.26, 0.08, 0.92);
        }
      }
    }
    // Campfire sparks & cozy chimney smoke from active bakeries / forges / inns!
    this.smokeT -= dt;
    if (this.smokeT <= 0) {
      this.smokeT = 0.34; let sN = 0;
      for (const b of this.sim.B.values()) {
        if (b.prog < 1 || sN > 14) continue;
        const def = BUILDINGS[b.type];
        if (!def.smoke) continue;
        if (b.type !== 'campfire' && b.present <= 0 && !this.previewMode) continue;
        const c = this.sim.center(b);
        if (_v.set(c.x, b.y, c.z).distanceTo(this.camera.position) > 68) continue;
        sN++;
        if (b.type === 'campfire') {
          P.emit(c.x + (r() - 0.5) * 0.18, b.y + 0.38, c.z + (r() - 0.5) * 0.18, 0.12, 0.75 + r() * 0.4, 0.06, 0.65, 11, 0.2, 1.0, 0.62, 0.14, 0.9);
          P.emit(c.x, b.y + 0.55, c.z, 0.22, 0.6 + r() * 0.25, 0.1, 1.7, 16, 2.2, 0.85, 0.8, 0.72, 0.22);
        } else {
          P.emit(c.x + (r() - 0.5) * 0.3, b.y + def.smoke, c.z + (r() - 0.5) * 0.3, 0.32, 0.55 + r() * 0.25, 0.14, 2.1, 18, 2.4, 0.88, 0.84, 0.78, 0.24);
        }
      }
    }
    // Ambient sunlit desert dust motes drifting across the breeze
    this.dustT -= dt;
    if (this.dustT <= 0 && this.q.maxDist >= 80) {
      this.dustT = 0.22;
      const rx = this.tx + (r() - 0.5) * 32, rz = this.tz + (r() - 0.5) * 32;
      const ry = this.sim.groundY(rx, rz) + 0.3 + r() * 2.4;
      P.emit(rx, ry, rz, 0.9 + r() * 0.7, 0.05 + r() * 0.15, 0.3 + r() * 0.3, 3.2, 22, 1.8, 0.92, 0.81, 0.62, 0.12);
    }
    // Contextual living-human particles: hoof/sprint dust, forge sparks, woodchips, water splashes!
    this.stepFxT -= dt;
    if (this.stepFxT <= 0) {
      this.stepFxT = 0.19;
      let emitted = 0;
      const cam = this.camera.position;
      for (const u of this.sim.U.values()) {
        if (emitted >= 10 || u.mode === 'dead') continue;
        if ((u.x - cam.x) ** 2 + (u.z - cam.z) ** 2 > 2200) continue;
        const def = UNITS[u.type];
        const gy = this.sim.groundY(u.x, u.z);
        if (u.st === 9 && r() < 0.75) {
          // Sparkling turquoise water splash arc tossed onto fire!
          const sf = Math.sin(u.face), cf = Math.cos(u.face);
          P.emit(u.x + sf * 0.45, gy + 0.85, u.z + cf * 0.45, sf * (1.8 + r() * 0.9), 1.3 + r() * 0.5, cf * (1.8 + r() * 0.9), 0.52, 14, 0.6, 0.48, 0.86, 0.98, 0.86);
          emitted++;
        } else if (def.horse && u.mv > 0.2 && r() < 0.55) {
          // Warm desert sand puff behind galloping hooves
          P.emit(u.x + (r() - 0.5) * 0.3, gy + 0.12, u.z + (r() - 0.5) * 0.3, (r() - 0.5) * 0.4, 0.35 + r() * 0.25, (r() - 0.5) * 0.4, 0.72, 17, 1.4, 0.86, 0.74, 0.54, 0.34);
          emitted++;
        } else if (u.mv > 1.25 && r() < 0.35) {
          // Tiny footstep dust under sprinting/fleeing citizens
          P.emit(u.x, gy + 0.08, u.z, (r() - 0.5) * 0.25, 0.25, (r() - 0.5) * 0.25, 0.48, 11, 1.1, 0.88, 0.76, 0.56, 0.26);
          emitted++;
        } else if (u.st === 2 && (u.mode === 'build' || u.mode === 'work') && (u.phase % 1) > 0.55 && r() < 0.32) {
          const sf = Math.sin(u.face), cf = Math.cos(u.face);
          const ht = u.home ? this.sim.B.get(u.home)?.type : undefined;
          if (ht === 'blacksmith' || ht === 'armourer') {
            P.emit(u.x + sf * 0.45, gy + 0.8, u.z + cf * 0.45, (r() - 0.5) * 1.4, 1.2 + r() * 0.8, (r() - 0.5) * 1.4, 0.36, 9, -0.4, 1.0, 0.68, 0.20, 0.95);
          } else if (ht === 'woodcutter') {
            P.emit(u.x + sf * 0.45, gy + 0.75, u.z + cf * 0.45, (r() - 0.5) * 1.1, 0.9 + r() * 0.5, (r() - 0.5) * 1.1, 0.42, 8, 0.0, 0.74, 0.52, 0.28, 0.78);
          } else {
            P.emit(u.x + sf * 0.45, gy + 0.68, u.z + cf * 0.45, (r() - 0.5) * 0.8, 0.65 + r() * 0.4, (r() - 0.5) * 0.8, 0.52, 12, 0.9, 0.84, 0.77, 0.66, 0.42);
          }
          emitted++;
        }
      }
    }
    this.particles.update(dt);
  }

  updateSelection() {
    let n = 0; const sim = this.sim;
    const pulse = 1.18 + Math.sin(this.time * 5) * 0.08;
    for (const id of this.selected) {
      const u = sim.U.get(id); if (!u || u.mode === 'dead' || n >= 500) continue;
      const def = UNITS[u.type];
      const sc = def.role === 'siege' ? 2.6 : def.horse ? 1.6 : pulse;
      _m.compose(_p.set(u.x, sim.groundY(u.x, u.z) + 0.045, u.z), _q.identity(), _s.set(sc, 1, sc));
      this.rings.setMatrixAt(n++, _m);
    }
    this.rings.count = n;
    this.rings.instanceMatrix.needsUpdate = true;

    const b = this.selBuilding ? sim.B.get(this.selBuilding) : null;
    if (b) {
      const r = sim.rect(b), y = b.y + 0.08;
      const a = this.selBoxGeo.getAttribute('position') as THREE.BufferAttribute;
      const c = [[r.x0 - 0.05, r.z0 - 0.05], [r.x1 + 0.05, r.z0 - 0.05], [r.x1 + 0.05, r.z1 + 0.05], [r.x0 - 0.05, r.z1 + 0.05]];
      let i = 0;
      for (let k = 0; k < 4; k++) {
        const p0 = c[k], p1 = c[(k + 1) % 4];
        a.setXYZ(i++, p0[0], y, p0[1]); a.setXYZ(i++, p1[0], y, p1[1]);
      }
      // Corner vertical ticks
      for (let k = 0; k < 4; k++) {
        a.setXYZ(i++, c[k][0], y, c[k][1]); a.setXYZ(i++, c[k][0], y + 0.55, c[k][1]);
      }
      for (; i < 24; i++) a.setXYZ(i, 0, -99, 0);
      a.needsUpdate = true;
      this.selBox.visible = true;
    } else this.selBox.visible = false;

    const team0 = sim.teams[0], kb = sim.keepOf(0);
    if (kb && team0 && this.ring) {
      const c = sim.center(kb);
      this.ring.position.set(c.x, kb.y + 0.25, c.z);
      this.ring.scale.set(team0.territory, 1, team0.territory);
    }
  }

  // ───────────────────────── crisp HiDPI 2D tactical overlay ─────────────────────────
  drawOverlay(dt: number) {
    const c = this.octx, sim = this.sim;
    c.clearRect(0, 0, this.w, this.h);
    if (this.previewMode) return;

    // Ground move/attack pulsing command rings
    for (let i = this.cmdPings.length - 1; i >= 0; i--) {
      const gp = this.cmdPings[i];
      gp.t += dt;
      if (gp.t >= gp.max) { this.cmdPings.splice(i, 1); continue; }
      const k = gp.t / gp.max;
      const p = this.project(gp.x, sim.groundY(gp.x, gp.z) + 0.08, gp.z);
      if (!p.ok) continue;
      c.save();
      c.globalAlpha = 1 - k;
      c.strokeStyle = gp.color;
      c.lineWidth = 2.2;
      c.beginPath();
      c.ellipse(p.sx, p.sy, 6 + k * 24, (6 + k * 24) * 0.55, 0, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    const bar = (sx: number, sy: number, w: number, k: number, col: string) => {
      const kk = Math.max(0, Math.min(1, k));
      c.fillStyle = 'rgba(10,8,6,0.75)';
      c.fillRect(sx - w / 2 - 1, sy - 1, w + 2, 5);
      c.fillStyle = col;
      c.fillRect(sx - w / 2, sy, w * kk, 3);
    };

    let n = 0;
    for (const u of sim.U.values()) {
      if (u.mode === 'dead' || n > 150) continue;
      const sel = this.selected.has(u.id);
      if (!sel && u.hp >= u.maxHp - 0.5 && u.kills < 3) continue;
      const p = this.project(u.x, sim.groundY(u.x, u.z) + (UNITS[u.type].horse ? 1.55 : 1.05), u.z);
      if (!p.ok || p.sx < -24 || p.sx > this.w + 24 || p.sy < -20 || p.sy > this.h + 20) continue;
      n++;
      if (sel || u.hp < u.maxHp - 0.5) {
        const col = u.team === 0 ? '#4ade80' : sim.allied(0, u.team) ? '#60a5fa' : '#f87171';
        bar(p.sx, p.sy, UNITS[u.type].role === 'siege' ? 36 : 22, u.hp / u.maxHp, col);
      }
      if (u.kills >= 3 && (sel || this.dist < 32)) {
        const stars = u.kills >= 12 ? '★★★' : u.kills >= 6 ? '★★' : '★';
        c.font = 'bold 9px sans-serif';
        c.textAlign = 'center';
        c.fillStyle = '#fde047';
        c.fillText(stars, p.sx, p.sy - 3);
      }
    }

    for (const b of sim.B.values()) {
      const sel = b.id === this.selBuilding;
      const scaled = b.ladderUntil > sim.time;
      if (!sel && b.hp >= b.maxHp - 1 && b.prog >= 1 && !scaled) continue;
      const cc = sim.center(b);
      const p = this.project(cc.x, b.y + 2.2, cc.z);
      if (!p.ok || p.sx < -45 || p.sx > this.w + 45) continue;
      if (sel || b.hp < b.maxHp - 1 || b.prog < 1) {
        bar(p.sx, p.sy, 46, b.prog < 1 ? b.prog : b.hp / b.maxHp, b.prog < 1 ? '#facc15' : b.team === 0 ? '#4ade80' : sim.allied(0, b.team) ? '#60a5fa' : '#f87171');
      }
      if (scaled) {
        drawVectorLadder(c, p.sx, p.sy - 4, 10);
      }
    }

    // Floating economy / siege crit popups
    c.font = 'bold 11px Vazirmatn, Tahoma, sans-serif';
    c.textAlign = 'center';
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const fl = this.floats[i];
      fl.t += dt;
      if (fl.t >= fl.max) { this.floats.splice(i, 1); continue; }
      const k = fl.t / fl.max;
      const p = this.project(fl.x, fl.y + k * 1.15, fl.z);
      if (!p.ok) continue;
      c.save();
      c.globalAlpha = k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8;
      c.fillStyle = 'rgba(0,0,0,0.75)';
      c.fillText(fl.text, p.sx + 1, p.sy + 1);
      c.fillStyle = fl.color;
      c.fillText(fl.text, p.sx, p.sy);
      c.restore();
    }

    // Placement tooltip floating above the ghost building
    if (this.ghostTip && this.ghostTip.text) {
      const p = this.project(this.ghostTip.x, sim.groundY(this.ghostTip.x, this.ghostTip.z) + 1.8, this.ghostTip.z);
      if (p.ok) {
        c.save();
        c.font = '600 11px Vazirmatn, Tahoma, sans-serif';
        const tw = c.measureText(this.ghostTip.text).width + 14;
        const bx = Math.min(this.w - tw - 8, Math.max(8, p.sx - tw / 2));
        const by = Math.max(46, p.sy - 26);
        c.fillStyle = this.ghostTip.ok ? 'rgba(18, 28, 18, 0.88)' : 'rgba(65, 16, 16, 0.92)';
        c.strokeStyle = this.ghostTip.ok ? '#4ade80' : '#f87171';
        c.lineWidth = 1;
        roundedRectPath(c, bx, by, tw, 21, 6);
        c.fill(); c.stroke();
        c.fillStyle = this.ghostTip.ok ? '#dcfce7' : '#fee2e2';
        c.textAlign = 'center';
        c.fillText(this.ghostTip.text, bx + tw / 2, by + 14);
        c.restore();
      }
    }

    // Subtle floating golden vector crown marker above the living AI King (crisp path, zero emoji!)
    if (!this.previewMode && sim.teams.length === 1) {
      for (const u of sim.U.values()) {
        if (u.type !== 'king' || u.mode === 'dead') continue;
        const bob = Math.sin(this.time * 2.6) * 0.08;
        const p = this.project(u.x, sim.groundY(u.x, u.z) + 2.02 + bob, u.z);
        if (p.ok && this.dist < 62) {
          c.save();
          c.shadowColor = 'rgba(251, 191, 36, 0.85)';
          c.shadowBlur = 9;
          drawVectorCrown(c, p.sx, p.sy, 13);
          c.restore();
        }
        break;
      }
    }

    // Crisp Persian RTL floating speech/thought bubbles above the King & citizens
    if (this.showBubbles && !this.previewMode && this.bubbles.length > 0) {
      const placedBoxes: { x: number; y: number; w: number; h: number }[] = [];
      for (let i = this.bubbles.length - 1; i >= 0; i--) {
        const b = this.bubbles[i];
        b.t += dt;
        if (b.t >= b.max) { this.bubbles.splice(i, 1); continue; }
        const u = sim.U.get(b.unitId);
        if (u && u.mode !== 'dead') { b.x = u.x; b.z = u.z; }
        const lift = b.isKing ? 2.62 : 1.78;
        const p = this.project(b.x, sim.groundY(b.x, b.z) + lift, b.z);
        if (!p.ok || p.sx < 24 || p.sx > this.w - 24 || p.sy < 38 || p.sy > this.h - 46) continue;
        const fade = b.t < 0.35 ? b.t / 0.35 : b.t > b.max - 0.7 ? Math.max(0, (b.max - b.t) / 0.7) : 1;
        c.save();
        c.direction = 'rtl';
        c.font = b.isKing ? '600 11.5px Vazirmatn, Tahoma, sans-serif' : '500 10.5px Vazirmatn, Tahoma, sans-serif';
        const lineText = b.text;
        const iconPad = b.isKing ? 18 : 0;
        const tw = Math.min(252, c.measureText(lineText).width + 20 + iconPad);
        const th = b.isKing ? 26 : 22;
        const bx = Math.min(this.w - tw - 10, Math.max(10, p.sx - tw / 2));
        const by = Math.max(14, p.sy - th - 6);
        // Overlap culling so bubbles never pile up over the scenery
        if (placedBoxes.some((o) => bx < o.x + o.w + 6 && bx + tw + 6 > o.x && by < o.y + o.h + 4 && by + th + 4 > o.y)) {
          c.restore();
          continue;
        }
        placedBoxes.push({ x: bx, y: by, w: tw, h: th });
        c.globalAlpha = fade * (b.isKing ? 0.96 : 0.86);
        c.fillStyle = b.isKing ? 'rgba(28, 18, 9, 0.88)' : 'rgba(15, 13, 10, 0.72)';
        c.strokeStyle = b.isKing ? 'rgba(245, 196, 81, 0.82)' : 'rgba(255, 240, 210, 0.28)';
        c.lineWidth = b.isKing ? 1.25 : 0.9;
        roundedRectPath(c, bx, by, tw, th, th / 2);
        c.fill();
        c.stroke();
        // Tiny speech pointer triangle
        const px = Math.min(bx + tw - 10, Math.max(bx + 10, p.sx));
        c.beginPath();
        c.moveTo(px - 4, by + th - 0.5);
        c.lineTo(px + 4, by + th - 0.5);
        c.lineTo(px, by + th + 5);
        c.closePath();
        c.fill();
        if (b.isKing) {
          drawVectorCrown(c, bx + tw - 14, by + th / 2 - 0.5, 10);
        }
        c.fillStyle = b.isKing ? '#fef3c7' : '#f5ece0';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(lineText, bx + (tw - iconPad) / 2, by + th / 2 + 0.5, tw - 14 - iconPad);
        c.restore();
      }
    }

    // Advance radar alert pings
    for (let i = this.mapPings.length - 1; i >= 0; i--) {
      this.mapPings[i].t += dt;
      if (this.mapPings[i].t >= this.mapPings[i].max) this.mapPings.splice(i, 1);
    }
  }

  // ───────────────────────── enhanced minimap with roads + radar pings ─────────────────────────
  drawMinimap(ctx: CanvasRenderingContext2D, size: number) {
    const sim = this.sim, N = sim.N, m = sim.map;
    if (!this.minimapBase || this.minimapV !== sim.mV || this.minimapBase.width !== N) {
      const cv = this.minimapBase || document.createElement('canvas');
      cv.width = cv.height = N;
      const x = cv.getContext('2d')!, img = x.createImageData(N, N);
      for (let z = 0; z < N; z++) for (let xx = 0; xx < N; xx++) {
        const ti = z * N + xx, t = m.t[ti], col = MINIMAP_COLORS[t];
        const v = parseInt(col.slice(1), 16);
        const sh = 0.78 + (m.h[z * (N + 1) + xx] + 1) * 0.068;
        let r = ((v >> 16) & 255) * sh, g = ((v >> 8) & 255) * sh, b = (v & 255) * sh;
        if (m.road[ti] > 70) {
          const rk = (m.road[ti] / 255) * 0.42;
          r = r * (1 - rk) + 168 * rk; g = g * (1 - rk) + 132 * rk; b = b * (1 - rk) + 86 * rk;
        }
        const i = ti * 4;
        img.data[i] = Math.min(255, r); img.data[i + 1] = Math.min(255, g); img.data[i + 2] = Math.min(255, b); img.data[i + 3] = 255;
      }
      x.putImageData(img, 0, 0);
      this.minimapBase = cv; this.minimapV = sim.mV;
    }
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.minimapBase, 0, 0, size, size);
    const k = size / N;
    for (const b of sim.B.values()) {
      ctx.fillStyle = '#' + TEAM_COLORS[b.team].toString(16).padStart(6, '0');
      const d = BUILDINGS[b.type].fp;
      ctx.fillRect(b.x * k, b.z * k, Math.max(1.8, d[0] * k), Math.max(1.8, d[1] * k));
    }
    for (const u of sim.U.values()) {
      if (u.mode === 'dead') continue;
      if (UNITS[u.type].role === 'civil' && u.team !== 0) continue;
      ctx.fillStyle = u.team === 0 ? '#a8e8ff' : '#' + TEAM_COLORS[u.team].toString(16).padStart(6, '0');
      ctx.fillRect(u.x * k - 1, u.z * k - 1, 2.2, 2.2);
    }
    // Pulsing red attack alert radar rings!
    for (const mp of this.mapPings) {
      const ph = (mp.t * 1.6) % 1;
      ctx.strokeStyle = `rgba(255, 82, 82, ${1 - ph})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(mp.x * k, mp.z * k, 2 + ph * 14, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Camera view trapezoid
    ctx.strokeStyle = 'rgba(255,245,210,0.92)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    let started = false;
    for (const [cx, cy] of corners) {
      const g = this.groundAtNdc(cx, cy);
      if (!g) continue;
      const px = Math.max(0, Math.min(size, g.x * k)), pz = Math.max(0, Math.min(size, g.z * k));
      if (!started) { ctx.moveTo(px, pz); started = true; } else ctx.lineTo(px, pz);
    }
    ctx.closePath();
    ctx.stroke();
  }

  groundAtNdc(nx: number, ny: number) {
    const r = this.canvas.getBoundingClientRect();
    return this.groundAt(r.left + ((nx + 1) / 2) * r.width, r.top + ((1 - ny) / 2) * r.height);
  }
  dispose() {
    this.unsub?.();
    if (this.onCtxLost) this.canvas.removeEventListener('webglcontextlost', this.onCtxLost, false);
    if (this.onCtxRestored) this.canvas.removeEventListener('webglcontextrestored', this.onCtxRestored, false);
    this.disposeWorldMeshes();
    for (const o of [
      this.skyMesh, this.arrows, this.fireArrows, this.bolts, this.stones,
      this.firePots, this.unitShadows, this.teamDots, this.rings, this.selBox, this.birdMesh,
      this.cargoLogMesh, this.cargoSackMesh, this.cargoCrateMesh, this.cargoBucketMesh,
      this.hatStrawMesh, this.hatCapMesh, this.hatTurbanMesh, this.workToolMesh,
      this.beardMesh, this.hairLongMesh, this.hairBunMesh, this.plumeMesh, this.pouchMesh, this.scarfMesh,
      this.lanternMesh,
    ]) {
      if (o) { this.scene.remove(o); disposeMesh(o); }
    }
    this.lanternTex?.dispose();
    this.lanternTex = null;
    this.lanternMat = null;
    this.lanternMesh = null;
    this.particles.dispose();
    if (this.flagEntry) {
      this.flagEntry.geo.dispose();
      for (const m of this.flagEntry.mats) m.dispose();
    }
    for (const set of this.ghostMats.values()) {
      for (const m of set.good) m.dispose();
      for (const m of set.bad) m.dispose();
    }
    this.ghostMats.clear();
    this.contactShadowTex?.dispose();
    this.contactShadowTex = null;
    this.pmremRT?.dispose();
    this.pmremRT = null;
    this.scene.environment = null;
    this.animMat?.dispose();
    this.depthMat?.dispose();
    this.sun.shadow.map?.dispose();
    this.renderer.dispose();
  }
}

function mergeMany(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vc = 0, ic = 0;
  for (const g of list) { vc += g.getAttribute('position').count; ic += g.index ? g.index.count : g.getAttribute('position').count; }
  const pos = new Float32Array(vc * 3), nrm = new Float32Array(vc * 3), hasCol = !!list[0].getAttribute('color');
  const col = hasCol ? new Float32Array(vc * 3) : null;
  const idx = new Uint32Array(ic);
  let vo = 0, io = 0;
  for (const g of list) {
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), c = g.getAttribute('color');
    pos.set(p.array as Float32Array, vo * 3);
    if (n) nrm.set(n.array as Float32Array, vo * 3);
    if (col && c) col.set(c.array as Float32Array, vo * 3);
    if (g.index) {
      const a = g.index.array;
      for (let i = 0; i < a.length; i++) idx[io++] = a[i] + vo;
    } else {
      for (let i = 0; i < p.count; i++) idx[io++] = i + vo;
    }
    vo += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

export type { Building };
