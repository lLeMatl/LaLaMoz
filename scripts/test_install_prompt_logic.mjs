/* Install prompt (v3): offers installation 30 s after signup, and the native
 * browser prompt is raised only from the user's click.
 * Pure Node: a small DOM/window stub runs the real assets/js/install-prompt.js, so the
 * timing/consent contract is tested even where Chromium cannot be downloaded
 * (scripts/test_install_prompt.mjs keeps the real-browser layout check).
 */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile('assets/js/install-prompt.js', 'utf8');
const css = await readFile('assets/css/app.css', 'utf8');
const uiCss = await readFile('assets/css/install-prompt.css', 'utf8');

function makeStore() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

/* ── Minimal DOM (attributes, children, listeners, innerHTML parsing) ── */
function el(tag) {
  const node = {
    _inner: '',
    tagName: String(tag).toUpperCase(),
    children: [],
    attributes: {},
    listeners: {},
    textContent: '',
    hidden: false,
    disabled: false,
    open: false,
    tabIndex: 0,
    isConnected: true,
    classList: {_s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); }},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; },
    removeAttribute(k) { delete this.attributes[k]; },
    appendChild(child) { this.children.push(child); return child; },
    remove() { this.removed = true; this.isConnected = false; },
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    focus() { doc.activeElement = this; },
    querySelector(sel) { return find(this, sel); },
    querySelectorAll(sel) { return all(this, sel); },
    get textContent() {
      if (this._text !== undefined) return this._text;
      return this.children.map((c) => (c.textContent || '')).join('');
    },
    set textContent(value) {
      /* An empty string clears the node but keeps future children readable. */
      this._text = String(value) === '' ? undefined : String(value);
      this.children = [];
    },
    get innerHTML() { return this._inner; },
    set innerHTML(html) { this._inner = html; this.children = []; this._text = undefined; parse(html, this); },
    showModal() { this.open = true; },
    close() {
      this.open = false;
      (this.listeners.close || []).forEach((f) => f({type: 'close'}));
    },
    fire(type, event) {
      const ev = event || {type, target: this, preventDefault() {}, stopPropagation() {}};
      const handler = this['on' + type];
      if (typeof handler === 'function') handler(ev);
      (this.listeners[type] || []).forEach((f) => f(ev));
    },
  };
  return node;
}

function parse(html, root) {
  const stack = [root];
  const re = /<\/?([a-zA-Z0-9]+)((?:\s+[^>]*?)?)\/?>/g;
  let m;
  while ((m = re.exec(html))) {
    const [raw, tag] = m;
    if (raw.startsWith('</')) { if (stack.length > 1) stack.pop(); continue; }
    const node = el(tag);
    for (const attr of m[2].matchAll(/([a-zA-Z0-9-]+)(?:="([^"]*)")?/g)) {
      if (!attr[1]) continue;
      node.setAttribute(attr[1], attr[2] === undefined ? '' : attr[2]);
      if (attr[1] === 'class' && attr[2]) attr[2].split(/\s+/).forEach((c) => c && node.classList.add(c));
    }
    stack[stack.length - 1].children.push(node);
    if (!raw.endsWith('/>') && !['br', 'img', 'input'].includes(tag.toLowerCase())) stack.push(node);
  }
  return root;
}

function match(node, sel) {
  if (sel.startsWith('[')) {
    const m = sel.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
    if (!m) return false;
    const [, name, value] = m;
    if (!(name in node.attributes)) return false;
    return value === undefined ? true : node.attributes[name] === value;
  }
  if (sel.startsWith('#')) return node.attributes.id === sel.slice(1);
  if (sel.startsWith('.')) return node.classList.contains(sel.slice(1));
  return node.tagName === sel.toUpperCase();
}
function find(root, sel) {
  for (const child of root.children || []) {
    if (!child.attributes) continue;
    if (match(child, sel)) return child;
    const deep = find(child, sel);
    if (deep) return deep;
  }
  return null;
}
function all(root, sel) {
  const out = [];
  for (const child of root.children || []) {
    if (!child.attributes) { out.push(...all(child, sel)); continue; }
    if (match(child, sel)) out.push(child);
    out.push(...all(child, sel));
  }
  return out;
}

let doc; /* shared handle for focus() bookkeeping */

