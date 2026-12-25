import { readPlatformScore } from './platform';
import type { PlatformPulse } from './platform';
import { BUILDINGS, PERSONALITIES, RATIONS, RES_INFO, TAX_LEVELS, UNITS } from './data';
import type { Res } from './data';
import { Sim } from './sim';
import type { Building, Team, Unit } from './sim';

/**
 * Local Lord AI — fair rules (zero hidden bonuses or infinite resources).
 * Architecture:
 *  - Utility AI for balanced economy, housing, defense, and unit recruiting.
 *  - FSM for army control: build -> attack -> retreat, with defend & ally-help interrupts.
 *  - Behavior-tree placement fallback chain: anchor sampling -> inner ring -> outer ring.
 *  - A* pathfinding shared with the player.
 */
interface AiState {
  t: number; mode: 'build' | 'attack' | 'defend'; target: number; launched: number; launchT: number;
  walls: { type: string; x: number; z: number; turn: number; done: boolean }[] | null;
  D: number; lastBuild: number; expandT: number; allyHelpT: number;
}

export function aiHook(sim: Sim, dt: number) {
  for (const t of sim.teams) {
    if (t.human || !t.alive) continue;
    const a = t.ai as AiState;
    if (a.t === undefined) {
      Object.assign(a, { t: 2 + t.id, mode: 'build', target: -1, launched: 0, launchT: 0, walls: null, D: 10, lastBuild: 0, expandT: 0, allyHelpT: 0 });
    }
    a.t -= dt; if (a.t > 0) continue;
    a.t = 2.1;
    think(sim, t, a);
  }
}

function count(sim: Sim, team: number, type: string) {
  let n = 0; for (const b of sim.B.values()) if (b.team === team && b.type === type) n++;
  return n;
}
function ringBand(a: AiState, sim: Sim, team: number, x: number, z: number, w: number, d: number) {
  const k = sim.keepOf(team); if (!k) return false;
  const c = sim.center(k), cx = x + w / 2 - c.x, cz = z + d / 2 - c.z;
  const cheb = Math.max(Math.abs(cx), Math.abs(cz));
  return cheb > a.D - 2.1 - Math.max(w, d) / 2 && cheb < a.D + 1.5 + Math.max(w, d) / 2;
}
function findSpot(sim: Sim, team: number, type: string, a: AiState, inner: boolean) {
  const def = BUILDINGS[type], k = sim.keepOf(team); if (!k) return null;
  const c = sim.center(k), t = sim.teams[team];
  let best: { x: number; z: number; d: number } | null = null;
  const rmin = inner ? 4.2 : a.D + 3, rmax = inner ? a.D - 2.4 : t.territory - 2;
  const site = def.recipe?.site;
  let anchors: { x: number; z: number; r: number }[] = [];
  if (site === 'fertile') {
    anchors = sim.map.oases.filter((o) => Math.hypot(o.x - c.x, o.z - c.z) < t.territory + 5).map((o) => ({ x: o.x, z: o.z, r: 9.5 }));
  } else if (site === 'trees') {
    anchors = sim.map.trees.filter((tr) => tr.wood > 0 && Math.hypot(tr.x - c.x, tr.z - c.z) < t.territory).filter((_, i) => i % 3 === 0).map((tr) => ({ x: tr.x, z: tr.z, r: 5 }));
  } else if (site === 'rock' || site === 'iron') {
    const ty = site === 'rock' ? 4 : 7, N = sim.N;
    for (let z = 0; z < N; z += 2) for (let x = 0; x < N; x += 2) {
      if (sim.map.t[z * N + x] === ty && sim.map.dep[z * N + x] > 0 && Math.hypot(x - c.x, z - c.z) < t.territory) {
        anchors.push({ x, z, r: 5 });
      }
    }
  }
  for (let i = 0; i < (inner ? 90 : 160); i++) {
    let x: number, z: number;
    if (anchors.length) {
      const an = anchors[Math.floor(Math.random() * anchors.length)], aa = Math.random() * 6.283, rr = 1.5 + Math.random() * an.r;
      x = Math.round(an.x + Math.cos(aa) * rr - def.fp[0] / 2);
      z = Math.round(an.z + Math.sin(aa) * rr - def.fp[1] / 2);
    } else {
      const r = rmin + Math.random() * Math.max(1, rmax - rmin), an = Math.random() * 6.283;
      x = Math.round(c.x + Math.cos(an) * r - def.fp[0] / 2);
      z = Math.round(c.z + Math.sin(an) * r - def.fp[1] / 2);
    }
    if (ringBand(a, sim, team, x, z, def.fp[0], def.fp[1])) continue;
    if (!sim.canPlace(team, type, x, z, 0).ok) continue;
    const d = Math.hypot(x - c.x, z - c.z);
    if (!best || d < best.d) best = { x, z, d };
  }
  return best;
}
function tryBuild(sim: Sim, team: number, type: string, a: AiState): boolean {
  const def = BUILDINGS[type];
  const preferInner = !def.recipe?.site && def.cat !== 'castle';
  const spot = (preferInner && findSpot(sim, team, type, a, true)) || findSpot(sim, team, type, a, false) || (preferInner ? null : findSpot(sim, team, type, a, true));
  if (!spot) return false;
  return !!sim.place(team, type, spot.x, spot.z, 0);
}

