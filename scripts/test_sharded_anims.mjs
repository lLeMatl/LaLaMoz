/* Runtime test for the sharded animation loader (no browser needed).

   A real browser cannot start in this sandbox, so this runs the *actual* loader
   code from assets/js/aop-workout.js inside a vm with a minimal DOM: <script>
   injection is answered from disk, IndexedDB is absent (the network path), and
   every request is counted.

   It pins the promise of the optimisation, measured on the real files:
     · one exercise → index + exactly one shard (was: the whole 7.7 MB bundle),
     · two exercises in the same shard → still one shard,
     · repeated calls → no extra request,
     · an unknown id → resolves quietly instead of throwing,
     · blocked storage → network fallback still returns the animation. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(ROOT, 'assets/js/aop-workout.js'), 'utf8');
const start = source.indexOf('const DATA_TIMEOUT_MS');
const end = source.indexOf('function loadWorkoutData(');
/* The loader block ends where the script-tag loader begins; the JSON loader calls
   it as a fallback, so give the harness a stand-in with the same contract. */
/* The real script defines these just above the loader slice; the slice is what is
   under test, so give it the same constants and a same-contract fallback. */
const PRELUDE = 'const PART_FA = {}; const LEVEL_FA = [];\n'
  + 'const faNum = (n) => String(n);\n'
  + 'function loadWorkoutData(){ return loadWorkoutDataImmediate(); }\n';
assert.ok(start > 0 && end > start, 'loader block not found');
const loader = source.slice(start, end);

const shardDir = join(ROOT, 'assets/data/workout-lottie');
const files = readdirSync(shardDir);

function makeEnv({ storageBlocked = false } = {}) {
  const requests = [];
  const ctx = {
    window: {},
    console: { warn() {}, error() {}, log() {} },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Promise,
    URL,
    Object,
    Array,
    JSON,
    Set,
    Map,
    String,
    Number,
    Error,
    /* shapeData()/loadWorkoutDataImmediate() need these; both are plain data. */
    EMPTY_DATA: { exercises: {}, plans: {}, parts: [], part_images: {}, part_thumbs: {}, error: false },
    fetch(url) {
      requests.push(String(url));
      const file = String(url).split('?')[0].replace(/^\.\//, '');
      return Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(readFileSync(join(ROOT, file), 'utf8')),
        /* The loader must not use this: the body is JS, not JSON. */
        json: () => Promise.reject(new Error('loader must fetch text, not json')),
      });
    },
    document: {
      baseURI: 'https://example.test/index.html',
      createElement() { return {}; },
      head: {
        appendChild(el) {
          const src = String(el.src || '').replace(/^\.\//, '');
          requests.push(src);
          const file = src.split('?')[0];
          let code = null;
          try {
            code = readFileSync(join(ROOT, file), 'utf8');
          } catch (_) {
            setTimeout(() => el.onerror && el.onerror(new Error('404 ' + file)), 0);
            return;
          }
          setTimeout(() => {
            try {
              vm.runInContext(code, ctx, { filename: file });
              el.onload && el.onload();
            } catch (err) {
              el.onerror && el.onerror(err);
            }
          }, 0);
        },
      },
    },
  };
  ctx.window = ctx;
  ctx.window.location = { hash: '' };
  ctx.window.matchMedia = () => ({ matches: false });
  ctx.window.addEventListener = () => {};
  if (storageBlocked) {
    Object.defineProperty(ctx.window, 'indexedDB', {
      get() { throw new Error('SecurityError'); },
    });
  }
  vm.createContext(ctx);
  vm.runInContext(PRELUDE + loader + '\n;globalThis.__api={ensureLottie,ensureAnimations,ensureShard,shardOf,ensureLottieIndex,lottieCache,warmWorkoutAnimations,loadWorkoutDataImmediate,shapeData};', ctx, { filename: 'loader.js' });
  const api = ctx.__api;
  api.ctx = ctx;   /* the harness itself, for tests that need to inject page state */
  return { ctx, requests, api };
}

const index = (() => {
  const text = readFileSync(join(shardDir, 'index.js'), 'utf8');
  return JSON.parse(text.slice(text.indexOf('=') + 1).replace(/;\s*$/, ''));
})();
const byShard = new Map();
for (const [id, shard] of index) {
  if (!byShard.has(shard)) byShard.set(shard, []);
  byShard.get(shard).push(id);
}
assert.ok(byShard.size >= 4, 'expected several shards');
const [shardA, idsA] = [...byShard.entries()][0];
const [shardB, idsB] = [...byShard.entries()][1];
assert.ok(idsA.length >= 2 && idsB.length >= 2, 'each shard should hold several animations');

/* ── one exercise → index + one shard ─────────────────────────────────── */
{
  const { api, requests } = makeEnv();
  const map = await api.ensureAnimations([idsA[0]]);
  assert.ok(map && map[idsA[0]], 'the animation must be available');
  assert.equal(requests.length, 2, 'one exercise must cost exactly index + one shard: ' + requests.join(','));
  assert.match(requests[1], new RegExp(`shard-${shardA + 1}\\.js`));
  /* the payload must hash to the pristine animation recorded in the manifest */
  const manifest = JSON.parse(readFileSync(join(shardDir, 'manifest.json'), 'utf8'));
  const digest = createHash('sha256').update(JSON.stringify(map[idsA[0]])).digest('hex');
  assert.equal(digest, manifest[idsA[0]], 'animation data must be identical');
  /* repeat calls never re-download */
  await api.ensureAnimations([idsA[1]]);
  assert.equal(requests.length, 2, 'a second animation from the same shard must be free');
}

