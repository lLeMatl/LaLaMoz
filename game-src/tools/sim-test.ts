// Headless simulation & v4 mechanics verification:
//   npx esbuild tools/sim-test.ts --bundle --platform=node --outfile=/tmp/simtest.cjs && node /tmp/simtest.cjs
import { Sim } from '../src/game/sim';
import { aiHook, autoKingdomHook, diplomacy, diplomacyTick, executeKingdomAction, getKingdomSnapshot } from '../src/game/ai';
import { isAcceptingVeto, KingBrain } from '../src/game/brain';
import { BUILDINGS, RES, T, UNITS } from '../src/game/data';
import { PathFinder } from '../src/game/path';
import { migrate, pack, unpack } from '../src/game/save';
import { Sfx } from '../src/game/audio';

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error('ASSERT FAILED: ' + msg);
}

// 1. Showcase scene check
const showcase = Sim.createShowcase(4242);
assert(showcase.B.size >= 10, `showcase should build citadel (got ${showcase.B.size})`);
for (let i = 0; i < 60; i++) showcase.step(0.1);
console.log('✓ showcase OK:', showcase.B.size, 'buildings,', showcase.U.size, 'units');

// 2. 20-minute 3-faction skirmish with fair local AI + caravan roads
const sim = Sim.create({ seed: 1234, size: 96, enemies: 2, diff: 1 });
sim.hooks.push(aiHook);
let roadTiles = 0;
for (let i = 0; i < sim.map.road.length; i++) if (sim.map.road[i] > 80) roadTiles++;
assert(roadTiles > 40, `expected caravan roads between keeps (got ${roadTiles})`);
assert(sim.st[0].army >= 4, 'player starts with starter garrison');

const sx = sim.map.starts[0].x, sz = sim.map.starts[0].z;
for (const t of ['woodcutter', 'farm', 'well', 'mill', 'bakery', 'quarry', 'hopsfarm', 'brewery', 'inn', 'barracks', 'mercenary', 'hovel', 'hovel']) {
  for (let i = 0; i < 400; i++) {
    const x = sx + Math.round((Math.random() - 0.5) * 38), z = sz + Math.round((Math.random() - 0.5) * 38);
    if (sim.canPlace(0, t, x, z, 0).ok) { sim.place(0, t, x, z, 0); break; }
  }
}

const t0 = Date.now();
for (let s = 0; s < 60 * 20; s++) {
  for (let f = 0; f < 10; f++) sim.step(0.1);
  if (s % 30 === 0) diplomacyTick(sim);
  if (s % 300 === 0) {
    console.log(`t=${s}s`, sim.teams.map((tm) =>
      `${tm.name}: pop ${sim.st[tm.id].peasants}/${sim.st[tm.id].housing} army ${sim.st[tm.id].army} pop% ${tm.popularity.toFixed(0)} g:${tm.res.gold.toFixed(0)} w:${tm.res.wood.toFixed(0)} bld:${sim.st[tm.id].buildings} (${tm.ai?.mode ?? 'human'})`,
    ).join(' | '));
  }
}
const simMs = Date.now() - t0;

// Validate zero NaN values across teams, buildings, and units
for (const tm of sim.teams) {
  assert(Number.isFinite(tm.popularity), `team ${tm.id} popularity NaN`);
  for (const r of RES) assert(Number.isFinite(tm.res[r]) && tm.res[r] >= 0, `team ${tm.id} res ${r} invalid: ${tm.res[r]}`);
  assert(sim.st[tm.id].popParts && Number.isFinite(sim.st[tm.id].popParts.base), 'popParts missing');
}
for (const u of sim.U.values()) {
  assert(Number.isFinite(u.x) && Number.isFinite(u.z) && Number.isFinite(u.hp), `unit ${u.id} NaN`);
}
for (const b of sim.B.values()) {
  assert(Number.isFinite(b.hp) && Number.isFinite(b.prog), `building ${b.id} NaN`);
}
// Verify AI hovel cap prevents spam
for (const tid of [1, 2]) {
  let hovels = 0;
  for (const b of sim.B.values()) if (b.team === tid && b.type === 'hovel') hovels++;
  assert(hovels <= 22, `AI ${tid} hovel spam detected: ${hovels}`);
}
console.log(`✓ 20-min skirmish OK in ${simMs}ms | units=${sim.U.size} bld=${sim.B.size} roads=${roadTiles} state=${sim.state}`);

// 3. Save pack/unpack checksum + road + offline catch-up + v1->v4 migration
const aliveBefore = [...sim.U.values()].filter((u) => u.mode !== 'dead').length;
const packed = pack(sim);
const reloaded = unpack(packed);
assert(reloaded.B.size === sim.B.size && reloaded.U.size === aliveBefore, `save round-trip count mismatch (${reloaded.U.size} vs ${aliveBefore})`);
let reloadedRoads = 0;
for (let i = 0; i < reloaded.map.road.length; i++) if (reloaded.map.road[i] > 80) reloadedRoads++;
assert(reloadedRoads === roadTiles, 'road tiles not preserved in save');
for (let i = 0; i < 60; i++) reloaded.step(0.1);

const offSim = Sim.createShowcase(99);
const off1 = offSim.simulateOffline(3600);
const offCap = offSim.simulateOffline(3600 * 48);
assert(offCap.seconds <= 3600 * 8, `offline catch-up must cap at 8h (got ${offCap.seconds})`);
console.log(`✓ save/load OK (${packed.length} bytes) | 1h offline delta:`, JSON.stringify(off1.delta));

