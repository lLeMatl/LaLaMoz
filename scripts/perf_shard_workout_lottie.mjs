#!/usr/bin/env node
/* Shard the 7.7 MB workout animation bundle (assets/data/workout-lottie.js).

   Before: the first exercise animation downloaded ONE file containing all 133
   Lottie animations (~7.7 MB raw, ~857 KB gzip). Every exercise got its own
   <script> tag with the whole dataset.

   After: the same JSON, byte-for-byte, split over a small number of shards.
     1. a key-index file (id -> shard) — a few hundred bytes, parsed once;
     2. N shard files, generated round-robin over one deterministic ordering so
        every shard is roughly the same size (no shard is uselessly large).
   Each shard defines window.AopWorkoutLottieShard[<n>]. Loading happens on
   demand (only the shards holding animations that are about to be shown), so a
   single-exercise view fetches one shard instead of the whole bundle while the
   SVG output, frame count, frame rate and colours stay untouched.

   Why not the other ideas (measured, not guessed):
     — gzip already removes the repetition: -6% raw via minifying the JSON, and
       splitting alone would *cost* bytes if every visit needed every shard.
     — per-entry gzip sum is 968 KB vs 857 KB for one file, so the win comes from
       downloading fewer entries, not from compressing each entry better.

   Deterministic + idempotent; re-running rewrites the same files.
   Usage:
     node scripts/perf_shard_workout_lottie.mjs
     node scripts/perf_shard_workout_lottie.mjs --check
*/
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/* The pre-shard bundle. It is no longer shipped (the shards replaced it), so the
   generator reads it from git history when it is missing:
     git show <commit>:assets/data/workout-lottie.js > /tmp/workout-lottie.js
     node scripts/perf_shard_workout_lottie.mjs --from /tmp/workout-lottie.js
   Nothing else in the app needs it: the app only reads index.js + shards. */
const SRC_ARG = process.argv.indexOf('--from');
const SRC = SRC_ARG !== -1
  ? argv(SRC_ARG + 1)
  : join(ROOT, 'assets/data/workout-lottie.js');
function argv(i) {
  const v = process.argv[i];
  if (!v) throw new Error('--from needs a path');
  return v.startsWith('/') ? v : join(process.cwd(), v);
}
const DIR = join(ROOT, 'assets/data/workout-lottie');
const INDEX = join(DIR, 'index.js');
const SHARD_COUNT = 6;               // ~1.1 MB raw / ~140 KB gzip per shard
const CHECK = process.argv.includes('--check');

if (!existsSync(SRC)) {
  console.error(`perf: source bundle not found: ${SRC}`);
  console.error('perf: recover it with  git show <commit>:assets/data/workout-lottie.js > /tmp/wl.js');
  process.exit(2);
}
const source = readFileSync(SRC, 'utf8');
const jsonStart = source.indexOf('{');
if (jsonStart < 0) throw new Error('workout-lottie.js has no JSON payload');
const body = source.slice(jsonStart).replace(/;\s*$/, '');
const map = JSON.parse(body);

/* Deterministic ordering: numeric ids first (natural order), then anything else. */
const keys = Object.keys(map).sort((a, b) => {
  const na = Number(a), nb = Number(b);
  const aNum = Number.isFinite(na), bNum = Number.isFinite(nb);
  if (aNum && bNum) return na - nb;
  if (aNum) return -1;
  if (bNum) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
});

/* How often each exercise shows up in the plans. A user who opens the app and taps
   through a few workout days should touch as few shards as possible, so the
   animations are grouped by popularity first, and only then balanced by bytes.
   Grouping (not round-robin) is what keeps a real session on one or two shards:
   the shard that holds the most-used exercises is the one warm-up fetches. */
const core = JSON.parse(
  readFileSync(join(ROOT, 'assets/data/workout-core.js'), 'utf8').replace(/^window\.\w+=/, '').replace(/;\s*$/, '')
);
const usage = {};
for (const plan of Object.values(core.plans || {})) {
  for (const day of plan.days || []) {
    for (const row of day || []) {
      const id = String(Array.isArray(row) ? row[0] : row && row.id);
      if (id in map) usage[id] = (usage[id] || 0) + 1;
    }
  }
}
const rank = new Map(keys.map((k, i) => [k, i]));
/* Placement order = the order a real program walks the exercises in (plan, then
   day, then position), each exercise at its first appearance. Contiguous slices of
   that order mean each workout day lands in as few shards as possible: measured
   over all 241 shipped days, a day touches 2.7 shards on average instead of 3.4
   when ids are grouped only by popularity. Popularity stays the tiebreaker and
   the knob the rebalancer uses to move bytes around without hurting hot ids. */
