/* پیش‌بارگذاری پس‌زمینهٔ رسانه‌ها (media-preload.js) — بدون شبکه و بدون مرورگر:
   هدف این تست «آمادگی پخش» است نه نمایش: دانلودِ بی‌صدا و در پس‌زمینه از لحظهٔ ورود،
   بدون هیچ ردّی که کاربر ببیند (بدون تگ، بدون ذخیره‌سازی، بدون هرگونه افشای بصری).
   اینجا با fake DOM/storage چک می‌کنیم که:
   - تا قبل از load هیچ fetchی نمی‌رود؛ بعد از آن فقط fetch با force-cache می‌رود.
   - ویدئوهای پاداش که دیده شده‌اند و ویدئوی آنبوردینگ برای کاربر onboarded دوباره دانلود نمی‌شوند.
   - Save-Data / 2g فقط عکس‌ها را می‌گیرند.
   - تبِ پنهان هیچ دانلودی نمی‌کند و بعد از دیده‌شدن لیست را کامل گرم می‌کند.
   - 3G یا downlink < 2Mbps: ویدئوها (۵٫۳MB) رد، عکس و موسیقی باقی می‌مانند.
   - هیچ عنصر DOM ساخته نمی‌شود و localStorage فقط خوانده می‌شود، هرگز نوشته نمی‌شود. */
import assert from 'node:assert/strict';
import { readFileSync, statSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const source = readFileSync(join(ROOT, 'assets/js/media-preload.js'), 'utf8');

// موسیقی Crusader باید کنار ویدئوها گرم شود؛ فایل فشرده‌شده (opus) و سبک است
const musicPath = join(ROOT, 'S.opus');
assert.ok(existsSync(musicPath), 'S.opus must exist at repository root');
const musicSize = statSync(musicPath).size;
assert.ok(musicSize > 500_000 && musicSize < 3_600_000, `S.opus must stay small (got ${musicSize} B)`);

const IMAGES = [
  './assets/images/aop-male.webp?v=8',
  './assets/images/aop-female.webp?v=8',
  './assets/images/dashboard-background.webp?v=8',
  './assets/images/icon-192.png?v=17',
  './assets/images/icon-512.png?v=17',
  './assets/images/apple-touch-icon.png?v=17'
];
const ONBOARDING_VIDEO = './VID_20261201_113305_613.mp4';
const WATER_VIDEO = './WATER.mp4';
const QUEST_VIDEO = './VID_20261202_192047_882.mp4';
const MUSIC = './S.opus';

function flush() {
  return new Promise((r) => setImmediate(r));
}

async function runModule(env = {}) {
  const calls = [];
  const storage = new Map(Object.entries(env.storage || {}));
  const storageWrites = [];
  let idleCb = null;
  const documentListeners = new Map();
  const windowListeners = new Map();

  const fakeDocument = {
    readyState: env.readyState || 'complete',
    visibilityState: env.visibility || 'visible',
    getElementById(id) {
      return env.elements && Object.prototype.hasOwnProperty.call(env.elements, id) ? env.elements[id] : null;
    },
    addEventListener(type, fn) {
      if (!documentListeners.has(type)) documentListeners.set(type, []);
      documentListeners.get(type).push(fn);
    },
    createElement() {
      throw new Error('media-preload must never create DOM nodes');
    }
  };

  const fakeWindow = {
    document: fakeDocument,
    navigator: { connection: env.connection || undefined },
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storageWrites.push([key, String(value)]); throw new Error('media-preload must not write localStorage'); },
      removeItem() { throw new Error('media-preload must not write localStorage'); }
    },
    fetch(url, init = {}) {
      calls.push({ url, init });
      return Promise.resolve({
        ok: true,
        status: 200,
        blob: () => Promise.resolve({}),
        arrayBuffer: () => Promise.resolve({})
      });
    },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    requestIdleCallback(fn) { idleCb = fn; },
    setTimeout() { return 0; }
  };

  const sandbox = { window: fakeWindow, Promise, setImmediate };
  vm.runInNewContext(source, sandbox, { filename: 'media-preload.js' });

  assert.equal(calls.length, 0, 'fetch must not run before load/idle');
  if (idleCb) idleCb();
  for (let i = 0; i < 20; i += 1) await flush();

  return {
    calls, storageWrites, doc: fakeDocument, AopMediaPreload: fakeWindow.AopMediaPreload,
    fire(type) { (windowListeners.get(type) || []).forEach((fn) => fn()); },
    idle() { if (idleCb) idleCb(); }
  };
}

// ── ۱) کاربر تازه‌وارد (بدون ذخیره، بدون عنصر آنبوردینگ): همه‌چیز گرم می‌شود ──
{
  const { calls, storageWrites, AopMediaPreload } = await runModule();
  const urls = calls.map((c) => c.url);
  for (const img of IMAGES) assert.ok(urls.includes(img), `image missing: ${img}`);
  assert.ok(urls.includes(ONBOARDING_VIDEO), 'onboarding video should warm for a fresh profile');
  assert.ok(urls.includes(WATER_VIDEO));
  assert.ok(urls.includes(QUEST_VIDEO));
  assert.ok(urls.includes(MUSIC), 'music should warm for a fresh profile');
  assert.equal(calls.length, IMAGES.length + 4);
  for (const c of calls) {
    assert.equal(c.init.cache, 'force-cache');
    assert.equal(c.init.credentials, 'same-origin');
  }
  assert.equal(storageWrites.length, 0, 'storage must remain read-only');
  assert.ok(AopMediaPreload && Array.isArray(AopMediaPreload.urls) && AopMediaPreload.urls.length === IMAGES.length + 4);
}

