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

test('write made during an in-flight push stays dirty and is sent afterward', async (t) => {
  const { sync, puts, ls, setState, setPut } = setup(t);
  setState({ revision: 3, updated_at: 'now', data: { chat: [] } });
  await sync.start({ username: 'arman' });

  let finishFirst;
  setPut((base, data, attempt) => {
    if (attempt === 1) return new Promise((resolve) => { finishFirst = resolve; });
    return { revision: base + 1, updated_at: 'later' };
  });

  ls.setItem(KEY, JSON.stringify({ chat: [{ content: 'first' }] }));
  const firstPush = sync.push();
  ls.setItem(KEY, JSON.stringify({ chat: [{ content: 'first' }, { content: 'new during request' }] }));
  await sync.push(); // mimics the debounce firing while the first request is busy
  finishFirst({ revision: 4, updated_at: 'first saved' });
  await firstPush;

  assert.equal(sync.status().dirty, true, 'the newer local snapshot must not be marked saved');
  await sync.push();
  assert.equal(puts.length, 2);
  assert.equal(puts[1].base, 4);
  assert.equal(puts[1].data.chat[1].content, 'new during request');
  assert.equal(sync.status().dirty, false);
});

test('invalid old payload does not clear a newer write made in flight', async (t) => {
  const { sync, puts, ls, setState, setPut } = setup(t);
  setState({ revision: 2, updated_at: 'now', data: { chat: [] } });
  await sync.start({ username: 'arman' });

  let rejectFirst;
  setPut((base, data, attempt) => {
    if (attempt === 1) return new Promise((_, reject) => { rejectFirst = reject; });
    return { revision: base + 1, updated_at: 'later' };
  });
  ls.setItem(KEY, JSON.stringify({ chat: [{ content: 'old payload' }] }));
  const firstPush = sync.push();
  ls.setItem(KEY, JSON.stringify({ chat: [{ content: 'corrected payload' }] }));
  rejectFirst(Object.assign(new Error('payload too large'), { status: 413 }));
  await firstPush;

  assert.equal(sync.status().dirty, true);
  await sync.push();
  assert.equal(puts[1].data.chat[0].content, 'corrected payload');
  assert.equal(sync.status().dirty, false);
});