function think(sim: Sim, t: Team, a: AiState) {
  const P = PERSONALITIES[t.personality!], st = sim.calcStats(t.id), k = sim.keepOf(t.id);
  if (!k) return;
  const kc = sim.center(k), time = sim.time, R = t.res;

  // Tax & ration policy
  if (t.popularity < 36 && t.tax > 1) t.tax--;
  else if (t.popularity > 72 && R.gold < 140 && t.tax < 3) t.tax++;
  t.ration = st.foodTotal > Math.max(45, st.peasants * 1.4) ? 2 : 1;

  // Defend interrupt (FSM) — focus the NEAREST threat, not a random first find
  const threats = sim.findUnits(kc.x, kc.z, 18, (u) => sim.hostile(t.id, u.team) && UNITS[u.type].role !== 'civil');
  if (threats.length > 1) {
    threats.sort((p, q) => ((p.x - kc.x) ** 2 + (p.z - kc.z) ** 2) - ((q.x - kc.x) ** 2 + (q.z - kc.z) ** 2));
  }
  const army = [...sim.U.values()].filter((u) => u.team === t.id && u.mode !== 'dead' && UNITS[u.type].role !== 'civil');
  if (threats.length && a.mode !== 'defend') a.mode = 'defend';
  if (a.mode === 'defend') {
    if (!threats.length) {
      a.mode = 'build';
      sim.orderMove(army.map((u) => u.id), kc.x + 3, kc.z + 3, 'move');
    } else {
      const c = threats[0];
      for (const u of army) if (u.order !== 'amove' || u.mode === 'idle') { u.order = 'amove'; u.tgtU = c.id; u.mode = 'attack'; }
    }
  }

  // Allied relief check: if allied with the player and player keep is attacked, send a squad!
  if (t.rel[0] === 'ally' && a.mode === 'build' && army.length >= 6 && time - a.allyHelpT > 45) {
    const pk = sim.keepOf(0);
    if (pk) {
      const pc = sim.center(pk);
      const pThreats = sim.findUnits(pc.x, pc.z, 18, (u) => sim.hostile(0, u.team) && UNITS[u.type].role !== 'civil');
      if (pThreats.length) {
        a.allyHelpT = time;
        const relief = army.slice(0, Math.ceil(army.length * 0.55));
        sim.orderMove(relief.map((u) => u.id), pThreats[0].x, pThreats[0].z, 'amove');
        sim.say(`متحد شما ${t.name} نیروی کمکی اعزام کرد!`, 'good');
      }
    }
  }

  // Repairs
  for (const b of sim.B.values()) {
    if (b.team === t.id && b.prog >= 1 && b.hp < b.maxHp * 0.62 && R.stone > 20 && ['tower', 'wall', 'gate', 'keep'].includes(BUILDINGS[b.type].kind)) {
      sim.repair(t.id, b.id); break;
    }
  }

  // Balanced economy (utility scoring — capped hovel growth prevents starvation!)
  const sites = [...sim.B.values()].filter((b) => b.team === t.id && b.prog < 1).length;
  const n = (ty: string) => count(sim, t.id, ty), mins = time / 60;
  const foodCritical = st.foodTotal < Math.max(22, st.peasants * 0.6);
  // Emergency relief: buy bread with the treasury before peasants starve (needs a market)
  if (st.foodTotal < 14 && R.gold > 90 && count(sim, t.id, 'market') > 0) sim.trade(t.id, 'bread', 15, true);
  if (sites < 3 || st.idle > 6) {
    const maxHovels = Math.min(10, 2 + n('farm') * 2 + n('hunter') + n('orchard') + n('dairy'));
    const needJobs = st.jobsOpen > 1 || st.idle < 4;
    const tooFewHomes = st.peasants + 4 >= st.housing && n('hovel') < maxHovels && needJobs;
    const foodShort = st.foodTotal < Math.max(38, st.peasants * 1.1) || (n('farm') + n('hunter') < 2);
    const waterPanic = t.thirst || R.water < 40;
    const cands: { type: string; s: number }[] = [
      { type: 'hovel', s: st.foodTotal > st.peasants * 1.15 + 24 && tooFewHomes ? 8.5 : 0 },
      { type: 'woodcutter', s: (1 + (P.econ > 0.6 ? 1 : 0) + (mins > 8 ? 1 : 0) - n('woodcutter')) * 7 + (R.wood < 75 ? 4 : 0) },
      { type: 'quarry', s: (1 + (P.def > 0.55 ? 1 : 0) - n('quarry')) * 6 + (R.stone < 60 ? 3 : 0) },
      { type: 'farm', s: (Math.min(4, 1 + Math.floor(mins * P.econ / 4.2)) - n('farm')) * (foodCritical ? 14 : foodShort ? 10 : 5) },
      { type: 'hunter', s: (Math.min(3, 1 + (n('farm') < 2 ? 1 : 0)) - n('hunter')) * (foodCritical ? 11 : foodShort ? 8 : 3.5) },
      { type: 'well', s: Math.max((1 - n('well')) * 6, waterPanic ? 10 : 0) },
      { type: 'mill', s: n('farm') > 0 ? (1 - n('mill')) * 5.5 : 0 },
      { type: 'bakery', s: n('mill') > 0 ? (Math.min(2, n('farm')) - n('bakery')) * 5 : 0 },
      { type: 'orchard', s: (P.econ > 0.5 ? 1 - n('orchard') : 0) * 3.5 },
      { type: 'dairy', s: (P.econ > 0.6 && mins > 3.5 ? 1 - n('dairy') : 0) * 3 },
      { type: 'barracks', s: (Math.min(2, 1 + Math.floor(mins * P.aggr / 8)) - n('barracks')) * (3 + 6 * P.aggr) },
      { type: 'mercenary', s: mins > 3.5 && R.gold > 140 ? (1 - n('mercenary')) * (4 * P.aggr + 2) : 0 },
      { type: 'fletcher', s: n('barracks') > 0 ? (1 + (P.aggr > 0.8 && mins > 8 ? 1 : 0) - n('fletcher')) * 5 : 0 },
      { type: 'ironmine', s: mins > 3 ? (1 - n('ironmine')) * 3.8 : 0 },
      { type: 'blacksmith', s: n('ironmine') > 0 ? (1 - n('blacksmith')) * 4.2 : 0 },
      { type: 'armourer', s: n('ironmine') > 0 && mins > 5.5 ? (1 - n('armourer')) * 2.8 : 0 },
      { type: 'stables', s: mins > 8 && P.aggr > 0.5 ? (1 - n('stables')) * 3.2 : 0 },
      { type: 'engineers', s: mins > 10 && P.siege > 0.35 ? (1 - n('engineers')) * 3.2 : 0 },
      { type: 'oilsmelter', s: mins > 8 && P.def > 0.55 ? (1 - n('oilsmelter')) * 2.5 : 0 },
      { type: 'market', s: mins > 4.5 && P.econ > 0.55 ? (1 - n('market')) * 2.4 : 0 },
      { type: 'pharmacy', s: mins > 6 ? (1 - n('pharmacy')) * 2.2 : 0 },
      { type: 'chapel', s: mins > 7 ? (1 - n('chapel')) * 2 : 0 },
      { type: 'stockpile', s: R.wood > 0.82 * st.cap.wood || R.stone > 0.82 * st.cap.stone ? 3.5 : 0 },
      { type: 'granary', s: st.foodTotal > 0.8 * st.cap.bread * 2 ? 2.5 : 0 },
    ];
    cands.sort((x, y) => y.s - x.s);
    for (const c of cands) {
      if (c.s <= 0.5) break;
      const def = BUILDINGS[c.type];
      if (!sim.canAfford(t.id, def.cost)) { if (c.s > 6.5) break; continue; }
      if (tryBuild(sim, t.id, c.type, a)) { a.lastBuild = time; break; }
    }
  }

  // Defences: wall ring, gates, corner & flanking towers
  const wallDrive = P.def * 0.8 + 0.12, wallStart = 320 / (0.4 + P.def);
  if (time > wallStart && R.stone > 24) {
    if (!a.walls) a.walls = planWalls(sim, t, a, kc);
    let placed = 0;
    for (const w of a.walls) {
      if (w.done) continue;
      if (!sim.canAfford(t.id, BUILDINGS[w.type].cost)) break;
      const ok = sim.canPlace(t.id, w.type, w.x, w.z, w.turn, false);
      if (ok.ok) { sim.place(t.id, w.type, w.x, w.z, w.turn); w.done = true; if (++placed >= 5 * wallDrive + 2) break; }
      else {
        const r = ok.reason || '';
        if (!r.includes('منابع کافی نیست') && !r.includes('خارج از قلمرو') && !r.includes('درخت مانع است')) {
          w.done = true;
        }
      }
    }
  }

  // Smart unit recruiting across Barracks, Mercenary Post, Stables, Engineers
  const trainers = [...sim.B.values()].filter((b) => b.team === t.id && b.prog >= 1 && BUILDINGS[b.type].train);
  const targetArmy = Math.min(72, 6 + mins * (1.5 + 2.8 * P.aggr) * (0.65 + 0.35 * P.econ)) + (a.mode === 'defend' ? 10 : 0);
  if (army.length < targetArmy && st.peasants > 8) {
    for (const b of trainers) {
      if (b.queue.length >= 2) continue;
      const opts = BUILDINGS[b.type].train!.map((id) => UNITS[id]).filter((u) => {
        if (!sim.canAfford(t.id, u.cost)) return false;
        if (u.role === 'siege' && (P.siege < 0.35 || mins < 9)) return false;
        if (u.id === 'engineer') return false;
        return true;
      });
      if (!opts.length) continue;
      // Smarter composition: never let the army become a melee blob — keep ≥30% ranged if the barracks can train some
      const rangedHave = army.filter((u) => UNITS[u.type].role === 'ranged').length;
      let pool = opts;
      if (army.length >= 5 && rangedHave < army.length * 0.3) {
        const rangedOpts = opts.filter((u) => u.role === 'ranged');
        if (rangedOpts.length) pool = rangedOpts;
      }
      const cnt: Record<string, number> = {};
      for (const u of army) cnt[u.type] = (cnt[u.type] || 0) + 1;
      let bestId = '', bs = -1;
      for (const u of pool) {
        const have = cnt[u.id] || 0;
        let w = u.role === 'melee' ? 1.0 : u.role === 'ranged' ? 0.85 : u.role === 'cav' ? 0.55 * P.aggr + 0.2
          : u.id === 'ram' ? 0.55 : u.id === 'catapult' ? 0.45 : u.id === 'ladderman' ? 0.35 : u.id === 'ballista' ? 0.15 : 0.1;
        if (u.id === 'knight') w *= 0.45;
        if (u.id === 'assassin') w *= 0.45 * P.aggr + 0.15;
        if (u.id === 'firethrower') w *= 0.45;
        if (u.id === 'slave') w *= 0.3;
        const s = (w * 3) / (1 + have) + Math.random() * 0.25;
        if (s > bs) { bs = s; bestId = u.id; }
      }
      if (bestId) sim.queueUnit(t.id, b.id, bestId);
    }
  }

  // Expansion
  if (t.personality === 'expansionist' && R.gold > 480 && time - a.expandT > 180) {
    a.expandT = time; sim.expand(t.id);
  }

  // War FSM
  armyLogic(sim, t, a, army, kc);
}