// ── ۲) پاداش‌هایی که دیده شده‌اند دوباره دانلود نمی‌شوند ──
{
  const { calls } = await runModule({ storage: { 'aop.reward.first-water.v1': 'played', 'aop.reward.two-quests.v1': 'played' } });
  const urls = calls.map((c) => c.url);
  assert.ok(!urls.includes(WATER_VIDEO));
  assert.ok(!urls.includes(QUEST_VIDEO));
  assert.equal(calls.length, IMAGES.length + 2); // ویدئوی آنبوردینگ + موسیقی
}

// ── ۳) کاربر onboarded: ویدئوی آنبوردینگ لازم نیست ──
{
  const { calls } = await runModule({ storage: { 'aop.state.v1': JSON.stringify({ settings: { onboarded: true } }) } });
  const urls = calls.map((c) => c.url);
  assert.ok(!urls.includes(ONBOARDING_VIDEO));
  assert.ok(urls.includes(WATER_VIDEO) && urls.includes(QUEST_VIDEO));
  assert.equal(calls.length, IMAGES.length + 3);
}

// ── ۴) خودِ صفحهٔ آنبوردینگ: ویدئو عنصر <video preload=auto> دارد؛ دانلود دوم ممنوع ──
{
  const { calls } = await runModule({ elements: { onboardingVideo: { id: 'onboardingVideo' } } });
  const urls = calls.map((c) => c.url);
  assert.ok(!urls.includes(ONBOARDING_VIDEO));
  assert.equal(calls.length, IMAGES.length + 3);
}

// ── ۵) Save-Data / شبکهٔ 2g: فقط عکس‌ها (ویدئو نه) ──
for (const connection of [{ saveData: true }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }]) {
  const { calls } = await runModule({ connection });
  const urls = calls.map((c) => c.url);
  assert.ok(!urls.some((u) => u.endsWith('.mp4')), 'videos must be skipped on constrained networks');
  assert.ok(!urls.some((u) => u.endsWith('.opus')), 'music must be skipped on constrained networks');
  assert.equal(calls.length, IMAGES.length);
}

// ── ۶) تبِ پنهان و لینکِ کند: ویدئو (۵٫۳MB) نباید گرم شود ──
{
  // ۶-الف) تب پنهان: هیچ دانلودی در boot؛ وقتی دیده شد، همان یک‌بار انجام می‌شود
  const r = await runModule({ connection: { effectiveType: '4g', downlink: 10 }, visibility: 'hidden' });
  assert.equal(r.calls.length, 0, 'hidden tab must not download any media');
  r.doc.visibilityState = 'visible';
  r.fire('visibilitychange');
  r.idle();
  for (let i = 0; i < 20; i += 1) await flush();
  const urls = r.calls.map((c) => c.url);
  assert.equal(r.calls.length, IMAGES.length + 4, 'once visible, the full warm list must still run');
  assert.ok(urls.includes(QUEST_VIDEO) && urls.includes(MUSIC), 'videos/music resume after the tab is seen');
  assert.equal(r.storageWrites.length, 0);
}
{
  // ۶-ب) 3G یا لینکی که خودش را 4g جا می‌زند ولی downlink زیر 2Mbps: ویدئو نه، عکس/صدا بله
  for (const connection of [
    { effectiveType: '3g', downlink: 1.6 },
    { effectiveType: '4g', downlink: 1.1 },
    { effectiveType: '4g', downlink: 0.4 }
  ]) {
    const { calls } = await runModule({ connection });
    const urls = calls.map((c) => c.url);
    assert.ok(!urls.some((u) => u.endsWith('.mp4')), `videos must stay off on slow links (${JSON.stringify(connection)})`);
    assert.ok(urls.some((u) => u.endsWith('.opus')), 'music is small enough to keep warming');
    assert.equal(calls.length, IMAGES.length + 1, `only images + music on ${JSON.stringify(connection)}`);
  }
  // ۶-پ) 4G واقعی: همان رفتار قبلی، بدون هیچ کم‌کردنی
  const { calls } = await runModule({ connection: { effectiveType: '4g', downlink: 12, saveData: false } });
  assert.equal(calls.length, IMAGES.length + 4, '4G must keep warming everything');
}

// ── ۷) هر دو صفحهٔ ورود، اسکریپت را defer می‌گنجانند؛ هیچ ویدئوی پاداشی در HTML نیست ──
for (const file of ['index.html', 'aop-entry.html']) {
  const html = readFileSync(join(ROOT, file), 'utf8');
  assert.match(html, /<script src="\.\/assets\/js\/media-preload\.js\?v=\d+" defer><\/script>/, `${file}: defer media-preload tag missing`);
  assert.doesNotMatch(html, /<video[^>]*WATER\.mp4/i);
  assert.doesNotMatch(html, /<video[^>]*VID_20261202_192047_882\.mp4/i);
  assert.match(html, /connect-src 'self'/, `${file}: fetch() would be blocked`);
}

console.log('PASS media-preload: silent same-origin warm-up, reward/onDemand skips, constrained-network opt-out, hidden-tab deferral, 3G/slow-link video gate, read-only storage and zero DOM');
