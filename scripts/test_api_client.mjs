/* تست واحد کلاینت API با fetch ماک — بدون مرورگر. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const code = readFileSync(join(here, '..', 'assets', 'js', 'api-client.js'), 'utf8');

function setup() {
  const calls = [];
  const handlers = {};
  let responder = () => ({ status: 200, body: {} });
  globalThis.window = globalThis;
  globalThis.document = { cookie: '' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  globalThis.addEventListener = (name, fn) => { handlers[name] = fn; };
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts });
    const r = responder(url, opts, calls.length);
    if (r instanceof Error) throw r;
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      text: async () => (r.raw !== undefined ? r.raw
        : (r.body === undefined ? '' : JSON.stringify(r.body))),
    };
  };
  vm.runInThisContext(code, { filename: 'api-client.js' });
  return {
    api: globalThis.AOPApi,
    calls,
    handlers,
    respond: (fn) => { responder = fn; },
  };
}

test('health: same-origin GET with credentials', async () => {
  const { api, calls } = setup();
  api.setCsrf(null);
  const res = await api.health();
  assert.deepEqual(res, {});
  assert.equal(calls[0].url, '/api/v1/health/');
  assert.equal(calls[0].opts.credentials, 'same-origin');
});

test('health: one dropped request does not disable the backend', async () => {
  // مسیر فیلترشکن: بستهٔ اول گم می‌شود. یک تلاش مجدد باید نجاتش بدهد،
  // وگرنه account-sync «بک‌اند نیست» می‌پنداشت و AI/همگام‌سازی خاموش می‌ماند.
  const { api, calls, respond } = setup();
  api.setCsrf(null);
  respond((url, opts, len) => (len === 1
    ? new Error('network down')
    : { status: 200, body: { status: 'ok' } }));
  const res = await api.health(1000);
  assert.equal(res.status, 'ok');
  assert.equal(calls.length, 2);
});

test('health: gives up after one retry (no infinite loop)', async () => {
  const { api, calls, respond } = setup();
  api.setCsrf(null);
  respond(() => new Error('network down'));
  await assert.rejects(() => api.health(1000));
  assert.equal(calls.length, 2);
});

test('login: bootstraps CSRF then posts with header', async () => {
  const { api, calls } = setup();
  api.setCsrf(null);
  let step = 0;
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts });
    step++;
    const body = step === 1 ? { csrf: 'tok-123' } : { user: { username: 'arman' } };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const res = await api.login({ username: 'arman', password: 'x' });
  assert.equal(res.user.username, 'arman');
  assert.equal(calls[0].url, '/api/v1/auth/csrf/');
  assert.equal(calls[1].url, '/api/v1/auth/login/');
  assert.equal(calls[1].opts.headers['X-CSRFToken'], 'tok-123');
  assert.equal(calls[1].opts.method, 'POST');
});

test('401 emits auth:expired', async () => {
  const { api } = setup();
  api.setCsrf('t');
  let fired = false;
  api.on('auth:expired', () => { fired = true; });
  globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ detail: 'no' }) });
  await assert.rejects(() => api.getState(), (e) => e.status === 401);
  assert.ok(fired);
});

test('GET dedupe: concurrent identical requests share one fetch', async () => {
  const { api, calls } = setup();
  api.setCsrf('t');
  let release;
  const gate = new Promise((r) => { release = r; });
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts });
    await gate;
    return { ok: true, status: 200, text: async () => '{"revision":1}' };
  };
  const p1 = api.getState();
  const p2 = api.getState();
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.revision, 1);
  assert.equal(r2.revision, 1);
  assert.equal(calls.length, 1);
});

test('GET retries on network failure, POST does not', async () => {
  const { api, calls } = setup();
  api.setCsrf('t');
  let n = 0;
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts });
    n++;
    if (n === 1) throw new TypeError('network down');
    return { ok: true, status: 200, text: async () => '{"ok":true}' };
  };
  const res = await api.getRevision();
  assert.equal(res.ok, true);
  assert.equal(calls.length, 2);

  const before = calls.length;
  globalThis.fetch = async (url, opts) => { calls.push({ url, opts }); throw new TypeError('down'); };
  await assert.rejects(() => api.logout(), (e) => e.network === true);
  assert.equal(calls.length - before, 1);
});

test('CSRF 403 refreshes token and retries once', async () => {
  const { api, calls } = setup();
  api.setCsrf('stale');
  let postCount = 0;
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts });
    if (url.endsWith('auth/csrf/')) {
      return { ok: true, status: 200, text: async () => '{"csrf":"fresh"}' };
    }
    postCount++;
    if (postCount === 1) {
      return { ok: false, status: 403, text: async () => JSON.stringify({ detail: 'توکن CSRF نامعتبر یا غایب است.' }) };
    }
    return { ok: true, status: 200, text: async () => '{"revision":2}' };
  };
  const res = await api.putState(1, { chat: [] });
  assert.equal(res.revision, 2);
  assert.equal(postCount, 2);
  assert.equal(calls[calls.length - 1].opts.headers['X-CSRFToken'], 'fresh');
});

test('server error detail becomes ApiError message', async () => {
  const { api } = setup();
  api.setCsrf('t');
  globalThis.fetch = async () => ({
    ok: false, status: 400,
    text: async () => JSON.stringify({ detail: 'نام کاربری یا رمز عبور نادرست است.', code: 'bad_credentials' }),
  });
  await assert.rejects(() => api.login({ username: 'x', password: 'y' }), (e) => {
    assert.equal(e.status, 400);
    assert.equal(e.code, 'bad_credentials');
    assert.match(e.message, /نادرست/);
    return true;
  });
});

test('offline event flips isOnline and emits', async () => {
  const { api, handlers } = setup();
  let fired = false;
  api.on('net:offline', () => { fired = true; });
  handlers.offline();
  assert.equal(api.isOnline(), false);
  assert.ok(fired);
  handlers.online();
  assert.equal(api.isOnline(), true);
});

test('putState network cut: rejects once, no retry storm (qa-gap-1)', async () => {
  const { api, calls } = setup();
  api.setCsrf('t');
  globalThis.fetch = async (url, opts) => { calls.push({ url, opts }); throw new TypeError('down'); };
  await assert.rejects(() => api.putState(1, { chat: [] }), (e) => e.network === true);
  assert.equal(calls.length, 1); // PUT بدون retry — فقط یک تلاش
});

test('401 on unsafe putState emits auth:expired and throws (qa-gap-2)', async () => {
  const { api, handlers } = setup();
  api.setCsrf('t');
  let seen = null;
  api.on('auth:expired', (p) => { seen = p; });
  globalThis.fetch = async (url, opts) => {
    if (url.endsWith('auth/csrf/')) return { ok: true, status: 200, text: async () => '{"csrf":"t"}' };
    return { ok: false, status: 401, text: async () => '{"detail":"not authenticated"}' };
  };
  await assert.rejects(() => api.putState(1, { chat: [] }), (e) => e.status === 401);
  assert.ok(seen && seen.path === 'state/save/', 'auth:expired باید با مسیر منتشر شود');
});

test('200 with non-JSON body throws bad_json instead of silent null (qa-gap-3)', async () => {
  const { api } = setup();
  api.setCsrf('t');
  globalThis.fetch = async () => ({
    ok: true, status: 200,
    text: async () => '<html><body>Login portal</body></html>',
  });
  await assert.rejects(() => api.getState(), (e) => e.code === 'bad_json' && e.status === 200);
});
