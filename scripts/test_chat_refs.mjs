/* تست دکمهٔ «دیدن {بخش}» زیر پاسخ‌های AI (assets/js/aop-chat-refs-patch.js)
 *
 * الگو: node:test + vm — بدون DOM واقعی (مثل test_no_auth_ui.mjs).
 * ۱) سیم‌کشی index.html (برچسب defer با ?v تازه، بعد از tts-patch)
 * ۲) جدول routeForLabel: همهٔ برچیپ‌های ابزار + skipها + پیشوند pending
 * ۳) زنجیرهٔ go(): AOP.go → AOP.navigate → location.hash
 * ۴) قرارداد ایمنی: بدون localStorage/sessionStorage/innerHTML و با guard idempotent
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const patch = await readFile(new URL('../assets/js/aop-chat-refs-patch.js', import.meta.url), 'utf8');

function loadPatch(extra = {}) {
  const sandbox = { ...extra };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(patch, sandbox, { filename: 'aop-chat-refs-patch.js' });
  return sandbox;
}

test('index.html: aop-chat-refs-patch wired with fresh ?v=1 + defer, after tts-patch', () => {
  const m = html.match(/<script[^>]*aop-chat-refs-patch\.js\?v=(\d+)[^>]*><\/script>/);
  assert.ok(m, 'aop-chat-refs-patch.js tag missing from index.html');
  assert.equal(m[1], '1', 'fresh file must start at ?v=1');
  assert.ok(/\sdefer(\s|>)/.test(m[0]), 'tag must be defer (head-safe): ' + m[0]);
  assert.ok(m[0].includes('./assets/js/aop-chat-refs-patch.js'), 'must be first-party relative src');
  assert.ok(
    html.indexOf('aop-chat-refs-patch.js') > html.indexOf('aop-chat-tts-patch.js'),
    'refs patch must load after tts-patch',
  );
});

test('guard + export: second load is a no-op, API is exposed without a document', () => {
  const ctx = loadPatch();
  assert.ok(ctx.AOPChatRefs, 'window.AOPChatRefs missing');
  assert.equal(typeof ctx.AOPChatRefs.routeForLabel, 'function');
  assert.equal(typeof ctx.AOPChatRefs.go, 'function');
  assert.match(patch, /if \(root\.AOPChatRefs\) return;/, 'idempotence guard missing');
  // بارگذاری دوم (مثلاً تگ تکراری) نباید چیزی را بازنویسی کند
  const second = loadPatch({ AOPChatRefs: ctx.AOPChatRefs });
  assert.equal(second.AOPChatRefs, ctx.AOPChatRefs, 'second load must not replace the API');
});

test('routeForLabel: every write label maps to its section', () => {
  const { routeForLabel } = loadPatch().AOPChatRefs;
  const table = [
    // ماموریت‌ها
    ['ساخت ماموریت «فیلم ببینم بعد درس بخونم»', 'quests'],
    ['تکمیل «ماموریت تست»', 'quests'],
    ['تکمیل تکراری', 'quests'],
    ['تکمیل ناموفق', 'quests'],
    ['تنظیم سختی → معمولی', 'quests'],
    ['تنظیم سختی ناموفق', 'quests'],
    ['غیرفعال', 'quests'],
    // اهداف
    ['ساخت هدف «تمرکز»', 'goals'],
    ['هدف از گره یادگیری زبان', 'goals'],
    ['هدف موجود', 'goals'],
    ['تبدیل گره ناموفق', 'goals'],
    // پروژه‌ها
    ['ساخت پروژه «سی‌وی»', 'dungeons'],
    ['افزودن مرحله «تحقیق»', 'dungeons'],
    // نقشهٔ ذهنی
    ['گره نقشهٔ ذهنی «خواندن»', 'mind'],
    // سلامت
    ['ثبت سلامت', 'health'],
    ['وعده «ناهار»', 'health'],
    // بازیکن
    ['افزایش قدرت', 'player'],
    ['تخصیص ناموفق', 'player'],
    ['پیشنهاد کلاس «مربی دو»', 'player'],
    // مهارت‌ها
    ['ارتقای مهارت «نقاشی»', 'skills'],
    ['ارتقای ناموفق', 'skills'],
    // آمار
    ['گزارش روزانه', 'stats'],
    ['گزارش هفتگی', 'stats'],
    // پیشنهادها
    ['پیشنهاد: مرور درس‌ها', 'home'],
    // انبار
    ['کسر ۵ سکه', 'inventory'],
    ['در انتظار تایید: کسر ۵ سکه', 'inventory'],
    ['در انتظار تایید:  کسر ۱۲ سکه', 'inventory'],
  ];
  for (const [label, route] of table) {
    assert.equal(routeForLabel(label), route, `label: ${label}`);
  }
});

test('routeForLabel: read-only and failure labels produce no button', () => {
  const { routeForLabel } = loadPatch().AOPChatRefs;
  const skips = [
    'خواندن اطلاعات بخش quests',
    'خواندن اطلاعات بخش inventory',
    'به‌روزرسانی حافظه',
    'به‌روزرسانیحافظهٔ کاربری',
    'ابزار نامعتبر',
    'خطای ابزار',
    'اجرای ابزار',
    '',
    '   ',
    null,
    undefined,
    'متن دلخواه بدون برچسب شناخته‌شده',
  ];
  for (const label of skips) {
    assert.equal(routeForLabel(label), null, `must skip: ${String(label)}`);
  }
});

test('go(): prefers AOP.go, then AOP.navigate, then raw hash', () => {
  // سناریو ۱ — AOP.go موجود (اسکرول + state + hash)
  {
    const calls = [];
    const ctx = loadPatch({
      AOP: { go: (r) => calls.push(['go', r]), navigate: (r) => calls.push(['navigate', r]) },
      location: { hash: '' },
    });
    ctx.AOPChatRefs.go('quests');
    assert.deepEqual(calls, [['go', 'quests']], 'AOP.go must win');
    assert.equal(ctx.location.hash, '', 'hash left to app.go');
  }
  // سناریو ۲ — فقط navigate (پس از load، قبل از اولین ناوبری)
  {
    const calls = [];
    const ctx = loadPatch({
      AOP: { navigate: (r) => calls.push(['navigate', r]) },
      location: { hash: '' },
    });
    ctx.AOPChatRefs.go('goals');
    assert.deepEqual(calls, [['navigate', 'goals']]);
    assert.equal(ctx.location.hash, '');
  }
  // سناریو ۳ — بدون AOP: hash خام
  {
    const ctx = loadPatch({ location: { hash: '' } });
    ctx.AOPChatRefs.go('health');
    assert.equal(ctx.location.hash, 'health');
  }
  // سناریو ۴ — route خالی نباید کاری کند
  {
    const calls = [];
    const ctx = loadPatch({ AOP: { go: (r) => calls.push(r) }, location: { hash: '' } });
    ctx.AOPChatRefs.go('');
    ctx.AOPChatRefs.go(null);
    assert.deepEqual(calls, []);
    assert.equal(ctx.location.hash, '');
  }
});

/* ---------- fake DOM برای پوشش منطق تزریق (بدون مرورگر) ---------- */
function detach(c) { if (c.parentNode) c.parentNode.removeChild(c); }
function makeText(t) {
  return { nodeType: 3, _text: String(t), parentNode: null, get textContent() { return this._text; } };
}
function parsePart(part) {
  const m = { tag: null, cls: null, attr: null };
  const a = part.match(/\[([^\]]+)\]/);
  if (a) { m.attr = a[1]; part = part.replace(a[0], ''); }
  const c = part.match(/\.([\w-]+)/);
  if (c) { m.cls = c[1]; part = part.replace(c[0], ''); }
  part = part.trim();
  if (part) m.tag = part.toLowerCase();
  return m;
}
function matchPart(el, m) {
  if (m.tag && el.tagName.toLowerCase() !== m.tag) return false;
  if (m.cls && !(el.attrs.class || '').split(/\s+/).includes(m.cls)) return false;
  if (m.attr && !(m.attr in el.attrs)) return false;
  return true;
}
function qsa(root, sel) {
  const parts = sel.split('>').map((s) => parsePart(s.trim()));
  const all = [];
  (function walk(n) {
    for (const c of n.children || []) if (c.nodeType === 1) { all.push(c); walk(c); }
  })(root);
  return all.filter((el) => {
    let cur = el;
    for (let i = parts.length - 1; i >= 0; i--) {
      if (!cur || !matchPart(cur, parts[i])) return false;
      cur = cur.parentNode;
    }
    return true;
  });
}
function makeEl(tag) {
  return {
    nodeType: 1, tagName: tag, attrs: {}, children: [], parentNode: null, listeners: {},
    get className() { return this.attrs.class || ''; },
    set className(v) { this.attrs.class = String(v); },
    getAttribute(n) { return Object.prototype.hasOwnProperty.call(this.attrs, n) ? this.attrs[n] : null; },
    setAttribute(n, v) { this.attrs[n] = String(v); },
    get textContent() { return this.nodeType === 3 ? this._text : this.children.map((c) => c.textContent).join(''); },
    appendChild(c) { detach(c); c.parentNode = this; this.children.push(c); return c; },
    insertBefore(c, ref) {
      detach(c);
      const i = this.children.indexOf(ref);
      c.parentNode = this;
      if (i === -1) this.children.push(c); else this.children.splice(i, 0, c);
      return c;
    },
    removeChild(c) {
      const i = this.children.indexOf(c);
      if (i !== -1) { this.children.splice(i, 1); c.parentNode = null; }
    },
    addEventListener(type, fn) { (this.listeners[type] || (this.listeners[type] = [])).push(fn); },
    querySelectorAll(sel) { return qsa(this, sel); },
    querySelector(sel) { return qsa(this, sel)[0] || null; },
    closest(sel) {
      const m = parsePart(sel);
      let n = this;
      while (n && n.nodeType === 1) { if (matchPart(n, m)) return n; n = n.parentNode; }
      return null;
    },
  };
}
function makeDoc() {
  const body = makeEl('body');
  return {
    body,
    createElement: (t) => makeEl(t),
    createTextNode: (t) => makeText(t),
    querySelectorAll: (sel) => qsa(body, sel),
  };
}
function makeEnv() {
  const rafQ = [];
  const observers = [];
  class FakeMO {
    constructor(cb) { this.cb = cb; observers.push(this); }
    observe() {}
    disconnect() {}
  }
  return {
    MutationObserver: FakeMO,
    requestAnimationFrame: (fn) => { rafQ.push(fn); },
    flush: () => { rafQ.splice(0).forEach((fn) => fn()); },
    notify: () => { observers.forEach((o) => o.cb([])); },
  };
}
function makeFoot(chips) {
  const foot = makeEl('div');
  foot.attrs.class = 'aop-bubble-foot';
  const tools = makeEl('div');
  tools.attrs.class = 'aop-tools';
  for (const label of chips) {
    const chip = makeEl('span');
    chip.appendChild(makeText(' ' + label));
    tools.appendChild(chip);
  }
  const copy = makeEl('button');
  copy.attrs.class = 'aop-copy';
  foot.appendChild(tools);
  foot.appendChild(copy);
  return { foot, tools, copy };
}
function makeLogRow(label) {
  const li = makeEl('li');
  const bar = makeEl('span');
  bar.attrs.class = 'tech text-cyan';
  bar.appendChild(makeText('›'));
  const text = makeEl('span');
  text.attrs.class = 'flex-1';
  text.appendChild(makeText(label));
  li.appendChild(bar);
  li.appendChild(text);
  return { li, text };
}
function buildHome(doc, rows) {
  const section = makeEl('section');
  const head = makeEl('span');
  head.attrs.class = 'tech shrink-0 text-[12px] text-cyan/75';
  head.appendChild(makeText('AI EXECUTION LOG'));
  const ul = makeEl('ul');
  ul.attrs.class = 'space-y-1.5';
  for (const r of rows) ul.appendChild(r.li);
  section.appendChild(head);
  section.appendChild(ul);
  doc.body.appendChild(section);
}