// v1 -> v4 migration test
const rawV1 = sim.toJSON();
rawV1.v = 1;
for (const tm of rawV1.teams) { delete tm.penalty; delete tm.penaltyT; delete tm.res.hops; delete tm.res.ale; }
for (const b of rawV1.buildings) { delete b.queue; delete b.shut; delete b.burn; delete b.ladderUntil; delete b.pitchFire; }
for (const u of rawV1.units) { delete u.ladderCd; delete u.armorBonus; delete u.kills; delete u.stance; delete u.atkT; }
const migrated = Sim.fromJSON(migrate(rawV1));
assert(migrated.teams[0].res.hops === 0 && migrated.teams[0].res.ale === 0, 'v1->v4 hops/ale migration failed');
console.log('✓ v1 -> v4 save migration OK');

// 4. New v4 mechanics: cancelQueue, setStance, killingpit, pitchditch chain fire, oilsmelter
const m = Sim.create({ seed: 77, size: 64, enemies: 1, diff: 1 });
m.teams[0].res.gold = 2000;
m.teams[0].res.wood = 1000;
m.teams[0].res.stone = 1000;
const k0 = m.keepOf(0)!;
const bar = m.placeRaw(0, 'barracks', k0.x + 5, k0.z, 0, true)!;
assert(!!bar, 'place barracks');
const goldBefore = m.teams[0].res.gold;
assert(m.queueUnit(0, bar.id, 'maceman'), 'queue maceman');
assert(m.teams[0].res.gold < goldBefore, 'gold deducted on queue');
assert(m.cancelQueue(0, bar.id, 0), 'cancelQueue maceman');
assert(m.teams[0].res.gold === goldBefore, 'cancelQueue must refund 100% gold');

const trap = m.placeRaw(0, 'killingpit', k0.x - 4, k0.z, 0, true)!;
const e1 = m.spawnUnit('spearman', 1, trap.x + 0.5, trap.z + 0.5);
const hpBeforeTrap = e1.hp;
for (let i = 0; i < 8; i++) m.step(0.1);
assert(e1.hp < hpBeforeTrap, `killingpit should damage enemy (${hpBeforeTrap} -> ${e1.hp})`);

const p1 = m.placeRaw(0, 'pitchditch', k0.x - 6, k0.z + 3, 0, true)!;
const p2 = m.placeRaw(0, 'pitchditch', k0.x - 5, k0.z + 3, 0, true)!;
const e2 = m.spawnUnit('swordsman', 1, p2.x + 0.5, p2.z + 0.5);
const hpBeforePitch = e2.hp;
m.ignitePitch(p1.x + 0.5, p1.z + 0.5, 2.2);
for (let i = 0; i < 15; i++) m.step(0.1);
assert(p1.pitchFire > 0 && p2.pitchFire > 0, 'pitch ditch must chain-ignite neighbor');
assert(e2.hp < hpBeforePitch, 'burning pitch ditch must damage enemy');

const oil = m.placeRaw(0, 'oilsmelter', k0.x + 1, k0.z + 5, 0, true)!;
const twr = m.placeRaw(0, 'tower', k0.x + 3, k0.z + 5, 0, true)!;
assert(!!oil && !m.hasOilBoost(twr), 'unmanned oilsmelter should not boost yet');
m.assignJobs(0);
assert(m.hasOilBoost(twr), 'manned oilsmelter should boost adjacent tower');

const uSt = m.spawnUnit('arabian', 0, k0.x, k0.z + 5);
m.setStance([uSt.id], 'hold');
assert(uSt.stance === 'hold', 'setStance failed');
console.log('✓ v4 mechanics OK: cancelQueue, setStance, killingpit, pitchditch chain-fire, oilsmelter');

// 5. Diplomacy gift favor sync + alliance victory
const d = Sim.create({ seed: 9, size: 64, enemies: 1, diff: 1, personalities: ['economic'] });
d.teams[0].res.gold = 3000;
diplomacy(d, 0, 1, 'gift');
assert(d.teams[0].favor[1] === d.teams[1].favor[0] && d.teams[0].favor[1] > 0, 'favor should sync on both teams');
for (let i = 0; i < 4; i++) diplomacy(d, 0, 1, 'gift');
diplomacy(d, 0, 1, 'peace');
assert(d.teams[0].rel[1] === 'peace', `expected peace, got ${d.teams[0].rel[1]}`);
diplomacy(d, 0, 1, 'trade');
assert(d.teams[0].rel[1] === 'trade', `expected trade, got ${d.teams[0].rel[1]}`);
diplomacy(d, 0, 1, 'ally');
assert(d.teams[0].rel[1] === 'ally' && d.state === 'won', 'alliance with last AI should win game');
console.log('✓ diplomacy & alliance victory OK');

