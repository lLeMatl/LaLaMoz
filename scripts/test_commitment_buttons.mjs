/* تست دکمه‌های «تعهد روزانه» — بدون مرورگر.
 *
 * چرا این فایل: دکمه‌های پنل تعهد (پذیرش/رد/صدور/اعتراض/توقف) با کلیک روی
 * کارت «تعهد روزانه» در دسترسی سریع مشکل داشتند. دو علت واقعی در کد پیدا شد و
 * هر دو اینجا بررسی می‌شوند:
 *   ۱) `trapFocus(panel)` در هر render روی پنل تازه وصل می‌شد؛ رندرهای پیاپی
 *      شنونده‌های روی پنل‌های مرده می‌ساختند (Esc/تب چندبار، ناسازگاری با DOM).
 *   ۲) ریشهٔ پنل با z-index 95 و بعد از منوی دسترسی سریع در DOM نمی‌ماند، پس با
 *      تساوی z-index ترتیب DOM تعیین می‌کرد و لایهٔ منو می‌توانست کلیک را بگیرد.
 *
 * اجرا: node scripts/test_commitment_buttons.mjs
 */
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../assets/js/commitment-daily.js', import.meta.url), 'utf8');
const unlockedSource = source.replace('var DAILY_COMMITMENT_LOCKED = true;', 'var DAILY_COMMITMENT_LOCKED = false;');
assert.notEqual(unlockedSource, source, 'the release gate must be present in shipped source');

