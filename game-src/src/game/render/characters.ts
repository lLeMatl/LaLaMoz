// ─────────────────────────────────────────────────────────────────────────────
// CharacterStudio-inspired trait system for Crusader's instanced units.
//
// Inspired by M3-org/CharacterStudio (MIT — https://github.com/M3-org/CharacterStudio),
// the open-source VRM avatar studio whose core idea is *trait-based* character
// creation: skin tone, hair color/style, facial hair, body build, outfit colors
// and accessories are picked from curated palettes (its "manifest" traits) and
// randomized per character. No code or assets are copied from it: VRM avatars are
// skinned, bone-animated and far too heavy to instance by the hundred in an RTS,
// so the same trait philosophy is re-implemented here for our low-poly units —
// traits are encoded per-instance (aStyle) and tinted in the unit shader, plus a
// few instanced accessory meshes (beard / hair / plume / pouch / scarf) in engine.ts.
//
// Everything is deterministic: traits derive from a hash of the unit id (+ body
// and unit type salts), so a given citizen always looks the same across saves,
// exactly like a generated CharacterStudio avatar keeps its manifest traits.
// ─────────────────────────────────────────────────────────────────────────────

/** Warm desert skin-tone palette (index → aStyle.x in the unit shader). */
export const SKIN_TONES = [0x7c4f33, 0x96603c, 0xae7449, 0xe2b088, 0xf0c8a0] as const;

/** Hair / beard palette (index → aStyle.y in the unit shader & accessory tints). */
export const HAIR_COLORS = [0x2b1d16, 0x3a281c, 0x6e4526, 0x8f4f28, 0xb0824f, 0xbdb5a6] as const;

/** Horse coat palette (index → aStyle.x on horse meshes; shader multiplies/mixes). */
export const COAT_COLORS = [0x986135, 0xa05a30, 0x33241c, 0x9a938a, 0xcfa15e] as const;

/** Bright neck-scarf accents for peasants, archers and desert swordsmen. */
export const SCARF_COLORS = [0xb83a3a, 0x2f7f8f, 0xd9a441, 0x7a9a52, 0x8a5fa8, 0xe07b4f] as const;

/** Worn leather tones for belt pouches. */
export const POUCH_COLORS = [0x7a5230, 0x5d4028, 0x8c6a44, 0x4f3a2a] as const;

/**
 * Fixed contrast cloth-trim color per body (collar band, sleeve cuffs, tunic hem).
 * Painted into vertex colors by enhanceUnitVertex() with matClass 0.12.
 */
export const TRIM_COLORS: Record<string, number> = {
  peasant: 0xd8c49a, // undyed ivory trim on linen tunics
  lord: 0xe8c25a, // royal gold on the Sultan's robe
  spearman: 0x9a4a3a,
  archer: 0x6f855c,
  swordsman: 0xc8ccd4, // pale steel-bright trim on plate tabards
  pikeman: 0x4a6a8a,
  maceman: 0xb08a4a,
  crossbowman: 0x3f7d74,
  arabian_swordsman: 0xd9a441, // saffron trim for the desert swordsman
  assassin: 0x9a6fc0, // bright plum trim on midnight cloth
  slave: 0xa89880,
  slinger: 0xb0925e,
  engineer: 0x8a7a5e,
  ladderman: 0x7d9a4a,
  fire_thrower: 0xc25a28,
  tunneler: 0x9a7a52,
};

/** Bodies whose sculpted face is exposed (no closed helmet) — beard/scarf eligible. */
export const FACE_VISIBLE_BODIES = new Set([
  'peasant', 'lord', 'archer', 'slinger', 'engineer', 'tunneler', 'slave', 'ladderman', 'arabian_swordsman',
]);

export type HairStyle = 'cap' | 'topknot' | 'long' | 'bald' | 'turban';
export type FacialHair = 'none' | 'mustache' | 'beard' | 'full';

