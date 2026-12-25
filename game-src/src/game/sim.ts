import { lifeEffects, readPlatformScore } from './platform';
import {
  BUILDINGS, FERTILITY, FOODS, RATIONS, RES, RES_INFO, START_STOCK, TAX_LEVELS, T, UNITS,
  emptyStock, SAVE_VERSION, PERSONALITIES,
} from './data';
import type { BDef, Cost, Personality, Res, Stock } from './data';
import { GameMap, generateMap } from './map';
import { PathFinder } from './path';

export type Rel = 'war' | 'peace' | 'trade' | 'ally';
export type Stance = 'aggressive' | 'defensive' | 'hold';

export interface Building {
  id: number; type: string; team: number; x: number; z: number; turn: number; y: number;
  hp: number; maxHp: number; prog: number;
  workers: number[]; cyc: number; present: number; builders: number; status: string;
  cd: number; ladderUntil: number; site: number; fert: number; shut: boolean;
  queue: { type: string; t: number; total?: number }[];
  burn: number; pitchFire: number; door: number;
}
export type Mode = 'idle' | 'wander' | 'build' | 'work' | 'carry' | 'extinguish' | 'flee' | 'move' | 'attack' | 'dead';
export interface Unit {
  id: number; type: string; team: number; x: number; z: number; hp: number; maxHp: number; face: number; mode: Mode;
  path: number[]; pi: number; home: number; cargo: Partial<Stock> | null; tgtU: number; tgtB: number;
  order: 'guard' | 'move' | 'amove' | 'retreat'; stance: Stance; ox: number; oz: number;
  cd: number; scan: number; repath: number; wait: number;
  phase: number; deadT: number; st: number; mv: number; fleeT: number;
  sel?: boolean; armorBonus: number; kills: number; ladderCd: number; atkT: number;
  hitT: number; socialT: number; socialU: number; lane: number;
}
export interface Team {
  id: number; name: string; human: boolean; color: number; res: Stock;
  popularity: number; tax: number; ration: number; keep: number;
  alive: boolean; rel: Record<number, Rel>; favor: Record<number, number>; territory: number;
  personality?: Personality; ai: any;
  hunger: number; thirst: boolean; immAcc: number; emAcc: number;
  deaths: number; kills: number; penalty: number; penaltyT: number;
}
export interface PopParts {
  base: number; tax: number; ration: number; variety: number; civic: number;
  ale: number; defense: number; water: number; hunger: number; housing: number; penalty: number; wealth: number; life: number;
}
export interface Stats {
  housing: number; peasants: number; army: number; cap: Stock; popBonus: number; towers: number;
  variety: number; idle: number; jobsOpen: number; foodTotal: number; foodRate: number;
  income: number; wages: number; buildings: number; strength: number; targetPop: number;
  popParts: PopParts; hasAleBonus: boolean;
}
export interface Proj {
  x: number; y: number; z: number; sx: number; sy: number; sz: number; tx: number; tz: number;
  t: number; dur: number; kind: 'arrow' | 'fireArrow' | 'bolt' | 'stone' | 'fire';
  dmg: number; team: number; tgtU: number; tgtB: number; splash: number; mul: number; pierce: number;
}
export type SimEvent = {
  type: 'hit' | 'shot' | 'die' | 'build' | 'destroy' | 'horn' | 'msg' | 'stone' | 'fire' | 'trap' | 'float' | 'alert' | 'victory' | 'defeat';
  x: number; z: number; team?: number; kind?: string; text?: string; color?: string;
};
export interface LogEntry { t: number; msg: string; kind: 'info' | 'warn' | 'good' | 'bad'; team: number }

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];

export interface NewGameOpts { seed: number; size: number; enemies: number; diff: number; personalities?: Personality[] }

export class Sim {
  map!: GameMap; N = 0; teams: Team[] = []; B = new Map<number, Building>(); U = new Map<number, Unit>();
  occ!: Int32Array; tb!: Uint8Array; treeAt!: Int32Array; lock!: Uint8Array;
  time = 0; tod = 0.38; nextId = 1; speed = 1; paused = false; proj: Proj[] = []; log: LogEntry[] = [];
  bV = 1; tV = 1; mV = 1; state: 'playing' | 'won' | 'lost' = 'playing';
  listeners: ((e: SimEvent) => void)[] = [];
  pf!: PathFinder; st: Stats[] = []; priceMult: Record<string, number> = {};
  tickT = 0; hashT = 0; hash = new Map<number, number[]>();
  eventT = 150; droughtT = 0; jobT = 0; alertCd = 0;
  opts!: NewGameOpts; hooks: ((sim: Sim, dt: number) => void)[] = [];
  playedSeconds = 0; savedAt = 0; diff = 1;

  // ───────────────────────── creation ─────────────────────────
  static create(o: NewGameOpts): Sim {
    const s = new Sim(); s.opts = o; s.diff = o.diff;
    const n = 1 + o.enemies; s.map = generateMap(o.size, o.seed, n); s.N = o.size;
    s.initGrids();
    const pers = Object.keys(PERSONALITIES) as Personality[];
    for (let i = 0; i < n; i++) {
      const res = emptyStock();
      const mult = i === 0 ? 1 : o.diff === 0 ? 0.8 : o.diff === 2 ? 1.25 : 1;
      for (const [k, v] of Object.entries(START_STOCK)) res[k as Res] = Math.round((v as number) * mult);
      const p = o.personalities?.[i - 1] ?? pers[(o.seed + i * 3) % pers.length];
      const solo = o.enemies === 0;
      const t: Team = {
        id: i, name: i === 0 ? (solo ? 'قلمرو خورشید' : 'شما') : PERSONALITIES[p].lord, human: i === 0, color: i, res,
        popularity: solo ? 64 : 58, tax: 2, ration: 2, keep: 0, alive: true, rel: {}, favor: {},
        territory: solo ? 34 : 26, personality: i === 0 ? undefined : p, ai: {},
        hunger: 0, thirst: false, immAcc: 0, emAcc: 0, deaths: 0, kills: 0, penalty: 0, penaltyT: 0,
      };
      s.teams.push(t);
    }
    for (const a of s.teams) for (const b of s.teams) if (a.id !== b.id) { a.rel[b.id] = 'war'; a.favor[b.id] = 22; }
    for (let i = 0; i < n; i++) s.setupStart(i);
    for (const k of Object.keys(RES_INFO)) s.priceMult[k] = 1;
    s.tod = 0.36;
    for (let i = 0; i < n; i++) s.calcStats(i);
    if (o.enemies === 0) {
      s.say('سلطان فرهاد شاه بر تخت مرکزی قلمرو خورشید نشست؛ مردم خودجوش ساخت شهر را آغاز کردند.', 'good', 0);
    } else {
      s.say('به LaLaMoz Crusader خوش آمدید! چوب‌بری و مزرعه بسازید و قلعه را مستحکم کنید.', 'good', 0);
    }
    return s;
  }

  /** Creates a lush scenic showcase world for the live orbiting 3D title screen. */
  static createShowcase(seed = 4242): Sim {
    const s = Sim.create({ seed, size: 72, enemies: 1, diff: 1 });
    const st = s.map.starts[0];
    const tryP = (type: string, dx: number, dz: number, turn = 0) => {
      const x = st.x + dx, z = st.z + dz;
      if (s.canPlace(0, type, x, z, turn, true).ok) s.placeRaw(0, type, x, z, turn, true);
    };
    tryP('market', -1, 5, 0);
    tryP('mill', 6, -4, 1);
    tryP('bakery', 6, 1, 0);
    tryP('barracks', -7, 3, 0);
    tryP('mercenary', -7, -5, 0);
    tryP('chapel', 3, -5, 0);
    tryP('well', 0, -4, 0);
    tryP('garden', 3, 5, 0);
    tryP('stockpile', 4, 2, 0);
    tryP('stockpile', 3, 3, 0);
    tryP('granary', -4, 2, 0);
    // Decorative partial wall & towers
    tryP('roundtower', -10, -8, 0);
    tryP('lookout', 9, -7, 0);
    tryP('gate', -1, 9, 0);
    for (let dx = -7; dx <= 8; dx++) {
      if (dx >= -1 && dx <= 1) continue;
      tryP('wall', dx, 9, 0);
    }
    tryP('turret', -8, 9, 0);
    tryP('turret', 9, 9, 0);
    // Some knights & archers patrolling
    s.spawnUnit('knight', 0, st.x - 1, st.z + 12);
    s.spawnUnit('cavalry', 0, st.x + 2, st.z + 12);
    s.spawnUnit('swordsman', 0, st.x - 3, st.z + 11);
    s.spawnUnit('archer', 0, st.x + 4, st.z + 11);
    s.spawnUnit('catapult', 0, st.x + 7, st.z + 12);
    // Assign mill worker so windmill spins in showcase!
    s.assignJobs(0);
    s.calcStats(0);
    return s;
  }

  initGrids() {
    const N = this.N;
    this.occ = new Int32Array(N * N);
    this.tb = new Uint8Array(N * N);
    this.treeAt = new Int32Array(N * N);
    this.lock = new Uint8Array((N + 1) * (N + 1));
    this.pf = new PathFinder(N);
    for (let i = 0; i < N * N; i++) {
      const t = this.map.t[i];
      this.tb[i] = t === T.Water || t === T.Cliff ? 1 : 0;
    }
    this.map.trees.forEach((tr, i) => {
      if (tr.wood > 0) this.treeAt[Math.floor(tr.z) * N + Math.floor(tr.x)] = i + 1;
    });
  }