// 6. Combat & siege keep destruction check (incl. tunneler + ram)
const a = Sim.create({ seed: 5, size: 64, enemies: 1, diff: 1 });
const ks = a.keepOf(1)!;
const ids: number[] = [];
for (let i = 0; i < 12; i++) {
  const ut = i % 4 === 0 ? 'archer' : i % 4 === 1 ? 'tunneler' : i % 4 === 2 ? 'assassin' : 'swordsman';
  const u = a.spawnUnit(ut, 0, a.map.starts[1].x - 6 + i * 0.3, a.map.starts[1].z + 6);
  ids.push(u.id);
}
const ram = a.spawnUnit('ram', 0, a.map.starts[1].x - 6, a.map.starts[1].z + 8);
ids.push(ram.id);
a.orderMove(ids, ks.x + 1, ks.z + 1, 'amove');
for (let i = 0; i < 600; i++) a.step(0.1);
assert(a.state === 'won', `expected siege victory, got ${a.state} (keep hp=${a.B.get(ks.id)?.hp})`);
console.log(`✓ siege & keep destruction OK (${Object.keys(BUILDINGS).length} buildings, ${Object.keys(UNITS).length} unit types verified)`);

// 7. v5 Single-Kingdom Center-Keep Autonomous Living World + Royal Chat Veto/Persuasion
(async () => {
  const solo = Sim.create({ seed: 7777, size: 76, enemies: 0, diff: 1 });
  solo.hooks.push(autoKingdomHook, aiHook);
  assert(solo.teams.length === 1, 'solo mode must have exactly 1 kingdom');
  assert(solo.map.starts[0].x === 38 && solo.map.starts[0].z === 38, `keep must be centered at (38,38), got (${solo.map.starts[0].x},${solo.map.starts[0].z})`);
  assert(solo.map.oases.length >= 4, `expected >=4 surrounding oases, got ${solo.map.oases.length}`);
  const king = [...solo.U.values()].find((u) => u.type === 'king' && u.team === 0);
  assert(!!king, 'physical King unit must spawn in solo mode');
  const startBuildings = solo.B.size;

  // Simulate 10 minutes of pure autonomous living city-building (zero manual clicks!)
  for (let s = 0; s < 60 * 10; s++) {
    for (let f = 0; f < 10; f++) solo.step(0.1);
  }
  assert(solo.state === 'playing', `solo mode must stay playing (got ${solo.state})`);
  assert(solo.B.size > startBuildings + 10, `autonomous builders should erect >10 new buildings (start=${startBuildings}, now=${solo.B.size})`);

  // Test Royal Chat equal-power domains, VETO, rude push rejection, and logical persuasion overturning VETO!
  const brain = new KingBrain({ aiEnabled: false }); // deterministic local logical brain test
  const snap1 = getKingdomSnapshot(solo);

  // (a) Player's domain (soldiers) -> APPROVED & executed
  const rMil = await brain.sendPlayerMessage('۳ کماندار جدید آموزش بده', snap1, solo.time);
  assert(rMil.verdict === 'APPROVED' || rMil.verdict === 'COMPROMISE', `expected military request approved, got ${rMil.verdict}`);
  assert(rMil.domain === 'player', `expected player domain, got ${rMil.domain}`);
  assert(rMil.actions.some((x) => x.type === 'recruit'), 'expected recruit action');
  for (const act of rMil.actions) executeKingdomAction(solo, act);

  // (b) King's domain (raise tax without reason) -> VETOED!
  solo.teams[0].res.gold = Math.max(solo.teams[0].res.gold, 420);
  solo.teams[0].popularity = 58;
  const rTax = await brain.sendPlayerMessage('مالیات مردم را زیاد کن', getKingdomSnapshot(solo), solo.time);
  assert(rTax.verdict === 'VETOED', `expected tax hike vetoed, got ${rTax.verdict}`);
  assert(rTax.domain === 'king', `expected king domain, got ${rTax.domain}`);
  assert(rTax.actions.length === 0, 'vetoed decision must NOT execute actions');
  assert(!!brain.pendingVeto, 'veto must become pendingVeto');
  const prevRespect = brain.respect;

  // (c) Rude/illogical push -> STAYS VETOED and drops respect!
  const rRude = await brain.sendPlayerMessage('چون من گفتم! مهم نیست دستور میدم!', getKingdomSnapshot(solo), solo.time);
  assert(rRude.verdict === 'VETOED', `rude push must remain vetoed, got ${rRude.verdict}`);
  assert(brain.respect < prevRespect, 'rude push must decrease respect');

  // (d) Strong logical argument + balanced welfare trade-off -> OVERTURNS VETO & EXECUTES!
  solo.teams[0].res.bread += 60;
  const rPersuade = await brain.sendPlayerMessage(
    'چون برای توسعه بازار، حصار و امنیت آینده شهر به درآمد پایدار نیاز داریم، بیایید موقتاً مالیات را بالا ببریم و در عوض جیره مردم را بیشتر کنیم و یک جشن بگیریم تا رضایت حفظ شود.',
    getKingdomSnapshot(solo),
    solo.time,
  );
  assert(rPersuade.verdict === 'APPROVED' || rPersuade.verdict === 'COMPROMISE', `logical persuasion should overturn veto, got ${rPersuade.verdict}`);
  assert(rPersuade.vetoOverturned === true, 'expected vetoOverturned=true');
  assert(brain.pendingVeto === null, 'pendingVeto should clear after overturn');
  assert(rPersuade.actions.some((x) => x.type === 'tax'), 'overturned veto must include tax action');
  for (const act of rPersuade.actions) executeKingdomAction(solo, act);
  assert(solo.teams[0].tax >= 3, `expected executed tax level >= 3, got ${solo.teams[0].tax}`);

  // (e) Fortify wall ring + Royal Festival + Save/Load roundtrip
  const fort = executeKingdomAction(solo, { type: 'fortify', segments: 8 });
  assert(fort.ok, 'fortify command should succeed');
  const fest = executeKingdomAction(solo, { type: 'festival' });
  assert(fest.ok, 'festival should execute when gold >= 90');
  const round = unpack(pack(solo));
  assert(round.teams.length === 1 && round.B.size === solo.B.size, 'solo save/load roundtrip mismatch');

  const finalSnap = getKingdomSnapshot(solo);
  assert(finalSnap.wallsBuilt >= 20, `expected symmetrical fortress walls built (>=20), got ${finalSnap.wallsBuilt}`);
  console.log(`✓ v5 solo autonomous kingdom + Royal Chat VETO/persuasion OK: ${finalSnap.buildingsTotal} bld + ${finalSnap.wallsBuilt} walls, era="${finalSnap.eraName}", pop=${finalSnap.pop}/${finalSnap.cap}, army=${finalSnap.army}, respect=${brain.respect}`);

  // 7b) Zero-token instant triage brain: greetings/status/advice never hit the API
  const { snapshotFingerprint } = await import('../src/game/brain');
  const tBrain = new KingBrain({ aiEnabled: false });
  const snapX = getKingdomSnapshot(solo);
  const g = await tBrain.sendPlayerMessage('سلام سلطان!', snapX, solo.time);
  assert(g.viaFallback && g.actions.length === 0 && g.apiMode !== 'thinking', 'greeting triage must be instant & actionless');
  const st = await tBrain.sendPlayerMessage('گزارش وضعیت شهر را بده', snapX, solo.time);
  assert(/خزانه|طلا/.test(st.reply) && st.actions.length === 0, 'status triage must report live treasury');
  const adv = await tBrain.sendPlayerMessage('سلطان، به نظرت برای شهر چه کار کنیم؟', snapX, solo.time);
  assert(adv.reply.length > 40 && adv.domain === 'shared', 'advisor triage must give strategic recommendations');
  const help = await tBrain.sendPlayerMessage('کمک', snapX, solo.time);
  assert(help.reply.length > 40, 'help triage must list capabilities');
  assert(tBrain.stats.triaged >= 4, `expected ≥4 triaged intents, got ${tBrain.stats.triaged}`);
  const fp1 = snapshotFingerprint(snapX);
  const fp2 = snapshotFingerprint({ ...snapX });
  assert(fp1 === fp2, 'fingerprint must be deterministic');
  const fp3 = snapshotFingerprint({ ...snapX, gold: snapX.gold + 500 });
  assert(fp3 !== fp1, 'fingerprint must change on material change');
  console.log(`✓ zero-token triage brain OK (${tBrain.stats.triaged} triaged intents, fingerprint stable)`);

  // 8) Veto-acceptance & hybrid live->offline regression suite
  const acceptPhrases = [
    'درست می‌فرمایید، حق با شماست. از این پیشنهاد صرف‌نظر می‌کنم.',
    'درست می‌فرمایید، حق با شماست. از این پیشنهاد صرف نظر می‌کنم.',
    'صرف‌نظر می‌کنم',
    'می‌پذیرم',
    'پذیرفتم',
    'قبول دارم',
    'حق با شماست',
    'درست میگی',
    'بیخیال',
    'منصرف شدم',
    'باشه قبوله',
    'وتو را قبول دارم',
    'چشم',
  ];
  for (const ph of acceptPhrases) {
    assert(isAcceptingVeto(ph), `expected isAcceptingVeto("${ph}") === true`);
  }
  const notAcceptPhrases = [
    'قبول دارم نباید به مردم فشار بیاید؛ به‌شرطی اجرا کنیم که در کنارش یک جشن سلطنتی بگیریم تا روحیه شهر بالا برود.',
    'قبول کن دیگه!',
    'وتو را لغو کن',
    'وتو رو بردار',
    'باشه اما حداقل یک پله زیادش کن',
    'حق با شماست ولی چون خزانه خالیه موقت اجرا کنیم',
  ];
  for (const ph of notAcceptPhrases) {
    assert(!isAcceptingVeto(ph), `expected isAcceptingVeto("${ph}") === false`);
  }

  // (8a) Offline veto acceptance with ZWNJ clears pendingVeto and increases respect
  const snap8 = getKingdomSnapshot(solo);
  snap8.gold = 500;
  snap8.popularity = 55;
  snap8.taxLevel = 2;
  const bOff = new KingBrain({ aiEnabled: false });
  const vOff = await bOff.sendPlayerMessage('مالیات مردم را زیاد کن', snap8, 120);
  assert(vOff.verdict === 'VETOED' && bOff.pendingVeto !== null, '8a setup should veto');
  const rBeforeOff = bOff.respect;
  const vCountBefore = bOff.vetoedCount;
  const accOff = await bOff.sendPlayerMessage('درست می‌فرمایید، حق با شماست. از این پیشنهاد صرف‌نظر می‌کنم.', snap8, 125);
  assert(accOff.vetoAccepted === true, '8a offline accept must set vetoAccepted=true');
  assert(accOff.verdict === 'DISCUSS', `8a offline accept verdict should be DISCUSS, got ${accOff.verdict}`);
  assert(bOff.pendingVeto === null, '8a offline accept MUST clear pendingVeto');
  assert(bOff.respect > rBeforeOff, '8a offline accept must reward respect');
  assert(bOff.vetoedCount === vCountBefore, '8a offline accept must not increment vetoedCount');

  // (8b) Live API mock returning DISCUSS without vetoAccepted MUST STILL clear pendingVeto!
  const origFetch = globalThis.fetch;
  try {
    let mockPayload: Record<string, unknown> = {};
    globalThis.fetch = (async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ model: 'mock', choices: [{ message: { content: JSON.stringify(mockPayload) } }] }),
    })) as unknown as typeof fetch;

    const bLive = new KingBrain({ aiEnabled: true, endpoint: 'https://mock.local', apiKey: 'k', model: 'mock' });
    mockPayload = {
      reply: 'این افزایش مالیات را وتو می‌کنم.',
      verdict: 'VETOED', domain: 'king', mood: 'مقتدر', respectDelta: -2,
      reasoning: 'فشار به مردم زیاد است', vetoOverturned: false, vetoTopic: 'افزایش مالیات', actions: [], citizens: [],
    };
    await bLive.sendPlayerMessage('مالیات مردم را زیاد کن', snap8, 200);
    assert(bLive.pendingVeto !== null, '8b live VETOED must set pendingVeto');
    assert(bLive.pendingVeto!.requestedAction?.type === 'tax', '8b live VETOED must infer requestedAction=tax');

    // Live model replies DISCUSS and omits vetoAccepted (the exact original production bug!)
    mockPayload = {
      reply: 'سپاس از درک شما نایب‌السلطنه.',
      verdict: 'DISCUSS', domain: 'shared', mood: 'خوشحال', respectDelta: 0,
      reasoning: '', vetoOverturned: false, actions: [], citizens: [],
    };
    const rBeforeLive = bLive.respect;
    const accLive = await bLive.sendPlayerMessage('درست می‌فرمایید، حق با شماست. از این پیشنهاد صرف نظر می‌کنم.', snap8, 210);
    assert(accLive.vetoAccepted === true, '8b live accept must set vetoAccepted=true');
    assert(bLive.pendingVeto === null, '8b live accept MUST clear pendingVeto even when model omits vetoAccepted');
    assert(bLive.respect >= rBeforeLive + 3, '8b live accept must award at least +3 respect');

    // (8c) Live VETOED even when model erroneously responds VETOED to an acceptance
    mockPayload = {
      reply: 'کاهش جیره را وتو می‌کنم.',
      verdict: 'VETOED', domain: 'king', mood: 'نگران', respectDelta: -2,
      reasoning: 'مردم گرسنه می‌مانند', vetoOverturned: false, vetoTopic: 'کاهش جیره', actions: [], citizens: [],
    };
    await bLive.sendPlayerMessage('جیره غذایی مردم را کم کن', snap8, 220);
    const vcLive = bLive.vetoedCount;
    mockPayload = {
      reply: 'بسیار خب، وتو پابرجاست.',
      verdict: 'VETOED', domain: 'king', mood: 'مقتدر', respectDelta: -1,
      reasoning: '', vetoOverturned: false, actions: [], citizens: [],
    };
    const accErr = await bLive.sendPlayerMessage('وتو را قبول دارم، منصرف شدم.', snap8, 230);
    assert(accErr.verdict === 'DISCUSS' && accErr.vetoAccepted === true, '8c must override false VETOED on accept');
    assert(bLive.pendingVeto === null, '8c must clear pendingVeto');
    assert(bLive.vetoedCount === vcLive, '8c must not double-count veto');

    // (8d) Live VETOED -> subsequent offline fallback persuasion (even with legacy requestedAction=null!)
    mockPayload = {
      reply: 'افزایش مالیات رد شد.',
      verdict: 'VETOED', domain: 'king', mood: 'مقتدر', respectDelta: -1,
      reasoning: 'رضایت کافی نیست', vetoOverturned: false, vetoTopic: 'افزایش مالیات', actions: [], citizens: [],
    };
    await bLive.sendPlayerMessage('مالیات مردم را زیاد کن', snap8, 240);
    bLive.pendingVeto!.requestedAction = null; // simulate legacy saved state
    bLive.config.aiEnabled = false;
    const overFb = await bLive.sendPlayerMessage(
      'چون برای توسعه بازار و حصار به درآمد پایدار نیاز داریم، موقت مالیات را بالا ببریم و در عوض جشن بگیریم و جیره را بیشتر کنیم.',
      snap8,
      250,
    );
    assert(overFb.vetoOverturned === true, '8d offline fallback must overturn live veto with null requestedAction');
    assert(bLive.pendingVeto === null, '8d pendingVeto must clear');
    assert(overFb.actions.some((a) => a.type === 'tax'), '8d must infer and execute tax action');
  } finally {
    globalThis.fetch = origFetch;
  }
  console.log('✓ Suite 8: Veto acceptance (offline + ZWNJ + live API + false-VETOED override + hybrid live->offline overturn) ALL OK');

  // 9. Regression suite for quarry/ironmine deposit check, PathFinder wrap/bounds/tie-break,
  //    King/patrol ox/oz anchor retention, legacy emoji sanitization, and zero-leak HTTP errors.
  const depSim = Sim.create({ seed: 7777, size: 76, enemies: 0, diff: 1 });
  depSim.teams[0].res.wood = 999; depSim.teams[0].res.stone = 999; depSim.teams[0].res.gold = 9999;
  const kp9 = depSim.keepOf(0)!;
  // Find a flat dry tile far from any rock or iron deposit inside territory
  let testedEmptyRock = false, testedEmptyIron = false;
  for (let z = kp9.z - 8; z <= kp9.z + 8 && (!testedEmptyRock || !testedEmptyIron); z++) {
    for (let x = kp9.x - 8; x <= kp9.x + 8; x++) {
      if (!testedEmptyRock && depSim.findDeposit(x + 1.5, z + 1.5, T.Rock, 7.0) < 0) {
        const ck = depSim.canPlace(0, 'quarry', x, z, 0, true);
        if (ck.reason === 'کنار صخره سنگی بسازید') testedEmptyRock = true;
        else assert(!ck.ok, `quarry must NEVER be allowed on empty sand at (${x},${z}) with no rock`);
      }
      if (!testedEmptyIron && depSim.findDeposit(x + 1, z + 1, T.Iron, 6.5) < 0) {
        const ck = depSim.canPlace(0, 'ironmine', x, z, 0, true);
        if (ck.reason === 'کنار رگه آهن بسازید') testedEmptyIron = true;
        else assert(!ck.ok, `ironmine must NEVER be allowed on empty sand at (${x},${z}) with no iron`);
      }
    }
  }
  assert(testedEmptyRock && testedEmptyIron, '9a must reject quarry/ironmine when findDeposit returns -1');

  // (9b) PathFinder bounds guard, uint32 stamp wrap-around, and no diagonal corner cutting
  const pf = new PathFinder(12);
  assert(pf.find(-1, 0, 5, 5, () => 1, (x, z) => x === 5 && z === 5) === null, '9b out-of-bounds start returns null');
  pf.cur = 0xfffffffe;
  const wallIdx = new Set([2 * 12 + 1, 1 * 12 + 2]);
  const path9 = pf.find(1, 1, 2, 2, (i) => (wallIdx.has(i) ? Infinity : 1), (x, z) => x === 2 && z === 2);
  assert(path9 !== null && path9.length > 1, '9b must wrap stamp cleanly and refuse diagonal corner cut');

  // (9c) Parade updates king & soldier ox/oz anchors so soldiers aren't yanked back to spawn
  const king9 = [...depSim.U.values()].find((u) => u.type === 'king' && u.team === 0)!;
  king9.ox = 2; king9.oz = 2;
  const pr = executeKingdomAction(depSim, { type: 'parade' });
  assert(pr.ok, '9c parade should succeed');
  assert(Math.hypot(king9.ox - (kp9.x + 2), king9.oz - (kp9.z + 4.7)) < 2.5, '9c king ox/oz anchor must update on parade');

  // (9d) Legacy chat history emoji stripping + no model ID in HTTP lastError
  const bSan = new KingBrain({ aiEnabled: true, endpoint: 'https://mock.local', apiKey: 'k', model: 'secret/model-name-xyz' });
  bSan.fromJSON({
    messages: [{ id: 'old-1', role: 'king', text: '👑 درود بر شما! ⚔️', time: 0 }],
    respect: 250,
  });
  assert(bSan.messages[0].text === 'درود بر شما!', `9d emoji strip failed: "${bSan.messages[0].text}"`);
  assert(bSan.respect === 100, '9d respect must clamp to 100');
  const origFetch9 = globalThis.fetch;
  try {
    globalThis.fetch = (async () => ({ ok: false, status: 503, headers: { get: () => null } })) as unknown as typeof fetch;
    // NB: must be a message that genuinely needs the network — everyday status/greetings are
    // now served by the zero-token local triage brain and never reach fetch().
    await bSan.sendPlayerMessage('مالیات مردم را زیاد کن', snap8, 300);
    assert(bSan.lastError === 'HTTP 503', `9d lastError must not leak model name, got "${bSan.lastError}"`);
  } finally {
    globalThis.fetch = origFetch9;
  }

  // (9e) Multi-seed deterministic solo fortress check (no transient wall-blueprint loss!)
  const seedWalls: string[] = [];
  for (const seed of [3030, 5151, 8282]) {
    const ms = Sim.create({ seed, size: 76, enemies: 0, diff: 1 });
    ms.hooks.push(autoKingdomHook, aiHook);
    for (let i = 0; i < 4200; i++) ms.step(0.1);
    const walls = [...ms.B.values()].filter((b) => ['wall', 'gate', 'tower', 'stairs'].includes(BUILDINGS[b.type].kind)).length;
    seedWalls.push(`${seed}:${walls}`);
    assert(walls >= 20, `9e seed ${seed} should build >=20 fortress segments reliably (got ${walls})`);
  }
  console.log(`✓ Suite 9: Deposit guard, PathFinder wrap/corner, King/parade anchors, sanitize/privacy & 3-seed fortress OK (${seedWalls.join(', ')})`);

  // 10. Round-2 regressions: arson fire continues below 38% HP, legacy empty priceMult backfill,
  //     eternal oasis sapling slot reuse (no stacking / no roads), and solo auto-repair!
  const r2 = Sim.create({ seed: 4040, size: 76, enemies: 0, diff: 1 });
  const hovel = [...r2.B.values()].find((b) => b.team === 0 && b.type === 'hovel')!;
  hovel.hp = hovel.maxHp * 0.30; // already below 38% damage smoke threshold
  hovel.burn = 8; // active arson!
  const hpBeforeBurn = hovel.hp;
  r2.step(0.1);
  assert(hovel.hp < hpBeforeBurn && hovel.burn > 7, `10a arson burn must continue below 38% HP (hp=${hovel.hp}, burn=${hovel.burn})`);

  // (10b) Legacy save missing priceMult must backfill all RES_INFO keys without throwing in randomEvent()
  const rawSave = r2.toJSON();
  rawSave.priceMult = {};
  const loadedR2 = Sim.fromJSON(rawSave);
  for (const k of RES) assert(loadedR2.priceMult[k] === 1, `10b missing priceMult key "${k}"`);
  for (let i = 0; i < 40; i++) loadedR2.randomEvent();

  // (10c) Sapling regrowth ignores dead tree count, reuses dead slots, never stacks or blocks roads
  const rTree = Sim.create({ seed: 4041, size: 76, enemies: 0, diff: 1 });
  for (const tr of rTree.map.trees) tr.wood = 0;
  rTree.treeAt.fill(0);
  // Pad dead tree slots past old 110 cap
  while (rTree.map.trees.length < 125) rTree.map.trees.push({ x: 1, z: 1, k: 1, wood: 0 });
  const lenBefore = rTree.map.trees.length;
  for (let i = 0; i < 240; i++) rTree.economyTick();
  const regrown = rTree.map.trees.filter((t) => t.wood > 0);
  assert(regrown.length > 0, '10c oasis must regrow trees even when >110 dead slots exist');
  assert(rTree.map.trees.length === lenBefore, '10c sapling regrowth should reuse dead slots');
  const seenTiles = new Set<number>();
  for (const tr of regrown) {
    const ti = Math.floor(tr.z) * rTree.N + Math.floor(tr.x);
    assert(!seenTiles.has(ti), '10c must never stack two living trees on the same tile');
    assert(rTree.map.road[ti] < 60, '10c must never sprout a tree directly on a caravan road');
    seenTiles.add(ti);
  }

  // (10d) Autonomous solo city heals fire-damaged buildings automatically
  const rRep = Sim.create({ seed: 4042, size: 76, enemies: 0, diff: 1 });
  rRep.hooks.push(autoKingdomHook);
  const dmgHovel = [...rRep.B.values()].find((b) => b.team === 0 && b.type === 'hovel')!;
  dmgHovel.hp = dmgHovel.maxHp * 0.55;
  rRep.teams[0].res.wood = 200; rRep.teams[0].res.stone = 200;
  for (let i = 0; i < 40; i++) rRep.step(0.1);
  assert(dmgHovel.hp === dmgHovel.maxHp, `10d solo auto-repair should restore damaged hovel (hp=${dmgHovel.hp}/${dmgHovel.maxHp})`);

  console.log(`✓ Suite 10: Arson <38% HP, priceMult backfill, oasis sapling reuse (${regrown.length} trees) & solo auto-repair ALL OK`);

  // 11. Human rendering & behavior upgrades: King/guard continuous patrol (no freeze after 1st stroll!),
  //     admissible road-aware A* pathing, bucket-brigade firefighting, hit-flash decay & unique knight body!
  assert(UNITS.knight.body === 'swordsman' && UNITS.king.body === 'lord', '11a knight must use swordsman body so King silhouette is unique');

  const hSim = Sim.create({ seed: 6060, size: 76, enemies: 0, diff: 1 });
  hSim.hooks.push(autoKingdomHook);
  const hKing = [...hSim.U.values()].find((u) => u.type === 'king' && u.team === 0)!;
  let kingMoves = 0, kingWasMoving = false;
  let sawGuardReturnIdle = false;
  const hGuard = [...hSim.U.values()].find((u) => u.type === 'spearman' && u.team === 0)!;
  let guardMoved = false;
  for (let i = 0; i < 1200; i++) {
    hSim.step(0.1);
    const movingNow = hKing.mode === 'move' && hKing.pi < hKing.path.length;
    if (movingNow && !kingWasMoving) kingMoves++;
    kingWasMoving = movingNow;
    if (hGuard.mode === 'move') guardMoved = true;
    else if (guardMoved && hGuard.mode === 'idle') sawGuardReturnIdle = true;
    if (kingMoves >= 3 && sawGuardReturnIdle) break;
  }
  assert(kingMoves >= 2, `11b King must stroll repeatedly instead of freezing after first walk (moves=${kingMoves})`);
  assert(sawGuardReturnIdle, '11b Patrolling guard must reset mode back to idle upon arrival');

  // (11c) Road-aware pathfinding stays admissible (min cost >= 1.0) and strictly favors roads over empty sand
  const cf11 = hSim.costFn(0, false);
  let roadIdx = -1, sandIdx = -1;
  for (let i = 0; i < hSim.N * hSim.N; i++) {
    if (hSim.tb[i] || hSim.occ[i]) continue;
    if (roadIdx < 0 && hSim.map.road[i] > 70) roadIdx = i;
    if (sandIdx < 0 && hSim.map.road[i] === 0 && hSim.map.t[i] === T.Sand) sandIdx = i;
  }
  assert(roadIdx >= 0 && sandIdx >= 0, '11c map should contain both road and open sand tiles');
  assert(cf11(roadIdx) >= 1.0 && cf11(roadIdx) < cf11(sandIdx), `11c road cost (${cf11(roadIdx)}) must be >=1.0 and < sand (${cf11(sandIdx)})`);

  // (11d) Bucket-brigade firefighting: idle citizens / well keepers rush to extinguish active arson flames!
  const fSim = Sim.create({ seed: 6061, size: 76, enemies: 0, diff: 1 });
  const burnBld = [...fSim.B.values()].find((b) => b.team === 0 && b.type === 'hovel')!;
  const bc = fSim.center(burnBld);
  const ff = fSim.spawnUnit('peasant', 0, bc.x + 1.4, bc.z + 1.4);
  ff.scan = 0;
  burnBld.burn = 18;
  burnBld.hp = burnBld.maxHp;
  let sawExtinguish = false, sawSplashState = false;
  for (let i = 0; i < 85; i++) {
    fSim.step(0.1);
    for (const u of fSim.U.values()) {
      if (u.team === 0 && u.mode === 'extinguish') sawExtinguish = true;
      if (u.team === 0 && u.st === 9) sawSplashState = true;
    }
    if (burnBld.burn <= 1) break;
  }
  assert(sawExtinguish && sawSplashState, `11d bucket brigade must rush to fight fire & animate splash (ext=${sawExtinguish}, st9=${sawSplashState})`);
  assert(burnBld.burn <= 1, `11d bucket brigade should extinguish 18s fire in <=8.5s (burn=${burnBld.burn.toFixed(2)})`);

  // (11e) Hit-flash & social greeting/salute + legacy save defaults
  fSim.damageUnit(ff, 5, null, -1, 0);
  assert(ff.hitT > 0.15, '11e damageUnit must trigger hitT flash');
  for (let i = 0; i < 4; i++) fSim.step(0.1);
  assert(ff.hitT === 0, `11e hitT flash must decay back to 0 (got ${ff.hitT})`);
  const legacyUnitSave = fSim.toJSON();
  delete legacyUnitSave.units[0].lane;
  delete legacyUnitSave.units[0].hitT;
  const restored11 = Sim.fromJSON(legacyUnitSave);
  const ru = [...restored11.U.values()][0];
  assert(Number.isFinite(ru.lane) && ru.hitT === 0 && ru.socialT === 0, '11e legacy save must backfill lane/hitT/socialT');

  // (11f) Idle citizen greets King when nearby (st === 8)
  const k11 = [...fSim.U.values()].find((u) => u.type === 'king' && u.team === 0)!;
  const greeter = fSim.spawnUnit('peasant', 0, k11.x + 1.8, k11.z);
  greeter.mode = 'idle'; greeter.scan = 0; greeter.wait = 9;
  fSim.step(0.05);
  assert(greeter.socialT > 0 && greeter.st === 8, `11f idle citizen near King should salute/wave (socialT=${greeter.socialT}, st=${greeter.st})`);

  console.log(`✓ Suite 11: Unique King/knight, continuous patrol (${kingMoves} King strolls), road A*, bucket-brigade fire, hit-flash & salute ALL OK`);

  // 12. PR #10 regression checks: save backup validation, tamper/oversize rejection & headless audio safety
  const s12 = Sim.create({ seed: 9191, size: 76, enemies: 0, diff: 1 });
  for (let i = 0; i < 15; i++) s12.step(0.1);
  const packed12 = pack(s12);
  const unpacked12 = unpack(packed12);
  assert(unpacked12.map.seed === 9191 && unpacked12.B.size === s12.B.size && unpacked12.U.size === s12.U.size, '12a pack/unpack round-trip mismatch');

  const expectThrow = (fn: () => unknown, label: string) => {
    let threw = false;
    try { fn(); } catch { threw = true; }
    assert(threw, `12b expected error for ${label}`);
  };
  expectThrow(() => unpack(''), 'empty save string');
  expectThrow(() => unpack('not-json'), 'malformed JSON');
  expectThrow(() => unpack(JSON.stringify({ app: 'other', v: 4, sum: '0:2', data: '{}' })), 'wrong app tag');
  expectThrow(() => unpack('x'.repeat(12 * 1024 * 1024 + 8)), 'oversized save payload');
  const tampered = JSON.parse(packed12);
  tampered.data = tampered.data.slice(0, -1) + ' ';
  expectThrow(() => unpack(JSON.stringify(tampered)), 'tampered checksum');

  // Headless Sfx safety (must clamp NaN/out-of-range volume, ambience & new select/splash cues safely)
  const fx = new Sfx();
  fx.setVolume(Number.NaN);
  assert(fx.vol === 0.45, `12c NaN volume should fallback to 0.45 (got ${fx.vol})`);
  fx.setVolume(2.5);
  assert(fx.vol === 1, '12c volume must clamp to <=1');
  fx.setVolume(-0.5);
  assert(fx.vol === 0, '12c volume must clamp to >=0');
  fx.setAmbience(0.2, true, true);
  fx.setAmbience(Number.NaN, false, false);
  fx.play('select', 0.5);
  fx.play('splash', 0.6);
  fx.setMusic(false);
  fx.dispose();

  console.log('✓ Suite 12: Save pack/unpack + tamper/oversize guards & headless TOD audio engine ALL OK');
})().catch((e) => { console.error(e); process.exit(1); });
