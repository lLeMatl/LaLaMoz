/* Runtime checks for the two "load less, earlier" pieces (no browser needed).

   1. assets/js/aop-idle-warmup.js — must warm only in idle time, only on a
      connection that can afford it, only once, and never on the game shell.
   2. assets/js/chat-copy.js — must not fetch the 118 KB highlighter until a code
      block actually exists, then fetch it exactly once and highlight everything.

   Both are executed for real inside a vm with a fake DOM; nothing is asserted from
   source text alone. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

/* ─────────────────────────── warm-up harness ─────────────────────────── */
function runWarmup({ shell = 'main', connection, hidden = false, readyState = 'complete', video = true } = {}) {
  const calls = [];
  const idleQueue = [];
  const timers = [];
  const listeners = {};
  const screen = { classList: { contains: () => false } };
  const videoEl = {
    currentSrc: '',
    querySelector: () => ({ src: 'https://example.test/VID_20261201_113305_613.mp4' }),
  };
  const doc = {
    body: { getAttribute: (k) => (k === 'data-aop-shell' ? shell : null) },
    visibilityState: hidden ? 'hidden' : 'visible',
    readyState,
    querySelector(sel) {
      if (sel === 'section.screen[data-screen="done"]') return screen;
      if (sel === '#onboardingVideo') return video ? videoEl : null;
      return null;
    },
  };
  const ctx = {
    window: null,
    document: doc,
    navigator: connection ? { connection } : {},
    location: { pathname: '/aop-entry.html' },
    setTimeout(fn) { timers.push(fn); return timers.length; },
    requestIdleCallback(fn) { idleQueue.push(fn); return idleQueue.length; },
    fetch(url) { calls.push(String(url)); return Promise.resolve({ ok: true }); },
    console,
  };
  ctx.window = ctx;
  ctx.window.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/aop-idle-warmup.js'), ctx, { filename: 'aop-idle-warmup.js' });
  return {
    calls,
    ctx,
    flush() {
      const queued = idleQueue.splice(0);
      for (const fn of queued) fn({ timeRemaining: () => 20 });
      const pending = timers.splice(0);
      for (const fn of pending) fn();
    },
    listeners,
  };
}

/* Nothing at parse time — the page must be usable first. */
{
  const h = runWarmup();
  assert.deepEqual(h.calls, [], 'no fetch may happen before the page is idle');
  h.flush();
  assert.equal(h.calls.length, 1, 'exactly one warm-up request: the workout data');
  assert.ok(/workout-core\.js\?v=\d+/.test(h.calls[0]), 'workout core warm-up missing');
  /* idempotent: a second flush must not request anything again */
  h.flush();
  assert.equal(h.calls.length, 1, 'warm-up must run once per document');
  /* The video is warmed by its own <video preload="auto">: fetching it here would
     be a duplicate download, so this file must never mention it. */
  assert.ok(!read('assets/js/aop-idle-warmup.js').includes('.mp4'), 'the idle warm-up must not re-fetch the video');
}

/* A metered or very slow connection must not spend the user's data. */
for (const connection of [{ saveData: true, effectiveType: '4g' }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }]) {
  const h = runWarmup({ connection });
  h.flush();
  assert.deepEqual(h.calls, [], 'saveData/slow links must not be warmed: ' + JSON.stringify(connection));
}

/* Fast links are warmed (control case for the assertion above). */
{
  const h = runWarmup({ connection: { saveData: false, effectiveType: '4g' } });
  h.flush();
  assert.equal(h.calls.length, 1);
}

/* The game has its own shell and its own service worker: warm nothing there. */
{
  const h = runWarmup({ shell: 'game' });
  h.flush();
  assert.deepEqual(h.calls, []);
}

/* A background tab or a page that already left for the dashboard refreshes nothing. */
{
  const h = runWarmup({ hidden: true });
  h.flush();
  assert.deepEqual(h.calls, []);
}

/* Once the "done" screen is on, the video is already needed by the player. */
{
  const h = runWarmup({ video: false });
  h.flush();
  assert.equal(h.calls.length, 1);
  assert.match(h.calls[0], /workout-core\.js/);
}

/* Deferred start: if the page is still loading, warm-up waits for `load`. */
{
  const h = runWarmup({ readyState: 'loading' });
  h.flush();
  assert.deepEqual(h.calls, [], 'warm-up must wait for the load event');
  assert.ok(h.listeners.load && h.listeners.load.length === 1);
  h.listeners.load[0]();
  h.flush();
  assert.equal(h.calls.length, 1);
}

/* ───────────────────────── highlighter harness ───────────────────────── */
function runChatCopy({ codeBlocks = 0 } = {}) {
  const requested = [];
  const observers = [];
  const blocks = Array.from({ length: codeBlocks }, (_, i) => {
    const attrs = {};
    return {
      id: 'block' + i,
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      setAttribute: (k, v) => { attrs[k] = String(v); },
      attrs,
      highlighted: 0,
    };
  });
  const doc = {
    body: {},
    head: { appendChild(el) { requested.push(el.src); el.onload && setImmediate(el.onload); } },
    createElement() { return {}; },
    querySelectorAll(sel) {
      assert.equal(sel, '.aop-text pre code:not([data-hljs])');
      return blocks.filter((b) => b.attrs['data-hljs'] !== '1');
    },
    readyState: 'complete',
    addEventListener() {},
  };
  const ctx = {
    window: null,
    document: doc,
    MutationObserver: function (fn) { observers.push(fn); this.observe = () => {}; },
    requestAnimationFrame(fn) { setImmediate(fn); },
    setTimeout,
    setImmediate,
    console,
  };
  ctx.window = ctx;
  ctx.window.addEventListener = () => {};
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/chat-copy.js'), ctx, { filename: 'chat-copy.js' });
  return { requested, blocks, ctx, observers };
}

