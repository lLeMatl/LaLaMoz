/*
 * Security guard — policy unit tests (no browser required).
 *
 * Loads assets/js/security-guard.js into a vm context with a minimal window stub
 * and asserts the decisions it makes for navigation, pop-ups, resources, clicks,
 * document.write, service workers and injected nodes. Real-browser behaviour is
 * covered separately by scripts/test_security_browser.mjs (skipped when puppeteer
 * is unavailable) and by scripts/audit_security.py (static policy gate).
 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'security-guard.js'), 'utf8');
const ORIGIN = 'https://aop.test';
const PAGE = ORIGIN + '/app/index.html';

let assertions = 0;
function check(label, fn) {
  fn();
  assertions += 1;
  assert.ok(true, label);
}

function makeNode(tag, attrs) {
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    isConnected: true,
    childElementCount: 0,
    parentNode: null,
    attributes: Object.assign({}, attrs || {}),
    removed: false,
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name); },
    getAttribute(name) { return this.hasAttribute(name) ? String(this.attributes[name]) : null; },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    removeAttribute(name) { delete this.attributes[name]; },
    querySelectorAll() { return []; },
    remove() { this.removed = true; },
  };
  node.parentNode = { removeChild(child) { child.removed = true; } };
  return node;
}

function makeDocument(extra) {
  const listeners = Object.create(null);
  const doc = {
    readyState: 'complete',
    baseURI: PAGE,
    documentElement: makeNode('HTML'),
    write() { throw new Error('document.write must be replaced by the guard'); },
    writeln() { throw new Error('document.writeln must be replaced by the guard'); },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    dispatchEvent(ev) { (listeners[ev.type] || []).forEach((fn) => fn(ev)); return true; },
    __fire(type, ev) { (listeners[type] || []).slice().forEach((fn) => fn(ev)); },
  };
  Object.assign(doc, extra || {});
  return doc;
}

function makeWindow(doc) {
  const win = {
    location: { href: PAGE, origin: ORIGIN, protocol: 'https:', host: 'aop.test', hostname: 'aop.test' },
    document: doc,
    navigator: { serviceWorker: { register: () => Promise.resolve('registered') } },
    CustomEvent: globalThis.CustomEvent,
    console: { warn() {} },
    warnings: [],
  };
  win.console.warn = (msg) => win.warnings.push(String(msg));
  win.open = () => ({ opened: true });
  return win;
}

function load(doc, win) {
  const sandbox = {
    window: win,
    URL,
    Promise,
    CustomEvent: globalThis.CustomEvent,
    console: win.console,
    setTimeout,
    clearTimeout,
    Date,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: 'security-guard.js' });
  return { api: win.AOPSecurity, sandbox };
}

/* ------------------------------------------------------------------ scenario 1 */

const doc = makeDocument();
const win = makeWindow(doc);
const { api } = load(doc, win);

check('guard installs and exposes its API', () => {
  assert.equal(typeof api, 'object');
  assert.equal(api.version, 1);
  assert.equal(typeof api.classifyNavigation, 'function');
  assert.equal(typeof api.classifyPopup, 'function');
  assert.equal(typeof api.classifyResource, 'function');
  assert.equal(api.policy.popupOrigins.length, 0, 'no pop-up origin is allowlisted');
  assert.equal(api.policy.scriptOrigins.length, 0, 'no third-party script origin is allowlisted');
});

check('same-document and same-origin navigation stay allowed', () => {
  assert.equal(api.classifyNavigation('#/workout').allow, true);
  assert.equal(api.classifyNavigation('./index.html').allow, true);
  assert.equal(api.classifyNavigation('./aop-entry.html?fresh=1#goal').allow, true);
  assert.equal(api.classifyNavigation('assets/data/workout-core.js').allow, true);
  assert.equal(api.classifyNavigation(ORIGIN + '/app/index.html#/health').allow, true);
  assert.equal(api.classifyNavigation('?skip-entry=1').allow, true);
});

