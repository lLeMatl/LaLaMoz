/* test_account_restore.mjs — باگِ «بعد از نصب، اطلاعاتم ریست شد»
   -----------------------------------------------------------------
   منطقِ واقعیِ assets/js/entry-restore.js را در یک محیط ایزوله (vm) اجرا می‌کند،
   نه فقط متن را می‌خواند: بازگرداندنِ سندِ حساب وقتی حافظهٔ محلی خالی است،
   و دست‌نزدن به آن وقتی نشست نیست / سند آنبوردینگ نشده / کاربر «شروع دوباره»
   خواسته / شبکه قطع است.

   اجرا: node scripts/test_account_restore.mjs  (بدون هیچ وابستگی خارجی) */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';

const ROOT = join(fileURLToPath(new URL('..', import.meta.url)));
const source = await readFile(join(ROOT, 'assets/js/entry-restore.js'), 'utf8');
const entryHtml = await readFile(join(ROOT, 'aop-entry.html'), 'utf8');

const DOC = {
  v: 1,
  profile: { name: 'آرمان', body: { age: 31 } },
  settings: { onboarded: true },
  memory: { notes: ['پروفایل بدن'] },
};

let pass = 0, fail = 0;
const results = [];
const test = (name, fn) => {
  try { fn(); pass++; results.push(`  ok   ${name}`); }
  catch (e) { fail++; results.push(`  FAIL ${name}\n         ${String(e.message).split('\n')[0]}`); }
};
const testAsync = async (name, fn) => {
  try { await fn(); pass++; results.push(`  ok   ${name}`); }
  catch (e) { fail++; results.push(`  FAIL ${name}\n         ${String(e.message).split('\n')[0]}`); }
};

const store = (init = {}) => {
  const map = new Map(Object.entries(init));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    has: (k) => map.has(k),
    raw: (k) => (map.has(k) ? map.get(k) : null),
    map,
  };
};

/* اجرای اسکریپت با یک مرورگرِ قلابی؛ fetch را سناریو تعیین می‌کند. */
const run = async ({ local = {}, session = {}, search = '', hash = '', me = 200, doc = DOC, fetchThrows = false } = {}) => {
  const ls = store(local);
  const ss = store(session);
  const calls = [];
  const navigations = [];
  const fetch = (url) => {
    calls.push(String(url));
    if (fetchThrows) return Promise.reject(new Error('offline'));
    const body = /auth\/me\/$/.test(url)
      ? (me === 200 ? { user: { id: 7 } } : { detail: 'نشست نیست' })
      : (doc === null ? { revision: 0, data: null } : { revision: 41, data: doc });
    const code = /auth\/me\/$/.test(url) ? me : 200;
    return Promise.resolve({
      ok: code >= 200 && code < 300,
      status: code,
      json: () => Promise.resolve(body),
    });
  };
  const sandbox = {
    console,
    URL,
    AbortController,
    JSON,
    Date,
    String,
    Number,
    parseInt,
    fetch,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    Promise,
    Object,
    Array,
    location: {
      href: 'http://127.0.0.1/aop-entry.html' + search + hash,
      search,
      hash,
      replace: (url) => { navigations.push(String(url)); },
    },
    document: { addEventListener: () => {} },
    confirm: () => true,
  };
  sandbox.window = sandbox;
  sandbox.window.localStorage = ls;
  sandbox.window.sessionStorage = ss;
  sandbox.localStorage = ls;
  sandbox.sessionStorage = ss;
  runInNewContext(source, sandbox, { filename: 'entry-restore.js' });
  await new Promise((r) => setTimeout(r, 30)); /* زنجیرهٔ promise/تایم‌اوت */
  return { ls, ss, calls, navigations, sandbox };
};

const onboarded = (raw) => {
  const data = JSON.parse(raw);
  return !!(data && data.settings && data.settings.onboarded === true);
};

/* ── ۱) حافظهٔ خالی + نشست معتبر → سندِ سرور برمی‌گردد و به داشبورد می‌رویم ── */
await testAsync('حافظهٔ خالی + نشست معتبر → بازگرداندن سند سرور و ورود به برنامه', async () => {
  const r = await run();
  assert.ok(r.calls.some((u) => /auth\/me\/$/.test(u)), 'auth/me/ باید خوانده شود');
  assert.ok(r.calls.some((u) => /\/state\/$/.test(u)), 'state/ باید خوانده شود');
  const raw = r.ls.raw('aop.state.v1');
  assert.ok(raw, 'aop.state.v1 باید نوشته شود');
  assert.equal(JSON.parse(raw).profile.name, 'آرمان');
  assert.ok(onboarded(raw), 'سندِ نوشته‌شده باید آنبوردینگ‌شده باشد');
  assert.equal(r.navigations.length, 1, 'یک ریدایرکت');
  assert.match(r.navigations[0], /\/index\.html$/);
  assert.equal(r.sandbox.__aopRestoredFromSession, true);
});

/* ── ۲) بی‌نشست (نصبِ iOS با کوکیِ جدا) → همان آنبوردینگ، بدون دست‌کاری ── */
await testAsync('بی‌نشست → هیچ نوشتن/ریدایرکتی؛ کاربر در آنبوردینگ می‌ماند', async () => {
  const r = await run({ me: 401 });
  assert.ok(r.calls.some((u) => /auth\/me\/$/.test(u)), 'auth/me/ خوانده می‌شود');
  assert.ok(!r.calls.some((u) => /\/state\/$/.test(u)), 'بی‌نشست نباید state/ بخواند');
  assert.equal(r.ls.raw('aop.state.v1'), null, 'نباید چیزی نوشته شود');
  assert.equal(r.navigations.length, 0, 'نباید ریدایرکت شود');
});