test('409 retry merges edits made while the first request was in flight', async (t) => {
  const { sync, puts, ls, setState, setPut } = setup(t);
  setState({ revision: 1, updated_at: 'now', data: { chat: [], economy: { xp: 1 } } });
  await sync.start({ username: 'arman' });

  let rejectFirst;
  setPut((base, data, attempt) => {
    if (attempt === 1) return new Promise((_, reject) => { rejectFirst = reject; });
    return { revision: base + 1, updated_at: 'later' };
  });
  ls.setItem(KEY, JSON.stringify({ chat: [{ content: 'sent snapshot' }], economy: { xp: 1 } }));
  const firstPush = sync.push();
  ls.setItem(KEY, JSON.stringify({ chat: [{ content: 'sent snapshot' }, { content: 'changed while saving' }], economy: { xp: 1 } }));
  rejectFirst(Object.assign(new Error('conflict'), {
    status: 409,
    data: { revision: 5, data: { chat: [{ content: 'remote' }], economy: { xp: 99 } } },
  }));
  await firstPush;

  assert.equal(puts.length, 2);
  assert.equal(puts[1].base, 5);
  assert.equal(puts[1].data.chat[1].content, 'changed while saving');
  assert.equal(puts[1].data.economy.xp, 99, 'unchanged local fields still accept the server value');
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

test('completed local onboarding wins over an incomplete server state and is uploaded', async (t) => {
  const { sync, puts, ls, setState } = setup(t);
  const local = {
    profile: { name: '', body: { goal: 'maintain' } },
    settings: { onboarded: true, kcalTarget: 2200 },
    memory: { notes: ['onboarding answer'] },
  };
  setState({ revision: 8, updated_at: 'now', data: {
    profile: { name: '' }, settings: { onboarded: false }, economy: { xp: 14 },
  } });
  ls.setItem(KEY, JSON.stringify(local));

  await sync.start({ username: 'arman' });

  assert.equal(puts.length, 1, 'the completed local onboarding is immediately persisted');
  assert.equal(puts[0].base, 8);
  assert.equal(puts[0].data.settings.onboarded, true);
  assert.equal(puts[0].data.profile.body.goal, 'maintain');
  assert.deepEqual(puts[0].data.economy, { xp: 14 }, 'server-only fields are retained');
  assert.equal(JSON.parse(ls.getItem(KEY)).settings.onboarded, true);
  assert.equal(sync.status().revision, 9);
});

test('completed local onboarding uploads when the server has no state row', async (t) => {
  const { sync, puts, ls } = setup(t);
  ls.setItem(KEY, JSON.stringify({ profile: { name: 'مینا' }, settings: { onboarded: true } }));
  let choice = false;
  sync.on('import-choice', () => { choice = true; });

  await sync.start({ username: 'arman' });

  assert.equal(choice, false);
  assert.equal(puts.length, 1);
  assert.equal(puts[0].base, 0);
  assert.equal(puts[0].data.settings.onboarded, true);
  assert.equal(sync.status().importPending, false);
});

test('empty server + meaningful but not onboarded local data → import-choice', async (t) => {
  const { sync, puts, ls } = setup(t);
  ls.setItem(KEY, JSON.stringify({ quests: [{ id: 'q1' }] }));
  let choice = false;
  sync.on('import-choice', () => { choice = true; });
  await sync.start({ username: 'arman' });
  assert.ok(choice);
  assert.equal(sync.status().importPending, true);
  assert.equal(puts.length, 0);
  await sync.importLocal();
  assert.equal(puts.length, 1);
  assert.equal(puts[0].base, 0);
  assert.deepEqual(puts[0].data.quests, [{ id: 'q1' }]);
  assert.equal(sync.status().importPending, false);
});

test('startFresh clears local to defaults and pushes empty doc', async (t) => {
  const { sync, puts, ls } = setup(t);
  ls.setItem(KEY, JSON.stringify({ quests: [{ id: 'q1' }] }));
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
  // کلید شخصی کاربر فقط از مسیر هم‌مبدأ عبور می‌کند، نه درخواست مستقیم.
  globalThis.AOPAiKey.set('my-own-key');
  assert.equal(globalThis.AOPAiKey.has(), true);
  await globalThis.fetch('https://coarena.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer my-own-key' },
  });
  assert.equal(calls[1].url, '/api/v1/ai/chat/completions');
  assert.equal(new Headers(calls[1].opts.headers).get('Authorization'), 'Bearer my-own-key');
  assert.equal(calls[1].opts.credentials, 'same-origin');
  globalThis.AOPAiKey.clear();
  assert.equal(globalThis.AOPAiKey.has(), false);
  // مسیر غیر AI دست‌نخورده
  await globalThis.fetch('/api/v1/health/', {});
  assert.equal(calls[2].url, '/api/v1/health/');
});