export interface CharacterTraits {
  /** 0..4 → SKIN_TONES (aStyle.x) */
  skinTone: number;
  /** 0..5 → HAIR_COLORS (aStyle.y) */
  hairColor: number;
  /** Headwear/hair silhouette when no job hat is worn (peasants & bare heads) */
  hairStyle: HairStyle;
  /** Painted mustache always; 3D beard mesh for 'beard'/'full' on visible faces */
  facialHair: FacialHair;
  /** Body proportion multipliers (1 = average) */
  heightVar: number;
  widthVar: number;
  /** 0..1 personal variation roll (tunic/team tint strength, palette blending) */
  tunicRoll: number;
  /** 0..9 index into the citizen tunic palette (engine.ts CITIZEN_TUNICS) */
  tunicIndex: number;
  pouch: boolean;
  pouchColor: number;
  scarf: boolean;
  scarfColor: number;
  /** Helmet crest for soldier bodies (engine also forces it for knights) */
  plume: boolean;
  /** 0..4 → COAT_COLORS (aStyle.x on horses) */
  coat: number;
  /** 0..5 → HAIR_COLORS for mane/tail (aStyle.y on horses) */
  mane: number;
  /** Stable 0..1 seed (idle sway / head look-around phase in shader) */
  seed: number;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic 0..1 roll from unit id + salt (same citizen ⇒ same face, forever). */
function roll(id: number, salt: string): number {
  let h = Math.imul((id | 0) ^ 0x9e3779b9, 2654435761) ^ hashString(salt);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

function pickWeighted(r: number, weights: number[]): number {
  let acc = 0;
  for (let i = 0; i < weights.length; i++) {
    acc += weights[i];
    if (r < acc) return i;
  }
  return weights.length - 1;
}

const HAIR_STYLES: HairStyle[] = ['cap', 'topknot', 'long', 'bald', 'turban'];
const BEARD_BODIES = new Set(['peasant', 'archer', 'slinger', 'engineer', 'tunneler', 'slave', 'ladderman', 'arabian_swordsman']);

/**
 * Generate the full appearance manifest for one unit.
 * `body` is the sculpted mesh name (UNITS[..].body), `unitType` the game type id
 * (so the King and Knights get their bespoke looks).
 */
export function traitsForUnit(id: number, body: string, unitType: string): CharacterTraits {
  const seed = roll(id, 'seed');
  const skinTone = pickWeighted(roll(id, 'skin'), [0.12, 0.22, 0.28, 0.24, 0.14]);
  const hairColor = pickWeighted(roll(id, 'hairColor'), [0.3, 0.3, 0.2, 0.1, 0.06, 0.04]);

  // Hair silhouette — only meaningful on bare heads; helmeted bodies ignore it.
  const hairStyle = HAIR_STYLES[pickWeighted(roll(id, 'hairStyle'), [0.4, 0.18, 0.18, 0.12, 0.12])];

  // Facial hair: painted mustache for most visible faces, 3D beard for a subset.
  let facialHair: FacialHair = 'none';
  if (BEARD_BODIES.has(body)) {
    const r = roll(id, 'beard');
    const pBeard = body === 'peasant' ? 0.3 : body === 'archer' || body === 'slinger' ? 0.38 : 0.28;
    if (r < pBeard * 0.45) facialHair = 'mustache';
    else if (r < pBeard * 0.8) facialHair = 'beard';
    else if (r < pBeard) facialHair = 'full';
  }

  // Build: independent height/width so the crowd is not a row of clones.
  let heightVar = 0.94 + roll(id, 'buildH') * 0.12;
  let widthVar = 0.92 + roll(id, 'buildW') * 0.18 + (heightVar - 1) * 0.4;
  const meleeBody = body === 'swordsman' || body === 'spearman' || body === 'pikeman' || body === 'maceman';
  if (meleeBody) widthVar += 0.03;

  const pouchEligible = body === 'peasant' || body === 'archer' || body === 'slinger' || body === 'engineer' || body === 'arabian_swordsman';
  const scarfEligible = body === 'peasant' || body === 'archer' || body === 'arabian_swordsman' || body === 'slinger';

  const plume =
    (body === 'swordsman' && roll(id, 'plume') < 0.55) ||
    (body === 'spearman' && roll(id, 'plume') < 0.45) ||
    (body === 'pikeman' && roll(id, 'plume') < 0.35) ||
    unitType === 'knight';

  const coat = pickWeighted(roll(id, 'coat'), [0.42, 0.24, 0.12, 0.1, 0.12]);
  // Mane follows the coat: dark on bays/blacks, flaxen on palominos, gray on dapples.
  const mane = coat === 4 ? 4 : coat === 3 ? 5 : coat === 2 ? 0 : pickWeighted(roll(id, 'mane'), [0.45, 0.35, 0.2, 0, 0, 0]);

  const traits: CharacterTraits = {
    skinTone,
    hairColor,
    hairStyle,
    facialHair,
    heightVar,
    widthVar,
    tunicRoll: roll(id, 'tunic'),
    tunicIndex: Math.floor(roll(id, 'tunicIdx') * 10) % 10,
    pouch: pouchEligible && roll(id, 'pouch') < 0.38,
    pouchColor: POUCH_COLORS[Math.floor(roll(id, 'pouchCol') * POUCH_COLORS.length) % POUCH_COLORS.length],
    scarf: scarfEligible && roll(id, 'scarf') < 0.3,
    scarfColor: SCARF_COLORS[Math.floor(roll(id, 'scarfCol') * SCARF_COLORS.length) % SCARF_COLORS.length],
    plume,
    coat,
    mane,
    seed,
  };

  // Sultan Farhad Shah: one fixed, unmistakable manifest — never randomized.
  if (unitType === 'king') {
    traits.skinTone = 3;
    traits.hairColor = 0;
    traits.hairStyle = 'cap';
    traits.facialHair = 'full';
    traits.heightVar = 1.02;
    traits.widthVar = 1.12;
    traits.pouch = false;
    traits.scarf = false;
    traits.plume = false;
  }
  return traits;
}