  setupStart(i: number) {
    const s = this.map.starts[i], t = this.teams[i];
    const keep = this.placeRaw(i, 'keep', s.x - 1, s.z - 1, 0, true)!;
    t.keep = keep.id;
    // Iconic Stronghold Crusader campfire right in front of the keep!
    this.placeRaw(i, 'campfire', s.x, s.z + 3, 0, true);
    this.placeRaw(i, 'hovel', s.x + 3, s.z - 1, 0, true);
    this.placeRaw(i, 'hovel', s.x - 5, s.z - 1, 0, true);
    // Multiple stockpile decks & granary bins so real 3D resource piles show immediately!
    this.placeRaw(i, 'stockpile', s.x + 3, s.z + 2, 0, true);
    this.placeRaw(i, 'stockpile', s.x + 4, s.z + 2, 0, true);
    this.placeRaw(i, 'stockpile', s.x + 3, s.z + 3, 0, true);
    this.placeRaw(i, 'granary', s.x - 3, s.z + 2, 0, true);
    this.placeRaw(i, 'granary', s.x - 4, s.z + 2, 0, true);
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      this.spawnUnit('peasant', i, s.x + 0.5 + Math.cos(a) * 1.4, s.z + 3.5 + Math.sin(a) * 1.4);
    }
    // Starter garrison (2 archers + 2 spearmen) for every lord — fair & immediately fun!
    this.spawnUnit('archer', i, s.x - 1.5, s.z + 4.8);
    this.spawnUnit('archer', i, s.x + 2.5, s.z + 4.8);
    this.spawnUnit('spearman', i, s.x - 0.5, s.z + 5.3);
    this.spawnUnit('spearman', i, s.x + 1.5, s.z + 5.3);
    if (this.opts.enemies === 0 && i === 0) {
      // Physical AI King strolling the royal keep plaza
      this.spawnUnit('king', i, s.x + 0.5, s.z + 2.35);
    }
  }

  /** Hold a royal festival in the central plaza: costs gold (+ bread/ale if stocked), lifts morale! */
  hostFestival(team = 0): boolean {
    const t = this.teams[team];
    if (!t || !t.alive) return false;
    const cost = 90;
    if (t.res.gold < cost) return false;
    t.res.gold -= cost;
    if (t.res.ale >= 4) t.res.ale -= 4;
    if (t.res.bread >= 6) t.res.bread -= 6;
    t.penalty = Math.max(-16, t.penalty - 8); // negative penalty acts as festive morale uplift!
    t.penaltyT = Math.max(t.penaltyT, 65);
    t.popularity = Math.min(100, t.popularity + 10);
    const keep = this.B.get(t.keep);
    const kx = keep ? keep.x + 1.5 : this.N * 0.5;
    const kz = keep ? keep.z + 4.0 : this.N * 0.5;
    this.emit({ type: 'float', x: kx, z: kz, text: 'جشن سلطنتی! (+۱۰ رضایت)', color: '#fde047' });
    this.emit({ type: 'build', x: kx, z: kz, team, kind: 'festival' });
    this.say('جشن بزرگ سلطنتی در میدان مرکزی برگزار شد! شادی در سراسر شهر پیچید.', 'good', team);
    return true;
  }

  // ───────────────────────── events / log ─────────────────────────
  on(f: (e: SimEvent) => void) { this.listeners.push(f); return () => { this.listeners = this.listeners.filter((x) => x !== f); }; }
  emit(e: SimEvent) { for (const l of this.listeners) l(e); }
  say(msg: string, kind: LogEntry['kind'] = 'info', team = 0) {
    this.log.push({ t: this.time, msg, kind, team });
    if (this.log.length > 60) this.log.shift();
    if (team === 0) this.emit({ type: 'msg', x: 0, z: 0, kind });
  }

  // ───────────────────────── geometry helpers ─────────────────────────
  dims(def: BDef, turn: number): [number, number] { return turn & 1 ? [def.fp[1], def.fp[0]] : [def.fp[0], def.fp[1]]; }
  rect(b: Building) { const d = this.dims(BUILDINGS[b.type], b.turn); return { x0: b.x, z0: b.z, x1: b.x + d[0], z1: b.z + d[1] }; }
  center(b: Building) { const r = this.rect(b); return { x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 }; }
  rectDist(b: Building, x: number, z: number) {
    const r = this.rect(b);
    const dx = Math.max(r.x0 - x, 0, x - r.x1), dz = Math.max(r.z0 - z, 0, z - r.z1);
    return Math.hypot(dx, dz);
  }
  hostile(a: number, b: number) { return a !== b && this.teams[a]?.rel[b] === 'war'; }
  allied(a: number, b: number) { return a === b || this.teams[a]?.rel[b] === 'ally'; }
  keepOf(team: number) { return this.B.get(this.teams[team]?.keep); }
  groundY(x: number, z: number) { return this.map.hAt(x, z); }

  // ───────────────────────── placement ─────────────────────────
  canPlace(team: number, type: string, x: number, z: number, turn: number, free = false): { ok: boolean; reason?: string } {
    const def = BUILDINGS[type]; if (!def) return { ok: false, reason: 'نامعتبر' };
    const [w, d] = this.dims(def, turn), N = this.N, m = this.map, t = this.teams[team];
    if (x < 1 || z < 1 || x + w > N - 1 || z + d > N - 1) return { ok: false, reason: 'خارج از نقشه' };
    if (!free && !this.canAfford(team, def.cost)) return { ok: false, reason: 'منابع کافی نیست' };
    const kb = this.B.get(t.keep);
    if (!free && kb) {
      const c = this.center(kb);
      if (Math.hypot(x + w / 2 - c.x, z + d / 2 - c.z) > t.territory) return { ok: false, reason: 'خارج از قلمرو (در حکومت گسترش دهید)' };
    }
    for (const o of this.teams) if (o.id !== team && o.alive) {
      const ok = this.B.get(o.keep);
      if (ok) {
        const c = this.center(ok);
        if (Math.hypot(x + w / 2 - c.x, z + d / 2 - c.z) < 13) return { ok: false, reason: 'نزدیک قلعه دشمن' };
      }
    }
    let mn = 99, mx = -99, fert = 0;
    for (let zz = z; zz < z + d; zz++) for (let xx = x; xx < x + w; xx++) {
      const i = zz * N + xx, tt = m.t[i];
      if (this.tb[i] || tt === T.Rock || tt === T.Iron) return { ok: false, reason: 'زمین ساختنی نیست' };
      if (this.treeAt[i]) return { ok: false, reason: 'درخت مانع است' };
      const o = this.occ[i];
      if (o) {
        const ob = this.B.get(o);
        if (!(type === 'drawbridge' && ob && ob.type === 'moat' && ob.team === team)) return { ok: false, reason: 'اشغال شده' };
      }
      fert += FERTILITY[tt];
    }
    for (let zz = z; zz <= z + d; zz++) for (let xx = x; xx <= x + w; xx++) {
      const h = m.h[m.vi(xx, zz)]; mn = Math.min(mn, h); mx = Math.max(mx, h);
    }
    const maxSlope = ['wall', 'moat', 'trap', 'pitch', 'stairs'].includes(def.kind) ? 1.05 : 0.72;
    if (mx - mn > maxSlope) return { ok: false, reason: 'شیب زمین زیاد است' };
    fert /= w * d;
    const cx = x + w / 2, cz = z + d / 2, rc = def.recipe?.site;
    if (rc === 'trees' && !m.trees.some((tr) => tr.wood > 0 && Math.hypot(tr.x - cx, tr.z - cz) < 12.5)) return { ok: false, reason: 'درختی در شعاع ۱۲ نیست' };
    if (rc === 'rock' && this.findDeposit(cx, cz, T.Rock, 5.5 + w / 2) < 0) return { ok: false, reason: 'کنار صخره سنگی بسازید' };
    if (rc === 'iron' && this.findDeposit(cx, cz, T.Iron, 5.5 + w / 2) < 0) return { ok: false, reason: 'کنار رگه آهن بسازید' };
    if (rc === 'fertile' && fert < 0.5) return { ok: false, reason: 'روی زمین سبز/واحه بسازید' };
    return { ok: true };
  }

  canAfford(team: number, cost: Cost) {
    const r = this.teams[team].res;
    for (const k in cost) if ((r[k as Res] ?? 0) < ((cost as Record<string, number>)[k] ?? 0)) return false;
    return true;
  }
  pay(team: number, cost: Cost, sign = -1) {
    const r = this.teams[team].res;
    for (const k in cost) r[k as Res] = Math.max(0, (r[k as Res] ?? 0) + sign * ((cost as Record<string, number>)[k] ?? 0));
  }
  findDeposit(cx: number, cz: number, type: T, rad: number): number {
    const m = this.map; let best = -1, bd = 1e9;
    for (let z = Math.floor(cz - rad); z <= cz + rad; z++) for (let x = Math.floor(cx - rad); x <= cx + rad; x++) {
      if (!m.inb(x, z)) continue;
      const i = m.idx(x, z);
      if (m.t[i] !== type || m.dep[i] <= 0) continue;
      const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
      if (d <= rad && d < bd) { bd = d; best = i; }
    }
    return best;
  }
  place(team: number, type: string, x: number, z: number, turn: number): Building | null {
    const ck = this.canPlace(team, type, x, z, turn);
    if (!ck.ok) { if (team === 0) this.say(ck.reason || 'نمی‌توان ساخت', 'warn', team); return null; }
    this.pay(team, BUILDINGS[type].cost);
    return this.placeRaw(team, type, x, z, turn, false);
  }
  placeRaw(team: number, type: string, x: number, z: number, turn: number, done: boolean): Building | null {
    const def = BUILDINGS[type], [w, d] = this.dims(def, turn), N = this.N, m = this.map;
    for (let zz = z; zz < z + d; zz++) for (let xx = x; xx < x + w; xx++) {
      const o = this.occ[zz * N + xx];
      if (o) { const ob = this.B.get(o); if (ob && ob.type === 'moat') this.removeBuilding(ob, false); }
      const ti = this.treeAt[zz * N + xx];
      if (ti) { m.trees[ti - 1].wood = 0; this.treeAt[zz * N + xx] = 0; this.tV++; }
    }
    let sum = 0, n = 0, ls = 0, ln = 0;
    for (let zz = z; zz <= z + d; zz++) for (let xx = x; xx <= x + w; xx++) {
      const v = m.vi(xx, zz); sum += m.h[v]; n++;
      if (this.lock[v]) { ls += m.h[v]; ln++; }
    }
    const y = ln ? ls / ln : sum / n;
    for (let zz = z; zz <= z + d; zz++) for (let xx = x; xx <= x + w; xx++) {
      const v = m.vi(xx, zz);
      if (!this.lock[v]) { m.h[v] = y; this.lock[v] = 1; }
    }
    this.mV++;
    let fert = 0;
    for (let zz = z; zz < z + d; zz++) for (let xx = x; xx < x + w; xx++) fert += FERTILITY[m.t[zz * N + xx]];
    fert /= w * d;
    const b: Building = {
      id: this.nextId++, type, team, x, z, turn, y,
      hp: done ? def.hp : Math.max(10, def.hp * 0.08), maxHp: def.hp, prog: done ? 1 : 0,
      workers: [], cyc: 0, present: 0, builders: 0, status: '', cd: 0, ladderUntil: 0,
      site: -1, fert, shut: false, queue: [], burn: 0, pitchFire: 0, door: -1,
    };
    this.B.set(b.id, b);
    for (let zz = z; zz < z + d; zz++) for (let xx = x; xx < x + w; xx++) this.occ[zz * N + xx] = b.id;
    if (done) b.door = this.doorOf(b);
    this.bV++;
    return b;
  }
  removeBuilding(b: Building, refund: boolean) {
    const def = BUILDINGS[b.type], [w, d] = this.dims(def, b.turn), N = this.N;
    for (let zz = b.z; zz < b.z + d; zz++) for (let xx = b.x; xx < b.x + w; xx++) if (this.occ[zz * N + xx] === b.id) this.occ[zz * N + xx] = 0;
    for (const uid of b.workers) {
      const u = this.U.get(uid);
      if (u && u.home === b.id) { u.home = 0; if (u.mode === 'work' || u.mode === 'carry') { u.mode = 'idle'; u.path = []; } }
    }
    for (const u of this.U.values()) if (u.mode === 'build' && u.tgtB === b.id) { u.mode = 'idle'; u.tgtB = 0; u.path = []; }
    if (refund) {
      this.pay(b.team, scaleCost(def.cost, 0.5 * b.prog), 1);
      for (const q of b.queue) this.pay(b.team, UNITS[q.type]?.cost || {}, 1);
    }
    this.B.delete(b.id); this.bV++;
  }
  demolish(team: number, id: number) {
    const b = this.B.get(id); if (!b || b.team !== team || b.type === 'keep') return false;
    this.removeBuilding(b, true); this.emit({ type: 'destroy', x: b.x, z: b.z, kind: 'quiet' }); return true;
  }
  repair(team: number, id: number) {
    const b = this.B.get(id); if (!b || b.team !== team || b.prog < 1 || b.hp >= b.maxHp - 1) return false;
    const def = BUILDINGS[b.type], missing = 1 - b.hp / b.maxHp;
    const cost: Cost = def.cost.stone
      ? { stone: Math.max(1, Math.round(def.cost.stone * 0.5 * missing)) }
      : { wood: Math.max(1, Math.round((def.cost.wood || 8) * 0.5 * missing)) };
    if (!this.canAfford(team, cost)) { this.say('منابع تعمیر کافی نیست', 'warn', team); return false; }
    this.pay(team, cost); b.hp = b.maxHp; b.burn = 0;
    this.emit({ type: 'build', x: b.x, z: b.z });
    return true;
  }
  ignitePitch(x: number, z: number, radius = 2.2) {
    let any = false;
    for (const b of this.B.values()) {
      if (b.type !== 'pitchditch' || b.prog < 1 || b.pitchFire > 0) continue;
      if (Math.hypot(b.x + 0.5 - x, b.z + 0.5 - z) <= radius) {
        b.pitchFire = 14;
        any = true;
      }
    }
    if (any) { this.bV++; this.emit({ type: 'fire', x, z }); }
    return any;
  }
  expand(team: number) {
    const t = this.teams[team], lvl = Math.round((t.territory - 26) / 5), cost = 240 * (lvl + 1);
    if (lvl >= 5) { this.say('قلمرو به بیشینه رسیده است', 'warn', team); return false; }
    if (t.res.gold < cost) { this.say(`برای گسترش قلمرو ${cost} طلا لازم است`, 'warn', team); return false; }
    t.res.gold -= cost; t.territory += 5;
    this.say('قلمرو شما گسترش یافت!', 'good', team);
    return true;
  }

  // ───────────────────────── units ─────────────────────────
  spawnUnit(type: string, team: number, x: number, z: number): Unit {
    const d = UNITS[type];
    const id = this.nextId++;
    // Deterministic personal walking lane offset (-0.18..+0.18) prevents single-file ghost stacks
    const lane = (((id * 2654435761) >>> 0) % 1000 / 999 - 0.5) * 0.36;
    const u: Unit = {
      id, type, team, x, z, hp: d.hp, maxHp: d.hp, face: Math.random() * 6.28,
      mode: 'idle', path: [], pi: 0, home: 0, cargo: null, tgtU: 0, tgtB: 0,
      order: 'guard', stance: 'aggressive', ox: x, oz: z, cd: 0, scan: Math.random() * 0.5,
      repath: 0, wait: Math.random() * 3, phase: Math.random(), deadT: 0, st: 0, mv: 0,
      fleeT: 0, armorBonus: 0, kills: 0, ladderCd: 0, atkT: 0,
      hitT: 0, socialT: 0, socialU: 0, lane,
    };
    this.U.set(u.id, u);
    return u;
  }
  doorOf(b: Building): number {
    const r = this.rect(b), N = this.N, kb = this.keepOf(b.team), c = kb ? this.center(kb) : { x: N / 2, z: N / 2 };
    let best = -1, bd = 1e9;
    for (let z = r.z0 - 1; z <= r.z1; z++) for (let x = r.x0 - 1; x <= r.x1; x++) {
      if (x < 0 || z < 0 || x >= N || z >= N) continue;
      if (x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1) continue;
      const i = z * N + x; if (this.tb[i] || this.occ[i]) continue;
      const dd = Math.hypot(x + 0.5 - c.x, z + 0.5 - c.z) + ((x < r.x0 || x >= r.x1) && (z < r.z0 || z >= r.z1) ? 3 : 0);
      if (dd < bd) { bd = dd; best = i; }
    }
    return best;
  }
  doorPos(b: Building) {
    if (b.door < 0 || this.occ[b.door]) b.door = this.doorOf(b);
    const N = this.N;
    return b.door < 0 ? this.center(b) : { x: (b.door % N) + 0.5, z: Math.floor(b.door / N) + 0.5 };
  }
  /** Smooth shortest-arc angular turn eliminating robotic 1-frame facing snaps. */
  private turnToward(u: Unit, tx: number, tz: number, dt: number, rate = 11) {
    const dx = tx - u.x, dz = tz - u.z;
    if (dx * dx + dz * dz < 1e-6) return;
    let df = Math.atan2(dx, dz) - u.face;
    while (df > Math.PI) df -= 6.2831853;
    while (df < -Math.PI) df += 6.2831853;
    u.face += df * Math.min(1, dt * rate);
  }
  /** Admissible road-aware terrain movement cost (min = 1.0 on main roads so A* stays optimal). */
  costFn(team: number, wallClimb = false) {
    const tb = this.tb, occ = this.occ, B = this.B, now = this.time, rel = this.teams[team].rel;
    const road = this.map.road, mt = this.map.t;
    return (i: number) => {
      if (tb[i]) return Infinity;
      const id = occ[i];
      if (!id) {
        const rv = road[i];
        if (rv > 70) return 1.0;
        if (rv > 35) return 1.14;
        const t = mt[i];
        return t === T.Rock || t === T.Iron ? 1.38 : 1.28;
      }
      const b = B.get(id); if (!b) return 1.28;
      const k = BUILDINGS[b.type].kind;
      if (k === 'trap' || k === 'pitch') return b.pitchFire > 0 ? 12 : 1.2;
      if (b.team === team || rel[b.team] === 'ally') return k === 'gate' || k === 'bridge' || k === 'stairs' ? 1.12 : Infinity;
      if (rel[b.team] !== 'war') return Infinity;
      if (k === 'wall' && (b.ladderUntil > now || wallClimb)) return 2.4;
      return k === 'wall' ? 28 : k === 'gate' || k === 'bridge' ? 15 : k === 'moat' ? 11 : 55;
    };
  }
  goTo(u: Unit, gx: number, gz: number, reached?: (x: number, z: number) => boolean, max = 6000) {
    const N = this.N;
    const sx = Math.min(N - 1, Math.max(0, Math.floor(u.x))), sz = Math.min(N - 1, Math.max(0, Math.floor(u.z)));
    gx = Math.min(N - 1, Math.max(0, Math.floor(gx))); gz = Math.min(N - 1, Math.max(0, Math.floor(gz)));
    const rf = reached || ((x: number, z: number) => x === gx && z === gz);
    const climb = !!UNITS[u.type]?.wallClimb;
    const p = this.pf.find(sx, sz, gx, gz, this.costFn(u.team, climb), rf, max);
    u.path = p || []; u.pi = 0; u.repath = 0.8;
    return !!p && p.length > 0;
  }
  goToBuilding(u: Unit, b: Building) {
    const r = this.rect(b), c = this.center(b);
    return this.goTo(u, c.x, c.z, (x, z) => {
      const dx = Math.max(r.x0 - x - 0.5, 0, x + 0.5 - r.x1);
      const dz = Math.max(r.z0 - z - 0.5, 0, z + 0.5 - r.z1);
      return Math.hypot(dx, dz) <= 1.05;
    });
  }
  follow(u: Unit, dt: number, speedMul = 1): 'arrived' | 'moving' | 'blocked' {
    u.mv = 0;
    if (u.pi >= u.path.length) return 'arrived';
    const N = this.N;
    // Smooth corner-rounding lookahead: skip current waypoint slightly early if the next tile is clear
    if (u.pi + 1 < u.path.length) {
      const ci = u.path[u.pi], ni = u.path[u.pi + 1];
      const cd = Math.hypot((ci % N) + 0.5 - u.x, Math.floor(ci / N) + 0.5 - u.z);
      if (cd < 0.42 && !this.tb[ni] && !this.occ[ni] && !this.occ[ci]) {
        u.pi++;
      }
    }
    const ti = u.path[u.pi];
    let tx = (ti % N) + 0.5, tz = Math.floor(ti / N) + 0.5;
    const bid = this.occ[ti], def = UNITS[u.type];
    let passable = false;
    if (bid) {
      const b = this.B.get(bid);
      if (b) {
        const k = BUILDINGS[b.type].kind;
        if (k === 'trap' || k === 'pitch') passable = true;
        else if (b.team === u.team || this.allied(u.team, b.team)) {
          if (k === 'gate' || k === 'bridge' || k === 'stairs') passable = true;
          else { u.path = []; u.pi = 0; return 'blocked'; }
        } else {
          const canClimb = k === 'wall' && (b.ladderUntil > this.time || !!def.wallClimb);
          if (canClimb) passable = true;
          else if (this.hostile(u.team, b.team)) { u.tgtB = bid; u.path = []; u.pi = 0; return 'blocked'; }
          else { u.path = []; u.pi = 0; return 'blocked'; }
        }
      }
    } else if (u.pi + 1 < u.path.length && def.role !== 'siege') {
      // Subtle perpendicular lane offset in open tiles so walking crowds spread organically
      const ni = u.path[u.pi + 1];
      const pdx = (ni % N) - (ti % N), pdz = Math.floor(ni / N) - Math.floor(ti / N);
      const pl = Math.hypot(pdx, pdz) || 1;
      const ox = (-pdz / pl) * u.lane, oz = (pdx / pl) * u.lane;
      const lx = Math.floor(tx + ox), lz = Math.floor(tz + oz);
      if (this.map.inb(lx, lz) && !this.tb[lz * N + lx] && !this.occ[lz * N + lx]) {
        tx += ox; tz += oz;
      }
    }
    const dx = tx - u.x, dz = tz - u.z, dist = Math.hypot(dx, dz);
    const rv = this.map.road[ti];
    const onRoad = rv > 70 ? 1.22 : rv > 35 ? 1.10 : 1.0;
    const effMul = speedMul * onRoad * (bid && passable ? 0.74 : 1);
    const step = def.speed * effMul * dt;
    let nx = u.x, nz = u.z;
    if (dist <= step) { nx = tx; nz = tz; u.pi++; }
    else { nx += (dx / dist) * step; nz += (dz / dist) * step; }

    // Light local Boids separation while moving (prevents ghost stacking without causing bottleneck jitter)
    if (!bid && def.role !== 'siege') {
      const sepR = def.horse ? 0.62 : 0.48;
      const near = this.findUnits(nx, nz, sepR, (o) => o.id !== u.id && UNITS[o.type].role !== 'siege');
      if (near.length) {
        let sx = 0, sz = 0;
        const lim = Math.min(near.length, 4);
        for (let k = 0; k < lim; k++) {
          const o = near[k];
          const rx = nx - o.x, rz = nz - o.z, rd = Math.hypot(rx, rz) || 0.01;
          const push = (sepR - rd) / sepR;
          sx += (rx / rd) * push; sz += (rz / rd) * push;
        }
        const candX = nx + sx * Math.min(0.14, dt * 1.15);
        const candZ = nz + sz * Math.min(0.14, dt * 1.15);
        const ix = Math.floor(candX), iz = Math.floor(candZ);
        if (this.map.inb(ix, iz) && !this.tb[iz * N + ix] && !this.occ[iz * N + ix]) {
          nx = candX; nz = candZ;
        }
      }
    }

    u.x = nx; u.z = nz;
    if (dist > 0.001) {
      let df = Math.atan2(dx, dz) - u.face;
      while (df > Math.PI) df -= 6.2831853;
      while (df < -Math.PI) df += 6.2831853;
      u.face += df * Math.min(1, dt * 10.5);
    }
    // Store continuous movement intensity so GPU stride length, lean & cadence match actual speed!
    u.mv = Math.max(0.45, Math.min(1.45, effMul));
    return u.pi >= u.path.length ? 'arrived' : 'moving';
  }

  damageUnit(u: Unit, dmg: number, by?: Unit | null, byTeam = -1, pierce = 0) {
    if (u.mode === 'dead') return;
    const def = UNITS[u.type];
    const effArmor = Math.max(0, (def.armor + u.armorBonus) * (1 - pierce));
    const dealt = Math.max(0.6, dmg * (1 - effArmor / (effArmor + 14)));
    u.hp -= dealt;
    u.hitT = 0.22;
    if (u.team === 0 && this.alertCd <= 0 && (byTeam >= 0 || by)) {
      this.alertCd = 8;
      this.emit({ type: 'alert', x: u.x, z: u.z });
    }
    if (u.hp <= 0) this.kill(u, by, byTeam);
    else if (def.role !== 'civil' && u.mode === 'idle' && u.stance !== 'hold' && by) { u.tgtU = by.id; }
  }
  kill(u: Unit, by?: Unit | null, byTeam = -1) {
    if (u.mode === 'dead') return;
    u.mode = 'dead'; u.deadT = 0; u.hp = 0; u.path = []; u.st = 3;
    const t = this.teams[u.team]; t.deaths++;
    if (UNITS[u.type].role === 'civil') { t.penalty += 1.2; t.penaltyT = 90; }
    if (by) { by.kills++; this.teams[by.team].kills++; }
    else if (byTeam >= 0 && this.teams[byTeam]) this.teams[byTeam].kills++;
    this.emit({ type: 'die', x: u.x, z: u.z, team: u.team });
  }
  findUnits(x: number, z: number, r: number, f: (u: Unit) => boolean, out: Unit[] = []): Unit[] {
    const cs = 4, x0 = Math.floor((x - r) / cs), x1 = Math.floor((x + r) / cs);
    const z0 = Math.floor((z - r) / cs), z1 = Math.floor((z + r) / cs), r2 = r * r;
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const l = this.hash.get(cz * 4096 + cx); if (!l) continue;
      for (const id of l) {
        const u = this.U.get(id); if (!u || u.mode === 'dead') continue;
        const dx = u.x - x, dz = u.z - z;
        if (dx * dx + dz * dz <= r2 && f(u)) out.push(u);
      }
    }
    return out;
  }
  rebuildHash() {
    this.hash.clear();
    for (const u of this.U.values()) {
      if (u.mode === 'dead') continue;
      const k = Math.floor(u.z / 4) * 4096 + Math.floor(u.x / 4);
      let l = this.hash.get(k); if (!l) { l = []; this.hash.set(k, l); }
      l.push(u.id);
    }
  }
  nearestEnemy(u: Unit, r: number): Unit | null {
    let best: Unit | null = null, bs = 1e9;
    const l = this.findUnits(u.x, u.z, r, (o) => this.hostile(u.team, o.team));
    for (const o of l) {
      const d = Math.hypot(o.x - u.x, o.z - u.z);
      // Mild focus-fire preference toward wounded enemies within close reach
      const hpBias = (o.hp / Math.max(1, o.maxHp)) * 1.15;
      const sc = d + hpBias;
      if (sc < bs) { bs = sc; best = o; }
    }
    return best;
  }
  nearestEnemyBuilding(u: Unit, r: number, prefer?: (b: Building) => number): Building | null {
    let best: Building | null = null, bs = 1e9;
    for (const b of this.B.values()) {
      if (!this.hostile(u.team, b.team)) continue;
      const k = BUILDINGS[b.type].kind;
      if (k === 'trap' || k === 'pitch') continue;
      const d = this.rectDist(b, u.x, u.z); if (d > r) continue;
      const score = d + (prefer ? prefer(b) : 0); if (score < bs) { bs = score; best = b; }
    }
    return best;
  }

  // ───────────────────────── orders (player + AI) ─────────────────────────
  orderMove(ids: number[], x: number, z: number, kind: 'move' | 'amove' | 'retreat' = 'move') {
    const us = ids.map((i) => this.U.get(i)).filter((u): u is Unit => !!u && u.mode !== 'dead' && UNITS[u.type].role !== 'civil');
    if (!us.length) return;
    const N = this.N, cx = Math.floor(x), cz = Math.floor(z), spots: [number, number][] = [];
    for (let r = 0; spots.length < us.length && r < 14; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const X = cx + dx, Z = cz + dz; if (X < 0 || Z < 0 || X >= N || Z >= N || this.tb[Z * N + X]) continue;
      const o = this.occ[Z * N + X];
      if (o) {
        const ob = this.B.get(o);
        if (ob && this.allied(ob.team, us[0].team) && !['gate', 'bridge', 'trap', 'pitch', 'stairs'].includes(BUILDINGS[ob.type].kind)) continue;
      }
      spots.push([X, Z]);
    }
    us.sort((a, b) => (a.x - x) ** 2 + (a.z - z) ** 2 - ((b.x - x) ** 2 + (b.z - z) ** 2));
    us.forEach((u, i) => {
      const s = spots[Math.min(i, spots.length - 1)] || [cx, cz];
      u.order = kind; u.ox = s[0] + 0.5; u.oz = s[1] + 0.5; u.tgtU = 0; u.tgtB = 0; u.mode = 'move';
      this.goTo(u, s[0], s[1]);
    });
  }
  orderAttack(ids: number[], tu: number, tb: number) {
    for (const id of ids) {
      const u = this.U.get(id); if (!u || u.mode === 'dead' || UNITS[u.type].role === 'civil') continue;
      u.order = 'amove'; u.tgtU = tu; u.tgtB = tb; u.mode = 'attack'; u.repath = 0;
    }
  }
  orderGuard(ids: number[]) {
    for (const id of ids) {
      const u = this.U.get(id);
      if (u && u.mode !== 'dead') { u.order = 'guard'; u.ox = u.x; u.oz = u.z; u.path = []; u.mode = 'idle'; u.tgtU = 0; u.tgtB = 0; }
    }
  }
  setStance(ids: number[], stance: Stance) {
    for (const id of ids) {
      const u = this.U.get(id);
      if (u && u.mode !== 'dead' && UNITS[u.type].role !== 'civil') u.stance = stance;
    }
  }
  queueUnit(team: number, bid: number, type: string): boolean {
    const b = this.B.get(bid), def = UNITS[type], t = this.teams[team];
    if (!b || b.team !== team || b.prog < 1 || !def || !BUILDINGS[b.type].train?.includes(type)) return false;
    if (b.queue.length >= 10) { if (t.human) this.say('صف آموزش پر است', 'warn', team); return false; }
    if (!this.canAfford(team, def.cost)) { if (t.human) this.say('منابع کافی نیست', 'warn', team); return false; }
    if (def.role !== 'siege') {
      let p: Unit | null = null;
      for (const u of this.U.values()) if (u.team === team && u.type === 'peasant' && u.mode !== 'dead' && u.home === 0 && u.mode !== 'build') { p = u; break; }
      if (!p) for (const u of this.U.values()) if (u.team === team && u.type === 'peasant' && u.mode !== 'dead') { p = u; break; }
      if (!p) { if (t.human) this.say('شهروندی برای استخدام نیست (خانه بسازید)', 'warn', team); return false; }
      this.detach(p); this.U.delete(p.id);
    }
    this.pay(team, def.cost);
    b.queue.push({ type, t: def.train, total: def.train });
    return true;
  }
  cancelQueue(team: number, bid: number, idx: number): boolean {
    const b = this.B.get(bid);
    if (!b || b.team !== team || idx < 0 || idx >= b.queue.length) return false;
    const [q] = b.queue.splice(idx, 1);
    const def = UNITS[q.type];
    if (def) {
      this.pay(team, def.cost, 1);
      if (def.role !== 'siege') {
        const kb = this.keepOf(team);
        const p = kb ? this.doorPos(kb) : this.doorPos(b);
        this.spawnUnit('peasant', team, p.x, p.z);
      }
    }
    return true;
  }
  detach(u: Unit) {
    if (u.home) {
      const b = this.B.get(u.home);
      if (b) b.workers = b.workers.filter((i) => i !== u.id);
      u.home = 0;
    }
  }

  // ───────────────────────── main step ─────────────────────────
  step(dt: number) {
    if (this.paused || this.state !== 'playing') return;
    dt = Math.min(dt, 0.1) * this.speed;
    if (this.speed > 1) {
      const n = Math.ceil(dt / 0.1);
      for (let i = 0; i < n; i++) this.sub(dt / n);
    } else this.sub(dt);
  }
  sub(dt: number) {
    this.time += dt; this.playedSeconds += dt; this.tod = (this.tod + dt / 720) % 1;
    this.alertCd = Math.max(0, this.alertCd - dt);
    this.hashT -= dt; if (this.hashT <= 0) { this.rebuildHash(); this.hashT = 0.2; }
    for (const b of this.B.values()) { b.present = 0; b.builders = 0; }
    for (const u of this.U.values()) this.updateUnit(u, dt);
    for (const b of this.B.values()) this.updateBuilding(b, dt);
    this.updateProj(dt);
    this.tickT -= dt; if (this.tickT <= 0) { this.tickT += 1; this.economyTick(); }
    this.jobT -= dt; if (this.jobT <= 0) { this.jobT = 1.2; for (const t of this.teams) if (t.alive) this.assignJobs(t.id); }
    for (const h of this.hooks) h(this, dt);
  }

  hasOilBoost(b: Building): boolean {
    const c = this.center(b);
    for (const o of this.B.values()) {
      if (o.team !== b.team || o.type !== 'oilsmelter' || o.prog < 1 || o.workers.length === 0) continue;
      const oc = this.center(o);
      if (Math.hypot(oc.x - c.x, oc.z - c.z) <= (BUILDINGS.oilsmelter.oilBoost || 11)) return true;
    }
    return false;
  }

  updateBuilding(b: Building, dt: number) {
    const def = BUILDINGS[b.type], t = this.teams[b.team];
    if (b.prog < 1) {
      // Construction pace: crews raise buildings steadily (~25% slower than before);
      // a finished skirmish scene shouldn't complete in seconds.
      const rate = (b.builders > 0 ? b.builders * 0.8 : 0.09) / def.buildTime;
      b.prog = Math.min(1, b.prog + rate * dt);
      b.hp = Math.max(b.hp, def.hp * b.prog);
      if (b.prog >= 1) {
        b.hp = def.hp; b.door = this.doorOf(b);
        this.emit({ type: 'build', x: b.x, z: b.z, team: b.team });
        this.bV++;
        if (t.human) this.say(`${def.name} ساخته شد`, 'good');
      }
      return;
    }
    if (b.burn > 1) {
      // Active arson burn tick continues even after crossing below the 38% damage-smoke threshold
      b.burn = Math.max(0, b.burn - dt);
      b.hp -= dt * 3.5;
      if (b.hp <= 0) { this.destroyBuilding(b, -1); return; }
      if (b.burn <= 1 && b.hp < b.maxHp * 0.38) b.burn = 1;
    } else if (b.hp < b.maxHp * 0.38) {
      b.burn = 1;
    } else {
      b.burn = 0;
    }

    // Killing pit spikes
    if (def.kind === 'trap') {
      b.cd -= dt;
      if (b.cd <= 0) {
        const victims = this.findUnits(b.x + 0.5, b.z + 0.5, 0.85, (u) => this.hostile(b.team, u.team) && UNITS[u.type].role !== 'siege');
        if (victims.length) {
          b.cd = 1.4;
          for (const v of victims.slice(0, 2)) this.damageUnit(v, 24, null, b.team, 0.4);
          this.emit({ type: 'trap', x: b.x + 0.5, z: b.z + 0.5 });
          this.emit({ type: 'float', x: b.x + 0.5, z: b.z + 0.5, text: 'تله! -۲۴', color: '#f87171' });
          b.hp -= 20;
          if (b.hp <= 0) { this.removeBuilding(b, false); return; }
        } else b.cd = 0.25;
      }
      return;
    }

    // Burning pitch ditch (chain reaction!)
    if (def.kind === 'pitch') {
      if (b.pitchFire > 0) {
        const prev = b.pitchFire;
        b.pitchFire -= dt;
        if (prev > 13.4 && b.pitchFire <= 13.4) {
          // propagate chain fire to adjacent pitch ditches!
          for (const o of this.B.values()) {
            if (o.id !== b.id && o.type === 'pitchditch' && o.prog >= 1 && o.pitchFire <= 0) {
              if (Math.hypot(o.x - b.x, o.z - b.z) <= 1.85) { o.pitchFire = 14; this.bV++; }
            }
          }
        }
        b.cd -= dt;
        if (b.cd <= 0) {
          b.cd = 0.45;
          const victims = this.findUnits(b.x + 0.5, b.z + 0.5, 1.1, () => true);
          for (const v of victims) this.damageUnit(v, 9, null, b.team, 0.5);
        }
        if (b.pitchFire <= 0) { this.removeBuilding(b, false); }
      }
      return;
    }

    if (def.kind === 'gate' || def.kind === 'bridge') {
      if (this.time % 1 < dt * 2) {
        const c = this.center(b);
        const shut = this.findUnits(c.x, c.z, 9, (u) => this.hostile(b.team, u.team) && UNITS[u.type].role !== 'civil').length > 0;
        if (shut !== b.shut) { b.shut = shut; this.bV++; }
      }
    }
    if (def.atk) {
      b.cd -= dt;
      if (b.cd <= 0) {
        const c = this.center(b);
        const tg = this.findUnits(c.x, c.z, def.atk.range, (u) => this.hostile(b.team, u.team));
        if (tg.length) {
          let best = tg[0], bd = 1e9;
          for (const u of tg) { const d = (u.x - c.x) ** 2 + (u.z - c.z) ** 2; if (d < bd) { bd = d; best = u; } }
          const oiled = def.kind === 'tower' && this.hasOilBoost(b);
          const dmg = def.atk.dmg * (oiled ? 1.35 : 1);
          const py = b.y + (b.type === 'turret' ? 1.35 : b.type === 'keep' ? 3.2 : 2.35);
          for (let k = 0; k < (def.atk.n || 1); k++) {
            this.fire(c.x, py, c.z, best, null, dmg, b.team, oiled ? 'fireArrow' : 'arrow', 0, 1, 0);
          }
          b.cd = def.atk.rate;
          this.emit({ type: 'shot', x: c.x, z: c.z, team: b.team });
        } else b.cd = 0.3;
      }
    }
    if (b.queue.length) {
      const q = b.queue[0]; q.t -= dt;
      if (q.t <= 0) {
        b.queue.shift();
        const p = this.doorPos(b), u = this.spawnUnit(q.type, b.team, p.x, p.z);
        u.ox = u.x; u.oz = u.z;
        if (t.human) this.say(`${UNITS[q.type].name} آماده نبرد است`, 'good');
      }
    }
    if (def.recipe) this.produce(b, def, dt);
  }

  produce(b: Building, def: BDef, dt: number) {
    const rc = def.recipe!, t = this.teams[b.team];
    if (b.present <= 0) { b.status = b.workers.length ? 'کارگر در راه است' : 'نیاز به کارگر'; return; }
    if (b.cyc === 0) {
      if (rc.inp && !this.canAfford(b.team, rc.inp)) { b.status = 'کمبود مواد اولیه'; return; }
      if (rc.site === 'trees') {
        let best = -1, bd = 1e9; const c = this.center(b);
        this.map.trees.forEach((tr, i) => {
          if (tr.wood <= 0) return;
          const d = Math.hypot(tr.x - c.x, tr.z - c.z);
          if (d < 12.5 && d < bd) { bd = d; best = i; }
        });
        if (best < 0) { b.status = 'درخت اطراف تمام شد'; return; }
        b.site = best;
      } else if (rc.site === 'rock' || rc.site === 'iron') {
        const c = this.center(b);
        const i = this.findDeposit(c.x, c.z, rc.site === 'rock' ? T.Rock : T.Iron, 5.5 + this.dims(def, b.turn)[0] / 2);
        if (i < 0) { b.status = 'ذخیره معدن تمام شد'; return; }
        b.site = i;
      }
      if (rc.inp) this.pay(b.team, rc.inp);
      b.cyc = 1e-4; b.status = 'در حال تولید';
    }
    const life = b.team === 0 ? readPlatformScore() : null;
    const effects = life ? lifeEffects(life) : null;
    const lifeEfficiency = effects ? effects.production * (rc.out.water ? effects.waterProduction : 1)
      * (Object.keys(rc.out).some((k) => RES_INFO[k as Res]?.food) ? effects.foodProduction : 1) : 1;
    const eff = (0.72 + t.popularity / 190) * lifeEfficiency * (this.droughtT > 0 && rc.out.water ? 0.45 : 1);
    b.cyc += dt * Math.min(1, b.present / def.workers) * eff;
    if (b.cyc >= rc.time) {
      b.cyc = 0; const out: Partial<Stock> = {};
      for (const k in rc.out) out[k as Res] = Math.max(1, Math.round(((rc.out as Record<string, number>)[k]) * (rc.yield ? Math.max(0.4, b.fert) : 1)));
      if (rc.site === 'trees' && b.site >= 0) {
        const tr = this.map.trees[b.site];
        if (tr) {
          tr.wood -= 4;
          if (tr.wood <= 0) { tr.wood = 0; this.treeAt[Math.floor(tr.z) * this.N + Math.floor(tr.x)] = 0; this.tV++; }
        }
      }
      if ((rc.site === 'rock' || rc.site === 'iron') && b.site >= 0) {
        const m = this.map; m.dep[b.site] = Math.max(0, m.dep[b.site] - 4);
        if (m.dep[b.site] === 0) { m.t[b.site] = T.Scrub; this.mV++; }
      }
      let carrier: Unit | null = null;
      for (const id of b.workers) {
        const u = this.U.get(id);
        if (u && u.mode === 'work' && !u.cargo && u.mv === 0) { carrier = u; break; }
      }
      if (carrier) { carrier.cargo = out; carrier.mode = 'carry'; carrier.path = []; carrier.tgtB = 0; }
      else this.deposit(b.team, out, b.x + 1, b.z + 1);
    }
  }

  deposit(team: number, cargo: Partial<Stock>, fx?: number, fz?: number) {
    const t = this.teams[team], cap = this.st[team]?.cap;
    const added: string[] = [];
    for (const k in cargo) {
      const r = k as Res, room = cap ? cap[r] - t.res[r] : 1e9;
      const amt = Math.max(0, Math.min(cargo[r]!, room));
      t.res[r] += amt;
      if (amt >= 1 && team === 0) added.push(`+${Math.round(amt)}${RES_INFO[r].icon}`);
    }
    if (added.length && team === 0 && fx !== undefined && fz !== undefined) {
      this.emit({ type: 'float', x: fx, z: fz, text: added.join(' '), color: '#fde68a' });
    }
  }

  nearestStore(team: number, cargo: Partial<Stock>, from: { x: number; z: number }): Building | null {
    const keys = Object.keys(cargo) as Res[];
    const isFood = keys.every((k) => RES_INFO[k].food);
    const isArm = keys.every((k) => k === 'weapons' || k === 'armor');
    let best: Building | null = null, bd = 1e9;
    for (const b of this.B.values()) {
      if (b.team !== team || b.prog < 1) continue;
      const d = BUILDINGS[b.type]; if (!d.store) continue;
      if (d.store === 'food' && !isFood) continue;
      if (d.store === 'goods' && isFood) continue;
      if (d.store === 'armoury' && !isArm) continue;
      const c = this.center(b);
      const dist = Math.hypot(c.x - from.x, c.z - from.z) - (d.store === 'all' ? 1.5 : d.store === 'armoury' ? 3 : 0);
      if (dist < bd) { bd = dist; best = b; }
    }
    return best;
  }

  updateUnit(u: Unit, dt: number) {
    const def = UNITS[u.type];
    if (u.mode === 'dead') { u.deadT += dt; u.st = 3; u.hitT = 0; if (u.deadT > 26) this.U.delete(u.id); return; }
    u.cd -= dt; u.scan -= dt; u.repath -= dt; u.ladderCd -= dt;
    if (u.atkT > 0) u.atkT = Math.max(0, u.atkT - dt);
    if (u.hitT > 0) u.hitT = Math.max(0, u.hitT - dt);
    if (u.socialT > 0) { u.socialT = Math.max(0, u.socialT - dt); if (u.socialT <= 0) u.socialU = 0; }
    if (def.role === 'civil') this.updateCivil(u, dt);
    else this.updateSoldier(u, dt, def);

    const moving = u.mv > 0;
    if (def.horse) u.st = 5;
    else if (u.mode === 'attack' && !moving) u.st = def.role === 'ranged' ? 6 : 2;
    else if (u.mode === 'extinguish' && !moving) u.st = 9;
    else if (moving) u.st = (u.cargo || u.mode === 'extinguish') ? 4 : 1;
    else if (u.mode === 'build') u.st = 2;
    else if (u.mode === 'work' && u.wait < 0) {
      const ht = this.B.get(u.home)?.type;
      u.st = ht === 'farm' || ht === 'hopsfarm' || ht === 'orchard' || ht === 'dairy' ? 7 : 2;
    } else if (u.socialT > 0) u.st = 8;
    else u.st = 0;

    const moveRate = def.speed * Math.max(0.55, u.mv) * 0.46;
    u.phase += dt * (
      moving ? moveRate
        : u.st === 9 ? 1.25
        : u.st === 2 || u.st === 7 ? 1.05
        : u.st === 8 ? 0.62
        : u.st === 6 ? 0.68
        : 0.34
    );
  }

  campfireOf(team: number): Building | undefined {
    for (const b of this.B.values()) if (b.team === team && b.type === 'campfire' && b.prog >= 1) return b;
    return undefined;
  }

  /** Pick a scenic daily-routine destination for idle citizens based on time-of-day. */
  private pickAmbientSpot(team: number, kb: Building): { x: number; z: number } {
    const isNight = this.tod < 0.24 || this.tod > 0.76;
    const spots: { x: number; z: number; w: number }[] = [];
    const cf = this.campfireOf(team);
    if (cf) { const c = this.center(cf); spots.push({ x: c.x, z: c.z, w: isNight ? 5 : 2 }); }
    const kp = this.doorPos(kb);
    spots.push({ x: kp.x, z: kp.z, w: 1 });

    for (const b of this.B.values()) {
      if (b.team !== team || b.prog < 1) continue;
      let w = 0;
      if (isNight) {
        if (b.type === 'inn') w = 4;
        else if (b.type === 'hovel') w = 1;
      } else {
        if (b.type === 'market') w = 4;
        else if (b.type === 'well') w = 3;
        else if (b.type === 'garden' || b.type === 'statue' || b.type === 'maypole') w = 3;
        else if (b.type === 'chapel' || b.type === 'church' || b.type === 'cathedral' || b.type === 'shrine') w = 2;
        else if (b.type === 'inn') w = 2;
      }
      if (w > 0) {
        const dp = this.doorPos(b);
        spots.push({ x: dp.x, z: dp.z, w });
      }
    }
    let tot = 0;
    for (const s of spots) tot += s.w;
    let r = Math.random() * tot;
    let pick = spots[0];
    for (const s of spots) { r -= s.w; if (r <= 0) { pick = s; break; } }
    const a = Math.random() * 6.2831853, d = 1.0 + Math.random() * 2.4;
    return { x: pick.x + Math.cos(a) * d, z: pick.z + Math.sin(a) * d };
  }

  updateCivil(u: Unit, dt: number) {
    const kb = this.keepOf(u.team);
    u.mv = 0;
    if (u.scan <= 0) {
      u.scan = 0.7;
      if (u.mode !== 'flee' && this.findUnits(u.x, u.z, 5.2, (o) => this.hostile(u.team, o.team) && UNITS[o.type].role !== 'civil').length) {
        u.mode = 'flee'; u.fleeT = 7; u.socialT = 0; u.socialU = 0;
        if (kb) { const p = this.doorPos(kb); this.goTo(u, p.x, p.z); }
      } else if ((!u.home || this.B.get(u.home)?.type === 'well') && (u.mode === 'idle' || u.mode === 'wander' || (u.mode === 'work' && this.B.get(u.home)?.type === 'well')) && !u.cargo) {
        // Bucket-brigade reflex: idle citizens & well keepers rush to put out active arson fires!
        let bestFire: Building | null = null, bd = 22;
        for (const fb of this.B.values()) {
          if (fb.team !== u.team || fb.prog < 1 || fb.burn <= 1) continue;
          const d = this.rectDist(fb, u.x, u.z);
          if (d < bd) {
            let assigned = 0;
            for (const o of this.U.values()) if (o.mode === 'extinguish' && o.tgtB === fb.id) assigned++;
            if (assigned < 2) { bd = d; bestFire = fb; }
          }
        }
        if (bestFire) {
          u.mode = 'extinguish'; u.tgtB = bestFire.id; u.socialT = 0; u.socialU = 0;
          this.goToBuilding(u, bestFire);
        }
      }
    }
    switch (u.mode) {
      case 'flee': {
        u.fleeT -= dt;
        const r = this.follow(u, dt, 1.48);
        if (r !== 'moving' || u.fleeT <= 0) { u.mode = u.home ? 'work' : 'idle'; u.path = []; u.wait = 1; }
        break;
      }
      case 'extinguish': {
        const b = this.B.get(u.tgtB);
        if (!b || b.prog < 1 || b.burn <= 1) {
          u.mode = u.home ? 'work' : 'idle'; u.tgtB = 0; u.path = []; u.wait = 1.2;
          break;
        }
        if (this.rectDist(b, u.x, u.z) <= 1.85) {
          u.path = []; u.mv = 0;
          const c = this.center(b);
          this.turnToward(u, c.x, c.z, dt, 10);
          // Bucket splash actively cools arson flames!
          b.burn = Math.max(0, b.burn - dt * 2.4);
          if (b.burn <= 1) {
            b.burn = b.hp < b.maxHp * 0.38 ? 1 : 0;
            if (u.team === 0) {
              this.emit({ type: 'float', x: c.x, z: c.z, text: 'آتش مهار شد', color: '#7dd3fc' });
            }
            u.mode = u.home ? 'work' : 'idle'; u.tgtB = 0; u.wait = 1.5;
          }
        } else if (u.pi >= u.path.length || u.repath <= 0) {
          if (!this.goToBuilding(u, b)) u.repath = 1.5;
        } else {
          this.follow(u, dt, 1.38);
        }
        break;
      }
      case 'idle': case 'wander': {
        u.wait -= dt;
        if (u.mode === 'wander') {
          const r = this.follow(u, dt, 0.62);
          if (r !== 'moving') { u.mode = 'idle'; u.wait = 3.2 + Math.random() * 5.2; }
        } else {
          // If actively chatting with a neighbor or greeting the King, turn smoothly toward them!
          if (u.socialT > 0 && u.socialU) {
            const partner = this.U.get(u.socialU);
            if (partner && partner.mode !== 'dead' && Math.hypot(partner.x - u.x, partner.z - u.z) < 5.5) {
              this.turnToward(u, partner.x, partner.z, dt, 7.5);
            } else {
              u.socialT = 0; u.socialU = 0;
            }
          } else if (u.wait <= 0 && kb) {
            // Check if the King is strolling right nearby -> pause & salute warmly!
            const nearKing = this.findUnits(u.x, u.z, 4.0, (o) => o.team === u.team && o.type === 'king')[0];
            if (nearKing && Math.random() < 0.72) {
              u.socialT = 2.6 + Math.random() * 1.4;
              u.socialU = nearKing.id;
              u.wait = u.socialT + 1.4;
            } else {
              // Check for a nearby idle citizen to share a brief animated conversation!
              const buddy = this.findUnits(
                u.x, u.z, 2.2,
                (o) => o.id !== u.id && o.team === u.team && o.type === 'peasant' && o.mode === 'idle' && o.socialT <= 0,
              )[0];
              if (buddy && Math.random() < 0.42) {
                const dur = 3.2 + Math.random() * 2.4;
                u.socialT = dur; u.socialU = buddy.id; u.wait = dur + 1.6;
                buddy.socialT = dur; buddy.socialU = u.id; buddy.wait = dur + 1.8;
              } else {
                // Stroll to a time-of-day scenic city landmark (market, well, garden, chapel, inn, campfire)
                const spot = this.pickAmbientSpot(u.team, kb);
                if (this.goTo(u, spot.x, spot.z, undefined, 700)) u.mode = 'wander';
                else u.wait = 2.8;
              }
            }
          } else if (u.socialT <= 0) {
            // Even while resting, casually face the campfire flame if standing right next to it
            const cf = this.campfireOf(u.team);
            if (cf) {
              const cc = this.center(cf);
              if (Math.hypot(cc.x - u.x, cc.z - u.z) < 3.6) this.turnToward(u, cc.x, cc.z, dt, 2.8);
            }
            // Instant respectful turn & wave when King passes very close!
            if (u.scan > 0.62) {
              const kingClose = this.findUnits(u.x, u.z, 3.2, (o) => o.team === u.team && o.type === 'king')[0];
              if (kingClose) { u.socialT = 2.4; u.socialU = kingClose.id; }
            }
          }

          // Gentle crowd separation so idle townsfolk never clip inside each other
          const near = this.findUnits(u.x, u.z, 0.50, (o) => o.id !== u.id && o.mode === 'idle');
          if (near.length) {
            let sx = 0, sz = 0;
            for (const o of near) {
              const dx = u.x - o.x, dz = u.z - o.z, d = Math.hypot(dx, dz) || 0.01;
              sx += (dx / d) * (0.50 - d); sz += (dz / d) * (0.50 - d);
            }
            const nx = u.x + sx * dt * 2.0, nz = u.z + sz * dt * 2.0;
            const ix = Math.floor(nx), iz = Math.floor(nz);
            if (this.map.inb(ix, iz) && !this.tb[iz * this.N + ix] && !this.occ[iz * this.N + ix]) {
              u.x = nx; u.z = nz;
            }
          }
        }
        break;
      }
      case 'build': {
        const b = this.B.get(u.tgtB);
        if (!b || b.prog >= 1) { u.mode = 'idle'; u.tgtB = 0; u.wait = 0; break; }
        if (this.rectDist(b, u.x, u.z) <= 1.55) {
          b.builders++; u.path = []; u.mv = 0;
          const c = this.center(b);
          this.turnToward(u, c.x, c.z, dt, 10);
        } else if (u.pi >= u.path.length || u.repath <= 0) {
          if (!this.goToBuilding(u, b)) u.repath = 2;
        } else this.follow(u, dt, 1.08);
        break;
      }
      case 'work': {
        const b = this.B.get(u.home);
        if (!b || b.prog < 1) { u.home = 0; u.mode = 'idle'; break; }
        const c = this.center(b);
        const atHut = this.rectDist(b, u.x, u.z) <= 1.75;
        // Woodcutters actually walk out to chop their assigned living tree (while keeping throughput intact!)
        if (b.type === 'woodcutter' && b.site >= 0) {
          const tr = this.map.trees[b.site];
          if (tr && tr.wood > 0 && Math.hypot(tr.x - c.x, tr.z - c.z) < 12.5) {
            const dTree = Math.hypot(tr.x - u.x, tr.z - u.z);
            const chopPhase = b.cyc > 0 && b.cyc < (BUILDINGS.woodcutter.recipe!.time * 0.72);
            if (chopPhase) {
              if (dTree <= 1.45) {
                b.present++; u.path = []; u.wait = -1;
                this.turnToward(u, tr.x, tr.z, dt, 9.5);
                break;
              }
              // Count present while commuting short distance so economy speed never drops!
              if (dTree < 9.5) b.present++;
              if (u.pi >= u.path.length || u.repath <= 0) {
                u.wait = 0;
                if (!this.goTo(u, tr.x, tr.z, (x, z) => Math.hypot(x + 0.5 - tr.x, z + 0.5 - tr.z) <= 1.35, 900)) {
                  u.repath = 2;
                  if (atHut) { b.present++; u.wait = -1; this.turnToward(u, c.x, c.z, dt, 9); }
                }
              } else this.follow(u, dt, 1.0);
              break;
            }
          }
        }
        if (atHut) {
          b.present++;
          // Farmers/orchard/hops workers gently tend around the perimeter instead of freezing in one spot
          if (b.type === 'farm' || b.type === 'orchard' || b.type === 'hopsfarm' || b.type === 'dairy') {
            if (u.pi < u.path.length) {
              this.follow(u, dt, 0.55);
              u.wait = 0;
            } else {
              u.wait = -1;
              this.turnToward(u, c.x, c.z, dt, 7.5);
              if (u.scan <= 0.02 && Math.random() < 0.28) {
                const r = this.rect(b);
                const side = Math.floor(Math.random() * 4);
                const fx = side === 0 ? r.x0 - 0.5 : side === 1 ? r.x1 + 0.5 : r.x0 + 0.5 + Math.random() * (r.x1 - r.x0 - 1);
                const fz = side === 2 ? r.z0 - 0.5 : side === 3 ? r.z1 + 0.5 : r.z0 + 0.5 + Math.random() * (r.z1 - r.z0 - 1);
                const ix = Math.floor(fx), iz = Math.floor(fz);
                if (this.map.inb(ix, iz) && !this.tb[iz * this.N + ix] && !this.occ[iz * this.N + ix]) {
                  this.goTo(u, fx, fz, undefined, 220);
                }
              }
            }
          } else {
            u.path = []; u.wait = -1;
            // Quarry & iron miners face their real deposit vein when visible!
            if ((b.type === 'quarry' || b.type === 'ironmine') && b.site >= 0) {
              this.turnToward(u, (b.site % this.N) + 0.5, Math.floor(b.site / this.N) + 0.5, dt, 9);
            } else {
              this.turnToward(u, c.x, c.z, dt, 9);
            }
          }
        } else if (u.pi >= u.path.length || u.repath <= 0) {
          u.wait = 0; if (!this.goToBuilding(u, b)) u.repath = 2;
        } else this.follow(u, dt);
        break;
      }
      case 'carry': {
        let s = this.B.get(u.tgtB);
        if (!s || s.prog < 1) { s = this.nearestStore(u.team, u.cargo || {}, u) || undefined; u.tgtB = s ? s.id : 0; u.path = []; }
        if (!s) { u.cargo = null; u.mode = 'work'; break; }
        if (this.rectDist(s, u.x, u.z) <= 1.6) {
          this.deposit(u.team, u.cargo || {}, s.x + 0.5, s.z + 0.5);
          u.cargo = null; u.tgtB = 0; u.mode = u.home ? 'work' : 'idle'; u.path = [];
        } else if (u.pi >= u.path.length || u.repath <= 0) {
          if (!this.goToBuilding(u, s)) {
            u.repath = 2;
            if (u.path.length === 0) { this.deposit(u.team, u.cargo || {}, u.x, u.z); u.cargo = null; u.mode = 'work'; }
          }
        } else this.follow(u, dt, 1.0);
        break;
      }
      default: u.mode = 'idle';
    }
  }

  updateSoldier(u: Unit, dt: number, def: (typeof UNITS)[string]) {
    u.mv = 0;
    if (u.mode === 'wander') u.mode = 'idle';
    let tu = u.tgtU ? this.U.get(u.tgtU) : undefined;
    if (tu && (tu.mode === 'dead' || !this.hostile(u.team, tu.team))) { tu = undefined; u.tgtU = 0; }
    let tb = u.tgtB ? this.B.get(u.tgtB) : undefined;
    if (tb && !this.hostile(u.team, tb.team)) { tb = undefined; u.tgtB = 0; }
    if (!tb && u.tgtB) u.tgtB = 0;

    if (def.ladder) { this.updateLadder(u, dt, def); return; }

    if (u.scan <= 0 && u.order !== 'retreat' && u.order !== 'move') {
      u.scan = 0.35 + Math.random() * 0.15;
      const baseVis = u.stance === 'hold' ? def.range : u.stance === 'defensive' ? Math.max(def.range + 1, 6.5) : (u.order === 'guard' ? 8 : 10.5);
      const vis = baseVis + (def.role === 'ranged' ? 3 : def.role === 'siege' ? 4 : 0);
      if (def.role !== 'siege' || def.siegeMul < 1) {
        const e = this.nearestEnemy(u, vis);
        if (e && (def.role !== 'siege' || def.id === 'ballista')) { tu = e; u.tgtU = e.id; }
      }
      if (!tu && (u.order === 'amove' || def.siegeMul > 1.5)) {
        if (!tb && (u.order === 'amove' || def.role === 'siege')) {
          const b = this.nearestEnemyBuilding(u, def.role === 'siege' ? 19 : 11, (x) => (BUILDINGS[x.type].kind === 'wall' && def.role !== 'siege' && def.id !== 'tunneler' ? 8 : 0));
          if (b) { tb = b; u.tgtB = b.id; }
        }
      }
    }

    const tgtPos = tu
      ? { x: tu.x, z: tu.z, d: Math.hypot(tu.x - u.x, tu.z - u.z) }
      : tb
        ? (() => { const c = this.center(tb); return { x: c.x, z: c.z, d: this.rectDist(tb, u.x, u.z) }; })()
        : null;

    if (tgtPos && u.order !== 'retreat') {
      const reach = def.range + (tu ? 0.25 : 0.6);
      const canFire = tgtPos.d <= reach && !(def.minRange && tgtPos.d < def.minRange);
      if (canFire && def.dmg > 0) {
        u.mode = 'attack'; u.socialT = 0; u.socialU = 0;
        // Tactical ranged micro-spacing: un-walled aggressive archers step back if melee rushes point-blank
        if (
          def.role === 'ranged' && tu && u.stance === 'aggressive' && u.cd > 0.42 &&
          tgtPos.d < 1.85 && UNITS[tu.type].role !== 'ranged' &&
          !this.occ[Math.floor(u.z) * this.N + Math.floor(u.x)]
        ) {
          const adx = u.x - tu.x, adz = u.z - tu.z, al = Math.hypot(adx, adz) || 1;
          const step = def.speed * 0.72 * dt;
          const kx = u.x + (adx / al) * step, kz = u.z + (adz / al) * step;
          const ix = Math.floor(kx), iz = Math.floor(kz);
          if (this.map.inb(ix, iz) && !this.tb[iz * this.N + ix] && !this.occ[iz * this.N + ix]) {
            u.x = kx; u.z = kz; u.mv = 0.72;
            this.turnToward(u, tgtPos.x, tgtPos.z, dt, 12);
            return;
          }
        }
        u.path = [];
        this.turnToward(u, tgtPos.x, tgtPos.z, dt, 13);
        if (u.cd <= 0) {
          u.cd = def.rate * (0.9 + Math.random() * 0.2);
          u.atkT = 0.45;
          this.strike(u, def, tu || null, tb || null, tgtPos.x, tgtPos.z);
        }
        return;
      }
      if (u.stance === 'hold' && u.order === 'guard') { u.tgtU = 0; u.tgtB = 0; u.mode = 'idle'; return; }
      if (u.stance === 'defensive' && u.order === 'guard' && Math.hypot(tgtPos.x - u.ox, tgtPos.z - u.oz) > 9) {
        u.tgtU = 0; u.tgtB = 0; u.mode = 'idle'; return;
      }
      if (def.role === 'siege' && !tu && !tb) return;
      u.mode = 'attack';
      if (u.pi >= u.path.length || u.repath <= 0) {
        if (tu) this.goTo(u, tu.x, tu.z, (x, z) => Math.hypot(x + 0.5 - tu!.x, z + 0.5 - tu!.z) <= Math.max(1, def.range * 0.85), 3000);
        else if (tb) this.goToBuilding(u, tb);
        u.repath = 0.7 + Math.random() * 0.3;
      }
      const r = this.follow(u, dt);
      if (r === 'blocked') u.repath = 0;
      return;
    }

    if (u.mode === 'attack') { u.mode = 'idle'; u.path = []; }
    if (u.order === 'move' || u.order === 'amove' || u.order === 'retreat') {
      if (u.mode !== 'move') { u.mode = 'move'; if (u.pi >= u.path.length) this.goTo(u, u.ox, u.oz); }
      const r = this.follow(u, dt, u.order === 'retreat' ? 1.25 : 1);
      if (r === 'blocked' && u.tgtB) { u.mode = 'attack'; return; }
      if (r === 'blocked' && u.repath <= 0) this.goTo(u, u.ox, u.oz);
      if (r === 'arrived') {
        if (Math.hypot(u.ox - u.x, u.oz - u.z) > 3 && u.repath <= 0) { this.goTo(u, u.ox, u.oz); u.repath = 2; }
        else { u.order = 'guard'; u.mode = 'idle'; u.path = []; }
      }
      return;
    }

    if (Math.hypot(u.ox - u.x, u.oz - u.z) > 4.5 && u.pi >= u.path.length && u.repath <= 0) {
      this.goTo(u, u.ox, u.oz); u.repath = 3;
    }
    if (u.pi < u.path.length) {
      const r = this.follow(u, dt, u.type === 'king' ? 0.80 : 0.92);
      // CRITICAL FIX: reset mode back to 'idle' once a patrolling guard or strolling King arrives!
      if (r !== 'moving') { u.mode = 'idle'; u.path = []; u.pi = 0; }
    } else {
      if (u.mode === 'move') u.mode = 'idle';
      if (def.role !== 'siege') {
        // Royal guard crisp salute when Sultan Farhad Shah strolls close!
        if (u.type !== 'king' && u.socialT <= 0 && u.scan <= 0.02) {
          const kingClose = this.findUnits(u.x, u.z, 3.6, (o) => o.team === u.team && o.type === 'king')[0];
          if (kingClose && Math.random() < 0.45) { u.socialT = 2.2; u.socialU = kingClose.id; }
        } else if (u.socialT > 0 && u.socialU) {
          const p = this.U.get(u.socialU);
          if (p && p.mode !== 'dead') this.turnToward(u, p.x, p.z, dt, 8);
        }
        // Soft friendly separation so idle squads form clean readable formations
        const near = this.findUnits(u.x, u.z, 0.52, (o) => o.id !== u.id && UNITS[o.type].role !== 'civil');
        if (near.length) {
          let sx = 0, sz = 0;
          for (const o of near) {
            const dx = u.x - o.x, dz = u.z - o.z, d = Math.hypot(dx, dz) || 0.01;
            sx += (dx / d) * (0.52 - d); sz += (dz / d) * (0.52 - d);
          }
          const nx = u.x + sx * dt * 2.2, nz = u.z + sz * dt * 2.2;
          const ix = Math.floor(nx), iz = Math.floor(nz);
          if (this.map.inb(ix, iz) && !this.tb[iz * this.N + ix] && !this.occ[iz * this.N + ix]) {
            u.x = nx; u.z = nz;
          }
        }
      }
    }
  }

  updateLadder(u: Unit, dt: number, def: (typeof UNITS)[string]) {
    let tb = u.tgtB ? this.B.get(u.tgtB) : undefined;
    if (u.order === 'retreat' || u.order === 'move') {
      const r = this.follow(u, dt);
      if (r === 'arrived') { u.order = 'guard'; u.mode = 'idle'; }
      return;
    }
    if (!tb || BUILDINGS[tb.type].kind !== 'wall') {
      tb = undefined; u.tgtB = 0;
      if (u.scan <= 0 && u.order === 'amove') {
        u.scan = 0.8; let best: Building | null = null, bd = 1e9;
        for (const b of this.B.values()) {
          if (!this.hostile(u.team, b.team) || BUILDINGS[b.type].kind !== 'wall') continue;
          const d = this.rectDist(b, u.x, u.z);
          if (d < 28 && d < bd) { bd = d; best = b; }
        }
        if (best) { tb = best; u.tgtB = best.id; }
      }
    }
    if (tb) {
      if (this.rectDist(tb, u.x, u.z) <= 1.7) {
        u.mode = 'attack'; u.path = []; u.st = 2;
        if (u.ladderCd <= 0) {
          const dur = def.ladder!, rad = def.siegeMul === 0 ? 3 : 1.5;
          for (const b of this.B.values()) {
            if (b.team === tb.team && BUILDINGS[b.type].kind === 'wall' && Math.hypot(b.x - tb.x, b.z - tb.z) <= rad) {
              b.ladderUntil = this.time + dur;
            }
          }
          u.ladderCd = dur;
          this.emit({ type: 'build', x: tb.x, z: tb.z });
          this.emit({ type: 'float', x: tb.x + 0.5, z: tb.z + 0.5, text: 'نردبان نصب شد!', color: '#fde047' });
          if (this.teams[tb.team].human) {
            this.say('دشمن نردبان به دیوار زد!', 'bad');
            this.emit({ type: 'alert', x: tb.x, z: tb.z });
          }
          u.tgtB = 0; u.order = 'guard';
        }
      } else if (u.pi >= u.path.length || u.repath <= 0) {
        u.mode = 'move'; this.goToBuilding(u, tb); u.repath = 1;
      } else this.follow(u, dt);
      return;
    }
    if (u.pi < u.path.length) this.follow(u, dt);
  }

  strike(u: Unit, def: (typeof UNITS)[string], tu: Unit | null, tb: Building | null, tx: number, tz: number) {
    const life = u.team === 0 ? readPlatformScore() : null;
    let dmg = def.dmg * (1 + Math.min(0.4, u.kills * 0.025)) * (life ? lifeEffects(life).armyDamage : 1);
    if (tu && def.antiCav && UNITS[tu.type].horse) dmg *= def.antiCav;
    const pierce = def.armorPierce || 0;
    if (def.range > 3) {
      const kind: Proj['kind'] = def.id === 'catapult' ? 'stone' : def.fire ? 'fire' : def.id === 'ballista' ? 'bolt' : 'arrow';
      const sy = this.groundY(u.x, u.z) + (kind === 'stone' ? 1.1 : kind === 'bolt' ? 0.65 : 0.45);
      this.fire(u.x, sy, u.z, tu, tb, dmg, u.team, kind, def.splash || 0, def.siegeMul, pierce, tx, tz);
      this.emit({ type: kind === 'stone' ? 'stone' : kind === 'fire' ? 'fire' : 'shot', x: u.x, z: u.z, team: u.team });
    } else {
      this.emit({ type: 'hit', x: tx, z: tz, team: u.team, kind: tb ? 'wall' : 'flesh' });
      if (tu) {
        this.damageUnit(tu, dmg, u, u.team, pierce);
      } else if (tb) {
        const sdmg = dmg * def.siegeMul;
        this.damageBuilding(tb, sdmg, u.team);
        if (def.fire) { tb.burn = Math.max(tb.burn, 10); this.ignitePitch(tx, tz, 2.5); }
        if (def.id === 'ram' || def.id === 'tunneler') {
          this.emit({ type: 'float', x: tx, z: tz, text: `-${Math.round(sdmg)}`, color: '#fb923c' });
        }
      }
      if (def.fire) this.ignitePitch(tx, tz, 2.2);
    }
  }

  fire(
    sx: number, sy: number, sz: number, tu: Unit | null, tb: Building | null,
    dmg: number, team: number, kind: Proj['kind'], splash: number, mul: number, pierce: number,
    tx?: number, tz?: number,
  ) {
    const gx = tx ?? tu?.x ?? 0, gz = tz ?? tu?.z ?? 0, d = Math.hypot(gx - sx, gz - sz);
    const spd = kind === 'stone' ? 9.5 : kind === 'fire' ? 10.5 : kind === 'bolt' ? 23 : 18.5;
    const dur = Math.max(0.18, d / spd);
    if (this.proj.length > 200) this.proj.shift();
    const spread = kind === 'arrow' || kind === 'fireArrow' ? 0.55 : kind === 'fire' ? 0.35 : 0;
    this.proj.push({
      x: sx, y: sy, z: sz, sx, sy, sz,
      tx: gx + (Math.random() - 0.5) * spread, tz: gz + (Math.random() - 0.5) * spread,
      t: 0, dur, kind, dmg, team, tgtU: tu?.id || 0, tgtB: tb?.id || 0, splash, mul, pierce,
    });
  }

  updateProj(dt: number) {
    for (let i = this.proj.length - 1; i >= 0; i--) {
      const p = this.proj[i]; p.t += dt; const k = Math.min(1, p.t / p.dur);
      if (p.tgtU) { const u = this.U.get(p.tgtU); if (u && u.mode !== 'dead') { p.tx = u.x; p.tz = u.z; } }
      p.x = p.sx + (p.tx - p.sx) * k; p.z = p.sz + (p.tz - p.sz) * k;
      const ty = this.groundY(p.tx, p.tz) + 0.3;
      const arc = p.kind === 'stone' ? 2.8 : p.kind === 'fire' ? 1.8 : p.kind === 'bolt' ? 0.28 : 0.85;
      p.y = p.sy + (ty - p.sy) * k + Math.sin(k * Math.PI) * arc * Math.min(1.6, p.dur);
      if (k >= 1) {
        this.proj.splice(i, 1);
        if (p.kind === 'stone') {
          this.emit({ type: 'hit', x: p.tx, z: p.tz, team: p.team, kind: 'boom' });
          const b = p.tgtB ? this.B.get(p.tgtB) : null;
          if (b) {
            this.damageBuilding(b, p.dmg * p.mul, p.team);
            this.emit({ type: 'float', x: p.tx, z: p.tz, text: `-${Math.round(p.dmg * p.mul)}`, color: '#fb923c' });
          }
          for (const bb of this.B.values()) {
            if (bb !== b && this.hostile(p.team, bb.team) && this.rectDist(bb, p.tx, p.tz) < p.splash * 0.65) {
              this.damageBuilding(bb, p.dmg * p.mul * 0.5, p.team);
            }
          }
          for (const u of this.findUnits(p.tx, p.tz, p.splash || 1.6, (o) => this.hostile(p.team, o.team))) {
            this.damageUnit(u, p.dmg * 0.65, null, p.team, 0.35);
          }
        } else if (p.kind === 'fire') {
          this.emit({ type: 'fire', x: p.tx, z: p.tz, team: p.team });
          this.ignitePitch(p.tx, p.tz, 2.8);
          for (const u of this.findUnits(p.tx, p.tz, p.splash || 1.4, (o) => this.hostile(p.team, o.team))) {
            this.damageUnit(u, p.dmg * 0.85, null, p.team, 0.45);
          }
          const b = p.tgtB ? this.B.get(p.tgtB) : null;
          if (b) { this.damageBuilding(b, p.dmg * p.mul, p.team); b.burn = Math.max(b.burn, 12); }
        } else if (p.tgtU) {
          if (p.kind === 'fireArrow') this.ignitePitch(p.tx, p.tz, 2.0);
          const u = this.U.get(p.tgtU);
          if (u && u.mode !== 'dead' && Math.hypot(u.x - p.tx, u.z - p.tz) < 1.3 && Math.random() < 0.85) {
            this.emit({ type: 'hit', x: u.x, z: u.z, team: p.team, kind: 'flesh' });
            this.damageUnit(u, p.dmg, null, p.team, p.pierce);
          }
        } else if (p.tgtB) {
          if (p.kind === 'fireArrow') this.ignitePitch(p.tx, p.tz, 2.0);
          const b = this.B.get(p.tgtB);
          if (b) this.damageBuilding(b, p.dmg * p.mul, p.team);
        }
      }
    }
  }

  damageBuilding(b: Building, dmg: number, byTeam: number) {
    if (!this.B.has(b.id)) return;
    b.hp -= dmg;
    if (b.team === 0 && this.alertCd <= 0 && byTeam >= 0) {
      this.alertCd = 7;
      const c = this.center(b);
      this.emit({ type: 'alert', x: c.x, z: c.z });
    }
    if (b.hp <= 0) this.destroyBuilding(b, byTeam);
    else if (this.teams[b.team].human && this.time % 12 < 0.2) this.teams[b.team].penalty += 0.2;
  }
  destroyBuilding(b: Building, byTeam: number) {
    const def = BUILDINGS[b.type], t = this.teams[b.team];
    this.emit({ type: 'destroy', x: b.x + def.fp[0] / 2, z: b.z + def.fp[1] / 2, team: b.team, kind: def.kind });
    const was = { x: b.x, z: b.z, turn: b.turn, type: b.type, team: b.team };
    this.removeBuilding(b, false);
    if (was.type === 'drawbridge') this.placeRaw(was.team, 'moat', was.x, was.z, 0, true);
    if (t.human) { this.say(`${def.name} شما نابود شد!`, 'bad'); t.penalty += 2; t.penaltyT = 60; }
    else if (byTeam === 0) this.say(`${def.name} دشمن نابود شد!`, 'good');
    if (b.id === t.keep) this.defeat(b.team);
  }
  defeat(team: number) {
    const t = this.teams[team]; t.alive = false;
    this.say(t.human ? 'قلعه مرکزی شما سقوط کرد!' : `${t.name} شکست خورد!`, t.human ? 'bad' : 'good');
    for (const u of this.U.values()) if (u.team === team) this.kill(u);
    for (const b of [...this.B.values()]) if (b.team === team) {
      this.emit({ type: 'destroy', x: b.x, z: b.z, team, kind: 'tower' });
      this.removeBuilding(b, false);
    }
    for (const o of this.teams) delete o.rel[team];
    if (t.human) {
      this.state = 'lost';
      this.emit({ type: 'defeat', x: 0, z: 0 });
    } else if (this.teams.length > 1 && this.teams.every((x) => x.human || !x.alive || this.teams[0].rel[x.id] === 'ally')) {
      this.state = 'won';
      this.emit({ type: 'victory', x: 0, z: 0 });
    }
  }

  // ───────────────────────── jobs / economy ─────────────────────────
  assignJobs(team: number) {
    const idle: Unit[] = [];
    for (const u of this.U.values()) {
      if (u.team === team && u.type === 'peasant' && u.mode !== 'dead' && !u.home && u.mode !== 'build' && u.mode !== 'flee' && u.mode !== 'extinguish' && !u.cargo) {
        idle.push(u);
      }
    }
    const take = (x: number, z: number) => {
      let bi = -1, bd = 1e9;
      idle.forEach((u, i) => { const d = (u.x - x) ** 2 + (u.z - z) ** 2; if (d < bd) { bd = d; bi = i; } });
      return bi < 0 ? null : idle.splice(bi, 1)[0];
    };
    const mine = [...this.B.values()].filter((b) => b.team === team);
    for (const b of mine) b.workers = b.workers.filter((id) => { const u = this.U.get(id); return !!u && u.mode !== 'dead' && u.home === b.id; });
    for (const b of mine) if (b.prog < 1) {
      let have = 0; for (const u of this.U.values()) if (u.mode === 'build' && u.tgtB === b.id) have++;
      const c = this.center(b);
      while (have < 2 && idle.length) {
        const u = take(c.x, c.z); if (!u) break;
        u.mode = 'build'; u.tgtB = b.id; u.path = []; have++;
      }
    }
    const prods = mine
      .filter((b) => b.prog >= 1 && BUILDINGS[b.type].workers > 0 && b.workers.length < BUILDINGS[b.type].workers)
      .sort((a, b) => (BUILDINGS[a.type].prio || 9) - (BUILDINGS[b.type].prio || 9));
    for (const b of prods) {
      const c = this.center(b), need = BUILDINGS[b.type].workers - b.workers.length;
      for (let k = 0; k < need && idle.length; k++) {
        const u = take(c.x, c.z); if (!u) break;
        u.home = b.id; u.mode = 'work'; u.path = []; b.workers.push(u.id);
      }
    }
  }

  calcStats(team: number): Stats {
    const t = this.teams[team], cap = emptyStock();
    let housing = 0, bonus = 0, towers = 0, jobs = 0, nb = 0, activeInns = 0;
    for (const b of this.B.values()) {
      if (b.team !== team) continue;
      const d = BUILDINGS[b.type]; nb++;
      if (b.prog < 1) continue;
      housing += d.housing || 0;
      const staffed = d.workers === 0 || b.workers.length > 0;
      if (d.pop && staffed) bonus += d.pop;
      if (b.type === 'inn' && staffed) activeInns++;
      if (d.kind === 'tower') towers++;
      if (d.workers) jobs += d.workers - b.workers.length;
      if (d.store === 'all') for (const k of RES) cap[k] += d.cap!;
      else if (d.store === 'food') for (const k of RES) { if (RES_INFO[k].food) cap[k] += d.cap!; }
      else if (d.store === 'goods') for (const k of RES) { if (!RES_INFO[k].food) cap[k] += d.cap!; }
      else if (d.store === 'armoury') { cap.weapons += d.cap!; cap.armor += d.cap!; }
    }
    cap.gold = 999999; cap.water = Math.max(cap.water, 240) + 120;
    let peasants = 0, army = 0, idle = 0, strength = 0;
    for (const u of this.U.values()) {
      if (u.team !== team || u.mode === 'dead') continue;
      const d = UNITS[u.type];
      if (d.role === 'civil') { peasants++; if (!u.home && u.mode !== 'build') idle++; }
      else { army++; strength += d.hp * 0.1 + d.dmg * (d.range > 3 ? 1.25 : 1) * 0.8 + d.armor * 2; }
    }
    let variety = 0, foodTotal = 0;
    for (const f of FOODS) { foodTotal += t.res[f]; if (t.res[f] >= 3) variety++; }
    let wages = 0;
    for (const u of this.U.values()) if (u.team === team && u.mode !== 'dead') wages += UNITS[u.type].wage;
    const life = team === 0 ? readPlatformScore() : null;
    const income = peasants * TAX_LEVELS[t.tax].gold * (life ? lifeEffects(life).income : 1);
    const hasAleBonus = activeInns > 0 && t.res.ale >= 1;
    const aleBonus = hasAleBonus ? Math.min(8, activeInns * 4) : 0;
    const popParts: PopParts = {
      base: 50,
      tax: TAX_LEVELS[t.tax].pop,
      ration: RATIONS[t.ration].pop,
      variety: Math.min(15, variety * 3),
      civic: Math.min(34, Math.round(bonus * 10) / 10),
      ale: aleBonus,
      defense: Math.min(14, Math.round((Math.min(8, towers * 0.9) + Math.min(6, army * 0.25)) * 10) / 10),
      water: t.thirst ? -12 : 3,
      hunger: t.hunger > 3 ? -18 : 0,
      housing: peasants > housing ? -8 : 0,
      penalty: -Math.min(40, Math.round(t.penalty * 10) / 10),
      wealth: t.res.gold > 150 ? 2 : 0,
      life: life ? lifeEffects(life).morale : 0,
    };
    const targetPop = Math.max(0, Math.min(100,
      popParts.base + popParts.tax + popParts.ration + popParts.variety + popParts.civic +
      popParts.ale + popParts.defense + popParts.water + popParts.hunger + popParts.housing +
      popParts.penalty + popParts.wealth + popParts.life,
    ));
    const s: Stats = {
      housing, peasants, army, cap, popBonus: bonus, towers, variety, idle, jobsOpen: jobs,
      foodTotal, foodRate: peasants * 0.008 * RATIONS[t.ration].k, income, wages,
      buildings: nb, strength, targetPop, popParts, hasAleBonus,
    };
    this.st[team] = s;
    return s;
  }

  economyTick() {
    for (const t of this.teams) {
      if (!t.alive) continue;
      const s = this.calcStats(t.id), R = t.res;
      // food consumption balanced across available food types
      let need = s.peasants * 0.008 * RATIONS[t.ration].k, left = need;
      for (let pass = 0; pass < 3 && left > 1e-6; pass++) {
        const avail = FOODS.filter((f) => R[f] > 1e-6);
        if (!avail.length) break;
        const share = left / avail.length;
        for (const f of avail) { const e = Math.min(R[f], share); R[f] -= e; left -= e; }
      }
      const hungry = need > 0 && left > need * 0.2;
      t.hunger = hungry ? t.hunger + 1 : Math.max(0, t.hunger - 2);
      const wn = s.peasants * 0.003; t.thirst = R.water < wn; R.water = Math.max(0, R.water - wn);
      if (s.hasAleBonus) R.ale = Math.max(0, R.ale - 0.045);
      if (t.hunger > 26 && s.peasants > 3 && Math.random() < 0.1) {
        const p = [...this.U.values()].find((u) => u.team === t.id && u.type === 'peasant' && u.mode !== 'dead');
        if (p) { this.kill(p); if (t.human) this.say('شهروندی از گرسنگی جان باخت!', 'bad'); }
      }
      // gold
      R.gold += s.income;
      if (R.gold >= s.wages) R.gold -= s.wages; else R.gold = 0;
      for (const k of RES) R[k] = Math.min(R[k], s.cap[k]);
      // popularity
      t.penaltyT -= 1; if (t.penaltyT <= 0) t.penalty = t.penalty > 0 ? Math.max(0, t.penalty - 0.35) : Math.min(0, t.penalty + 0.35);
      t.popularity += Math.max(-1.5, Math.min(1.5, s.targetPop - t.popularity));
      t.popularity = Math.max(0, Math.min(100, t.popularity));
      // immigration / emigration
      const kb = this.keepOf(t.id);
      if (kb) {
        if (s.peasants < s.housing && t.popularity >= 30 && !hungry && s.foodTotal > s.peasants * 0.55) {
          // Deliberate, unhurried immigration: ~1 new citizen every 6-12s at high popularity
          // (was a flood every ~1.5s — the realm used to fill all housing in minutes).
          t.immAcc += Math.max(0.01, (t.popularity - 22) / 480);
          if (t.immAcc >= 1) { t.immAcc = 0; const p = this.doorPos(kb); this.spawnUnit('peasant', t.id, p.x, p.z); }
        }
        if (t.popularity < 20 && s.peasants > 2) {
          t.emAcc += 0.09;
          if (t.emAcc >= 1) {
            t.emAcc = 0;
            const p = [...this.U.values()].find((u) => u.team === t.id && u.type === 'peasant' && u.mode !== 'dead' && !u.home);
            if (p) this.U.delete(p.id);
          }
        }
      }
      // trade / alliance passive caravan income
      for (const o of this.teams) {
        if (o.id !== t.id && (t.rel[o.id] === 'trade' || t.rel[o.id] === 'ally') && o.alive) {
          R.gold += t.rel[o.id] === 'ally' ? 0.3 : 0.22;
        }
      }
    }
    this.droughtT = Math.max(0, this.droughtT - 1);
    this.eventT -= 1; if (this.eventT <= 0) { this.eventT = 155 + Math.random() * 115; this.randomEvent(); }
    for (const k of Object.keys(this.priceMult)) this.priceMult[k] += (1 - this.priceMult[k]) * 0.02;
    // Eternal living oasis: sprout a fresh palm/olive sapling when living trees thin out
    // (counts only living trees, reuses dead slots to keep treeAt indices valid, and avoids stacking or roads!)
    if (this.teams.length === 1 && Math.random() < 0.14 && this.map.oases.length > 0) {
      let aliveTrees = 0;
      let freeSlot = -1;
      for (let ti = 0; ti < this.map.trees.length; ti++) {
        if (this.map.trees[ti].wood > 0) aliveTrees++;
        else if (freeSlot < 0) freeSlot = ti;
      }
      if (aliveTrees < 110) {
        const o = this.map.oases[Math.floor(Math.random() * this.map.oases.length)];
        const a = Math.random() * Math.PI * 2, d = o.r * (1.5 + Math.random() * 2.2);
        const tx = Math.floor(o.x + Math.cos(a) * d), tz = Math.floor(o.z + Math.sin(a) * d);
        if (this.map.inb(tx, tz)) {
          const idx = tz * this.N + tx;
          const tt = this.map.t[idx];
          if (!this.occ[idx] && !this.treeAt[idx] && this.map.road[idx] < 60 && (tt === T.Grass || tt === T.Fertile || tt === T.Scrub)) {
            const sapling = { x: tx + 0.5, z: tz + 0.5, k: Math.random() < 0.6 ? 1 : 2, wood: 42 };
            if (freeSlot >= 0) {
              this.map.trees[freeSlot] = sapling;
              this.treeAt[idx] = freeSlot + 1;
            } else {
              this.map.trees.push(sapling);
              this.treeAt[idx] = this.map.trees.length;
            }
            this.tV++;
          }
        }
      }
    }
    // Solo living desert caravan bonus so isolated trading market flourishes nicely
    if (this.teams.length === 1 && this.teams[0].alive) {
      let hasMkt = false;
      for (const b of this.B.values()) if (b.team === 0 && b.type === 'market' && b.prog >= 1) { hasMkt = true; break; }
      if (hasMkt) this.teams[0].res.gold += 0.45;
    }
  }

  randomEvent() {
    const p = this.teams[0]; if (!p.alive) return;
    const r = Math.random();
    if (r < 0.22) {
      const g = 90 + Math.floor(Math.random() * 130); p.res.gold += g;
      this.say(`کاروان ابریشم رسید! +${g} طلا به خزانه افزوده شد.`, 'good');
    } else if (r < 0.42) {
      const w = 32 + Math.floor(Math.random() * 42);
      p.res.wheat = Math.min(p.res.wheat + w, this.st[0]?.cap.wheat ?? 999);
      this.say(`برداشت پربرکت! +${w} گندم به انبار رسید.`, 'good');
    } else if (r < 0.56) {
      this.droughtT = 80;
      this.say('موج گرما و خشکسالی! بازده چاه‌ها ۸۰ ثانیه کاهش یافت.', 'warn');
    } else if (r < 0.72) {
      const ks = Object.keys(this.priceMult).filter((k) => k !== 'gold' && k in RES_INFO);
      if (!ks.length) return;
      const k = ks[Math.floor(Math.random() * ks.length)], f = Math.random() < 0.5 ? 0.58 : 1.62;
      this.priceMult[k] = f;
      this.say(`نوسان بازار: قیمت ${RES_INFO[k as Res].name} ${f > 1 ? 'افزایش یافت' : 'ارزان شد'}.`, 'info');
    } else if (r < 0.86) {
      const hasPharm = [...this.B.values()].some((b) => b.team === 0 && b.type === 'pharmacy' && b.prog >= 1 && b.workers.length > 0);
      if (hasPharm) {
        this.say('داروخانه شهر جلوی شیوع بیماری را به طور کامل گرفت!', 'good');
      } else {
        const hasCh = [...this.B.values()].some((b) => b.team === 0 && ['chapel', 'church', 'cathedral'].includes(b.type) && b.prog >= 1);
        p.penalty += hasCh ? 3.5 : 9; p.penaltyT = 55;
        if (!hasCh) {
          const ps = [...this.U.values()].filter((u) => u.team === 0 && u.type === 'peasant' && u.mode !== 'dead');
          for (let i = 0; i < Math.min(2, ps.length); i++) this.kill(ps[i]);
        }
        this.say(hasCh ? 'بیماری شیوع یافت اما نیایشگاه از شدت آن کاست.' : 'شیوع بیماری! ساخت داروخانه از شهر محافظت می‌کند.', 'bad');
      }
    } else {
      const bs = [...this.B.values()].filter((b) => b.team === 0 && b.prog >= 1 && b.type !== 'keep' && !['wall', 'moat', 'trap', 'pitch'].includes(BUILDINGS[b.type].kind));
      if (bs.length) {
        const b = bs[Math.floor(Math.random() * bs.length)];
        b.hp = Math.max(15, b.hp * 0.64);
        const c = this.center(b);
        this.emit({ type: 'fire', x: c.x, z: c.z });
        this.emit({ type: 'alert', x: c.x, z: c.z });
        this.say(`آتش‌سوزی در ${BUILDINGS[b.type].name}! آن را تعمیر کنید.`, 'bad');
      }
    }
  }

  trade(team: number, res: Res, qty: number, buy: boolean): { ok: boolean; msg: string } {
    const t = this.teams[team];
    if (![...this.B.values()].some((b) => b.team === team && b.type === 'market' && b.prog >= 1)) return { ok: false, msg: 'ابتدا بازار بسازید' };
    if (res === 'gold') return { ok: false, msg: 'نامعتبر' };
    const p = RES_INFO[res].base * (this.priceMult[res] || 1);
    if (buy) {
      const cost = Math.ceil(p * 1.28 * qty);
      if (t.res.gold < cost) return { ok: false, msg: 'طلا کافی نیست' };
      const room = (this.st[team]?.cap[res] ?? 999) - t.res[res];
      if (room < qty) return { ok: false, msg: 'انبار جا ندارد' };
      t.res.gold -= cost; t.res[res] += qty;
      return { ok: true, msg: `${qty} ${RES_INFO[res].name} خریداری شد (${cost} طلا)` };
    }
    if (t.res[res] < qty) return { ok: false, msg: 'موجودی کافی نیست' };
    const g = Math.floor(p * 0.74 * qty);
    t.res[res] -= qty; t.res.gold += g;
    return { ok: true, msg: `${qty} ${RES_INFO[res].name} فروخته شد (+${g} طلا)` };
  }

  // ───────────────────────── offline catch-up ─────────────────────────
  simulateOffline(seconds: number): { seconds: number; delta: Partial<Stock> } {
    const eff = Math.min(seconds, 4 * 3600) * 0.45, before = { ...this.teams[0].res };
    const stepLen = 30, steps = Math.min(240, Math.ceil(eff / stepLen));
    for (let s = 0; s < steps; s++) {
      for (const t of this.teams) {
        if (!t.alive) continue;
        const st = this.calcStats(t.id), pe = 0.72 + t.popularity / 190;
        for (const b of this.B.values()) {
          if (b.team !== t.id || b.prog < 1) continue;
          const d = BUILDINGS[b.type]; if (!d.recipe) continue;
          const staff = d.workers ? Math.min(1, b.workers.length / d.workers) : 0; if (!staff) continue;
          let cycles = (stepLen * staff * pe) / d.recipe.time;
          if (d.recipe.inp) for (const k in d.recipe.inp) cycles = Math.min(cycles, t.res[k as Res] / ((d.recipe.inp as Record<string, number>)[k]));
          if (d.recipe.site === 'trees' && !this.map.trees.some((tr) => tr.wood > 0 && Math.hypot(tr.x - b.x, tr.z - b.z) < 12.5)) continue;
          if ((d.recipe.site === 'rock' || d.recipe.site === 'iron')) {
            const c = this.center(b);
            if (this.findDeposit(c.x, c.z, d.recipe.site === 'rock' ? T.Rock : T.Iron, 5.5 + this.dims(d, b.turn)[0] / 2) < 0) continue;
          }
          if (cycles <= 0) continue;
          if (d.recipe.inp) for (const k in d.recipe.inp) t.res[k as Res] -= ((d.recipe.inp as Record<string, number>)[k]) * cycles;
          for (const k in d.recipe.out) t.res[k as Res] += ((d.recipe.out as Record<string, number>)[k]) * cycles * (d.recipe.yield ? Math.max(0.4, b.fert) : 1);
        }
        let need = st.peasants * 0.008 * RATIONS[t.ration].k * stepLen;
        for (const f of FOODS) { const e = Math.min(t.res[f], need / FOODS.length + 0.0001); t.res[f] -= e; need -= e; }
        t.res.water = Math.max(0, t.res.water - st.peasants * 0.003 * stepLen);
        t.res.gold += st.income * stepLen - Math.min(t.res.gold, st.wages * stepLen);
        for (const k of RES) t.res[k] = Math.min(t.res[k], st.cap[k]);
      }
    }
    const delta: Partial<Stock> = {};
    for (const k of RES) { const d = Math.round(this.teams[0].res[k] - before[k]); if (d) delta[k] = d; }
    return { seconds: eff, delta };
  }

  // ───────────────────────── persistence ─────────────────────────
  toJSON(): any {
    const m = this.map;
    return {
      v: SAVE_VERSION, opts: this.opts, time: this.time, tod: this.tod, nextId: this.nextId,
      speed: this.speed, diff: this.diff, played: this.playedSeconds, state: this.state,
      map: {
        size: m.size, seed: m.seed, h: b64(m.h), t: b64(m.t), dep: b64(m.dep), road: b64(m.road),
        lock: b64(this.lock), starts: m.starts, oases: m.oases, trees: m.trees.filter((t) => t.wood > 0),
      },
      teams: this.teams.map((t) => ({ ...t })), priceMult: this.priceMult, eventT: this.eventT,
      buildings: [...this.B.values()].map((b) => ({ ...b, door: -1 })),
      units: [...this.U.values()].filter((u) => u.mode !== 'dead').map((u) => ({ ...u, path: [], pi: 0, sel: undefined, tgtU: 0 })),
      log: this.log.slice(-25), savedAt: Date.now(),
    };
  }
  static fromJSON(o: any): Sim {
    const s = new Sim(); s.opts = o.opts; s.diff = o.diff ?? 1;
    const mo = o.map, m = new GameMap(mo.size, mo.seed);
    m.h = fromB64(mo.h, Float32Array); m.t = fromB64(mo.t, Uint8Array); m.dep = fromB64(mo.dep, Uint16Array);
    if (mo.road) m.road = fromB64(mo.road, Uint8Array);
    m.starts = mo.starts; m.oases = mo.oases; m.trees = mo.trees;
    s.map = m; s.N = mo.size; s.initGrids(); s.lock = fromB64(mo.lock, Uint8Array);
    s.time = o.time; s.tod = o.tod; s.nextId = o.nextId; s.speed = o.speed || 1;
    s.playedSeconds = o.played || 0; s.state = o.state || 'playing';
    s.teams = o.teams; s.priceMult = o.priceMult && typeof o.priceMult === 'object' ? { ...o.priceMult } : {}; s.eventT = o.eventT ?? 120;
    for (const k of Object.keys(RES_INFO)) if (!Number.isFinite(s.priceMult[k])) s.priceMult[k] = 1;
    s.log = o.log || []; s.savedAt = o.savedAt || 0;
    for (const t of s.teams) {
      t.res.hops = t.res.hops ?? 0; t.res.ale = t.res.ale ?? 0;
      t.rel = Object.fromEntries(Object.entries(t.rel).map(([k, v]) => [+k, v])) as any;
      t.favor = Object.fromEntries(Object.entries(t.favor || {}).map(([k, v]) => [+k, v as number]));
    }
    for (const b of o.buildings as Building[]) {
      b.pitchFire = b.pitchFire ?? 0;
      s.B.set(b.id, b); const d = BUILDINGS[b.type]; if (!d) { s.B.delete(b.id); continue; }
      const [w, dd] = s.dims(d, b.turn);
      for (let z = b.z; z < b.z + dd; z++) for (let x = b.x; x < b.x + w; x++) s.occ[z * s.N + x] = b.id;
      b.workers = b.workers.filter((id) => (o.units as Unit[]).some((u) => u.id === id));
      if (b.prog >= 1) b.door = s.doorOf(b);
    }
    for (const u of o.units as Unit[]) if (UNITS[u.type]) {
      u.path = []; u.pi = 0; u.mv = 0; u.stance = u.stance || 'aggressive'; u.atkT = 0;
      u.hitT = 0; u.socialT = 0; u.socialU = 0;
      u.lane = Number.isFinite(u.lane) ? u.lane : (((u.id * 2654435761) >>> 0) % 1000 / 999 - 0.5) * 0.36;
      if (u.mode === 'extinguish') u.mode = 'idle';
      s.U.set(u.id, u);
    }
    for (const t of s.teams) s.calcStats(t.id);
    return s;
  }
}

export function scaleCost(c: Cost, k: number): Cost {
  const o: Cost = {};
  for (const key in c) (o as Record<string, number>)[key] = Math.floor(((c as Record<string, number>)[key]) * k);
  return o;
}
function b64(a: ArrayBufferView): string {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; const C = 0x8000;
  for (let i = 0; i < u.length; i += C) s += String.fromCharCode.apply(null, Array.from(u.subarray(i, i + C)));
  return btoa(s);
}
function fromB64<T extends Float32Array | Uint8Array | Uint16Array>(str: string, C: new (b: ArrayBuffer) => T): T {
  const s = atob(str), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return new C(u.buffer);
}
export { DIRS };