test('relative AI path stays same-origin: CSRF without key, own key header with key', async (t) => {
  const { sync } = setup(t);
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200 }; };
  sync.configure({ backend: true, aiProxy: true });
  // بدون کلید: مسیر نسبی دست‌نخورده می‌ماند + CSRF برای POST
  await globalThis.fetch('/api/v1/ai/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"messages":[]}',
  });
  assert.equal(calls[0].url, '/api/v1/ai/chat/completions');
  assert.equal(calls[0].opts.credentials, 'same-origin');
  assert.equal(new Headers(calls[0].opts.headers).get('X-CSRFToken'), 'csrf-tok');
  assert.equal(new Headers(calls[0].opts.headers).get('Authorization'), null);
  // با کلید شخصی: همان مسیر هم‌مبدأ + هدر کلید خودِ کاربر
  globalThis.AOPAiKey.set('my-own-key');
  await globalThis.fetch('/api/v1/ai/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"messages":[]}',
  });
  assert.equal(calls[1].url, '/api/v1/ai/chat/completions');
  assert.equal(new Headers(calls[1].opts.headers).get('Authorization'), 'Bearer my-own-key');
  globalThis.AOPAiKey.clear();
  // GET بدون CSRF
  await globalThis.fetch('/api/v1/ai/models', {});
  assert.equal(calls[2].url, '/api/v1/ai/models');
  assert.equal(new Headers(calls[2].opts.headers).get('X-CSRFToken'), null);
});

test('CSRF unavailable → request is never sent; honest network-style rejection', async (t) => {
  const { sync } = setup(t);
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200 }; };
  sync.configure({ backend: true, aiProxy: true });
  globalThis.AOPApi.getCsrf = () => '';
  globalThis.AOPApi.ensureCsrf = async () => { throw new Error('offline'); };
  await assert.rejects(
    () => globalThis.fetch('/api/v1/ai/chat/completions', { method: 'POST', body: '{"messages":[]}' }),
    (e) => /fetch|network/i.test(String(e && e.message)),
    'باید با خطای شبکهٔ صادقانه رد شود (پیام با نگاشت NET در app.js هم‌خوان)',
  );
  assert.equal(calls.length, 0, 'درخواست بدون توکن CSRF نباید اصلاً ارسال شود');
});

test('csrf_failed403 → token refreshed and the request retried once', async (t) => {
  const { sync } = setup(t);
  const calls = [];
  let ensured = 0;
  globalThis.AOPApi.getCsrf = () => 'stale-token';
  globalThis.AOPApi.ensureCsrf = async () => { ensured++; return 'fresh-token'; };
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, csrf: new Headers(opts.headers).get('X-CSRFToken') });
    if (calls.length === 1) {
      return {
        ok: false, status: 403,
        clone: () => ({ json: async () => ({ detail: 'توکن CSRF نامعتبر یا غایب است.', code: 'csrf_failed' }) }),
      };
    }
    return { ok: true, status: 200 };
  };
  sync.configure({ backend: true, aiProxy: true });
  const res = await globalThis.fetch('/api/v1/ai/chat/completions', { method: 'POST', body: '{"messages":[]}' });
  assert.equal(res.status, 200, 'باید بعد از تازه‌سازی توکن، پاسخ سالم بگیرد');
  assert.equal(calls.length, 2, 'دقیقاً یک بار تلاش مجدد');
  assert.equal(calls[0].csrf, 'stale-token');
  assert.equal(calls[1].csrf, 'fresh-token');
  assert.equal(ensured, 1, 'ensureCsrf با force فقط یک بار');
});

test('explicit caller X-CSRFToken is preserved instead of overwritten with stale cached token', async (t) => {
  const { sync } = setup(t);
  const calls = [];
  globalThis.AOPApi.getCsrf = () => 'stale-cached-token';
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, csrf: new Headers(opts.headers).get('X-CSRFToken') });
    return { ok: true, status: 200 };
  };
  sync.configure({ backend: true, aiProxy: true });
  await globalThis.fetch('/api/v1/ai/transcribe/', {
    method: 'POST',
    headers: { 'X-CSRFToken': 'fresh-cookie-token' },
    body: new FormData(),
  });
  assert.equal(calls[0].csrf, 'fresh-cookie-token');
});

test('non-csrf 403 passes through untouched (no infinite retry)', async (t) => {
  const { sync } = setup(t);
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url });
    return { ok: false, status: 403, clone: () => ({ json: async () => ({ detail: 'model not allowed' }) }) };
  };
  sync.configure({ backend: true, aiProxy: true });
  const res = await globalThis.fetch('/api/v1/ai/chat/completions', { method: 'POST', body: '{"messages":[]}' });
  assert.equal(res.status, 403);
  assert.equal(calls.length, 1, '403 غیر-CSRF نباید تکرار شود');
});