/* No code block → no highlighter request at all (this is the win). */
{
  const h = runChatCopy({ codeBlocks: 0 });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.requested, [], 'highlight.js must not load on a normal page view');
}

/* A code block in an AI reply → exactly one request, then it highlights. */
{
  const h = runChatCopy({ codeBlocks: 2 });
  await new Promise((r) => setImmediate(r));
  assert.equal(h.requested.length, 1, 'one highlighter request, not one per block');
  assert.match(h.requested[0], /assets\/js\/highlight\.js\?v=\d+/);
  assert.deepEqual(h.requested, h.requested.slice(0, 1), 'no duplicate request while loading');
  /* Simulate the script landing. */
  h.ctx.hljs = { highlightElement: (el) => { el.highlighted++; } };
  h.ctx.window.hljs = h.ctx.hljs;
  /* Fire the load callback again by re-running scan through the observer. */
  h.observers[0]([{ type: 'childList' }]);
  await new Promise((r) => setImmediate(r));
  assert.equal(h.requested.length, 1, 'the already-loaded highlighter is never re-fetched');
  assert.ok(h.blocks.every((b) => b.attrs['data-hljs'] === '1'), 'every block is marked');
  assert.ok(h.blocks.every((b) => b.highlighted >= 1), 'every block is highlighted');
}


/* ─────────────── entry page: the warm-up must pick real exercise ids ───────────
   The entry page calls warmWorkoutAnimations(warmIds()) from inside enterApp().
   warmIds() reads the saved profile's plan and walks its first day, so the app
   warms the shards this user will actually see. Two things broke in review and are
   pinned here: the function lives in its own <script> block (STATE_KEY is not in
   scope there), and a missing dataset must make it a no-op rather than a throw. */
function runEntryWarm(saveState, withData = true) {
  const html = read('aop-entry.html');
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const whole = blocks.find((b) => b.includes('function warmIds()'));
  assert.ok(whole, 'warmIds() block not found in aop-entry.html');
  /* The block is the page's account/finish script; lift out only the three warm-up
     helpers under test so the DOM-heavy rest of it is not needed here. */
  const lift = (name) => {
    const at = whole.indexOf('function ' + name + '(');
    assert.ok(at > 0, name + '() not found');
    let depth = 0;
    for (let i = whole.indexOf('{', at); i < whole.length; i += 1) {
      if (whole[i] === '{') depth += 1;
      else if (whole[i] === '}') {
        depth -= 1;
        if (depth === 0) return whole.slice(at, i + 1);
      }
    }
    throw new Error('unbalanced ' + name);
  };
  const block = [lift('warmIds'), lift('warmAnimationShards'), lift('warmWorkoutAnimations')].join('\n');
  const calls = [];
  const ctx = {
    window: null,
    console,
    setTimeout: (fn) => { fn(); return 1; },
    requestIdleCallback: (fn) => { fn({ timeRemaining: () => 20 }); return 1; },
    localStorage: {
      getItem: (k) => (k === 'aop.state.v1' ? saveState : null),
    },
    document: { createElement: () => ({}), head: { appendChild(el) { calls.push(['script', el.src]); } } },
  };
  if (withData) {
    ctx.window = ctx;
    ctx.window.AopWorkoutData = {
      exercises: { a: {}, b: {}, c: {}, d: {} },
      plans: { 'plan-1': { days: [['a', 'b'], ['c']] }, 'plan-2': { days: [['d']] } },
    };
  } else {
    ctx.window = ctx;
  }
  ctx.window.requestIdleCallback = ctx.requestIdleCallback;
  ctx.window.AopWorkout = { warmWorkoutAnimations: (ids) => calls.push(ids) };
  vm.createContext(ctx);
  vm.runInContext(block + '\n;globalThis.__warm=warmWorkoutAnimations;globalThis.__ids=warmIds;', ctx, { filename: 'entry.js' });
  return { ctx, calls, ids: () => vm.runInContext('globalThis.__ids()', ctx) };
}

/* The saved plan decides which exercises are warmed — never another plan's day. */
{
  const h = runEntryWarm(JSON.stringify({ workout: { currentPlan: 'plan-1' } }));
  assert.deepEqual(h.ids(), ['a', 'b'], 'warm-up must use the saved plan\'s first day');
  h.ctx.__warm(h.ids());
  assert.deepEqual(h.calls, [['a', 'b']], 'the ids must reach the workout warmer unchanged');
}
{
  const h = runEntryWarm(JSON.stringify({ workout: { currentPlan: 'plan-2' } }));
  assert.deepEqual(h.ids(), ['d'], 'a different saved plan must pick its own day');
}
/* Unreadable state falls back to the first shipped plan instead of throwing. */
{
  const h = runEntryWarm('{not json');
  assert.deepEqual(h.ids(), ['a', 'b'], 'unreadable state must fall back, not throw');
  assert.deepEqual(h.calls, [], 'reading the ids alone must never start a download');
}
/* No dataset yet (file://, or the warm-up racing the data) must not throw; it
   falls back to shard 0, which holds the most-used opening exercises. */
{
  const h = runEntryWarm(JSON.stringify({}), false);
  assert.equal(h.ids(), null, 'no dataset yet must not throw');
  h.ctx.__warm(null);
  assert.deepEqual(h.calls, [0], 'without ids the warm-up falls back to shard 0');
}

console.log('PASS idle warm-up + lazy highlighter: nothing is fetched before it is needed, '
  + 'saveData/2g/background/game are respected, the highlighter loads exactly once, '
  + 'and the entry warm-up targets the saved plan\'s own exercises');
