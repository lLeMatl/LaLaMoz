import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const [source, index] = await Promise.all([
  readFile(new URL('../assets/js/ai-fast-chat.js', import.meta.url), 'utf8'),
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
]);

const observers = [];
const body = makeNode('body');
const head = makeNode('head');
const parent = makeNode('div');
const composer = makeNode('form');
const textarea = makeNode('textarea');
composer.className = 'aop-composer';
composer.appendChild(textarea);
parent.appendChild(composer);
body.appendChild(parent);

function makeNode(tag) {
  const node = {
    tagName: String(tag).toUpperCase(),
    className: '',
    children: [],
    attributes: new Map(),
    parentNode: null,
    appendChild(child) {
      detach(child);
      child.parentNode = this;
      this.children.push(child);
      recordMutation(this);
      return child;
    },
    insertBefore(child, reference) {
      const referenceIndex = this.children.indexOf(reference);
      assert.notEqual(referenceIndex, -1, 'insertBefore reference must be a child');
      detach(child);
      const index = this.children.indexOf(reference);
      child.parentNode = this;
      this.children.splice(index, 0, child);
      recordMutation(this);
      return child;
    },
    setAttribute(name, value) { this.attributes.set(name, String(value)); },
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; },
    listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; },
    click() { this.listeners.click?.({ preventDefault() {} }); },
  };
  let text = '';
  Object.defineProperty(node, 'textContent', {
    get() { return text; },
    // Setting textContent replaces the element's text child, even if the value is
    // unchanged; that produces childList records in the real DOM as well.
    set(value) { text = String(value ?? ''); recordMutation(this); },
  });
  Object.defineProperty(node, 'previousSibling', {
    get() {
      if (!this.parentNode) return null;
      const index = this.parentNode.children.indexOf(this);
      return index > 0 ? this.parentNode.children[index - 1] : null;
    },
  });
  return node;
}

function detach(node) {
  if (!node.parentNode) return;
  const oldParent = node.parentNode;
  const index = oldParent.children.indexOf(node);
  if (index >= 0) oldParent.children.splice(index, 1);
  node.parentNode = null;
  recordMutation(oldParent);
}

function insideBody(node) {
  for (let current = node; current; current = current.parentNode) {
    if (current === body) return true;
  }
  return false;
}

function recordMutation(target) {
  if (!insideBody(target)) return;
  for (const observer of observers) {
    if (observer.target === body && observer.options?.childList
      && (observer.options.subtree || target === body)) {
      observer.records.push({ type: 'childList', target });
    }
  }
}

class FakeMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.records = [];
    this.target = null;
    this.options = null;
    observers.push(this);
  }
  observe(target, options) { this.target = target; this.options = options; }
  disconnect() {}
}

function drainMutationObservers(maxPasses = 8) {
  let passes = 0;
  while (observers.some((observer) => observer.records.length)) {
    assert.ok(passes < maxPasses,
      `body MutationObserver kept scheduling itself after ${maxPasses} deliveries`);
    for (const observer of observers) {
      if (!observer.records.length) continue;
      const records = observer.records.splice(0);
      observer.callback(records, observer);
    }
    passes += 1;
  }
  return passes;
}

const local = new Map();
const sandbox = {
  MutationObserver: FakeMutationObserver,
  CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
  localStorage: {
    getItem(key) { return local.has(key) ? local.get(key) : null; },
    setItem(key, value) { local.set(key, String(value)); },
    removeItem(key) { local.delete(key); },
  },
  document: {
    readyState: 'complete',
    body,
    head,
    createElement: (tag) => makeNode(tag),
    querySelector(selector) {
      if (selector === '.aop-composer') return composer;
      if (selector === '.aop-composer textarea') return textarea;
      return null;
    },
  },
  fetch: async () => new Response('{}'),
  Response,
  addEventListener() {},
  dispatchEvent() { return true; },
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(source, sandbox);

const deliveries = drainMutationObservers();
assert.ok(sandbox.AOPFastChat, 'fast-chat controller should initialize');
assert.ok(deliveries <= 2, `composer insertion should settle quickly, got ${deliveries} observer deliveries`);
assert.equal(composer.previousSibling?.className, 'aop-fastchat-bar', 'mode bar should be inserted above the composer');
const modeBar = composer.previousSibling;
const modeButtons = modeBar.children[0].children;
assert.deepEqual(modeButtons.map((button) => button.textContent), ['خودکار', 'گفت‌وگو', 'ایجنت']);
assert.equal(modeBar.children.length, 1, 'redundant mode hint caption should not be rendered inside mode bar');
assert.ok(!source.includes('اقدام با ابزارهای داخلی و تأییدهای امن'), 'agent hint string should be removed');
assert.equal(modeButtons[0].getAttribute('aria-pressed'), 'true');
assert.equal(textarea.getAttribute('placeholder'), 'سؤال بپرس یا کاری برای انجام‌دادن بسپار…');
modeButtons[2].click();
assert.equal(sandbox.AOPFastChat.getMode(), 'tool', 'agent button must activate the existing tool mode');
assert.equal(modeButtons[2].getAttribute('aria-pressed'), 'true');
assert.equal(modeButtons[0].getAttribute('aria-pressed'), 'false');
assert.equal(modeBar.children.length, 1, 'switching to agent mode should not insert a hint caption');
assert.equal(textarea.getAttribute('placeholder'), 'کاری که می‌خوای انجام بدم رو بنویس…');
assert.match(index, /ai-fast-chat\.js\?v=(\d+)/, 'ai-fast-chat must be cache-busted');
// نسخه نباید به عدد ثابت قفل شود؛ اصل مهم «بالاتر از نسخهٔ باگ‌دار ۱» است
{
  const versions = [...index.matchAll(/ai-fast-chat\.js\?v=(\d+)/g)].map((m) => Number(m[1]));
  assert.equal(new Set(versions).size, 1, `ai-fast-chat version mismatch: ${versions.join(',')}`);
  assert.ok(versions[0] >= 2, `fixed observer script must be bumped (got v${versions[0]})`);
}

console.log('PASS — opening Chat settles the mode-bar MutationObserver without a self-triggered loop');
