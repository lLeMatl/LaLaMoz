/* Fast-load contract — the numbers, measured on the real files, stay where the
   optimisation put them.

   The task was "make loading much faster without lowering quality". Each assertion
   below pins one measured fact from docs/performance/load-speed.md, so a future
   change cannot silently re-introduce the weight:
     · the workout core must not carry base64 images (they are real .webp files),
     · the animation bundle must stay sharded, and the shards must reconstruct the
       original animation data byte-for-byte (quality proof),
     · the dashboard must not fetch the highlighter on every visit,
     · the landing page of the game must not download the engine before it is used,
     · the nginx policy must keep versioned assets immutable. */
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const gz = (text) => gzipSync(Buffer.from(text), { level: 6 }).length;

/* ── 1) workout core: no inline base64, no lost data ─────────────────── */
const core = read('assets/data/workout-core.js');
assert.ok(!/data:image\//.test(core), 'workout-core.js must not embed base64 images any more');
const coreJson = JSON.parse(core.slice(core.indexOf('{')).replace(/;\s*$/, ''));
for (const field of ['part_images', 'part_thumbs']) {
  for (const [part, value] of Object.entries(coreJson[field])) {
    assert.match(value, /^\.\/assets\/images\/parts\/[a-z0-9-]+\.webp$/, `${field}/${part} must be a relative file`);
    assert.ok(existsSync(join(ROOT, value)), `${value} is missing`);
    assert.ok(statSync(join(ROOT, value)).size > 500, `${value} looks empty`);
  }
}
assert.ok(Object.keys(coreJson.plans || {}).length >= 25, 'plans must still ship in the core');
assert.ok(Object.keys(coreJson.exercises || {}).length >= 130, 'exercises must still ship in the core');
const coreGz = gz(core);
assert.ok(coreGz < 40 * 1024, `workout core gzip is ${(coreGz / 1024) | 0} KB; it was 104 KB with inline images`);

/* ── 2) animation shards reconstruct the original data exactly ───────── */
/* The pre-shard monolith is no longer shipped (it was a duplicate 6.9 MB). The
   shipped shards are checked against a per-animation sha256 manifest that was
   generated from that exact file, so "data unchanged" is still provable — and the
   legacy URL must now be gone from the repo. */
assert.ok(!existsSync(join(ROOT, 'assets/data/workout-lottie.js')),
  'the legacy monolith must not ship any more (the shards replaced it)');
const dir = join(ROOT, 'assets/data/workout-lottie');
assert.ok(existsSync(join(dir, 'index.js')), 'animation shard index is missing');
const indexText = read('assets/data/workout-lottie/index.js');
const index = JSON.parse(indexText.slice(indexText.indexOf('=') + 1).replace(/;\s*$/, ''));
const manifest = JSON.parse(read('assets/data/workout-lottie/manifest.json'));
const rebuilt = {};
for (const [id, shard] of index) {
  const file = `shard-${shard + 1}.js`;
  const text = read(`assets/data/workout-lottie/${file}`);
  const payload = JSON.parse(text.slice(text.indexOf('=') + 1).replace(/;\s*$/, ''));
  for (const k of Object.keys(payload)) rebuilt[k] = payload[k];
}
assert.deepEqual(Object.keys(rebuilt).sort(), Object.keys(manifest).sort(), 'shards must cover every animation id');
for (const id of Object.keys(manifest)) {
  const digest = createHash('sha256').update(JSON.stringify(rebuilt[id])).digest('hex');
  assert.equal(digest, manifest[id], `animation ${id} changed while sharding`);
}
/* The point of sharding: one exercise must not need the whole bundle. */
const shardFiles = readdirSync(dir).filter((f) => /^shard-\d+\.js$/.test(f));
assert.ok(shardFiles.length >= 4, 'expected several shards, found ' + shardFiles.length);
const shardGz = shardFiles.map((f) => gz(read(`assets/data/workout-lottie/${f}`)));
for (const size of shardGz) {
  assert.ok(size < 200 * 1024, `a shard is ${(size / 1024) | 0} KB gzip — too coarse to help`);
}
/* The loader must reference the shard map, not a monolith. */
const workout = read('assets/js/aop-workout.js');
assert.match(workout, /LOTTIE_SHARD_COUNT = \d+/);
assert.match(workout, /workout-lottie\/' \+ name \+ '\.js\?v='/);
assert.ok(!/assets\/data\/workout-lottie\.js/.test(workout),
  'nothing may reference the removed monolith');

/* ── 3) the highlighter is not on the critical path ──────────────────── */
const indexHtml = read('index.html');
assert.ok(!/<script[^>]+highlight\.js/.test(indexHtml), 'highlight.js must not be a static script tag');
const chatCopy = read('assets/js/chat-copy.js');
assert.match(chatCopy, /HL_SRC = '\.\/assets\/js\/highlight\.js\?v=\d+'/);
assert.match(chatCopy, /pre code:not\(\[data-hljs\]\)/);

/* ── 4) game landing page: engine is preloaded, not render-blocking ──── */
const gameHtml = read('game/index.html');
// Vite content-hashes these bundles on every game build. Assert the generated
// preload contract and connect it to the actual entry/assets instead of pinning
// a hash that goes stale as soon as the game changes.
const enginePreload = gameHtml.match(/<link\b(?=[^>]*\brel="modulepreload")(?=[^>]*\bhref="\.\/assets\/(three-[^"]+\.js)")[^>]*>/);
assert.ok(enginePreload, 'the Three.js engine must be module-preloaded');
assert.match(enginePreload[0], /\bfetchpriority="high"/, 'the engine preload must be high priority');
assert.ok(existsSync(join(ROOT, 'game/assets', enginePreload[1])), `${enginePreload[1]} is missing`);
const gamePreload = gameHtml.match(/<link\b(?=[^>]*\brel="modulepreload")(?=[^>]*\bhref="\.\/assets\/(CrusaderGame-[^"]+\.js)")[^>]*>/);
assert.ok(gamePreload, 'the game bundle must be module-preloaded');
assert.match(gamePreload[0], /\bfetchpriority="low"/, 'the game bundle must stay low priority');
assert.ok(existsSync(join(ROOT, 'game/assets', gamePreload[1])), `${gamePreload[1]} is missing`);
const gameEntry = gameHtml.match(/<script\b(?=[^>]*\btype="module")(?=[^>]*\bsrc="\.\/assets\/(index-[^"]+\.js)")[^>]*>/);
assert.ok(gameEntry, 'the game entry module must be present');
const gameEntryText = read(`game/assets/${gameEntry[1]}`);
assert.ok(gameEntryText.includes(`./${gamePreload[1]}`), 'the low-priority preload must match the lazy game chunk');
const sw = read('game/sw.js');
assert.match(sw, /stale-while-revalidate|const network = fetch\(req\)/,
  'the game service worker must refresh the cached copy in the background');
assert.ok(!/if \(req\.mode === 'navigate'\)[\s\S]*?return;[\s\S]*?if \(url\.pathname\.includes\('\/crusader\/'\)/.test(sw),
  'the network-first special case for assets must be gone');

/* ── 5) entry: no eager work for media that is not due ──────────────── */
const entry = read('aop-entry.html');
assert.match(entry, /id="heightMascot"[^>]*loading="lazy"/);
assert.match(entry, /id="weightMascot"[^>]*loading="lazy"/);
const warmup = read('assets/js/aop-idle-warmup.js');
assert.match(warmup, /requestIdleCallback/);
assert.match(warmup, /saveData/);
assert.match(warmup, /workout-core\.js\?v=\d+/);
assert.match(indexHtml, /aop-idle-warmup\.js\?v=\d+/);
/* no warm-up may run inside the game shell or before the page is usable */
assert.match(warmup, /doc\.readyState === 'complete'/);

/* ── 6) nginx: versioned = immutable, everything else revalidates ────── */
const conf = read('deploy/nginx/aop.conf');
assert.match(conf, /set\s+\$aop_asset_cache\s+"public, max-age=31536000, immutable"/);
assert.match(conf, /location\s+\/assets\/images\/\s*\{[^}]*\$aop_media_cache/);
assert.match(conf, /location\s+\/assets\/data\/\s*\{[^}]*max-age=3600/);

/* ── 7) fonts: every weight maps to a shipped file of the same family ── */
const fonts = read('assets/css/fonts.css');
for (const weight of ['100 399', '400', '500 699', '700', '800 900']) {
  assert.ok(fonts.includes(`font-weight: ${weight};`), `fonts.css must map weight ${weight}`);
}
assert.ok(!/vazirmatn-(arabic|latin)-(300|500|600|900)\.woff2/.test(fonts),
  'only the shipped weights may be referenced');

/* ── 8) the numbers themselves, so a regression is visible in the log ── */
console.log('fast-load contract: OK');
console.log(`  workout core   ${(core.length / 1024) | 0} KB raw / ${(coreGz / 1024) | 0} KB gzip (was 292/104)`);
console.log(`  animations     ${shardFiles.length} shards, largest ${(Math.max(...shardGz) / 1024) | 0} KB gzip (was 857 KB for one exercise)`);
console.log(`  app.js         ${(gz(read('assets/js/app.js')) / 1024) | 0} KB gzip`);
