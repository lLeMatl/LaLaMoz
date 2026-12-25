/* تست account-sync با vm و تایمرهای ساختگی — بدون مرورگر و بدون شبکه.
 *
 * قرارداد جدید (مقاومت مسیر VPN):
 *   ۱) نردبان تلاش سریع [2500, 7000, 20000] بعد از شکست سلامت؛
 *   ۲) بعد از نردبان، دیگر رها نمی‌کنیم: هر60 ثانیه تا موفقیت heartbeat می‌زنیم؛
 *   ۳) رویداد `online` (برگشت شبکه) تایمر معلق را لغو و بیدرنگ دوباره بررسی می‌کند؛
 *   ۴) درِ ورودی فقط پوستهٔ اصلی (`data-aop-shell=main`) است.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const code = readFileSync(join(here, '..', 'assets', 'js', 'account-sync.js'), 'utf8');

function setup({ shell = 'main', health = [], me = null, ensureEpoch = null } = {}) {
  const healthQueue = [...health];
  const calls = { health: 0, me: 0 };
  const configured = [];
  const started = [];
  const stopped = [];
  const winHandlers = {};
  const apiHandlers = {};
  let timerId = 0;
  let now = 0;
  const timers = [];

  const doc = {
    readyState: 'complete',
    cookie: '',
    body: { getAttribute: (k) => (k === 'data-aop-shell' ? shell : null) },
    addEventListener: () => {},
  };

  const sandbox = {
    document: doc,
    setTimeout(fn, delay) {
      timerId += 1;
      timers.push({ id: timerId, at: now + (delay || 0), fn, dead: false });
      return timerId;
    },
    clearTimeout(id) {
      const t = timers.find((x) => x.id === id);
      if (t) t.dead = true;
    },
    addEventListener(name, fn) { winHandlers[name] = fn; },
    AOPApi: {
      async health() {
        calls.health += 1;
        const r = healthQueue.length ? healthQueue.shift() : { status: 'ok', ai_proxy: false };
        if (r instanceof Error) throw r;
        return r;
      },
      async me() {
        calls.me += 1;
        return me;
      },
      on(name, fn) { apiHandlers[name] = fn; },
    },
    AOPSync: {
      configure(o) { configured.push({ ...o }); },
      async start(u) { started.push(u); },
      stop(o) { stopped.push({ ...o }); },
      ...(ensureEpoch ? { ensureOnboardingEpoch: ensureEpoch } : {}),
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'account-sync.js' });

  const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };

  const activeTimers = () => timers.filter((t) => !t.dead);
  const nextDelay = () => {
    const live = activeTimers();
    if (!live.length) return null;
    const min = Math.min(...live.map((t) => t.at));
    return min - now;
  };
  const runNextTimer = async () => {
    const live = activeTimers();
    assert.ok(live.length, 'انتظار تایمر فعال می‌رفت');
    const t = live.reduce((a, b) => (a.at <= b.at ? a : b));
    t.dead = true;
    now = t.at;
    t.fn();
    await flush();
  };

  return {
    calls, configured, started, stopped, winHandlers, apiHandlers,
    flush, nextDelay, runNextTimer, activeTimers,
  };
}

test('shell gate: entry shell هیچ شبکه‌ای نمی‌زند', async () => {
  const t = setup({ shell: 'entry' });
  await t.flush();
  assert.equal(t.calls.health, 0);
  assert.equal(t.configured.length, 0);
  assert.equal(t.activeTimers().length, 0);
});

test('نردبان تلاش سریع و سپس heartbeat60s تا موفقیت', async () => {
  const t = setup({
    health: [
      new Error('down1'), new Error('down2'), new Error('down3'), new Error('down4'),
      { status: 'ok', ai_proxy: true },
    ],
  });
  await t.flush();

  // شکست اول: پیکربندی خاموش + شروع نردبان
  assert.deepEqual(t.configured[0], { backend: false, aiProxy: false });
  assert.equal(t.nextDelay(), 2500);

  await t.runNextTimer(); // شکست دوم
  assert.equal(t.nextDelay(), 7000);
  await t.runNextTimer(); // شکست سوم
  assert.equal(t.nextDelay(), 20000);
  await t.runNextTimer(); // شکست چهارم — قبلاً اینجا رها می‌شد

  // قرارداد جدید: به‌جای رهاکردن، heartbeat60 ثانیه‌ای
  assert.equal(t.nextDelay(), 60000, 'بعد از نردبان باید heartbeat60s برنامه‌ریزی شود');

  await t.runNextTimer(); // موفقیت (health ok، کاربر نشست‌دار نیست)
  const last = t.configured[t.configured.length - 1];
  assert.equal(last.aiProxy, true, 'سلامت ok باید مسیر AI را روشن کند');
  assert.equal(last.backend, false);
  assert.equal(t.activeTimers().length, 0, 'بعد از موفقیت نباید تایمری بماند');
});

test('کاربر نشست‌دار بعد از بازیابی: start + backend روشن', async () => {
  const t = setup({
    health: [new Error('down'), { status: 'ok', ai_proxy: true }],
    me: { user: { id: 7, name: 'x' } },
  });
  await t.flush();
  assert.equal(t.nextDelay(), 2500);
  await t.runNextTimer(); // بازیابی
  assert.equal(t.started.length, 1);
  assert.deepEqual(t.started[0], { id: 7, name: 'x' });
  const last = t.configured[t.configured.length - 1];
  assert.deepEqual(last, { backend: true, aiProxy: true });
});

test('رویداد online: تایمر معلق لغو، بررسی فوری، نردبان از نو', async () => {
  const t = setup({
    health: [
      new Error('down'), // شکست اول
      { status: 'ok', ai_proxy: true }, // بعد از online
      new Error('down2'), // شکست بعدی برای اندازه‌گیری نردبان
    ],
  });
  await t.flush();
  assert.equal(t.nextDelay(), 2500); // تایمر معلق

  t.winHandlers.online();
  await t.flush();
  assert.equal(t.activeTimers().length, 0, 'online باید تایمر معلق را لغو کند');
  const ok = t.configured[t.configured.length - 1];
  assert.equal(ok.aiProxy, true, 'online باید بیدرنگ دوباره بررسی کند');

  // دوباره online → این‌بار شکست؛ نردبان باید از2500 شروع شود (نه7000)
  t.winHandlers.online();
  await t.flush();
  const last = t.configured[t.configured.length - 1];
  assert.deepEqual(last, { backend: false, aiProxy: false }, 'شکست بعد از online باید خاموش کند');
  assert.equal(t.nextDelay(), 2500, 'بعد از online نردبان باید از2500 شروع شود');
  await t.runNextTimer();
});

test('auth:expired: توقف سینک و خاموش‌کردن بی‌صدا', async () => {
  const t = setup({ health: [{ status: 'ok', ai_proxy: true }], me: { user: { id: 9 } } });
  await t.flush();
  assert.equal(t.configured.length, 1);

  t.apiHandlers['auth:expired']();
  await t.flush();
  assert.equal(t.stopped.length, 1);
  assert.deepEqual(t.stopped[0], { clearLocal: false });
  const last = t.configured[t.configured.length - 1];
  assert.deepEqual(last, { backend: false, aiProxy: false });
});

test('onboarding_epoch mismatch stops before me() and AOPSync.start()', async () => {
  const seen = [];
  const t = setup({
    health: [{ status: 'ok', ai_proxy: true, onboarding_epoch: 'ep-99' }],
    me: { user: { id: 1 } },
    ensureEpoch: (ep) => { seen.push(ep); return true; },
  });
  await t.flush();
  assert.deepEqual(seen, ['ep-99']);
  assert.equal(t.calls.me, 0);
  assert.equal(t.started.length, 0);
  assert.equal(t.activeTimers().length, 0);
  assert.deepEqual(t.configured[t.configured.length - 1], { backend: false, aiProxy: false });
});

test('onboarding_epoch match proceeds to me() and AOPSync.start()', async () => {
  const t = setup({
    health: [{ status: 'ok', ai_proxy: true, onboarding_epoch: 'ep-99' }],
    me: { user: { id: 2 } },
    ensureEpoch: () => false,
  });
  await t.flush();
  assert.equal(t.calls.me, 1);
  assert.equal(t.started.length, 1);
});