check('off-origin navigation is refused', () => {
  for (const href of [
    'https://evil.example/',
    'http://aop.test.evil.example/x',   // lookalike host
    'https://aop.test@evil.example/x',  // credentials trick
    '//evil.example/x',                 // scheme-relative
    'HTTPS://EVIL.EXAMPLE/x',
  ]) {
    const res = api.classifyNavigation(href);
    assert.equal(res.allow, false, href + ' must be refused');
  }
});

check('script and data URLs are refused', () => {
  assert.equal(api.classifyNavigation('javascript:alert(1)').allow, false);
  assert.equal(api.classifyNavigation('JaVaScRiPt:alert(1)').allow, false);
  assert.equal(api.classifyNavigation('java\tscript:alert(1)').allow, false);
  assert.equal(api.classifyNavigation('data:text/html;base64,PHNjcmlwdD4=').allow, false);
  assert.equal(api.classifyNavigation('vbscript:msgbox(1)').allow, false);
  assert.equal(api.classifyNavigation('mailto:someone@example.com').allow, false);
  assert.equal(api.classifyNavigation('tel:+31000000000').allow, false);
  assert.equal(api.classifyNavigation('').allow, false);
  assert.equal(api.classifyNavigation(null).allow, false);
});

check('generated downloads remain allowed, blob navigation does not', () => {
  assert.equal(api.classifyNavigation('./assets/aop-report.csv').allow, true);
  assert.equal(api.classifyNavigation('blob:' + ORIGIN + '/1b2c', {}).allow, false);
  assert.equal(api.classifyNavigation('blob:' + ORIGIN + '/1b2c', { download: true }).allow, true);
  assert.equal(api.classifyNavigation('data:text/csv,a%2Cb', { download: true }).allow, true);
});

check('Android guidance intent is allowed only for this host with a same-origin fallback', () => {
  const ok = 'intent://aop.test/app/index.html#Intent;scheme=https;package=com.android.chrome;' +
    'S.browser_fallback_url=' + encodeURIComponent(ORIGIN + '/app/index.html') + ';end';
  assert.equal(api.classifyNavigation(ok).allow, true);
  const foreignFallback = ok.replace(encodeURIComponent(ORIGIN + '/app/index.html'), encodeURIComponent('https://evil.example/'));
  assert.equal(api.classifyNavigation(foreignFallback).allow, false);
  const foreignHost = ok.replace('aop.test', 'evil.example');
  assert.equal(api.classifyNavigation(foreignHost).allow, false);
});

check('pop-ups need a user gesture and a same-origin target', () => {
  assert.equal(api.classifyPopup('./index.html', {}).allow, false);
  assert.equal(api.classifyPopup('./index.html', { trustedGesture: true }).allow, true);
  assert.equal(api.classifyPopup('https://evil.example/', { trustedGesture: true }).allow, false);
  assert.equal(api.classifyPopup('', { trustedGesture: true }).allow, false);
  assert.equal(api.classifyPopup('about:blank', { trustedGesture: true }).allow, false);
  assert.equal(api.classifyPopup('javascript:alert(1)', { trustedGesture: true }).allow, false);
});

check('resource policy: first-party and generated manifest only', () => {
  assert.equal(api.classifyResource('./assets/js/app.js?v=65', 'script').allow, true);
  assert.equal(api.classifyResource('./assets/data/workout-core.js', 'script').allow, true);
  assert.equal(api.classifyResource('https://cdn.example/lib.js', 'script').allow, false);
  assert.equal(api.classifyResource('https://fonts.example/font.woff2', 'font').allow, false);
  assert.equal(api.classifyResource('blob:' + ORIGIN + '/manifest', 'manifest').allow, true);
  assert.equal(api.classifyResource('blob:' + ORIGIN + '/x.js', 'script').allow, false);
  assert.equal(api.classifyResource('https://www.youtube.com/embed/x', 'frame').allow, false);
  assert.equal(api.classifyResource('data:text/html,<b>x</b>', 'frame').allow, false);
});