function planWalls(sim: Sim, t: Team, a: AiState, kc: { x: number; z: number }) {
  const D = a.D, cx = Math.floor(kc.x), cz = Math.floor(kc.z);
  const out: NonNullable<AiState['walls']> = [];
  let ex = sim.N / 2, ez = sim.N / 2, bd = 1e9;
  for (const o of sim.teams) if (o.id !== t.id && o.alive) {
    const kb = sim.keepOf(o.id);
    if (kb) { const c = sim.center(kb), d = Math.hypot(c.x - kc.x, c.z - kc.z); if (d < bd) { bd = d; ex = c.x; ez = c.z; } }
  }
  const dx = ex - kc.x, dz = ez - kc.z, horiz = Math.abs(dx) > Math.abs(dz);
  const gates: [number, number][] = horiz
    ? [[dx > 0 ? cx + D - 1 : cx - D, cz - 1], [dx > 0 ? cx - D : cx + D - 1, cz - 1]]
    : [[cx - 1, dz > 0 ? cz + D - 1 : cz - D], [cx - 1, dz > 0 ? cz - D : cz + D - 1]];
  for (const g of gates) out.push({ type: 'gate', x: g[0], z: g[1], turn: 0, done: false });
  for (const [sx, sz] of [[-D, -D], [D, -D], [-D, D], [D, D]]) out.push({ type: 'turret', x: cx + sx, z: cz + sz, turn: 0, done: false });
  for (const g of gates) {
    const o = horiz ? [[g[0], g[1] - 4], [g[0], g[1] + 5]] : [[g[0] - 4, g[1]], [g[0] + 5, g[1]]];
    for (const p of o) out.push({ type: P_TOWER(t), x: p[0], z: p[1], turn: 0, done: false });
  }
  for (let i = -D; i <= D; i++) {
    out.push({ type: 'wall', x: cx + i, z: cz - D, turn: 0, done: false });
    out.push({ type: 'wall', x: cx + i, z: cz + D, turn: 0, done: false });
  }
  for (let i = -D + 1; i < D; i++) {
    out.push({ type: 'wall', x: cx - D, z: cz + i, turn: 0, done: false });
    out.push({ type: 'wall', x: cx + D, z: cz + i, turn: 0, done: false });
  }
  return out;
}
const P_TOWER = (t: Team) => (t.personality === 'defensive' ? 'tower' : t.personality === 'aggressive' ? 'turret' : 'lookout');
function strengthOf(sim: Sim, team: number) { return sim.calcStats(team).strength; }

function armyLogic(sim: Sim, t: Team, a: AiState, army: Unit[], kc: { x: number; z: number }) {
  const P = PERSONALITIES[t.personality!], time = sim.time;
  const fighters = army.filter((u) => UNITS[u.type].role !== 'engineer' || UNITS[u.type].ladder || u.type === 'tunneler');
  if (a.mode === 'attack') {
    const tgt = sim.teams[a.target];
    if (!tgt || !tgt.alive || t.rel[a.target] !== 'war') {
      a.mode = 'build'; sim.orderMove(fighters.map((u) => u.id), kc.x + 3, kc.z + 3, 'move'); return;
    }
    if (fighters.length < a.launched * 0.35) {
      a.mode = 'build'; sim.orderMove(fighters.map((u) => u.id), kc.x + 3, kc.z + 3, 'retreat');
      sim.say(`${t.name} نیروهایش را عقب کشید تا بازسازی کند.`, 'info');
      return;
    }
    const tk = sim.keepOf(a.target), gc = centroid(fighters);
    for (const u of fighters) {
      if ((u.mode === 'idle' || u.order === 'guard') && !u.tgtU && !u.tgtB) {
        let dest = tk ? sim.center(tk) : gc;
        const near = sim.nearestEnemyBuilding(u, 30, (b) => (b.id === tgt.keep ? 4 : 0) + (BUILDINGS[b.type].kind === 'tower' ? -3 : 0));
        if (near && Math.random() < 0.6) dest = sim.center(near);
        u.order = 'amove'; u.ox = dest.x; u.oz = dest.z; u.mode = 'move'; sim.goTo(u, dest.x, dest.z);
      }
    }
    return;
  }
  if (a.mode !== 'build') return;
  const foes = sim.teams.filter((o) => o.id !== t.id && o.alive && t.rel[o.id] === 'war');
  if (!foes.length) return;
  const mine = army.filter((u) => UNITS[u.type].role !== 'engineer').length;
  const need = P.wave * (sim.diff === 0 ? 1.35 : sim.diff === 2 ? 0.85 : 1);
  const minTime = 240 + 200 * (1 - P.aggr);
  let best: Team | null = null, bs = -1e9;
  const myS = strengthOf(sim, t.id);
  for (const o of foes) {
    const ks = sim.keepOf(o.id); if (!ks) continue;
    const c = sim.center(ks), dist = Math.hypot(c.x - kc.x, c.z - kc.z);
    const ratio = myS / Math.max(5, strengthOf(sim, o.id));
    // Rational lord targets beatable targets: win chance dominates, distance secondary, no "always attack the human" bias
    const s = ratio * 2.2 - dist / 45 + (o.human ? 0.15 * P.aggr : 0);
    if (s > bs) { bs = s; best = o; }
  }
  if (!best) return;
  const ratio = myS / Math.max(5, strengthOf(sim, best.id));
  // Engagement discipline: only commit to war at parity or better (difficulty-scaled), never suicide at half strength
  const attackRatio = sim.diff === 0 ? 1.15 : sim.diff === 2 ? 0.75 : 0.9;
  const go = (mine >= need && time > minTime && ratio > attackRatio)
    || (t.personality === 'opportunist' && mine >= need * 0.6 && ratio > 1.55 && time > minTime * 0.7);
  if (go) {
    a.mode = 'attack'; a.target = best.id; a.launched = fighters.length; a.launchT = time;
    const tk = sim.keepOf(best.id)!, c = sim.center(tk);
    sim.orderMove(fighters.map((u) => u.id), c.x, c.z, 'amove');
    if (best.human) {
      sim.say(`${t.name} با ${fighters.length} نیرو به سمت قلعه شما یورش آورد!`, 'bad');
      sim.emit({ type: 'horn', x: kc.x, z: kc.z });
      sim.emit({ type: 'alert', x: kc.x, z: kc.z });
    }
  }
}
function centroid(us: Unit[]) {
  let x = 0, z = 0; for (const u of us) { x += u.x; z += u.z; }
  const n = Math.max(1, us.length); return { x: x / n, z: z / n };
}