/* One page load: fresh window/document, shared storage (a real reload). */
function load({session = makeStore(), local = makeStore(), shell = 'main', standalone = false, ua, settle = true} = {}) {
  const body = el('body');
  body.setAttribute('data-aop-shell', shell);
  doc = {
    body,
    documentElement: el('html'),
    activeElement: body,
    readyState: 'complete',
    hidden: false,
    listeners: {},
    createElement: (tag) => el(tag),
    createTextNode: (text) => ({nodeType: 3, textContent: String(text), children: []}),
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    querySelector(sel) {
      if (sel.includes(',')) return sel.split(',').map((s) => this.querySelector(s.trim())).find(Boolean) || null;
      return find(this.body, sel);
    },
    querySelectorAll(sel) {
      /* Minimal support for the comma-separated list used by the overlay guard. */
      if (sel.includes(',')) {
        const out = [];
        for (const part of sel.split(',')) {
          const clean = part.trim().replace(/:not\((\[[^\]]*\])\)/, '');
          out.push(...all(this.body, clean).filter((n) => !/:not\(\[hidden\]\)/.test(part) || !n.hidden));
        }
        return out;
      }
      return all(this.body, sel);
    },
    dispatchEvent(ev) { (this.listeners[ev.type] || []).forEach((f) => f(ev)); return true; },
  };
  const clock = {base: Date.now(), shift: 0};
  const win = {
    document: doc,
    navigator: {
      userAgent: ua || 'Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile Safari/537.36',
      maxTouchPoints: 0,
    },
    sessionStorage: session,
    localStorage: local,
    HTMLDialogElement: function () {},
    Event: class {constructor(type) { this.type = type;}},
    CustomEvent: class {constructor(type) { this.type = type;}},
    listeners: {},
    intervalFns: [],
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    dispatchEvent(ev) { (this.listeners[ev.type] || []).forEach((f) => f(ev)); return true; },
    setInterval(fn) { this.intervalFns.push(fn); return this.intervalFns.length; },
    setTimeout(fn) { return 0 * fn; },
    clearInterval() {},
    clearTimeout() {},
    matchMedia: (q) => ({matches: standalone && q.includes('standalone'), media: q}),
  };
  const realNow = Date.now;
  Date.now = () => realNow() + clock.shift;
  const ctx0 = {clock};
  win.window = win;
  win.self = win;
  const ctx = vm.createContext({...win, window: win, document: doc, navigator: win.navigator,
    sessionStorage: session, localStorage: local,
    setInterval: win.setInterval.bind(win), setTimeout: win.setTimeout.bind(win),
    clearInterval: win.clearInterval, clearTimeout: win.clearTimeout,
    matchMedia: win.matchMedia, console, Date});
  vm.runInContext(source, ctx, {filename: 'install-prompt.js'});
  const tick = () => win.intervalFns.forEach((f) => f());
  const shift = (ms) => { clock.shift += ms; };
  /* A page that has been open for a few seconds (the settle window has passed). */
  if (settle) shift(6000);
  return {
    shift,
    session, local, win, doc, tick,
    api: () => vm.runInContext('window.AOPInstall', ctx),

    dialogs: () => all(doc.body, 'dialog').filter((d) => !d.removed),
    signedIn: () => win.dispatchEvent({type: 'aop:auth-signed-in'}),
    deferredEvent: (outcome) => win.dispatchEvent(Object.assign(new win.Event('beforeinstallprompt', {cancelable: true}), {
      preventDefault() { this.defaultPrevented = true; },
      prompt() { win.__prompts = (win.__prompts || 0) + 1; return Promise.resolve(); },
      userChoice: Promise.resolve({outcome}),
    })),
    prompts: () => win.__prompts || 0,
  };
}

const now = () => Date.now();

/* ── 1) Nothing is offered before signup, even after a long visit ── */
{
  const page = load();
  assert.equal(typeof page.api().open, 'function', 'AOPInstall is exposed');
  assert.equal(page.api().delayMs(), 30000, 'the post-signup delay is 30 s');
  page.tick();
  assert.equal(page.dialogs().length, 0, 'no install card before signup');
  page.local.setItem('aop.install.seen.v1', '99999');
  page.tick();
  assert.equal(page.dialogs().length, 0, 'an unregistered guest is not asked at 30 s');
}