/* ── two shards at once ───────────────────────────────────────────────── */
{
  const { api, requests } = makeEnv();
  const map = await api.ensureAnimations([idsA[0], idsB[0]]);
  assert.equal(requests.length, 3, 'two shards = index + two shards');
  assert.ok(map[idsA[0]] && map[idsB[0]]);
  assert.equal(new Set(requests).size, requests.length, 'no duplicate requests');
}

/* ── unknown id resolves instead of throwing ──────────────────────────── */
{
  const { api } = makeEnv();
  const map = await api.ensureAnimations(['does-not-exist']);
  assert.ok(map && typeof map === 'object', 'unknown ids must not reject');
  assert.equal(map['does-not-exist'], undefined);
  assert.equal(await api.ensureAnimations([]), null);
  assert.equal(await api.ensureAnimations(undefined), null);
}

/* ── "load everything" still works and is the only full download ───────── */
{
  const { api, requests } = makeEnv();
  const map = await api.ensureLottie();
  assert.equal(Object.keys(map).length, index.length, 'every animation must be present');
  assert.equal(requests.length, byShard.size + 1, 'that is index + every shard');
  const before = requests.length;
  await api.ensureLottie();
  assert.equal(requests.length, before, 'a second call must be free');
}

/* ── blocked IndexedDB → network path still serves animations ─────────── */
{
  const { api, requests } = makeEnv({ storageBlocked: true });
  const map = await api.ensureAnimations([idsA[0]]);
  assert.ok(map && map[idsA[0]], 'blocked storage must not break playback');
  assert.equal(requests.length, 2);
}

/* ── a missing shard resolves to null instead of hanging the UI ───────── */
{
  const { api, ctx } = makeEnv();
  await api.ensureLottieIndex();
  const ok = await api.ensureShard(999);
  assert.equal(ok, null, 'an out-of-range shard must be a quiet null');
  assert.ok(Array.isArray(ctx.AopWorkoutLottieIndex) || Array.isArray(ctx.window.AopWorkoutLottieIndex));
}

/* ── warm-up first: the module adopts its in-flight request, never re-fetching ── */
{
  const { api, requests } = makeEnv();
  let resolveText;
  const text = readFileSync(join(ROOT, 'assets/data/workout-core.js'), 'utf8');
  /* stand in for the idle warm-up: one request, not yet finished */
  api.ctx.AopWorkoutCoreFetch = new Promise((r) => { resolveText = r; });
  const pending = api.loadWorkoutDataImmediate();
  const afterStart = requests.filter((u) => /workout-core/.test(u)).length;
  assert.equal(afterStart, 0, 'the module must not start a second request while the warm-up has one in flight');
  resolveText(text);
  const data = await pending;
  assert.ok(data && data.plans && Object.keys(data.plans).length >= 25, 'the adopted request must still shape the plans');
  assert.ok(api.ctx.window.AopWorkoutData && api.ctx.window.AopWorkoutData.exercises, 'the adopted payload becomes the in-memory data');
  assert.equal(requests.filter((u) => /workout-core/.test(u)).length, 0, 'adopting must not add a request');
}

/* ── workout data: fetched as JSON (same bytes), shaped like the script path ── */
{
  const { api, requests, ctx } = makeEnv();
  const shaped = await api.loadWorkoutDataImmediate();
  assert.ok(shaped && shaped.plans && Object.keys(shaped.plans).length >= 25, 'plans must survive the JSON path');
  assert.ok(Object.keys(shaped.exercises).length >= 130, 'exercises must survive the JSON path');
  assert.ok(requests.some((u) => /workout-core\.js\?v=\d+/.test(u)), 'the data file must be fetched as text');
  /* the decorated shape must match what the <script> path produced */
  assert.equal(shaped.parts.length, 7, 'parts must be present after shaping');
  assert.ok(ctx.window.AopWorkoutData && ctx.window.AopWorkoutData.exercises, 'the parsed data is cached for the next view');
  /* one fetch for two consumers */
  const before = requests.filter((u) => /workout-core/.test(u)).length;
  await Promise.all([api.loadWorkoutDataImmediate(), api.loadWorkoutDataImmediate()]);
  assert.equal(requests.filter((u) => /workout-core/.test(u)).length, before, 'already-parsed data must not be fetched again');
}

/* ── idle warm-up: ids -> shards through the index, one shard per group ── */
{
  const { api, requests } = makeEnv();
  /* unknown ids are a quiet no-op (no index fetch storm, no shard) */
  api.warmWorkoutAnimations('does-not-exist', 500);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(requests.filter((u) => /shard-/.test(u)).length, 0, 'unknown warm-up ids must stay silent');

  const before = requests.length;
  api.warmWorkoutAnimations([idsA[0], idsA[0]], 2000);
  await new Promise((r) => setTimeout(r, 400));
  const shardFetches = requests.slice(before).filter((u) => /shard-\d\.js/.test(u));
  assert.equal(shardFetches.length, 1, 'a repeated id must warm its shard exactly once');
  const again = requests.length;
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(requests.length, again, 'a warm shard must not be re-fetched');
}

console.log(`PASS sharded animation loader: 1 exercise = index + 1 of ${byShard.size} shards `
  + `(${(readFileSync(join(shardDir, `shard-${shardA + 1}.js`)).length / 1024) | 0} KB instead of 6.7 MB); `
  + 'data byte-identical, storage-blocked and unknown-id paths safe');
