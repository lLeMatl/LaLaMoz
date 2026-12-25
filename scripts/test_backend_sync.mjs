/* تست واحد لایهٔ همگام‌سازی با ماک localStorage/fetch/AOPApi. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const code = readFileSync(join(here, '..', 'assets', 'js', 'backend-sync.js'), 'utf8');
const keyCode = readFileSync(join(here, '..', 'assets', 'js', 'ai-key-store.js'), 'utf8');
const KEY = 'aop.state.v1';

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
    _map: map,
  };
}

function setup(t) {
  const events = [];
  const listeners = {};
  globalThis.window = globalThis;
  globalThis.localStorage = makeStorage();
  globalThis.sessionStorage = makeStorage();
  globalThis.location = { pathname: '/index.html', href: 'http://x/index.html', search: '', hash: '' };
  globalThis.document = { visibilityState: 'visible' };
  globalThis.StorageEvent = class { constructor(type, init) { this.type = type; Object.assign(this, init); } };
  globalThis.dispatchEvent = (e) => { events.push(e); return true; };
  globalThis.addEventListener = (n, fn) => { (listeners[n] = listeners[n] || []).push(fn); };
  globalThis.removeEventListener = () => {};
  delete globalThis.Storage; // مسیر patch نمونه‌ای
  const puts = [];
  let stateResponse = { revision: 0, updated_at: null, data: null };
  let putImpl = null;
  globalThis.AOPApi = {
    isOnline: () => true,
    putState: async (base, data, opts) => {
      puts.push({ base, data, opts });
      if (putImpl) return putImpl(base, data, puts.length);
      return { revision: (base || 0) + 1, updated_at: '2026-12-04T00:00:00Z' };
    },
    getState: async () => stateResponse,
    getRevision: async () => ({ revision: stateResponse.revision, updated_at: null }),
    getCsrf: () => 'csrf-tok',
    ensureCsrf: async () => 'csrf-tok',
  };
  delete globalThis.AOPAiKey;
  vm.runInThisContext(keyCode, { filename: 'ai-key-store.js' });
  vm.runInThisContext(code, { filename: 'backend-sync.js' });
  const sync = globalThis.AOPSync;
  t.after(() => sync.stop());
  return {
    sync, events, puts, listeners,
    setState: (r) => { stateResponse = r; },
    setPut: (fn) => { putImpl = fn; },
    ls: globalThis.localStorage,
  };
}

test('stable hashing is key-order independent', (t) => {
  const { sync } = setup(t);
  const { stable, hashesOf } = sync._internals;
  assert.equal(stable({ a: 1, b: [1, { x: 2, y: 3 }] }), stable({ b: [1, { y: 3, x: 2 }], a: 1 }));
  const h1 = hashesOf({ quests: [{ id: 'q1' }], chat: [] });
  const h2 = hashesOf({ chat: [], quests: [{ id: 'q1' }] });
  assert.deepEqual(h1, h2);
  const h3 = hashesOf({ quests: [{ id: 'q2' }], chat: [] });
  assert.notEqual(h1.quests, h3.quests);
});

test('merge: local edits win, server keys kept, local deletions applied', (t) => {
  const { sync } = setup(t);
  const { merge, hashesOf } = sync._internals;
  const last = hashesOf({ quests: [{ id: 'q1' }], chat: ['a'], profile: { name: 'x' } });
  const server = { quests: [{ id: 'q1' }, { id: 'qServer' }], chat: ['a'], profile: { name: 'x' }, economy: { xp: 9 } };
  const local = { quests: [{ id: 'q1' }, { id: 'qLocal' }], profile: { name: 'x' } }; // chat حذف شده
  const merged = merge(server, local, last);
  assert.deepEqual(merged.quests, local.quests);      // تغییر محلی
  assert.deepEqual(merged.economy, { xp: 9 });        // فقط سرور
  assert.ok(!('chat' in merged));                     // حذف محلی
  assert.deepEqual(merged.profile, { name: 'x' });    // بدون تغییر → سرور
});

test('hasMeaningfulData detects real profiles/quests', (t) => {
  const { sync } = setup(t);
  const f = sync._internals.hasMeaningfulData;
  assert.equal(f(null), false);
  assert.equal(f({}), false);
  assert.equal(f({ profile: { name: 'آرمان' } }), true);
  assert.equal(f({ quests: [{ id: 'q' }] }), true);
  assert.equal(f({ settings: { onboarded: true } }), true);
});

test('start pulls server state, hydrates localStorage and notifies app', async (t) => {
  const { sync, events, ls, setState } = setup(t);
  setState({ revision: 7, updated_at: 'now', data: { profile: { name: 'سرور' }, quests: [] } });
  await sync.start({ username: 'arman' });
  assert.equal(JSON.parse(ls.getItem(KEY)).profile.name, 'سرور');
  assert.equal(sync.status().revision, 7);
  const storageEvents = events.filter((e) => e.type === 'storage' && e.key === KEY);
  assert.equal(storageEvents.length, 1);
  assert.equal(storageEvents[0].storageArea, ls);
});

test('local write marks dirty; push sends base revision; unchanged push is a no-op', async (t) => {
  const { sync, puts, ls, setState } = setup(t);
  setState({ revision: 3, updated_at: 'now', data: { chat: [] } });
  await sync.start({ username: 'arman' });
  ls.setItem(KEY, JSON.stringify({ chat: [{ role: 'user', content: 'سلام' }] }));
  assert.equal(sync.status().dirty, true);
  await sync.push();
  assert.equal(puts.length, 1);
  assert.equal(puts[0].base, 3);
  assert.equal(puts[0].data.chat.length, 1);
  assert.equal(sync.status().revision, 4);
  assert.equal(sync.status().dirty, false);
  await sync.push();
  assert.equal(puts.length, 1); // بدون تغییر → درخواست تکراری نمی‌رود
});

test('409 conflict merges server data and retries once', async (t) => {
  const { sync, puts, ls, setState, setPut } = setup(t);
  setState({ revision: 1, updated_at: 'now', data: { chat: [], economy: { xp: 1 } } });
  await sync.start({ username: 'arman' });
  ls.setItem(KEY, JSON.stringify({ chat: [{ role: 'user', content: 'محلی' }], economy: { xp: 1 } }));
  let attempt = 0;
  setPut((base, data) => {
    attempt++;
    if (attempt === 1) {
      const err = new Error('conflict');
      err.status = 409;
      err.data = { revision: 5, data: { chat: [{ role: 'assistant', content: 'سرور' }], economy: { xp: 99 }, goals: [{ id: 'g' }] } };
      throw err;
    }
    return { revision: 6, updated_at: 'now' };
  });
  await sync.push();
  assert.equal(puts.length, 2);
  assert.equal(puts[1].base, 5);
  // chat محلی برنده؛ economy محلی تغییر نکرده → سرور؛ goals سرور حفظ
  assert.equal(puts[1].data.chat[0].content, 'محلی');
  assert.equal(puts[1].data.economy.xp, 99);
  assert.deepEqual(puts[1].data.goals, [{ id: 'g' }]);
  assert.equal(sync.status().revision, 6);
});

test('empty server + meaningful local → import-choice; importLocal uploads', async (t) => {
  const { sync, puts, ls } = setup(t);
  ls.setItem(KEY, JSON.stringify({ profile: { name: 'قدیمی' }, quests: [{ id: 'q1' }] }));
  let choice = false;
  sync.on('import-choice', () => { choice = true; });
  await sync.start({ username: 'arman' });
  assert.ok(choice);
  assert.equal(sync.status().importPending, true);
  assert.equal(puts.length, 0);
  await sync.importLocal();
  assert.equal(puts.length, 1);
  assert.equal(puts[0].base, 0);
  assert.equal(puts[0].data.profile.name, 'قدیمی');
  assert.equal(sync.status().importPending, false);
});

test('startFresh clears local to defaults and pushes empty doc', async (t) => {
  const { sync, puts, ls } = setup(t);
  ls.setItem(KEY, JSON.stringify({ profile: { name: 'قدیمی' } }));
  await sync.start({ username: 'arman' });
  await sync.startFresh();
  assert.equal(ls.getItem(KEY), '{}');
  assert.equal(puts.length, 1);
  assert.deepEqual(puts[0].data, {});
});

test('AI fetch is redirected to same-origin proxy without embedded key', async (t) => {
  const { sync } = setup(t);
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200 }; };
  sync.configure({ backend: true, aiProxy: true });
  await globalThis.fetch('https://coarena.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer embedded-secret', 'Content-Type': 'application/json' },
    body: '{"messages":[]}',
  });
  assert.equal(calls[0].url, '/api/v1/ai/chat/completions');
  assert.equal(calls[0].opts.credentials, 'same-origin');
  assert.equal(calls[0].opts.headers.get('Authorization'), null);
  assert.equal(calls[0].opts.headers.get('X-CSRFToken'), 'csrf-tok');
  // کلید شخصی کاربر → درخواست مستقیم (بدون پروکسی) با کلید خودش
  globalThis.AOPAiKey.set('my-own-key');
  assert.equal(globalThis.AOPAiKey.has(), true);
  await globalThis.fetch('https://coarena.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer my-own-key' },
  });
  assert.equal(calls[1].url, 'https://coarena.ai/api/v1/chat/completions');
  assert.equal(new Headers(calls[1].opts.headers).get('Authorization'), 'Bearer my-own-key');
  globalThis.AOPAiKey.clear();
  assert.equal(globalThis.AOPAiKey.has(), false);
  // مسیر غیر AI دست‌نخورده
  await globalThis.fetch('/api/v1/health/', {});
  assert.equal(calls[2].url, '/api/v1/health/');
});

test('no AI key literal is embedded in the shipped bundle', () => {
  const app = readFileSync(join(here, '..', 'assets', 'js', 'app.js'), 'utf8');
  assert.equal(/coa_[a-f0-9]{16,}/.test(app), false, 'app.js still contains a coa_ key literal');
  assert.equal(/aop\.coarena\.key\.v2"\s*\|\|\s*"coa_/.test(app), false, 'embedded fallback key');
});

test('AI proxy off → fetch passes through unchanged', async (t) => {
  const { sync } = setup(t);
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true }; };
  sync.configure({ backend: true, aiProxy: false });
  await globalThis.fetch('https://coarena.ai/api/v1/models', { headers: { Authorization: 'Bearer k' } });
  assert.equal(calls[0].url, 'https://coarena.ai/api/v1/models');
});

test('stop with clearLocal removes state and notifies reset', async (t) => {
  const { sync, events, ls, setState } = setup(t);
  setState({ revision: 2, updated_at: 'now', data: { chat: [] } });
  await sync.start({ username: 'arman' });
  sync.stop({ clearLocal: true });
  assert.equal(ls.getItem(KEY), null);
  const last = events.filter((e) => e.type === 'storage').pop();
  assert.equal(last.newValue, null);
  assert.equal(sync.status().active, false);
});