/* ── 2) Signup arms the clock; the modal comes 30 s later, exactly once ── */
{
  const page = load();
  page.signedIn();
  page.tick();
  assert.equal(page.dialogs().length, 0, 'nothing immediately after signup');
  assert.ok(page.local.getItem('aop.install.invited-at.v1'), 'the signup time is stored');
  page.local.setItem('aop.install.invited-at.v1', String(now() - 29000));
  page.tick();
  assert.equal(page.dialogs().length, 0, '29 s is still too early');
  page.local.setItem('aop.install.invited-at.v1', String(now() - 30001));
  page.tick();
  const dialog = page.dialogs()[0];
  assert.ok(dialog && dialog.open, 'the modal opens 30 s after signup');
  assert.equal(page.session.getItem('aop.install.shown.v1'), '1', 'one automatic offer per session');
  page.tick();
  assert.equal(page.dialogs().length, 1, 'the modal is not stacked');

  /* ── 3) Without a browser install event: honest guidance, no fake shortcut ── */
  assert.equal(dialog.getAttribute('data-ready'), '0');
  const help = dialog.querySelector('[data-help]');
  assert.equal(help.hidden, false, 'browser guidance replaces the dead button');
  assert.match(help.textContent, /Install and create shortcut/);
  assert.equal(dialog.querySelector('[data-install]').disabled, true);
  assert.match(dialog.querySelector('[data-message]').textContent, /مرورگرت/);

  /* ── 4) The native prompt is raised only from the click, and only once ── */
  page.deferredEvent('accepted');
  page.tick();
  assert.equal(dialog.getAttribute('data-ready'), '1', 'ready once the browser allows it');
  assert.equal(page.prompts(), 0, 'nothing is prompted without a click');
  dialog.querySelector('[data-install]').fire('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(page.prompts(), 1, 'prompt() runs from the click');
  assert.equal(page.api().state().installed, true, 'an accepted install is remembered');
  assert.equal(page.dialogs().length, 0, 'the modal closes after acceptance');

  /* The manual entry still opens, but only to say «همین حالا نصب است» — never to
     pretend it can install a second time. */
  page.api().open();
  const revoke = page.dialogs()[0];
  assert.ok(revoke, 'manual entry stays available after install');
  assert.equal(revoke.querySelector('[data-revoke]').hidden, false, 'install state is explained');
  assert.equal(revoke.getAttribute('data-ready'), '0', 'no second install attempt');
  revoke.querySelector('[data-later]').fire('click');
}

/* ── 5) Dismissing the browser dialog closes our modal for this session ── */
{
  const page = load();
  page.signedIn();
  page.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  page.tick();
  page.deferredEvent('dismissed');
  page.dialogs()[0].querySelector('[data-install]').fire('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(page.prompts(), 1, 'the browser prompt was raised');
  assert.equal(page.dialogs().length, 0, '«رد» در پنجرهٔ مرورگر = فعلاً نه');
  page.tick();
  assert.equal(page.dialogs().length, 0, 'not asked again in the same session');
}

/* ── 6) «فعلاً نه» and manual entry from the quick-access panel ── */
{
  const page = load();
  page.signedIn();
  page.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  page.tick();
  page.dialogs()[0].querySelector('[data-later]').fire('click');
  assert.equal(page.dialogs().length, 0, 'the later button closes the offer');
  page.tick();
  assert.equal(page.dialogs().length, 0, 'the session cap holds');

  /* A new session may offer once (the install was never completed). */
  const next = load({session: makeStore(), local: page.local});
  next.signedIn();
  next.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  next.tick();
  assert.equal(next.dialogs().length, 1, 'a later session is offered once');

  /* The manual entry point always works, even inside the same session. */
  next.api().open();
  assert.equal(next.dialogs().length, 1, 'manual open works');
  assert.equal(next.dialogs()[0].querySelector('[data-never]').hidden, true, 'no «never» in manual mode');
  next.dialogs()[0].querySelector('[data-later]').fire('click');

  /* «دیگر نشانم نده» is honoured for the rest of the release. */
  next.api().open();
  next.api().dismissForever();
  assert.equal(next.api().state().optedOut, true);
  next.session.removeItem('aop.install.shown.v1');
  next.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  next.tick();
  assert.equal(next.dialogs().length, 0, 'opt-out beats the timer');
}

/* ── 6b) Rejecting the browser's own dialog is remembered as «not now» ── */
{
  const page = load();
  page.signedIn();
  page.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  page.tick();
  page.deferredEvent('dismissed');
  page.dialogs()[0].querySelector('[data-install]').fire('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(page.prompts(), 1, 'the browser dialog was raised');
  assert.ok(page.local.getItem('aop.install.dismissed.v1'), 'the dismissal is recorded');
  const later = load({session: makeStore(), local: page.local});
  later.signedIn();
  later.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  later.tick();
  assert.equal(later.dialogs().length, 0, 'a dismissed install is not re-nagged next time');
  later.api().open();
  assert.equal(later.dialogs().length, 1, 'but the manual entry still opens');
}

/* ── 7) Onboarding shell: no automatic card, manual install button still works ── */
{
  const page = load({shell: 'entry'});
  page.signedIn();
  page.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  page.tick();
  assert.equal(page.dialogs().length, 0, 'no modal over the onboarding/video flow');
  page.api().open();
  assert.equal(page.dialogs().length, 1, 'the entry-page install button works');
}

/* ── 8) Installed app (standalone) never asks ── */
{
  const page = load({standalone: true});
  page.signedIn();
  page.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  page.tick();
  page.api().open();
  assert.equal(page.api().state().installed, true);
  assert.equal(page.dialogs().length, 0, 'a standalone app never offers installation');
}

/* ── 9) A modal already on screen wins (site tour / first-run boot) ── */
{
  const page = load();
  page.signedIn();
  page.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  const boot = el('div');
  boot.setAttribute('id', 'aop-boot');
  page.doc.body.appendChild(boot);
  page.tick();
  assert.equal(page.dialogs().length, 0, 'deferred while the first-run layer is up');
  boot.remove();
  page.doc.body.children = page.doc.body.children.filter((c) => c !== boot);
  page.tick();
  assert.equal(page.dialogs().length, 1, 'offered as soon as the screen is free');
}

/* ── 9a) The fullscreen gate blocks the offer only while it is really visible ──
 * Regression: the gate stays in the DOM after «ادامه بدون تمام‌صفحه» with no
 * [hidden] attribute, so the old `#aop-fullscreen-gate:not([hidden])` check kept
 * the card from ever appearing for a real user. */
{
  const page = load();
  page.signedIn();
  page.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  const gate = el('div');
  gate.setAttribute('id', 'aop-fullscreen-gate');
  page.doc.body.appendChild(gate);
  page.tick();
  assert.equal(page.dialogs().length, 0, 'the fullscreen gate wins while it is up');
  /* The user pressed «ادامه بدون تمام‌صفحه»: element stays, only display:none. */
  gate.isConnected = false;
  gate.getClientRects = () => [];
  page.tick();
  assert.equal(page.dialogs().length, 1, 'a dismissed gate no longer blocks the offer');
}

/* ── 9b) No jump right after the dashboard loads (3 min in onboarding, then 30 s) ── */
{
  const page = load({settle: false});
  /* The signup happened before this page opened (e.g. in the onboarding tab). */
  page.signedIn();
  page.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  page.tick();
  page.tick();
  assert.equal(page.dialogs().length, 0, 'no card in the first seconds after load');
  page.shift(6000);
  page.tick();
  assert.equal(page.dialogs().length, 1, 'the card waits for the page to settle');
}

/* ── 10) The redesigned card: real markup + one stylesheet shared by both pages ── */
assert.match(uiCss, /\.aop-install-help \{/, 'help style');
assert.match(uiCss, /\.aop-install-never \{/, '«never» style');
assert.match(uiCss, /\.aop-install-dialog\[data-ready="0"\] \[data-install\] \{/, 'no dead install button');
{
  /* The dialog used to be styled only by app.css, so aop-entry.html rendered it
   * completely unstyled. Its rules now live in install-prompt.css, loaded by both. */
  assert.match(uiCss, /^\.aop-install-dialog \{/m, 'dialog geometry lives in the shared file');
  assert.match(uiCss, /^\.aop-install-dialog h2 \{/m, 'title styling lives in the shared file');
  const entryHtml = await readFile('aop-entry.html', 'utf8');
  const indexHtml = await readFile('index.html', 'utf8');
  for (const [name, html] of [['aop-entry.html', entryHtml], ['index.html', indexHtml]]) {
    assert.match(html, /install-prompt\.css/, `${name} loads the shared install styles`);
    assert.match(html, /install-prompt\.js\?v=\d+/, `${name} loads the install module`);
  }
  /* No duplicated dialog geometry left in app.css. */
  assert.doesNotMatch(css, /\.aop-install-dialog\{box-sizing/, 'app.css no longer duplicates the card');
  assert.doesNotMatch(css, /data-never/, 'no orphan install styles left in app.css');

  const page = load({shell: 'entry'});
  page.api().open();
  const dialog = page.dialogs()[0];
  assert.ok(dialog.querySelector('h2'), 'the card has a heading');
  assert.ok(dialog.querySelector('[data-install]'), 'the card has an install action');
  assert.ok(dialog.querySelector('[data-later]'), 'the card has a decline action');
  const steps = all(dialog, 'LI');
  assert.ok(steps.length >= 2, 'the manual guide is a numbered step list');
  assert.match(dialog.querySelector('[data-help]').textContent, /Install and create shortcut/);
}

/* ── 11) Diagnostics: the module explains why the card has not appeared ── */
{
  const page = load();
  const before = page.api().debug();
  assert.equal(before.delayMs, 30000, 'the delay is part of the diagnosis');
  assert.ok(before.blockedBy.includes('no-signup-time'), 'a guest is reported as such');
  page.signedIn();
  page.local.setItem('aop.install.invited-at.v1', String(now() - 31000));
  const after = page.api().debug();
  assert.equal(after.blockedBy.length, 0, 'nothing blocks an eligible signed-up user');
  assert.equal(after.msUntilOffer, 0, 'the delay has elapsed');
  page.api().dismissForever();
  assert.ok(page.api().debug().blockedBy.some((b) => b.startsWith('opted-out')), 'opt-out is reported');
}

console.log('PASS install-prompt: 30 s after signup, one offer per session, click-only native prompt, guidance fallback, opt-out, onboarding/standalone/boot guards');