test('DOM: injects one button per section, idempotent, survives re-render, click → AOP.go', () => {
  const doc = makeDoc();
  const { foot, tools, copy } = makeFoot(['ساخت ماموریت «فیلم»', 'ثبت سلامت']);
  doc.body.appendChild(foot);
  const env = makeEnv();
  const goCalls = [];
  loadPatch({
    document: doc,
    MutationObserver: env.MutationObserver,
    requestAnimationFrame: env.requestAnimationFrame,
    AOP: { go: (r) => goCalls.push(r) },
    location: { hash: '' },
  });
  env.flush(); // اسکن اولیه (debounced)
  let refs = foot.querySelectorAll('[data-aop-ref]');
  assert.equal(refs.length, 2, 'quests + health buttons expected');
  assert.deepEqual(refs.map((b) => b.getAttribute('data-aop-ref')), ['quests', 'health']);
  assert.equal(foot.getAttribute('data-aop-refs'), 'done');
  assert.equal(foot.children[0], tools, 'tools row must stay first');
  assert.equal(foot.children[foot.children.length - 1], copy, 'copy button must stay last');
  assert.equal(refs[0].attrs.class, 'btn aop-ref', 'repo .btn classes required');
  assert.ok(refs[0].listeners.click?.length, 'button must be clickable');

  // idempotence: اسکن مجدد (MutationObserver بعد از تزریق خودمان) نباید دکمهٔ تکراری بسازد
  env.notify();
  env.flush();
  assert.equal(foot.querySelectorAll('[data-aop-ref]').length, 2, 'duplicate buttons injected');

  // بازسازی React: دکمه‌ها پاک شوند ولی footer بماند → اسکن بعدی بازسازی می‌کند
  for (const b of foot.querySelectorAll('[data-aop-ref]')) foot.removeChild(b);
  env.notify();
  env.flush();
  assert.equal(foot.querySelectorAll('[data-aop-ref]').length, 2, 'buttons not rebuilt after wipe');

  // کلیک → AOP.go (زنجیرهٔ ناوبری app.js)
  const btn = foot.querySelectorAll('[data-aop-ref]')[0];
  btn.listeners.click[0]({ preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(goCalls, ['quests']);
});

test('DOM: read-only chips get no button; home log rows inject and follow label changes', () => {
  const doc = makeDoc();
  const { foot } = makeFoot(['خواندن اطلاعات بخش quests', 'به‌روزرسانی حافظه']);
  doc.body.appendChild(foot);
  const rowA = makeLogRow('ساخت ماموریت «تمرین»');
  const rowB = makeLogRow('در انتظار تایید: کسر ۵ سکه');
  const rowC = makeLogRow('خواندن اطلاعات بخش inventory');
  buildHome(doc, [rowA, rowB, rowC]);
  const env = makeEnv();
  loadPatch({
    document: doc,
    MutationObserver: env.MutationObserver,
    requestAnimationFrame: env.requestAnimationFrame,
    AOP: { go() {} },
    location: { hash: '' },
  });
  env.flush();

  // چیپ‌های فقط-خواندنی → بدون دکمه
  assert.equal(foot.querySelectorAll('[data-aop-ref]').length, 0);
  assert.equal(foot.getAttribute('data-aop-refs'), 'none');

  // ردیف لاگ → دکمه با مسیر درست (pending prefix هم حساب می‌شود)
  assert.equal(rowA.li.querySelectorAll('[data-aop-ref]').length, 1);
  assert.equal(rowA.li.querySelectorAll('[data-aop-ref]')[0].getAttribute('data-aop-ref'), 'quests');
  assert.equal(rowB.li.querySelectorAll('[data-aop-ref]')[0].getAttribute('data-aop-ref'), 'inventory');
  assert.equal(rowC.li.querySelectorAll('[data-aop-ref]').length, 0, 'read-only row must stay clean');

  // برچسب ردیف با کلید index عوض می‌شود → دکمه باید مسیرش را عوض کند
  rowA.text.children[0]._text = 'گزارش روزانه';
  env.notify();
  env.flush();
  assert.equal(rowA.li.querySelectorAll('[data-aop-ref]')[0].getAttribute('data-aop-ref'), 'stats');

  // برچسب بدون مسیر → دکمه حذف می‌شود
  rowB.text.children[0]._text = 'متن آزاد';
  env.notify();
  env.flush();
  assert.equal(rowB.li.querySelectorAll('[data-aop-ref]').length, 0);
});

test('safety contract: no storage writes, no innerHTML, DOM hooks present', () => {
  assert.doesNotMatch(patch, /(localStorage|sessionStorage)\s*\./, 'patch must not touch storage');
  assert.doesNotMatch(patch, /innerHTML|outerHTML/, 'patch must not use HTML injection');
  assert.doesNotMatch(patch, /\brequire\s*\(|\bimport\s+/, 'no build/deps (repo contract)');
  // هوک‌های DOM که به رندر app.js وصل می‌شوند
  assert.ok(patch.includes('.aop-bubble-foot'), 'chat footer hook missing');
  assert.ok(patch.includes('.aop-tools'), 'tool chips hook missing');
  assert.ok(patch.includes('.aop-copy'), 'copy button anchor missing');
  assert.ok(patch.includes('data-aop-refs'), 'foot marker missing (loop guard)');
  assert.ok(patch.includes('data-aop-ref'), 'button marker missing (loop guard)');
  assert.ok(patch.includes('AI EXECUTION LOG'), 'home log head locator missing');
  // رصد باید rAF-debounce شده باشد (قرارداد test_chat_freeze_guard)
  assert.ok(patch.includes('MutationObserver'), 'observer missing');
  assert.ok(patch.includes('requestAnimationFrame'), 'rAF debounce missing');
  assert.ok(patch.includes("'btn aop-ref'"), 'button class missing');
});