test('no AI key literal is embedded in the shipped bundle', () => {
  const app = readFileSync(join(here, '..', 'assets', 'js', 'app.js'), 'utf8');
  assert.equal(/coa_[a-f0-9]{16,}/.test(app), false, 'app.js still contains a coa_ key literal');
  assert.equal(/aop\.coarena\.key\.v2"\s*\|\|\s*"coa_/.test(app), false, 'embedded fallback key');
});

test('AI proxy off → external model requests fail closed without direct network', async (t) => {
  const { sync } = setup(t);
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true }; };
  sync.configure({ backend: true, aiProxy: false });
  await assert.rejects(
    () => globalThis.fetch('https://coarena.ai/api/v1/models', { headers: { Authorization: 'Bearer k' } }),
    /refusing direct external request/,
  );
  assert.equal(calls.length, 0);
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

test('ensureOnboardingEpoch ignores missing epoch and skip-entry queries', (t) => {
  const { sync, ls } = setup(t);
  const replaced = [];
  globalThis.location.replace = (u) => replaced.push(u);
  ls.setItem(KEY, JSON.stringify({ settings: { onboarded: true } }));

  assert.equal(sync.ensureOnboardingEpoch(''), false);
  assert.equal(sync.ensureOnboardingEpoch(null), false);
  globalThis.location.search = '?skip-entry=1';
  assert.equal(sync.ensureOnboardingEpoch('ep-1'), false);
  globalThis.location.search = '?foo=1&skip_entry=1';
  assert.equal(sync.ensureOnboardingEpoch('ep-1'), false);
  assert.equal(replaced.length, 0);
  assert.ok(ls.getItem(KEY));
});

test('ensureOnboardingEpoch clears stale keys once, keeps device prefs, and stops active sync', async (t) => {
  const { sync, ls, puts, setState } = setup(t);
  const ss = globalThis.sessionStorage;
  const replaced = [];
  globalThis.location.replace = (u) => replaced.push(u);
  globalThis.location.hash = '#/dashboard';

  setState({ revision: 3, updated_at: 'now', data: { settings: { onboarded: true } } });
  await sync.start({ username: 'old-user' });
  const putsBefore = puts.length;

  ls.setItem('aop_onboarding_v1', JSON.stringify({ step: 2 }));
  ls.setItem('aop.profile', 'old');
  ls.setItem('aop_arman_session', '999');
  ls.setItem('aop.appearance.onboarded.v1', '1');
  ls.setItem('aop.onboarding.appearanceDone.v1', '1');
  ls.setItem('aop.appearance.v1', '{"theme":"ember"}');
  ls.setItem('aop.voice.consent.v1', 'granted');
  ss.setItem('aop.visitor.v1', '1');
  ss.setItem('aop.account.mode.v1', '{"state":"server"}');
  ss.setItem('aop.commit.pending', '1');
  ss.setItem('unrelated.key', 'keep');

  assert.equal(sync.ensureOnboardingEpoch('ep-fresh'), true);
  assert.deepEqual(replaced, ['./aop-entry.html#/dashboard']);
  assert.equal(sync.status().active, false);
  assert.equal(puts.length, putsBefore);
  assert.equal(ls.getItem(KEY), null);
  assert.equal(ls.getItem('aop_onboarding_v1'), null);
  assert.equal(ls.getItem('aop.profile'), null);
  assert.equal(ls.getItem('aop_arman_session'), null);
  assert.equal(ls.getItem('aop.appearance.onboarded.v1'), null);
  assert.equal(ls.getItem('aop.onboarding.appearanceDone.v1'), null);
  assert.equal(ls.getItem(sync._internals.EPOCH_RESET_KEY), 'ep-fresh');
  assert.equal(ls.getItem('aop.appearance.v1'), '{"theme":"ember"}');
  assert.equal(ls.getItem('aop.voice.consent.v1'), 'granted');
  assert.equal(ss.getItem('aop.visitor.v1'), null);
  assert.equal(ss.getItem('aop.account.mode.v1'), null);
  assert.equal(ss.getItem('aop.commit.pending'), null);
  assert.equal(ss.getItem('unrelated.key'), 'keep');

  // فراخوانی دوم در همان تب نباید ریدایرکت تکراری بزند و نوشتن ناخواسته روی state مسدود است
  ls.setItem(KEY, JSON.stringify({ settings: { onboarded: true } }));
  assert.equal(ls.getItem(KEY), null);
  assert.ok(Number(ss.getItem('aop.onboarding.redirecting.v1')) > 0);
  await sync.start({ username: 'late-start' });
  assert.equal(sync.status().active, false);
  assert.equal(sync.ensureOnboardingEpoch('ep-fresh'), true);
  assert.equal(replaced.length, 1);
});

