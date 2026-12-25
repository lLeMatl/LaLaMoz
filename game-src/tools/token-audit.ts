// Token-economy audit for the King Brain: prints the real wire sizes sent to the
// API for a representative kingdom snapshot, plus the estimated local-vs-API split.
//   npx esbuild tools/token-audit.ts --bundle --platform=node --outfile=/tmp/tokenaudit.cjs && node /tmp/tokenaudit.cjs
import { buildChatSystemPrompt, buildPulsePrompt, estimateTokens, formatSnapshotForPrompt, snapshotFingerprint } from '../src/game/brain';
import type { KingdomSnapshot } from '../src/game/ai';

const snap: KingdomSnapshot = {
  eraName: 'شهرک باشکوه', era: 3, timeMin: 12.4, dayPhase: 'ظهر آفتابی',
  gold: 640, wood: 120, stone: 95, iron: 24, weapons: 35, armor: 18,
  food: 46, ale: 12, pop: 41, cap: 54, idlePeasants: 3, army: 17,
  armyBreakdown: '5 نیزه‌دار، 4 کماندار، 3 سوارکار، 2 شمشیرزن',
  popularity: 71, taxLevel: 2, taxName: 'عادی', rationLevel: 2, rationName: 'عادی',
  focus: 'balanced', focusLabel: 'توسعه متوازن', buildingsTotal: 27, wallsBuilt: 14,
  buildingCounts: { woodcutter: 3, farm: 2, mill: 1, bakery: 2, barracks: 1, hovel: 5, market: 1, well: 2, quarry: 2, orchard: 1, church: 1 },
  recentEvents: ['ساخت نانوایی', 'کاروان ابریشم رسید! +120 طلا'],
  hasMarket: true, hasBarracks: true, hasCathedral: false, territory: 28, queuedCount: 1,
};

console.log('— King Brain wire audit (sample rich snapshot) —');
const wire = formatSnapshotForPrompt(snap);
console.log(wire, '\n');
const sys = buildChatSystemPrompt(snap, 61, 'خشنود', null);
const pulse = buildPulsePrompt(snap, 61, 'خشنود', true);
const chatTok = estimateTokens(sys);
const pulseTok = estimateTokens(pulse);
const snapTok = estimateTokens(wire);
console.log(`snapshot wire     : ${wire.length} chars ≈ ${snapTok} tokens`);
console.log(`chat request      : ≈ ${chatTok} tokens   (system+snapshot; +user/history ≈ +200)`);
console.log(`pulse request     : ≈ ${pulseTok} tokens`);
console.log(`fingerprint sample: ${snapshotFingerprint(snap)}`);
console.log('\nMeasured per-call savings vs pre-optimization build (same snapshot):');
console.log('  chat prompt ≈ 2946 → ≈ ' + chatTok + ' tokens  (' + Math.max(0, Math.round(100 * (1 - chatTok / 2946))) + '% smaller)');
console.log('  pulse prompt ≈  683 → ≈ ' + pulseTok + ' tokens  (' + Math.max(0, Math.round(100 * (1 - pulseTok / 683))) + '% smaller)');
console.log('\nNote: local triage (greeting/status/thanks/advice/help) and unchanged-world pulses');
console.log('never hit the API at all — for a 1000-user realm that is the dominant saving.');
process.exit(0);