// ───────────────────────── diplomacy (war / peace / trade / ally!) ─────────────────────────
export type DipAction = 'peace' | 'gift' | 'trade' | 'ally' | 'war';
export function diplomacy(sim: Sim, from: number, to: number, action: DipAction): string {
  const me = sim.teams[from], ai = sim.teams[to];
  if (!ai?.alive) return 'این فرمانروا دیگر وجود ندارد';
  const P = PERSONALITIES[ai.personality!], rel = me.rel[to];
  const fav = ai.favor[from] ?? 22;
  const ratio = strengthOf(sim, from) / Math.max(5, strengthOf(sim, to));
  if (action === 'gift') {
    if (me.res.gold < 100) return 'برای هدیه ۱۰۰ طلا لازم است';
    me.res.gold -= 100; ai.res.gold += 100;
    ai.favor[from] = Math.min(100, fav + 18);
    me.favor[to] = ai.favor[from];
    return `${ai.name} هدیه را پذیرفت (اعتماد: ${Math.round(ai.favor[from])})`;
  }
  if (action === 'war') {
    me.rel[to] = ai.rel[from] = 'war';
    ai.favor[from] = Math.max(0, fav - 35);
    me.favor[to] = ai.favor[from];
    return `به ${ai.name} اعلام جنگ شد!`;
  }
  if (action === 'peace') {
    if (rel !== 'war') return 'هم‌اکنون در صلح هستید';
    const score = P.peace * 1.15 + fav / 95 + (ratio > 1.2 ? 0.38 : -0.08) - (sim.time < 220 ? 0 : P.aggr * 0.25);
    if (score > 0.9) {
      me.rel[to] = ai.rel[from] = 'peace';
      return `${ai.name} پیمان صلح را پذیرفت`;
    }
    return `${ai.name} صلح را رد کرد (${score > 0.65 ? 'ابتدا هدیه بفرستید' : 'خواهان نبرد است'})`;
  }
  if (action === 'trade') {
    if (rel === 'war') return 'ابتدا صلح کنید';
    if (rel === 'trade' || rel === 'ally') return 'تجارت هم‌اکنون فعال است';
    if (me.res.gold < 100) return 'برای پیمان تجاری ۱۰۰ طلا لازم است';
    if (fav < 28) return 'اعتماد کافی نیست؛ هدیه بفرستید';
    me.res.gold -= 100;
    me.rel[to] = ai.rel[from] = 'trade';
    ai.favor[from] = Math.min(100, fav + 8);
    me.favor[to] = ai.favor[from];
    return 'پیمان تجاری امضا شد (+۱۳ طلا در دقیقه)';
  }
  if (action === 'ally') {
    if (rel === 'war') return 'ابتدا صلح کنید';
    if (rel === 'ally') return 'هم‌اکنون متحد نظامی هستید';
    if (me.res.gold < 250) return 'برای اتحاد نظامی ۲۵۰ طلا لازم است';
    if (fav < 58) return `اعتماد کافی نیست (${Math.round(fav)}/۵۸ — هدیه بفرستید)`;
    me.res.gold -= 250;
    me.rel[to] = ai.rel[from] = 'ally';
    ai.favor[from] = Math.min(100, fav + 15);
    me.favor[to] = ai.favor[from];
    // Check allied victory
    if (sim.teams.every((x) => x.human || !x.alive || sim.teams[0].rel[x.id] === 'ally')) {
      sim.state = 'won';
      sim.emit({ type: 'victory', x: 0, z: 0 });
    }
    return `اتحاد نظامی با ${ai.name} برقرار شد! (+۱۸ طلا/دقیقه و اعزام نیروی کمکی)`;
  }
  return '';
}

export function diplomacyTick(sim: Sim) {
  for (const ai of sim.teams) {
    if (ai.human || !ai.alive) continue;
    const P = PERSONALITIES[ai.personality!];
    for (const o of sim.teams) {
      if (o.id === ai.id || !o.alive || ai.rel[o.id] === 'war' || ai.rel[o.id] === 'ally' || ai.rel[o.id] === undefined) continue;
      const ratio = strengthOf(sim, o.id) / Math.max(5, strengthOf(sim, ai.id));
      if (ratio < 0.38 && Math.random() < 0.018 * P.aggr && sim.time > 420) {
        ai.rel[o.id] = o.rel[ai.id] = 'war';
        if (o.human) {
          sim.say(`${ai.name} پیمان صلح را شکست و اعلام جنگ کرد!`, 'bad');
          sim.emit({ type: 'horn', x: 0, z: 0 });
        }
      }
    }
  }
}
export type { Building, Res };

// ═══════════════════════════════════════════════════════════════════════════
//  AUTONOMOUS SINGLE-KINGDOM GOVERNOR (Center-Keep Living World + AI Decrees)
// ═══════════════════════════════════════════════════════════════════════════

export type KingdomFocus = 'balanced' | 'economy' | 'military' | 'defense' | 'civic';

export type KingdomAction =
  | { type: 'build'; building: string; count?: number }
  | { type: 'recruit'; unit: string; count?: number }
  | { type: 'tax'; level: number }
  | { type: 'ration'; level: number }
  | { type: 'trade'; action: 'buy' | 'sell'; res: Res; qty: number }
  | { type: 'fortify'; segments?: number }
  | { type: 'festival' }
  | { type: 'expand' }
  | { type: 'focus'; focus: KingdomFocus }
  | { type: 'parade' };

export interface ExecutedAction {
  ok: boolean;
  queued?: boolean;
  label: string;
  detail?: string;
  icon: string;
  buildingId?: string;
  focusX?: number;
  focusZ?: number;
}

interface SoloState extends AiState {
  soloInit?: boolean;
  focus: KingdomFocus;
  decreeQueue: { kind: 'build' | 'recruit'; id: string; addedAt: number }[];
  patrolT: number;
  kingT: number;
  wallQuota: number;
  fortTick?: number;
  lastNewX?: number;
  lastNewZ?: number;
  recentEvents: string[];
  era: number;
}

const FOCUS_LABELS: Record<KingdomFocus, string> = {
  balanced: 'توسعه متوازن',
  economy: 'رونق اقتصادی و بازرگانی',
  military: 'تقویت ارتش و سپاه',
  defense: 'حصارکشی و دفاع قلعه',
  civic: 'شکوه شهری و رفاه مردم',
};

const ERA_NAMES = [
  'اردوگاه واحه',
  'آبادی پررونق',
  'دژ سنگین‌بارو',
  'شهرک باشکوه',
  'کلان‌شهر سلطنتی',
];

function ensureSoloState(t: Team): SoloState {
  const s = t.ai as SoloState;
  if (!s.soloInit) {
    Object.assign(s, {
      soloInit: true,
      t: 0.7,
      mode: 'build',
      target: -1,
      launched: 0,
      launchT: 0,
      walls: null,
      D: 12,
      lastBuild: 0,
      expandT: 0,
      allyHelpT: 0,
      focus: 'balanced' as KingdomFocus,
      decreeQueue: [],
      patrolT: 3,
      kingT: 2,
      wallQuota: 0,
      recentEvents: [],
      era: 0,
    });
  }
  return s;
}

/** Plan a grand 4-gate symmetrical stone fortress ring centered on the Keep. */
function planCenterFortress(sim: Sim, team: number, D: number) {
  const k = sim.keepOf(team);
  if (!k) return [];
  const c = sim.center(k);
  const cx = Math.round(c.x), cz = Math.round(c.z);
  const out: { type: string; x: number; z: number; turn: number; done: boolean }[] = [];

  // 4 imperial gatehouses aligned to the N, S, E, W desert roads
  out.push({ type: 'gate', x: cx - 1, z: cz + D - 1, turn: 0, done: false }); // South
  out.push({ type: 'gate', x: cx - 1, z: cz - D - 1, turn: 0, done: false }); // North
  out.push({ type: 'gate', x: cx + D - 1, z: cz - 1, turn: 1, done: false }); // East
  out.push({ type: 'gate', x: cx - D - 1, z: cz - 1, turn: 1, done: false }); // West

  // 4 grand corner roundtowers
  const corners = [
    [cx - D - 1, cz - D - 1],
    [cx + D - 1, cz - D - 1],
    [cx - D - 1, cz + D - 1],
    [cx + D - 1, cz + D - 1],
  ];
  for (const [x, z] of corners) out.push({ type: 'roundtower', x, z, turn: 0, done: false });

  // 4 mid-flank lookout/square towers + 2 stone stairs so archers climb walls
  out.push({ type: 'tower', x: cx - 6, z: cz + D - 1, turn: 0, done: false });
  out.push({ type: 'tower', x: cx + 5, z: cz + D - 1, turn: 0, done: false });
  out.push({ type: 'tower', x: cx - 6, z: cz - D - 1, turn: 0, done: false });
  out.push({ type: 'tower', x: cx + 5, z: cz - D - 1, turn: 0, done: false });
  out.push({ type: 'stairs', x: cx + 3, z: cz + D - 2, turn: 0, done: false });
  out.push({ type: 'stairs', x: cx - 4, z: cz - D + 1, turn: 0, done: false });

  // Perimeter stone walls (leaving openings for the 4 gatehouses & 3x3 corner roundtowers)
  for (let i = -D + 2; i <= D - 2; i++) {
    if (Math.abs(i) <= 1) continue;
    out.push({ type: 'wall', x: cx + i, z: cz - D, turn: 0, done: false });
    out.push({ type: 'wall', x: cx + i, z: cz + D, turn: 0, done: false });
  }
  for (let i = -D + 2; i <= D - 2; i++) {
    if (Math.abs(i) <= 1) continue;
    out.push({ type: 'wall', x: cx - D, z: cz + i, turn: 0, done: false });
    out.push({ type: 'wall', x: cx + D, z: cz + i, turn: 0, done: false });
  }
  return out;
}

