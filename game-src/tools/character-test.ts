// Headless verification of the CharacterStudio-style trait system (characters.ts):
//   npx esbuild tools/character-test.ts --bundle --platform=node --outfile=/tmp/chartest.cjs && node /tmp/chartest.cjs
import {
  COAT_COLORS, FACE_VISIBLE_BODIES, HAIR_COLORS, SKIN_TONES, traitsForUnit,
} from '../src/game/render/characters';

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error('ASSERT FAILED: ' + msg);
}

const BODIES = [
  'peasant', 'spearman', 'archer', 'swordsman', 'pikeman', 'maceman', 'lord',
  'engineer', 'ladderman', 'arabian_swordsman', 'crossbowman', 'slinger',
  'assassin', 'slave', 'fire_thrower', 'tunneler',
];

// 1. Determinism: same id+body+type ⇒ identical manifest, always.
for (let id = 1; id <= 200; id++) {
  const body = BODIES[id % BODIES.length];
  const a = traitsForUnit(id, body, 'peasant');
  const b = traitsForUnit(id, body, 'peasant');
  assert(JSON.stringify(a) === JSON.stringify(b), `non-deterministic traits for id ${id}`);
}

// 2. Ranges & palette bounds for every body type.
for (const body of BODIES) {
  for (let id = 1; id <= 300; id++) {
    const t = traitsForUnit(id, body, 'swordsman');
    assert(t.skinTone >= 0 && t.skinTone < SKIN_TONES.length, `skinTone out of range ${body}#${id}`);
    assert(t.hairColor >= 0 && t.hairColor < HAIR_COLORS.length, `hairColor out of range ${body}#${id}`);
    assert(t.coat >= 0 && t.coat < COAT_COLORS.length, `coat out of range ${body}#${id}`);
    assert(t.heightVar >= 0.94 && t.heightVar <= 1.06, `heightVar out of range ${t.heightVar}`);
    assert(t.widthVar >= 0.9 && t.widthVar <= 1.16, `widthVar out of range ${t.widthVar}`);
    assert(t.tunicIndex >= 0 && t.tunicIndex < 10, 'tunicIndex out of range');
    assert(t.seed >= 0 && t.seed < 1, 'seed out of range');
    // Beards only where the sculpted face is actually visible.
    if (t.facialHair === 'beard' || t.facialHair === 'full') {
      assert(FACE_VISIBLE_BODIES.has(body), `3D beard on helmeted body ${body}`);
    }
    // Plumes only on crest-worthy soldier bodies.
    if (t.plume) assert(['swordsman', 'spearman', 'pikeman'].includes(body), `plume on ${body}`);
  }
}

// 3. Diversity: a crowd of 1000 peasants must actually look different.
const crowd = Array.from({ length: 1000 }, (_, i) => traitsForUnit(i + 1, 'peasant', 'peasant'));
const distinct = (f: (t: ReturnType<typeof traitsForUnit>) => string | number) =>
  new Set(crowd.map(f)).size;
assert(distinct((t) => t.skinTone) >= 4, 'skin tones lack diversity');
assert(distinct((t) => t.hairColor) >= 5, 'hair colors lack diversity');
assert(distinct((t) => t.hairStyle) >= 4, 'hair styles lack diversity');
assert(distinct((t) => t.facialHair) >= 3, 'facial hair lacks diversity');
assert(crowd.some((t) => t.pouch) && crowd.some((t) => !t.pouch), 'pouch trait not mixed');
assert(crowd.some((t) => t.scarf) && crowd.some((t) => !t.scarf), 'scarf trait not mixed');
const beardShare = crowd.filter((t) => t.facialHair === 'beard' || t.facialHair === 'full').length / crowd.length;
assert(beardShare > 0.08 && beardShare < 0.35, `beard share implausible: ${beardShare}`);

// 4. Horses: every coat appears, mane follows the coat family.
const horses = Array.from({ length: 1000 }, (_, i) => traitsForUnit(i + 1, 'arabian_swordsman', 'cavalry'));
assert(new Set(horses.map((t) => t.coat)).size >= 4, 'horse coats lack diversity');
for (const h of horses) {
  if (h.coat === 4) assert(h.mane === 4, 'palomino must have flaxen mane');
  if (h.coat === 2) assert(h.mane === 0, 'black horse must have espresso mane');
}

// 5. The King: fixed majestic manifest, immune to randomization.
for (let id = 1; id <= 50; id++) {
  const k = traitsForUnit(id, 'lord', 'king');
  assert(k.skinTone === 3 && k.hairColor === 0 && k.facialHair === 'full', 'king traits drifted');
  assert(k.widthVar === 1.12 && k.heightVar === 1.02, 'king build drifted');
  assert(!k.pouch && !k.scarf && !k.plume, 'king must stay regalia-only');
}

// 6. Knights always earn their plume.
for (let id = 1; id <= 100; id++) {
  assert(traitsForUnit(id, 'swordsman', 'knight').plume, 'knight lost plume');
}

console.log('✓ characters OK: deterministic traits, diverse crowd, fixed King, coat/mane families');
console.log(
  `  peasants/1000 — skins:${distinct((t) => t.skinTone)} hairs:${distinct((t) => t.hairColor)} ` +
  `styles:${distinct((t) => t.hairStyle)} facial:${distinct((t) => t.facialHair)} beardShare:${(beardShare * 100).toFixed(0)}%`,
);