test('ensureOnboardingEpoch preserves in-progress draft when resetEpoch already matches', (t) => {
  const { sync, ls } = setup(t);
  const replaced = [];
  globalThis.location.replace = (u) => replaced.push(u);
  ls.setItem(sync._internals.EPOCH_RESET_KEY, 'ep-fresh');
  ls.setItem('aop_onboarding_v1', JSON.stringify({ firstName: 'جدید' }));
  ls.setItem(KEY, JSON.stringify({ settings: { onboarded: true } }));

  assert.equal(sync.ensureOnboardingEpoch('ep-fresh'), true);
  assert.equal(ls.getItem(KEY), null);
  assert.equal(ls.getItem('aop_onboarding_v1'), JSON.stringify({ firstName: 'جدید' }));
  assert.deepEqual(replaced, ['./aop-entry.html']);
});

test('markOnboardingComplete prevents repeat redirect and rememberOnboardingEpoch backs it up', (t) => {
  const { sync, ls } = setup(t);
  const replaced = [];
  globalThis.location.replace = (u) => replaced.push(u);
  ls.setItem('aop_arman_session', 'stale-id');

  // قبل از نوشتن aop.state.v1 (مرحلهٔ name در آنبوردینگ) epoch را به خاطر می‌سپارد
  sync.rememberOnboardingEpoch('ep-42');
  ls.setItem(KEY, JSON.stringify({ settings: { onboarded: true }, profile: { name: 'آرمان' } }));
  // پس از وجود aop.state.v1 (مثل ?fresh=1 قبل از تأیید) resetEpoch نباید عوض شود
  sync.rememberOnboardingEpoch('ep-other');
  assert.equal(sync.markOnboardingComplete(''), 'ep-42');
  assert.equal(ls.getItem(sync._internals.EPOCH_DONE_KEY), 'ep-42');
  assert.equal(globalThis.sessionStorage.getItem('aop.onboarding.epochVerified.v1'), 'ep-42');
  assert.equal(sync.hasPendingOnboardingPush(), true);
  assert.equal(ls.getItem('aop_arman_session'), null);

  assert.equal(sync.ensureOnboardingEpoch('ep-42'), false);
  assert.equal(replaced.length, 0);
  assert.ok(ls.getItem(KEY));
});

test('offline onboarding completion is promoted to server epoch without wiping', (t) => {
  const { sync, ls } = setup(t);
  const replaced = [];
  globalThis.location.replace = (u) => replaced.push(u);
  ls.setItem(KEY, JSON.stringify({ settings: { onboarded: true }, profile: { name: 'آفلاین' } }));

  assert.equal(sync.markOnboardingComplete('', { offline: true }), 'pending-local');
  assert.equal(sync.ensureOnboardingEpoch('ep-online'), false);
  assert.equal(ls.getItem(sync._internals.EPOCH_DONE_KEY), 'ep-online');
  assert.equal(replaced.length, 0);
  assert.ok(ls.getItem(KEY));
});