check('window.open is guarded in both directions', () => {
  assert.equal(win.open('https://evil.example/'), null, 'external popup must be refused');
  assert.equal(win.open(''), null, 'blank popup must be refused');
  assert.equal(win.open('./index.html'), null, 'popup without a user gesture must be refused');
  // A real gesture on the page allows an explicit, same-origin window.
  doc.__fire('pointerdown', { type: 'pointerdown', target: makeNode('BUTTON') });
  const opened = win.open('./index.html');
  assert.deepEqual(opened, { opened: true });
  assert.equal(api.report().blocked.length >= 3, true);
});

check('document.write / writeln are neutralised and logged', () => {
  assert.equal(doc.write('<script>alert(1)</script>'), undefined);
  assert.equal(doc.writeln('<b>x</b>'), undefined);
  assert.ok(api.report().blocked.some((e) => e.kind === 'document-write'));
});

check('a click on an off-origin link is cancelled before it navigates', () => {
  const evil = makeNode('A', { href: 'https://evil.example/promo', target: '_blank' });
  const ev = { type: 'click', target: evil, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  doc.__fire('click', ev);
  assert.equal(ev.defaultPrevented, true);
  assert.match(api.report().blocked[api.report().blocked.length - 1].detail, /external-navigation/);
  assert.equal(evil.getAttribute('rel'), 'noopener noreferrer', 'hardened rel on the same anchor');

  const local = makeNode('A', { href: '#/quests' });
  const ok = { type: 'click', target: local, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  doc.__fire('click', ok);
  assert.equal(ok.defaultPrevented, false, 'internal navigation must survive');
});

check('pinned eNamad trust-seal link is allowed without noreferrer, while spoofed URLs/popups/forms stay blocked', () => {
  const ENAMAD_URL = 'https://trustseal.enamad.ir/?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY';
  const seal = makeNode('A', { href: ENAMAD_URL, target: '_blank', referrerpolicy: 'origin' });
  const ev = { type: 'click', target: seal, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  doc.__fire('click', ev);
  assert.equal(ev.defaultPrevented, false, 'direct click on pinned eNamad anchor must be permitted');
  const relTokens = String(seal.getAttribute('rel') || '').split(/\s+/).filter(Boolean);
  assert.ok(relTokens.includes('noopener'), 'eNamad anchor must still receive rel=noopener');
  assert.ok(!relTokens.includes('noreferrer'), 'eNamad anchor must NOT receive rel=noreferrer (breaks referrerpolicy=origin)');

  /* Without referrerpolicy=origin, even the exact URL gets hardened with noreferrer. */
  const noRef = makeNode('A', { href: ENAMAD_URL, target: '_blank' });
  doc.__fire('click', { type: 'click', target: noRef, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
  assert.equal(noRef.getAttribute('rel'), 'noopener noreferrer');

  /* Other paths/codes on trustseal.enamad.ir and lookalike hosts stay blocked. */
  for (const bad of [
    'https://trustseal.enamad.ir/?id=9122725&Code=WRONG',
    'https://trustseal.enamad.ir/?id=9999999&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY',
    'https://trustseal.enamad.ir/logo.aspx?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY',
    'https://trustseal.enamad.ir.evil.example/?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY',
    'http://trustseal.enamad.ir/?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY',
  ]) {
    assert.equal(api.classifyNavigation(bad, { link: true }).allow, false, bad + ' must stay blocked');
  }

  /* window.open() and <form action> remain blocked even for the exact eNamad URL. */
  assert.equal(api.classifyNavigation(ENAMAD_URL, {}).allow, false, 'non-link navigation must stay blocked');
  assert.equal(api.classifyPopup(ENAMAD_URL, { trustedGesture: true }).allow, false, 'popup to eNamad must stay blocked');
  const form = makeNode('FORM', { action: ENAMAD_URL, method: 'post' });
  const fev = { type: 'submit', target: form, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  doc.__fire('submit', fev);
  assert.equal(fev.defaultPrevented, true, 'form submission to eNamad must stay blocked');
  assert.equal(api.report().policy.popupOrigins.length, 0);
  assert.equal(api.report().policy.scriptOrigins.length, 0);
  assert.equal(api.report().policy.frameOrigins.length, 0);
  assert.equal(api.report().policy.trustedExternalLinks.length, 1);
  assert.equal(api.report().policy.trustedExternalLinks[0], ENAMAD_URL);
});

check('an off-origin form action is cancelled', () => {
  const form = makeNode('FORM', { action: 'https://evil.example/collect', method: 'post' });
  const ev = { type: 'submit', target: form, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  doc.__fire('submit', ev);
  assert.equal(ev.defaultPrevented, true);
});

let swBlocked = null;
let swAllowed = null;
check('service-worker registration is limited to this origin', () => {
  const hostile = win.navigator.serviceWorker.register('https://evil.example/sw.js');
  hostile.catch((err) => { swBlocked = err; });
  const local = win.navigator.serviceWorker.register('./sw.js');
  local.then((value) => { swAllowed = value; });
  assert.equal(typeof hostile.then, 'function');
});

/* ------------------------------------------------------------------ scenario 2 */

const removedScript = makeNode('SCRIPT', { src: 'https://cdn.example/ads.js' });
const removedFrame = makeNode('IFRAME', { src: 'https://ads.example/frame' });
const removedRefresh = makeNode('META', { 'http-equiv': 'refresh', content: '0;url=https://evil.example' });
const keptScript = makeNode('SCRIPT', { src: './assets/data/workout-core.js' });
const keptStyles = makeNode('LINK', { rel: 'stylesheet', href: './assets/css/app.css' });
const doc2 = makeDocument();
doc2.documentElement.childElementCount = 1;
doc2.documentElement.querySelectorAll = () => [removedScript, removedFrame, removedRefresh, keptScript, keptStyles];
const win2 = makeWindow(doc2);
load(doc2, win2);

check('injected frames, cross-origin scripts and meta refresh are removed on sight', () => {
  assert.equal(removedScript.removed, true);
  assert.equal(removedFrame.removed, true);
  assert.equal(removedRefresh.removed, true);
  assert.equal(keptScript.removed, false, 'first-party data chunk must stay');
  assert.equal(keptStyles.removed, false, 'first-party stylesheet must stay');
  const kinds = win2.AOPSecurity.report().blocked.map((e) => e.kind);
  assert.ok(kinds.includes('script-injection'));
  assert.ok(kinds.includes('embedded-content'));
  assert.ok(kinds.includes('meta-refresh'));
});

check('the guard never throws when it blocks something', () => {
  assert.equal(win2.AOPSecurity.classifyNavigation(undefined).allow, false);
  assert.equal(win2.AOPSecurity.classifyResource(null, 'script').allow, false);
  assert.equal(win2.AOPSecurity.classifyPopup(undefined, {}).allow, false);
});

/* ------------------------------------------------------------------ scenario 3 */

const batchFrame = makeNode('IFRAME', { src: 'https://ads.example/batch' });
const batchParent = makeNode('DIV');
batchParent.childElementCount = 1;
batchParent.querySelectorAll = () => [batchFrame];
const batchChild = makeNode('SPAN');
const doc3 = makeDocument();
const win3 = makeWindow(doc3);
class FakeObserver {
  constructor(cb) { this.cb = cb; this.records = []; }
  observe() {}
  disconnect() {}
  take(records) { this.cb(records, this); }
}
win3.MutationObserver = FakeObserver;
load(doc3, win3);
check('runtime insertion of a subtree containing a frame is removed', () => {
  const observer = win3.AOPSecurity.observer;
  assert.ok(observer instanceof FakeObserver, 'observer installed');
  observer.take([{ addedNodes: [batchParent, batchChild] }]);
  assert.equal(batchFrame.removed, true);
  assert.equal(batchChild.removed, false);
});

setImmediate(() => {
  assert.ok(swBlocked, 'off-origin service worker registration must reject');
  assert.match(String(swBlocked.message), /AOP security policy/);
  assert.equal(swAllowed, 'registered', 'same-origin registration must pass through');
  console.log(`security guard policy: OK (${assertions} scenarios, decisions above)`);
});