function tryBuildSolo(sim: Sim, type: string, a: SoloState): Building | null {
  const def = BUILDINGS[type];
  if (!def) return null;
  const preferInner = !def.recipe?.site && def.cat !== 'castle' && def.id !== 'farm' && def.id !== 'orchard' && def.id !== 'hopsfarm';
  const spot =
    (preferInner && findSpot(sim, 0, type, a, true)) ||
    findSpot(sim, 0, type, a, false) ||
    (preferInner ? null : findSpot(sim, 0, type, a, true));
  if (!spot) return null;
  const b = sim.place(0, type, spot.x, spot.z, 0);
  if (b) {
    a.lastNewX = b.x + def.fp[0] * 0.5;
    a.lastNewZ = b.z + def.fp[1] * 0.5;
    a.recentEvents.push(`ساخت ${def.name}`);
    if (a.recentEvents.length > 8) a.recentEvents.shift();
  }
  return b;
}

function countDone(sim: Sim, team: number, type: string): number {
  let n = 0;
  for (const b of sim.B.values()) if (b.team === team && b.type === type && b.prog >= 1) n++;
  return n;
}
function isTileWalkable(sim: Sim, tx: number, tz: number): boolean {
  if (!sim.map.inb(tx, tz)) return false;
  const i = tz * sim.N + tx;
  return sim.tb[i] === 0 && sim.occ[i] === 0;
}

function ensureMaterialsViaMarket(sim: Sim, cost: Partial<Record<Res, number>>): void {
  if (countDone(sim, 0, 'market') === 0) return;
  const R = sim.teams[0].res;
  for (const [k, rawNeed] of Object.entries(cost)) {
    const res = k as Res;
    if (res === 'gold') continue;
    const need = (rawNeed as number) || 0;
    if (R[res] < need && R.gold > 140) {
      const deficit = Math.ceil((need - R[res]) / 5) * 5;
      sim.trade(0, res, Math.min(25, Math.max(5, deficit)), true);
    }
  }
}

function tryFortifyBatch(sim: Sim, a: SoloState, maxSegs: number): number {
  const R = sim.teams[0].res;
  if (!a.walls) a.walls = planCenterFortress(sim, 0, a.D);
  if (R.stone < 30 && R.gold > 260 && countDone(sim, 0, 'market') > 0) {
    sim.trade(0, 'stone', 25, true);
  }
  let placed = 0;
  for (const w of a.walls) {
    if (placed >= maxSegs) break;
    if (w.done) continue;
    const def = BUILDINGS[w.type];
    if (!def) { w.done = true; continue; }
    if (R.stone < (def.cost.stone || 0) || R.wood < (def.cost.wood || 0)) continue;
    const chk = sim.canPlace(0, w.type, w.x, w.z, w.turn);
    if (chk.ok) {
      const b = sim.place(0, w.type, w.x, w.z, w.turn);
      if (b) {
        w.done = true;
        placed++;
        a.lastNewX = b.x + def.fp[0] * 0.5;
        a.lastNewZ = b.z + def.fp[1] * 0.5;
      }
    } else {
      // Only permanently skip truly unbuildable tiles; retry transient blockers
      // (out-of-territory before expansion, temporary low gold/stock, or unchopped trees).
      const r = chk.reason || '';
      const isTransient =
        r.includes('منابع کافی نیست') ||
        r.includes('خارج از قلمرو') ||
        r.includes('درخت مانع است');
      if (!isTransient) w.done = true;
    }
  }
  return placed;
}

function tryRecruitOne(sim: Sim, unitId: string): boolean {
  const def = UNITS[unitId];
  if (!def || !def.train_at) return false;
  const trainer = [...sim.B.values()].find((b) => b.team === 0 && b.type === def.train_at && b.prog >= 1);
  if (!trainer) return false;
  ensureMaterialsViaMarket(sim, def.cost);
  return sim.queueUnit(0, trainer.id, unitId);
}