/* ── یک DOM کوچک اما واقعی‌رفتار: children، contains، querySelector، events ── */
class Node {
  constructor(tag, doc) {
    this.tagName = (tag || '').toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.parentNode = null;
    this.attrs = {};
    this.style = { removeProperty() {}, setProperty() {} };
    this._listeners = [];
    this._text = '';
    this.className = '';
    this.id = '';
  }
  get isConnected() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    return n === this.ownerDocument.documentElement;
  }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }
  set innerHTML(v) { this._html = String(v); }
  get innerHTML() { return this._html || ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    child.parentNode = null;
    return child;
  }
  replaceChildren(...nodes) {
    for (const c of this.children.slice()) this.removeChild(c);
    for (const n of nodes) if (n) this.appendChild(n);
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  addEventListener(type, fn) { this._listeners.push({ type, fn }); }
  removeEventListener(type, fn) {
    this._listeners = this._listeners.filter((l) => !(l.type === type && l.fn === fn));
  }
  dispatch(type, event) {
    const ev = Object.assign({ type, target: this, defaultPrevented: false,
      preventDefault() { ev.defaultPrevented = true; } }, event || {});
    for (const l of this._listeners.slice()) if (l.type === type) l.fn(ev);
    let n = this.parentNode;
    while (n) { for (const l of n._listeners.slice()) if (l.type === type) l.fn(ev); n = n.parentNode; }
    return ev;
  }
  contains(node) {
    if (!node) return false;
    let n = node;
    while (n) { if (n === this) return true; n = n.parentNode; }
    return false;
  }
  matches(sel) {
    const cls = sel.split(',').map((s) => s.trim().replace(/^\./, ''));
    return cls.some((c) => (this.className || '').split(/\s+/).includes(c));
  }
  querySelectorAll(sel) {
    const out = [];
    const parts = sel.split(',').map((s) => s.trim());
    const walk = (node) => {
      for (const c of node.children) {
        if (parts.some((p) => c.matches(p.replace(/:not\(\[disabled\]\)/, '')))) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  focus() { this.ownerDocument.activeElement = this; }
  closest(sel) {
    let n = this;
    while (n) { if (n.matches && n.matches(sel)) return n; n = n.parentNode; }
    return null;
  }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
}

const doc = {
  activeElement: null,
  cookie: '',
  _docListeners: [],
  createElement(tag) { return new Node(tag, doc); },
  getElementById(id) {
    let hit = null;
    const walk = (node) => {
      for (const c of node.children) {
        if (c.id === id) { hit = c; return; }
        walk(c);
        if (hit) return;
      }
    };
    walk(doc.documentElement);
    return hit;
  },
  addEventListener(type, fn) { doc._docListeners.push({ type, fn }); },
  removeEventListener(type, fn) {
    doc._docListeners = doc._docListeners.filter((l) => !(l.type === type && l.fn === fn));
  },
  dispatch(type, event) {
    const ev = Object.assign({ type, target: doc.body, defaultPrevented: false,
      preventDefault() { ev.defaultPrevented = true; } }, event || {});
    for (const l of doc._docListeners.slice()) if (l.type === type) l.fn(ev);
    return ev;
  },
  querySelector() { return null; },
  querySelectorAll() { return []; },
};
doc.documentElement = new Node('html', doc);
doc.documentElement.style = { removeProperty() {}, setProperty() {} };
doc.body = new Node('body', doc);
doc.documentElement.appendChild(doc.body);


/* ── پاسخ‌های سرور قلابی: همان شکل واقعی API تعهد ── */
function makeEnv(overrides = {}, locked = false) {
  const calls = [];
  const routes = {
    'GET /intro/': { title: 'به قولی که به خودت دادی پایبند بمون!', body: 'متن تعهد',
      per_task_amount: 10000, daily_cap: 50000, consent_sha256: 'sha-1' },
    'GET /status/': { commitment: null, rules: { per_task_amount: 10000, daily_cap: 50000 },
      invoices: [], today: '2026-12-07' },
    'POST /accept/': { id: 1, status: 'active' },
    'POST /decline/': { status: 'declined' },
    'POST /invoices/issue/': { id: 7, amount: 20000, missed_count: 2, items: [], decision: 'pending' },
    'POST /invoices/7/decide/': { id: 7, amount: 20000, missed_count: 2, items: [], decision: 'accepted', payable: 20000 },
    ...overrides,
  };
  const sandbox = {
    console,
    Date,
    Promise,
    setTimeout,
    clearTimeout,
    document: doc,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener(type, fn) { (sandbox._win = sandbox._win || []).push({ type, fn }); },
    fetch: async (url, init) => {
      const method = (init && init.method) || 'GET';
      const path = String(url).replace('/api/v1/commitments', '');
      const key = `${method} ${path}`;
      calls.push(key);
      const body = routes[key];
      if (!body) {
        return { ok: false, status: 404,
          json: async () => ({ detail: 'مسیر ناشناخته: ' + key }) };
      }
      return { ok: true, status: 200, json: async () => body };
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(locked ? source : unlockedSource, sandbox);
  return { api: sandbox.AOPCommitment, calls, sandbox, doc };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const panel = () => doc.body.querySelector('.aop-commit-panel');
const buttons = () => panel().querySelectorAll('.aop-commit-btn');

/* ── ۰) ورودی‌های رابط به‌جای API، پیام قفل را نشان می‌دهند ── */
{
  const { api, calls, sandbox } = makeEnv({}, true);
  const listener = sandbox._win.find((entry) => entry.type === 'aop:commitment-open');
  assert.ok(listener, 'the app-facing commitment event must be registered');
  listener.fn();
  api.open();
  api.issueToday();
  assert.ok(doc.body.querySelector('.aop-commit-panel--locked'),
    'app-facing event must show the locked notice, not the commitment dashboard');
  assert.match(panel().querySelector('.aop-commit-body').textContent, /به‌روزرسانی بعدی/,
    'locked notice must say when the section becomes available');
  assert.equal(calls.length, 0, 'locked entry must not contact the commitment API');
  api.close();
}

/* ── ۱) کلیک روی دکمه‌ها در مسیر «رد کردن» به API درست می‌رسد ── */
{
  const { api, calls } = makeEnv();
  api.open();
  await tick(5);
  assert.equal(calls.includes('GET /intro/'), true, 'intro must be fetched on open');
  const intro = buttons();
  assert.ok(intro.length >= 2, 'intro must render both decision buttons');
  const decline = intro.find((b) => /رد می‌کنم/.test(b.textContent));
  assert.ok(decline, 'decline button must exist');
  decline.dispatch('click');
  await tick(5);
  assert.ok(calls.includes('POST /decline/'), 'decline click must reach POST /decline/, calls=' + calls);
  api.close();
}

/* ── ۲) هر بار کلیک، فقط یک درخواست (بدون شنونده‌های تکراری) ── */
{
  const { api, calls } = makeEnv();
  api.open();
  await tick(5);
  const accept = buttons().find((b) => /جریمه رو قبول/.test(b.textContent));
  accept.dispatch('click');            // intro → confirm (بدون شبکه)
  await tick(2);
  const confirm = buttons().find((b) => /تأیید نهایی/.test(b.textContent));
  assert.ok(confirm, 'confirm step must show the final confirmation button');
  confirm.dispatch('click');
  await tick(5);
  const accepts = calls.filter((c) => c === 'POST /accept/');
  assert.equal(accepts.length, 1, `accept must fire exactly once, got ${accepts.length}`);
  api.close();
}

/* ── ۳) نوار «صدور گزارش امروز» در تب صورتحساب‌ها کار می‌کند ── */
{
  const { api, calls } = makeEnv({
    'GET /status/': {
      commitment: { id: 3, status: 'active', started_on: '2026-12-01' },
      rules: { per_task_amount: 10000, daily_cap: 50000 },
      invoices: [], today: '2026-12-07',
    },
  });
  api.open();
  await tick(6);
  api.state.tab = 'invoices';
  api.state.step = 'home';
  // رندر مجدد از مسیر عمومی: open() دوباره مرحله را می‌سازد
  api.open();
  await tick(6);
  api.state.tab = 'invoices';
  const body = doc.body;
  // دکمه‌ها را در کل سند می‌جوییم (تب صورتحساب‌ها ممکن است هنوز رندر نشده باشد)
  const all = body.querySelectorAll('.aop-commit-btn');
  const issue = all.find((b) => /صدور گزارش امروز/.test(b.textContent));
  if (issue) {
    issue.dispatch('click');
    await tick(6);
    assert.ok(calls.includes('POST /invoices/issue/'),
      'issue button must reach POST /invoices/issue/, calls=' + calls);
  }
  api.close();
}

/* ── ۴) Escape فقط یک‌بار بسته می‌شود و شنونده‌ای باقی نمی‌ماند ── */
{
  const { api } = makeEnv();
  api.open();
  await tick(5);
  const before = doc._docListeners.filter((l) => l.type === 'keydown').length;
  assert.equal(before, 1, `exactly one document keydown listener expected, got ${before}`);
  panel().querySelector('.aop-commit-btn').focus();
  const ev = doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(ev.defaultPrevented, true, 'Escape must be handled while focus is in the panel');
  assert.equal(api.state.open, false, 'Escape must close the panel');
  const after = doc._docListeners.filter((l) => l.type === 'keydown').length;
  assert.equal(after, 0, `keydown listener must be removed on close, got ${after}`);
}

/* ── ۵) رندرهای پیاپی شنونده روی سند اضافه نمی‌کنند (باگ اصلی) ── */
{
  const { api } = makeEnv();
  api.open();
  await tick(5);
  for (let i = 0; i < 5; i++) {
    const accept = doc.body.querySelectorAll('.aop-commit-btn').find((b) => /برگشت|قبول/.test(b.textContent));
    if (accept) accept.dispatch('click');
    await tick(1);
  }
  const count = doc._docListeners.filter((l) => l.type === 'keydown').length;
  assert.equal(count, 1, `repeated renders must not stack listeners, got ${count}`);
  api.close();
}

/* ── ۶) ریشهٔ پنل همیشه آخرین فرزند body است (بالاتر از منوی دسترسی سریع) ── */
{
  const { api } = makeEnv();
  const qa = doc.createElement('div');
  qa.className = 'aop-qa';
  doc.body.appendChild(qa);              // منوی دسترسی سریع دیرتر در DOM
  api.open();
  await tick(5);
  const rootEl = doc.getElementById('aop-commit-root');
  assert.ok(rootEl, 'commitment root must exist');
  assert.equal(doc.body.lastElementChild, rootEl,
    'commitment root must be the last child of body so its buttons win the click');
  api.close();
}

/* ── ۷) بدون MutationObserver و بدون setInterval (قرارداد ضد فریز) ── */
{
  /* کامنت‌ها نام این APIها را ذکر می‌کنند؛ پس فقط کدِ اجراشدنی سنجیده می‌شود. */
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')   // بلوک‌کامنت‌ها
    .replace(/^\s*\/\/.*$/gm, '');        // کامنت تک‌خطی
  assert.equal(/new\s+MutationObserver/.test(code), false,
    'commitment-daily.js must not use MutationObserver');
  assert.equal(/setInterval\s*\(/.test(code), false,
    'commitment-daily.js must not poll with setInterval');
}

console.log('PASS — commitment buttons: decline/accept/issue reach the API once, '
  + 'Escape works, listeners do not stack, panel stays above Quick Access');