/* ── ۳) حسابِ نیمه‌کاره (سندِ سرور آنبوردینگ نشده) → آنبوردینگ ادامه پیدا کند ── */
await testAsync('سندِ سرور آنبوردینگ‌نشده → آنبوردینگ ادامه می‌یابد', async () => {
  const r = await run({ doc: { v: 1, settings: { onboarded: false } } });
  assert.equal(r.ls.raw('aop.state.v1'), null, 'سندِ نیمه‌کاره نباید به‌عنوان آنبوردینگ‌شده نوشته شود');
  assert.equal(r.navigations.length, 0);
});

/* ── ۴) data:null → چیزی برای بازگرداندن نیست ── */
await testAsync('سند خالی (data:null) → آنبوردینگ', async () => {
  const r = await run({ doc: null });
  assert.equal(r.ls.raw('aop.state.v1'), null);
  assert.equal(r.navigations.length, 0);
});

/* ── ۵) شروعِ صریحِ دوباره (?fresh=1) نباید با بازیابی قربانی شود ── */
await testAsync('?fresh=1 → هیچ درخواستی برای بازیابی زده نمی‌شود', async () => {
  const r = await run({ search: '?fresh=1' });
  assert.deepEqual(r.calls, [], 'هیچ fetch‌ای نباید انجام شود');
  assert.equal(r.ls.raw('aop.state.v1'), null);
  assert.equal(r.navigations.length, 0);
});

/* ── ۶) رفتارِ قبلی: حافظهٔ محلی آنبوردینگ‌شده → بدون fetch ریدایرکت ── */
await testAsync('حافظهٔ محلی آنبوردینگ‌شده → ریدایرکت فوری بدون fetch', async () => {
  const r = await run({ local: { 'aop.state.v1': JSON.stringify(DOC) } });
  assert.deepEqual(r.calls, [], 'بی‌نیاز از سرور');
  assert.equal(r.navigations.length, 1);
  assert.match(r.navigations[0], /\/index\.html$/);
});

/* ── ۷) شبکهٔ قطع → هیچ نوشتن/ریدایرکتی (دادهٔ کاربر دست‌کاری نمی‌شود) ── */
await testAsync('شبکهٔ قطع → بدون نوشتن و بدون ریدایرکت', async () => {
  const r = await run({ fetchThrows: true });
  assert.equal(r.ls.raw('aop.state.v1'), null);
  assert.equal(r.navigations.length, 0);
});

/* ── ۸) اگر در این فاصله state محلی ساخته شد، آن را بازنویسی نکن ── */
await testAsync('state محلیِ تازه‌ساخته → بازنویسی نمی‌شود', async () => {
  const ls = store();
  const navigations = [];
  const fetch = (url) => {
    const body = /auth\/me\/$/.test(url)
      ? { user: {} }
      : { revision: 41, data: DOC };
    /* هنگام خواندن سند، اپ هم‌زمان چیزی می‌نویسد (شبیه‌سازی) */
    if (/\/state\/$/.test(url)) ls.setItem('aop.state.v1', JSON.stringify({ v: 1, settings: { onboarded: false }, localDraft: true }));
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  };
  const sandbox = {
    console, URL, AbortController, JSON, Date, String, Number, parseInt, Promise, Object, Array,
    fetch,
    setTimeout, clearTimeout,
    location: { href: 'http://127.0.0.1/aop-entry.html', search: '', hash: '', replace: (u) => navigations.push(u) },
    document: { addEventListener: () => {} },
    confirm: () => true,
  };
  sandbox.window = sandbox;
  sandbox.window.localStorage = ls;
  sandbox.window.sessionStorage = store();
  sandbox.localStorage = ls;
  sandbox.sessionStorage = sandbox.window.sessionStorage;
  runInNewContext(source, sandbox, { filename: 'entry-restore.js' });
  await new Promise((r) => setTimeout(r, 30));
  const raw = ls.raw('aop.state.v1');
  assert.ok(raw && JSON.parse(raw).localDraft === true, 'نوشتهٔ محلیِ تازه باید دست‌نخورده بماند');
  assert.equal(navigations.length, 0, 'نباید ریدایرکت شود');
});

/* ── ۹) سیم‌کشیِ صفحهٔ ورود و نسخهٔ کش ── */
test('aop-entry.html: ورود به حساب موجود، سند سرور را بازیابی می‌کند', () => {
  assert.match(entryHtml, /async function restoreExistingAccount\(\)/);
  assert.match(entryHtml, /if \(!created && \(await restoreExistingAccount\(\)\)\) return true;/);
  assert.match(entryHtml, /if \(accountRestored\) return;/);
  assert.match(entryHtml, /localStorage\.setItem\(STATE_KEY, JSON\.stringify\(data\)\)/);
});
test('aop-entry.html: نسخهٔ entry-restore برای شکستن کش بالا رفته', () => {
  /* v=7: نشانهٔ epoch (pending-local) هنگام بازیابیِ خودکار اضافه شد. */
  assert.match(entryHtml, /assets\/js\/entry-restore\.js\?v=7/);
});
test('entry-restore.js: نشانهٔ push آنبوردینگ پس از بازیابی پاک نمی‌شود مگر لازم', () => {
  /* بازیابی فقط می‌خواند؛ هیچ state/save یا POST ای در این فایل نیست. */
  assert.doesNotMatch(source, /method\s*:\s*['"](?:POST|PUT|PATCH|DELETE)['"]/);
});

console.log(results.join('\n'));
console.log(`\naccount restore: ${pass}/${pass + fail} PASS`);
process.exit(fail ? 1 : 0);