/** Real autonomous city governor for team 0 when playing in single-kingdom living mode. */
export function autoKingdomHook(sim: Sim, dt: number) {
  if (sim.teams.length !== 1) return;
  const t = sim.teams[0];
  if (!t || !t.alive) return;
  const a = ensureSoloState(t);

  // Smooth royal patrol & King stroll timers (more frequent than construction)
  a.patrolT -= dt;
  if (a.patrolT <= 0) {
    a.patrolT = 7.5 + Math.random() * 4.5;
    tickGarrisonPatrol(sim, a);
  }
  a.kingT -= dt;
  if (a.kingT <= 0) {
    a.kingT = 9.0 + Math.random() * 5.0;
    tickKingStroll(sim, a);
  }

  a.t -= dt;
  if (a.t > 0) return;
  a.t = 2.4;

  const k = sim.keepOf(0);
  if (!k) return;
  const R = t.res;
  const st = sim.calcStats(0);
  const c = (id: string) => count(sim, 0, id);
  const bTotal = [...sim.B.values()].filter((b) => b.team === 0 && b.type !== 'wall').length;

  // Update visual architectural era (0..4)
  const newEra =
    bTotal >= 44 ? 4 :
    bTotal >= 32 ? 3 :
    bTotal >= 20 ? 2 :
    bTotal >= 11 ? 1 : 0;
  if (newEra > a.era) {
    a.era = newEra;
    const msg = `قلمرو خورشید وارد عصر «${ERA_NAMES[newEra]}» شد!`;
    sim.say(msg, 'good', 0);
    a.recentEvents.push(msg);
  }

  // Keep unfinished construction sites bounded so peasants finish quickly & visibly
  let buildingInProg = 0;
  for (const b of sim.B.values()) if (b.team === 0 && b.prog < 1 && b.type !== 'wall') buildingInProg++;

  // Self-healing autonomous city: repair fire/event-damaged buildings cleanly when stocked
  for (const b of sim.B.values()) {
    if (b.team === 0 && b.prog >= 1 && b.hp < b.maxHp * 0.92) {
      const def = BUILDINGS[b.type];
      const needStone = def.cost.stone ? Math.max(1, Math.round(def.cost.stone * 0.5 * (1 - b.hp / b.maxHp))) : 0;
      const needWood = def.cost.stone ? 0 : Math.max(1, Math.round((def.cost.wood || 8) * 0.5 * (1 - b.hp / b.maxHp)));
      if (R.stone >= needStone + 6 && R.wood >= needWood + 6) {
        if (sim.repair(0, b.id)) {
          sim.say(`معماران ${def.name} آسیب‌دیده را بازسازی کردند.`, 'good', 0);
          break;
        }
      }
    }
  }

  // Gentle emergency market rebalance (never overrides King's tax/ration decrees dramatically)
  if (countDone(sim, 0, 'market') > 0) {
    if (st.foodTotal < 16 && R.gold > 110) sim.trade(0, 'bread', 10, true);
    if (R.wood > 290) sim.trade(0, 'wood', 30, false);
    if (R.stone > 260) sim.trade(0, 'stone', 25, false);
    if (R.bread > 130) sim.trade(0, 'bread', 20, false);
    if (R.apples > 110) sim.trade(0, 'apples', 20, false);
    if (R.ale > 45) sim.trade(0, 'ale', 10, false);
    if (R.iron > 65) sim.trade(0, 'iron', 15, false);
    if (R.wood < 22 && R.gold > 130) sim.trade(0, 'wood', 20, true);
  }

  // 1) Process approved royal decree queue FIRST (from King AI & Royal Chat!)
  if (a.decreeQueue.length > 0 && buildingInProg < 4) {
    // drop stale items older than 260 sim seconds
    a.decreeQueue = a.decreeQueue.filter((q) => sim.time - q.addedAt < 260);
    for (let i = 0; i < a.decreeQueue.length; i++) {
      const item = a.decreeQueue[i];
      if (item.kind === 'build') {
        const def = BUILDINGS[item.id];
        if (!def) { a.decreeQueue.splice(i, 1); break; }
        ensureMaterialsViaMarket(sim, def.cost);
        if (tryBuildSolo(sim, item.id, a)) {
          a.decreeQueue.splice(i, 1);
          return;
        }
      } else if (item.kind === 'recruit') {
        if (tryRecruitOne(sim, item.id)) {
          a.decreeQueue.splice(i, 1);
          return;
        }
      }
    }
  }

  // 2) Fortify quota when player/King requested stone walls
  if (a.wallQuota > 0 && R.stone >= 12) {
    const done = tryFortifyBatch(sim, a, Math.min(4, a.wallQuota));
    a.wallQuota = Math.max(0, a.wallQuota - Math.max(done, done === 0 && a.walls?.every((w) => w.done) ? a.wallQuota : 0));
    if (done > 0) return;
  }

  if (buildingInProg >= 3) return;

  // 3) Organic staged autonomous city-building blueprint (feels alive & architectural!)
  const wants: [string, number][] = [
    // Essential village heart
    ['woodcutter', 3],
    ['well', 1],
    ['orchard', 2],
    ['hunter', 1],
    ['market', 1],
    ['quarry', 2],
    ['hovel', Math.min(12, Math.max(3, Math.ceil((st.peasants + 5) / 8)))],
    // Bakery chain & artisan town
    ['farm', a.focus === 'economy' ? 4 : 3],
    ['mill', 1],
    ['bakery', a.focus === 'economy' ? 3 : 2],
    ['dairy', 1],
    ['chapel', 1],
    ['garden', a.focus === 'civic' ? 4 : 2],
    ['barracks', 1],
    ['ironmine', 2],
    ['armoury', 1],
    ['fletcher', a.focus === 'military' ? 2 : 1],
    ['poleturner', 1],
    ['stockpile', 4],
    ['granary', 3],
    ['well', 2],
    // Flourishing citadel
    ['hopsfarm', 1],
    ['brewery', 1],
    ['inn', a.focus === 'civic' ? 2 : 1],
    ['blacksmith', a.focus === 'military' ? 2 : 1],
    ['armourer', a.focus === 'military' ? 2 : 1],
    ['maypole', 1],
    ['shrine', a.focus === 'civic' ? 2 : 1],
    ['pharmacy', 1],
    ['pigfarm', 1],
    ['butcher', 1],
    ['mercenary', 1],
    ['stables', a.focus === 'military' ? 2 : 1],
    // Grand cathedral metropolis
    ['church', 1],
    ['statue', a.focus === 'civic' ? 4 : 2],
    ['woodcutter', 4],
    ['quarry', 3],
    ['cathedral', 1],
    ['garden', 5],
    ['mill', 2],
    ['bakery', 3],
    ['engineers', 1],
  ];

  // Deterministic interleaving of the symmetrical 4-gate stone fortress ring once the oasis matures!
  // Also trigger when treasury is healthy so tryFortifyBatch can purchase stone via the market (fixes stone<18 deadlock).
  const canFundWalls = R.stone >= 14 || (R.gold > 320 && countDone(sim, 0, 'market') > 0);
  if ((bTotal >= 14 || a.focus === 'defense') && canFundWalls) {
    a.fortTick = (a.fortTick || 0) + 1;
    const cadence = a.focus === 'defense' ? 2 : 3;
    if (a.fortTick % cadence === 0) {
      const segs = a.focus === 'defense' ? 6 : 4;
      if (tryFortifyBatch(sim, a, segs) > 0) return;
    }
  }

  // Prioritize housing immediately if near capacity
  if (st.peasants >= st.housing - 2 && c('hovel') < 14 && R.wood >= 12) {
    if (tryBuildSolo(sim, 'hovel', a)) return;
  }

  for (const [bId, target] of wants) {
    if (c(bId) >= target) continue;
    const def = BUILDINGS[bId];
    if (!def) continue;
    if (R.wood >= (def.cost.wood || 0) && R.stone >= (def.cost.stone || 0) && R.gold >= (def.cost.gold || 0) && R.iron >= (def.cost.iron || 0)) {
      if (tryBuildSolo(sim, bId, a)) return;
    } else {
      // Wait for resources if essential early building; otherwise peek next lightweight option
      if (bTotal < 10) break;
    }
  }

  // 4) Gradual symmetrical 4-gate stone fortress ring once town passes 14 buildings!
  if ((bTotal >= 14 || a.focus === 'defense') && R.stone >= 28) {
    const segs = a.focus === 'defense' ? 4 : 2;
    if (tryFortifyBatch(sim, a, segs) > 0) return;
  }

  // 5) Modest standing royal guard patrol (scales up under military focus)
  const armyCount = [...sim.U.values()].filter((u) => u.team === 0 && u.type !== 'peasant' && u.type !== 'king' && u.mode !== 'dead').length;
  const targetArmy = a.focus === 'military' ? 28 : a.focus === 'defense' ? 22 : 14;
  if (armyCount < targetArmy && R.gold > 180) {
    const pool = a.focus === 'military'
      ? ['knight', 'swordsman', 'crossbow', 'archer', 'arabian', 'spearman']
      : ['archer', 'spearman', 'arabian', 'swordsman', 'cavalry'];
    for (const uId of pool) {
      if (tryRecruitOne(sim, uId)) return;
    }
  }

  // 6) Gentle automatic territory expansion once wealthy
  if (t.territory < 44 && bTotal >= 24 && R.gold > 520) {
    sim.expand(0);
  }
}

function tickGarrisonPatrol(sim: Sim, a: SoloState) {
  const k = sim.keepOf(0);
  if (!k) return;
  const kc = sim.center(k);
  const guards = [...sim.U.values()].filter(
    (u) => u.team === 0 && u.mode === 'idle' && u.type !== 'peasant' && u.type !== 'king' && UNITS[u.type].role !== 'siege',
  );
  if (!guards.length) return;
  // Build dynamic waypoints around real city gates, towers, markets, barracks & perimeter corners
  const D = a.D;
  const waypoints: { x: number; z: number }[] = [
    { x: kc.x, z: kc.z + D + 2 },
    { x: kc.x, z: kc.z - D - 2 },
    { x: kc.x + D + 2, z: kc.z },
    { x: kc.x - D - 2, z: kc.z },
    { x: kc.x + D - 2, z: kc.z + D - 2 },
    { x: kc.x - D + 2, z: kc.z + D - 2 },
    { x: kc.x + D - 2, z: kc.z - D + 2 },
    { x: kc.x - D + 2, z: kc.z - D + 2 },
    { x: kc.x + 4, z: kc.z + 6 },
    { x: kc.x - 4, z: kc.z + 6 },
  ];
  for (const b of sim.B.values()) {
    if (b.team !== 0 || b.prog < 1) continue;
    if (['gate', 'market', 'barracks', 'roundtower', 'tower', 'lookout', 'granary'].includes(b.type)) {
      const dp = sim.doorPos(b);
      waypoints.push({ x: dp.x, z: dp.z });
    }
  }
  const n = Math.min(3, guards.length);
  for (let i = 0; i < n; i++) {
    const idx = Math.floor(Math.random() * guards.length);
    const u = guards.splice(idx, 1)[0];
    const wp = waypoints[Math.floor(Math.random() * waypoints.length)];
    const wx = Math.max(4, Math.min(sim.N - 4, wp.x + (Math.random() - 0.5) * 3));
    const wz = Math.max(4, Math.min(sim.N - 4, wp.z + (Math.random() - 0.5) * 3));
    if (isTileWalkable(sim, Math.floor(wx), Math.floor(wz)) && sim.goTo(u, wx, wz)) {
      u.order = 'guard'; u.mode = 'move';
      u.ox = wx; u.oz = wz;
    }
  }
}