test('pull keeps freshly completed onboarding over already-onboarded server state until push succeeds', async (t) => {
  const { sync, ls, puts, setState, setPut } = setup(t);
  ls.setItem(KEY, JSON.stringify({
    settings: { onboarded: true, kcalTarget: 2300 },
    profile: { name: 'نام تازه' },
  }));
  sync.markOnboardingComplete('ep-new');
  setState({
    revision: 5,
    updated_at: 'old',
    data: {
      settings: { onboarded: true, kcalTarget: 1700 },
      profile: { name: 'نام قدیمی' },
      quests: [{ id: 'keep-me' }],
    },
  });

  // تلاش اول خطا می‌دهد: pendingPush باید باقی بماند
  setPut(async (_base, _data, n) => {
    if (n === 1) throw Object.assign(new Error('boom'), { status: 503 });
    return { revision: 6, updated_at: 'saved' };
  });
  await sync.start({ username: 'existing' });
  assert.equal(sync.hasPendingOnboardingPush(), true);
  assert.equal(JSON.parse(ls.getItem(KEY)).profile.name, 'نام تازه');
  assert.deepEqual(JSON.parse(ls.getItem(KEY)).quests, [{ id: 'keep-me' }]);

  // تلاش دوم موفق می‌شود: pendingPush پاک می‌شود
  await sync.push();
  assert.equal(sync.hasPendingOnboardingPush(), false);
  assert.equal(puts.length, 2);
  assert.equal(puts[1].data.profile.name, 'نام تازه');
  assert.deepEqual(puts[1].data.quests, [{ id: 'keep-me' }]);
});

test('ensureOnboardingEpoch refuses redirect on broken storage', (t) => {
  const { sync, ls } = setup(t);
  const replaced = [];
  globalThis.location.replace = (u) => replaced.push(u);
  ls.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.equal(sync.ensureOnboardingEpoch('ep-fail'), false);
  assert.equal(replaced.length, 0);
  assert.equal(globalThis.sessionStorage.getItem('aop.onboarding.redirecting.v1'), null);
});

test('ensureOnboardingEpoch strips unsafe and onboarding-step hashes', (t) => {
  for (const badHash of ['#//evil.example/phish', '#step=done', '#step=done&demo=1']) {
    const { sync } = setup(t);
    const replaced = [];
    globalThis.location.replace = (u) => replaced.push(u);
    globalThis.location.hash = badHash;
    assert.equal(sync.ensureOnboardingEpoch('ep-ok'), true);
    assert.deepEqual(replaced, ['./aop-entry.html']);
  }
});

test('start keeps dirty=true when initial pull fails while pendingPush is set', async (t) => {
  const { sync, ls, puts } = setup(t);
  ls.setItem(KEY, JSON.stringify({ settings: { onboarded: true }, profile: { name: 'جدید' } }));
  sync.markOnboardingComplete('ep-offline-boot');
  globalThis.AOPApi.getState = async () => { throw Object.assign(new Error('net'), { status: 0 }); };

  await sync.start({ username: 'fresh' });
  assert.equal(sync.status().dirty, true);
  assert.equal(sync.hasPendingOnboardingPush(), true);

  await sync.push();
  assert.equal(puts.length, 1);
  assert.equal(sync.hasPendingOnboardingPush(), false);
});

test('pull clears orphan pendingPush when local state is not onboarded', async (t) => {
  const { sync, ls, setState } = setup(t);
  ls.setItem(sync._internals.EPOCH_PENDING_PUSH_KEY, '1');
  setState({ revision: 2, updated_at: 'now', data: { settings: { onboarded: true } } });
  await sync.start({ username: 'existing' });
  assert.equal(sync.hasPendingOnboardingPush(), false);
});