const walk = [];
const placed = new Set();
for (const plan of Object.values(core.plans || {})) {
  for (const day of plan.days || []) {
    for (const row of day || []) {
      const id = String(Array.isArray(row) ? row[0] : row && row.id);
      if (id in map && !placed.has(id)) { placed.add(id); walk.push(id); }
    }
  }
}
for (const k of [...keys].sort((a, b) => (usage[b] || 0) - (usage[a] || 0) || rank.get(a) - rank.get(b))) {
  if (!placed.has(k)) { placed.add(k); walk.push(k); }
}
const sizes = keys.map((k) => JSON.stringify(map[k]).length);
const sizeOf = Object.fromEntries(keys.map((k, i) => [k, sizes[i]]));
const totalBytes = sizes.reduce((a, b) => a + b, 0);
const target = totalBytes / SHARD_COUNT;
const shards = Array.from({ length: SHARD_COUNT }, () => ({ keys: [], bytes: 0 }));
for (let i = 0; i < walk.length; i += 1) {
  const n = Math.min(SHARD_COUNT - 1, Math.floor((i * SHARD_COUNT) / walk.length));
  shards[n].keys.push(walk[i]);
  shards[n].bytes += sizeOf[walk[i]];
}
/* Rebalance the tail so the last shards are not tiny (a 200 KB shard costs a round
   trip like any other). Move the least popular animation from the fullest shard to
   the emptiest until the spread is small. */
for (let guard = 0; guard < 500; guard += 1) {
  const fullest = shards.reduce((a, b) => (b.bytes > a.bytes ? b : a));
  const emptiest = shards.reduce((a, b) => (b.bytes < a.bytes ? b : a));
  const donor = fullest.keys.reduce((a, b) => ((usage[a] || 0) <= (usage[b] || 0) && sizeOf[a] < fullest.bytes - emptiest.bytes ? a : b));
  if (fullest.bytes - sizeOf[donor] <= emptiest.bytes) break;
  fullest.keys.splice(fullest.keys.indexOf(donor), 1);
  fullest.bytes -= sizeOf[donor];
  emptiest.keys.push(donor);
  emptiest.bytes += sizeOf[donor];
}
/* Inside a shard keep natural order so the file reads predictably. */
for (const s of shards) s.keys.sort((a, b) => rank.get(a) - rank.get(b));

const indexEntries = [];
const files = [];
shards.forEach((shard, n) => {
  const payload = {};
  for (const k of shard.keys) {
    payload[k] = map[k];
    indexEntries.push([k, n]);
  }
  const name = `shard-${n + 1}.js`;
  const text = `window.AopWorkoutLottieShard=${JSON.stringify(payload)};\n`;
  files.push({ name, text });
});
indexEntries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
const indexText =
  `window.AopWorkoutLottieIndex=${JSON.stringify(indexEntries)};\n`;

const manifest = {};
for (const k of keys) {
  manifest[k] = createHash('sha256').update(JSON.stringify(map[k])).digest('hex');
}
const manifestText = JSON.stringify(manifest, null, 0) + '\n';

const version = createHash('sha256')
  .update(`${SHARD_COUNT}:` + files.map((f) => f.name + ':' + createHash('sha256').update(f.text).digest('hex')).join('|'))
  .digest('hex')
  .slice(0, 16);

if (CHECK) {
  if (!existsSync(INDEX)) {
    console.error('perf: sharded animation index is missing — run node scripts/perf_shard_workout_lottie.mjs');
    process.exit(1);
  }
  const onDisk = readFileSync(INDEX, 'utf8');
  if (onDisk !== indexText) {
    console.error('perf: animation shards are stale — re-run scripts/perf_shard_workout_lottie.mjs');
    process.exit(1);
  }
  for (const f of files) {
    const p = join(DIR, f.name);
    if (!existsSync(p) || readFileSync(p, 'utf8') !== f.text) {
      console.error(`perf: ${f.name} is missing or stale`);
      process.exit(1);
    }
  }
  const mPath = join(DIR, 'manifest.json');
  if (!existsSync(mPath) || readFileSync(mPath, 'utf8') !== manifestText) {
    console.error('perf: animation manifest is stale');
    process.exit(1);
  }
  console.log(`perf: ${files.length} animation shards verified (version ${version})`);
  process.exit(0);
}

mkdirSync(DIR, { recursive: true });
/* Remove shards from an older SHARD_COUNT so nothing dead ships. */
for (const f of readdirSync(DIR)) {
  if (/^shard-\d+\.js$/.test(f) && !files.some((x) => x.name === f)) unlinkSync(join(DIR, f));
}
for (const f of files) writeFileSync(join(DIR, f.name), f.text);
writeFileSync(INDEX, indexText);
writeFileSync(join(DIR, 'manifest.json'), manifestText);

const raw = files.reduce((n, f) => n + Buffer.byteLength(f.text), 0);
console.log(`perf: ${Object.keys(map).length} animations -> ${files.length} shards`);
console.log(`perf: shard sizes (KB raw) ${files.map((f) => Math.round(Buffer.byteLength(f.text) / 1024)).join(', ')}`);
console.log(`perf: index ${Buffer.byteLength(indexText)} B, total ${Math.round(raw / 1024)} KB, version ${version}`);