function tickKingStroll(sim: Sim, a: SoloState) {
  const king = [...sim.U.values()].find((u) => u.team === 0 && u.type === 'king' && u.mode !== 'dead');
  if (!king || (king.mode === 'move' && king.pi < king.path.length)) return;
  const k = sim.keepOf(0);
  if (!k) return;
  const kc = sim.center(k);
  // Pick a scenic landmark: keep plaza, campfire, market, garden, church, gate, or latest construction!
  const landmarks: { x: number; z: number }[] = [
    { x: kc.x + 0.4, z: kc.z + 2.8 },
    { x: kc.x - 2.2, z: kc.z + 4.2 },
    { x: kc.x + 2.8, z: kc.z + 4.0 },
  ];
  if (a.lastNewX !== undefined && a.lastNewZ !== undefined) {
    landmarks.push({ x: a.lastNewX + 1.5, z: a.lastNewZ + 1.5 });
  }
  for (const b of sim.B.values()) {
    if (b.team === 0 && b.prog >= 1 && ['market', 'garden', 'statue', 'cathedral', 'church', 'chapel', 'inn', 'maypole', 'barracks', 'gate', 'well'].includes(b.type)) {
      const dp = sim.doorPos(b);
      landmarks.push({ x: dp.x, z: dp.z });
    }
  }
  const dest = landmarks[Math.floor(Math.random() * landmarks.length)];
  const dx = Math.max(4, Math.min(sim.N - 4, dest.x));
  const dz = Math.max(4, Math.min(sim.N - 4, dest.z));
  if (Math.hypot(dx - king.x, dz - king.z) > 1.5 && isTileWalkable(sim, Math.floor(dx), Math.floor(dz)) && sim.goTo(king, dx, dz)) {
    king.order = 'guard';
    king.mode = 'move';
    king.ox = dx;
    king.oz = dz;
    // Assign 1-2 nearest idle guards as a respectful royal escort flanking His Majesty!
    const escorts = [...sim.U.values()]
      .filter((u) => u.team === 0 && u.mode === 'idle' && u.type !== 'peasant' && u.type !== 'king' && UNITS[u.type].role !== 'siege')
      .sort((x, y) => Math.hypot(x.x - king.x, x.z - king.z) - Math.hypot(y.x - king.x, y.z - king.z))
      .slice(0, 2);
    const heading = Math.atan2(dx - king.x, dz - king.z);
    for (let i = 0; i < escorts.length; i++) {
      const sideAng = heading + Math.PI + (i === 0 ? -0.65 : 0.65);
      const ex = Math.max(4, Math.min(sim.N - 4, dx + Math.sin(sideAng) * 2.1));
      const ez = Math.max(4, Math.min(sim.N - 4, dz + Math.cos(sideAng) * 2.1));
      const g = escorts[i];
      if (isTileWalkable(sim, Math.floor(ex), Math.floor(ez)) && sim.goTo(g, ex, ez)) {
        g.order = 'guard'; g.mode = 'move'; g.ox = ex; g.oz = ez;
      }
    }
  }
}

/** Execute a structured royal decree inside the real 3D simulation! */
export function executeKingdomAction(sim: Sim, action: KingdomAction): ExecutedAction {
  const t = sim.teams[0];
  if (!t || !t.alive) return { ok: false, label: 'قلمرو فعال نیست', icon: 'alert' };
  const a = ensureSoloState(t);

  switch (action.type) {
    case 'build': {
      const def = BUILDINGS[action.building];
      if (!def || def.id === 'keep') {
        return { ok: false, label: `ساختمان ناشناخته: ${action.building}`, icon: 'alert' };
      }
      const n = Math.max(1, Math.min(4, Math.round(action.count ?? 1)));
      let built = 0;
      let queued = 0;
      let fx: number | undefined, fz: number | undefined;
      for (let i = 0; i < n; i++) {
        ensureMaterialsViaMarket(sim, def.cost);
        const b = tryBuildSolo(sim, def.id, a);
        if (b) {
          built++;
          fx = b.x + def.fp[0] * 0.5;
          fz = b.z + def.fp[1] * 0.5;
          sim.emit({ type: 'float', x: fx, z: fz, text: `فرمان: ${def.name}`, color: '#fde68a' });
        } else {
          a.decreeQueue.unshift({ kind: 'build', id: def.id, addedAt: sim.time });
          queued++;
        }
      }
      if (built > 0) {
        const suffix = queued > 0 ? ` (${queued} در صف)` : '';
        return {
          ok: true,
          label: `ساخت ${built > 1 ? `${built}× ` : ''}${def.name}${suffix}`,
          icon: 'hammer',
          buildingId: def.id,
          focusX: fx,
          focusZ: fz,
        };
      }
      return {
        ok: true,
        queued: true,
        label: `${def.name} در صف اولویت سازندگان قرار گرفت`,
        detail: 'پس از تأمین مصالح فوراً ساخته می‌شود',
        icon: 'drafting',
        buildingId: def.id,
      };
    }

    case 'recruit': {
      const def = UNITS[action.unit];
      if (!def || !def.train_at) {
        return { ok: false, label: `واحد ناشناخته: ${action.unit}`, icon: 'alert' };
      }
      const n = Math.max(1, Math.min(8, Math.round(action.count ?? 2)));
      // Ensure required training building exists or is queued
      const hasTrainer = count(sim, 0, def.train_at) > 0;
      if (!hasTrainer) {
        const tDef = BUILDINGS[def.train_at];
        if (tDef) {
          ensureMaterialsViaMarket(sim, tDef.cost);
          const placed = tryBuildSolo(sim, def.train_at, a);
          if (!placed) a.decreeQueue.unshift({ kind: 'build', id: def.train_at, addedAt: sim.time });
        }
      }
      let trained = 0;
      let queued = 0;
      for (let i = 0; i < n; i++) {
        if (tryRecruitOne(sim, def.id)) trained++;
        else {
          a.decreeQueue.push({ kind: 'recruit', id: def.id, addedAt: sim.time });
          queued++;
        }
      }
      const trainer = [...sim.B.values()].find((b) => b.team === 0 && b.type === def.train_at);
      const fx = trainer ? trainer.x + 1.5 : undefined;
      const fz = trainer ? trainer.z + 1.5 : undefined;
      if (trained > 0) {
        if (fx !== undefined && fz !== undefined) {
          sim.emit({ type: 'float', x: fx, z: fz, text: `+${trained} ${def.name}`, color: '#93c5fd' });
        }
        return {
          ok: true,
          label: `اعزام ${trained} ${def.name}${queued > 0 ? ` (+${queued} در صف)` : ''}`,
          icon: def.role === 'ranged' ? 'target' : def.role === 'siege' ? 'shield' : 'swords',
          buildingId: def.train_at,
          focusX: fx,
          focusZ: fz,
        };
      }
      return {
        ok: true,
        queued: true,
        label: `صف آموزش ${n} ${def.name} ثبت شد`,
        detail: hasTrainer ? 'پس از تأمین سلاح/طلا آموزش می‌بینند' : `ابتدا ${BUILDINGS[def.train_at]?.name || 'سربازخانه'} ساخته می‌شود`,
        icon: def.role === 'ranged' ? 'target' : def.role === 'siege' ? 'shield' : 'swords',
        buildingId: def.train_at,
        focusX: fx,
        focusZ: fz,
      };
    }

    case 'tax': {
      const lvl = Math.max(0, Math.min(TAX_LEVELS.length - 1, Math.round(action.level)));
      t.tax = lvl;
      sim.calcStats(0);
      const tl = TAX_LEVELS[lvl];
      const k = sim.keepOf(0);
      if (k) sim.emit({ type: 'float', x: k.x + 1.5, z: k.z + 1.5, text: `مالیات: ${tl.name}`, color: '#fcd34d' });
      sim.say(`فرمان مالیاتی جدید صادر شد: سطح «${tl.name}».`, lvl >= 3 ? 'warn' : 'good', 0);
      a.recentEvents.push(`تغییر مالیات به ${tl.name}`);
      return { ok: true, label: `مالیات ← ${tl.name}`, icon: 'scale' };
    }

    case 'ration': {
      const lvl = Math.max(0, Math.min(RATIONS.length - 1, Math.round(action.level)));
      t.ration = lvl;
      sim.calcStats(0);
      const rl = RATIONS[lvl];
      const k = sim.keepOf(0);
      if (k) sim.emit({ type: 'float', x: k.x + 1.5, z: k.z + 2.5, text: `جیره: ${rl.name}`, color: '#86efac' });
      sim.say(`جیره غذایی مردم به سطح «${rl.name}» تغییر یافت.`, lvl <= 1 ? 'warn' : 'good', 0);
      a.recentEvents.push(`تغییر جیره به ${rl.name}`);
      return { ok: true, label: `جیره ← ${rl.name}`, icon: 'wheat' };
    }

    case 'trade': {
      const ri = RES_INFO[action.res];
      if (!ri) return { ok: false, label: 'کالای ناشناخته', icon: 'alert' };
      if (countDone(sim, 0, 'market') === 0) {
        tryBuildSolo(sim, 'market', a);
        return { ok: true, queued: true, label: 'بازار در دست احداث است', icon: 'store', buildingId: 'market' };
      }
      const qty = Math.max(5, Math.min(60, Math.round(action.qty / 5) * 5));
      const r = sim.trade(0, action.res, qty, action.action === 'buy');
      return {
        ok: r.ok,
        label: r.ok ? `${action.action === 'buy' ? 'خرید' : 'فروش'} ${qty} ${ri.name}` : r.msg,
        icon: 'coins',
      };
    }

    case 'fortify': {
      const segs = Math.max(4, Math.min(20, Math.round(action.segments ?? 8)));
      const now = tryFortifyBatch(sim, a, Math.min(6, segs));
      const rem = segs - now;
      if (rem > 0) a.wallQuota += rem;
      return {
        ok: true,
        queued: now === 0,
        label: now > 0 ? `احداث ${now} بخش حصار و برج${rem > 0 ? ` (+${rem} در صف)` : ''}` : `فرمان حصارکشی (${segs} بخش) صادر شد`,
        icon: 'castle',
        buildingId: 'roundtower',
        focusX: a.lastNewX,
        focusZ: a.lastNewZ,
      };
    }

    case 'festival': {
      const ok = sim.hostFestival(0);
      if (ok) {
        a.recentEvents.push('برگزاری جشن سلطنتی');
        const k = sim.keepOf(0);
        return {
          ok: true,
          label: 'جشن بزرگ سلطنتی برگزار شد (+۱۰ رضایت)',
          icon: 'party',
          focusX: k ? k.x + 1.5 : undefined,
          focusZ: k ? k.z + 3.5 : undefined,
        };
      }
      return { ok: false, label: 'طلای کافی برای جشن (۹۰ سکه) در خزانه نیست', icon: 'coins' };
    }

    case 'expand': {
      const ok = sim.expand(0);
      return {
        ok,
        label: ok ? `مرزهای قلمرو گسترش یافت (شعاع ${t.territory})` : 'طلای کافی برای گسترش مرزها نیست',
        icon: 'map',
      };
    }

    case 'focus': {
      a.focus = action.focus;
      const lbl = FOCUS_LABELS[action.focus] || 'متوازن';
      sim.say(`راهبرد کلان شهر به «${lbl}» تغییر یافت.`, 'info', 0);
      return { ok: true, label: `اولویت شهر ← ${lbl}`, icon: 'compass' };
    }

    case 'parade': {
      const k = sim.keepOf(0);
      if (!k) return { ok: false, label: 'ارگ یافت نشد', icon: 'alert' };
      const kc = sim.center(k);
      const soldiers = [...sim.U.values()].filter((u) => u.team === 0 && u.type !== 'peasant' && u.mode !== 'dead');
      soldiers.forEach((u, idx) => {
        if (u.type === 'king') {
          const kx = kc.x + 0.5, kz = kc.z + 3.2;
          u.order = 'guard'; u.mode = 'move'; u.ox = kx; u.oz = kz;
          sim.goTo(u, kx, kz);
          return;
        }
        const ang = (idx / Math.max(1, soldiers.length)) * Math.PI * 2;
        const rx = kc.x + Math.cos(ang) * 5.2;
        const rz = kc.z + 3.5 + Math.sin(ang) * 3.8;
        if (isTileWalkable(sim, Math.floor(rx), Math.floor(rz))) {
          u.order = 'guard'; u.mode = 'move'; u.ox = rx; u.oz = rz;
          sim.goTo(u, rx, rz);
        }
      });
      sim.emit({ type: 'horn', x: kc.x, z: kc.z });
      sim.emit({ type: 'float', x: kc.x, z: kc.z + 3.5, text: 'رژه سلطنتی سپاه!', color: '#fbbf24' });
      return { ok: true, label: `رژه ${soldiers.length} نیروی سلطنتی در میدان`, icon: 'trumpet', focusX: kc.x, focusZ: kc.z + 3.5 };
    }
  }
}

export interface KingdomSnapshot {
  eraName: string;
  era: number;
  timeMin: number;
  dayPhase: string;
  gold: number;
  wood: number;
  stone: number;
  iron: number;
  weapons: number;
  armor: number;
  food: number;
  ale: number;
  pop: number;
  cap: number;
  idlePeasants: number;
  army: number;
  armyBreakdown: string;
  popularity: number;
  taxLevel: number;
  taxName: string;
  rationLevel: number;
  rationName: string;
  focus: KingdomFocus;
  focusLabel: string;
  buildingsTotal: number;
  wallsBuilt: number;
  buildingCounts: Record<string, number>;
  recentEvents: string[];
  hasMarket: boolean;
  hasBarracks: boolean;
  hasCathedral: boolean;
  territory: number;
  queuedCount: number;
  /** Platform-activity pulse 0–100 — the co-regent's real life (platform.ts). */
  platformPulse?: number;
  life?: PlatformPulse;
}

export function getKingdomSnapshot(sim: Sim): KingdomSnapshot {
  const t = sim.teams[0];
  const st = sim.calcStats(0);
  const a = ensureSoloState(t);
  const bCounts: Record<string, number> = {};
  let wallsBuilt = 0, bTotal = 0;
  for (const b of sim.B.values()) {
    if (b.team !== 0) continue;
    if (b.type === 'wall') wallsBuilt++;
    else bTotal++;
    bCounts[b.type] = (bCounts[b.type] || 0) + 1;
  }
  const uCounts: Record<string, number> = {};
  let army = 0, idlePeasants = 0;
  for (const u of sim.U.values()) {
    if (u.team !== 0 || u.mode === 'dead') continue;
    if (u.type === 'peasant') {
      if (!u.home && u.mode === 'idle') idlePeasants++;
    } else if (u.type !== 'king') {
      army++;
      uCounts[u.type] = (uCounts[u.type] || 0) + 1;
    }
  }
  const armyBreakdown = Object.entries(uCounts)
    .map(([k, v]) => `${v} ${UNITS[k]?.name || k}`)
    .join('، ') || 'بدون سرباز';

  const tod = sim.tod % 1;
  const dayPhase = tod < 0.25 ? 'بامداد' : tod < 0.45 ? 'صبح' : tod < 0.65 ? 'ظهر آفتابی' : tod < 0.8 ? 'غروب طلایی' : 'شب ستاره‌ای';

  return {
    eraName: ERA_NAMES[a.era] || ERA_NAMES[0],
    era: a.era,
    timeMin: Math.round((sim.time / 60) * 10) / 10,
    dayPhase,
    gold: Math.round(t.res.gold),
    wood: Math.round(t.res.wood),
    stone: Math.round(t.res.stone),
    iron: Math.round(t.res.iron),
    weapons: Math.round(t.res.weapons),
    armor: Math.round(t.res.armor),
    food: Math.round(st.foodTotal),
    ale: Math.round(t.res.ale),
    pop: st.peasants,
    cap: st.housing,
    idlePeasants,
    army,
    armyBreakdown,
    popularity: Math.round(t.popularity),
    taxLevel: t.tax,
    taxName: TAX_LEVELS[t.tax]?.name || 'عادی',
    rationLevel: t.ration,
    rationName: RATIONS[t.ration]?.name || 'عادی',
    focus: a.focus,
    focusLabel: FOCUS_LABELS[a.focus],
    buildingsTotal: bTotal,
    wallsBuilt,
    buildingCounts: bCounts,
    recentEvents: [...a.recentEvents],
    hasMarket: (bCounts.market || 0) > 0,
    hasBarracks: (bCounts.barracks || 0) > 0,
    hasCathedral: (bCounts.cathedral || 0) > 0,
    territory: t.territory,
    queuedCount: a.decreeQueue.length,
    platformPulse: readPlatformScore()?.score,
    life: readPlatformScore() ?? undefined,
  };
}

