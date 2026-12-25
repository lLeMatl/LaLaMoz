/* Regression test for first-water celebration (`WATER.mp4`):
   - File renamed to WATER.mp4 and original VID_20261208_124630_842.mp4 removed.
   - Zero WATER.mp4 preload/reference in initial HTML load.
   - Triggers ONLY on the very first glass of water ever recorded (total water 0 -> >= 1).
   - Full-black shadow/fade overlay, mandatory playback (no buttons, no controls, Escape/Space blocked, external pause auto-resumes).
   - Returns cleanly to the site on `ended` (restores inert, scroll, focus) and never replays.
   - Existing users who already had water recorded on load are marked without retroactive interruption. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');

// 1. Asset verification
assert.ok(existsSync(join(ROOT, 'WATER.mp4')), 'WATER.mp4 must exist at repository root');
assert.ok(!existsSync(join(ROOT, 'VID_20261208_124630_842.mp4')), 'Original VID_20261208_124630_842.mp4 must be removed');
const waterSize = statSync(join(ROOT, 'WATER.mp4')).size;
assert.ok(waterSize > 100_000 && waterSize < 2_373_502, `WATER.mp4 should be size-optimized (<2,373,502 B), got ${waterSize}`);

const indexHtml = readFileSync(join(ROOT, 'index.html'), 'utf8');
assert.ok(!/<video[^>]*WATER\.mp4/i.test(indexHtml), 'index.html must not eagerly embed WATER.mp4');
assert.ok(!/rel=["']preload["'][^>]*WATER\.mp4/i.test(indexHtml), 'index.html must not preload WATER.mp4');
assert.ok(/media-src[^"]*['"]self['"]/i.test(indexHtml), 'index.html CSP media-src must allow same-origin WATER.mp4');

const css = readFileSync(join(ROOT, 'assets/css/app.css'), 'utf8');
assert.ok(css.includes('.aop-quest-reward') && css.includes('background:#000') && css.includes('box-shadow:inset'), 'app.css must define full black shadow/fade overlay');

const scriptSrc = readFileSync(join(ROOT, 'assets/js/quest-reward.js'), 'utf8');

function createDomEnv(initialStorage = {}) {
  const storage = new Map(Object.entries(initialStorage));
  const timers = [];
  let timerSeq = 1;
  const docListeners = new Map();
  const winListeners = new Map();
  let storeSub = null;
  let storeState = initialStorage['aop.state.v1'] ? JSON.parse(initialStorage['aop.state.v1']) : null;

  class FakeEvent {
    constructor(type, props = {}) {
      this.type = type;
      Object.assign(this, props);
      this.defaultPrevented = false;
      this.propagationStopped = false;
    }
    preventDefault() { this.defaultPrevented = true; }
    stopImmediatePropagation() { this.propagationStopped = true; }
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.dataset = {};
      this.style = {};
      this.inert = false;
      this.tabIndex = 0;
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this.isConnected = false;
      this.controls = false;
      this.muted = false;
      this.ended = false;
      this.playsInline = false;
      this.preload = '';
      this.src = '';
      this.playCalls = 0;
      this.pauseCalls = 0;
      this.loadCalls = 0;
      const self = this;
      this.classList = {
        add(...cls) {
          const set = new Set(self.className.split(/\s+/).filter(Boolean));
          cls.forEach(c => set.add(c));
          self.className = [...set].join(' ');
        },
        remove(...cls) {
          const set = new Set(self.className.split(/\s+/).filter(Boolean));
          cls.forEach(c => set.delete(c));
          self.className = [...set].join(' ');
        },
        contains(c) {
          return self.className.split(/\s+/).filter(Boolean).includes(c);
        }
      };
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === 'src') this.src = String(v);
    }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k === 'src') this.src = '';
    }
    appendChild(child) {
      child.parentNode = this;
      child.isConnected = true;
      this.children.push(child);
      return child;
    }
    remove() {
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        this.parentNode = null;
      }
      this.isConnected = false;
    }
    focus() { document.activeElement = this; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(ev) {
      const list = this.listeners.get(ev.type) || [];
      for (const fn of [...list]) fn(ev);
      return !ev.defaultPrevented;
    }
    play() {
      this.playCalls++;
      return env.playImpl ? env.playImpl(this) : Promise.resolve();
    }
    pause() { this.pauseCalls++; }
    load() { this.loadCalls++; }
  }

  const rootEl = new FakeElement('div');
  rootEl.id = 'root';
  rootEl.isConnected = true;
  const triggerBtn = new FakeElement('button');
  triggerBtn.isConnected = true;

  const body = new FakeElement('body');
  body.isConnected = true;
  body.style = { overflow: '' };
  body.appendChild(rootEl);
  body.appendChild(triggerBtn);

  const document = {
    readyState: 'complete',
    body,
    activeElement: triggerBtn,
    createElement: (tag) => new FakeElement(tag),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners.has(type)) return;
      docListeners.set(type, docListeners.get(type).filter(f => f !== fn));
    },
    dispatchKey(key) {
      const ev = new FakeEvent('keydown', { key });
      for (const fn of [...(docListeners.get('keydown') || [])]) {
        fn(ev);
        if (ev.propagationStopped) break;
      }
      return ev;
    }
  };

  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };

  const window = {
    document,
    localStorage,
    HTMLElement: FakeElement,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (cb) => { cb(); return 1; },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!winListeners.has(type)) return;
      winListeners.set(type, winListeners.get(type).filter(f => f !== fn));
    },
    dispatchStorage(evProps) {
      const ev = new FakeEvent('storage', evProps);
      for (const fn of [...(winListeners.get('storage') || [])]) fn(ev);
    },
    setTimeout(fn, ms) {
      const id = timerSeq++;
      timers.push({ id, fn, ms: Number(ms) || 0, done: false });
      return id;
    },
    clearTimeout(id) {
      const t = timers.find(x => x.id === id);
      if (t) t.done = true;
    },
    AOP: {
      store: {
        get: () => storeState,
        subscribe: (fn) => { storeSub = fn; return () => { storeSub = null; }; },
        setState(next) {
          storeState = next;
          if (storeSub) storeSub();
        }
      }
    }
  };
  window.window = window;

  const env = {
    window,
    document,
    localStorage,
    rootEl,
    triggerBtn,
    FakeEvent,
    playImpl: null,
    flushTimers(maxMs = Infinity) {
      let ran = true;
      while (ran) {
        ran = false;
        for (const t of [...timers]) {
          if (!t.done && t.ms <= maxMs) {
            t.done = true;
            ran = true;
            t.fn();
          }
        }
      }
    }
  };

  vm.runInNewContext(scriptSrc, {
    window,
    document,
    localStorage,
    HTMLElement: FakeElement,
    requestAnimationFrame: window.requestAnimationFrame,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
  });

  // Run initial attachStore(0)
  env.flushTimers(0);
  return env;
}

// Scenario A: Fresh user logs 1st glass of water -> mandatory black fade + WATER.mp4 -> finishes -> returns to site
{
  const initialState = {
    settings: { onboarded: true },
    quests: [],
    health: {}
  };
  const env = createDomEnv({ 'aop.state.v1': JSON.stringify(initialState) });

  // Update with 0 water -> nothing happens
  env.window.AOP.store.setState({
    settings: { onboarded: true },
    quests: [],
    health: { '2026-12-08': { date: '2026-12-08', water: 0 } }
  });
  assert.equal(env.document.body.children.filter(el => el.classList.contains('aop-quest-reward')).length, 0, 'No overlay at 0 glasses');

  // User drinks 1 glass of water!
  env.window.AOP.store.setState({
    settings: { onboarded: true },
    quests: [],
    health: { '2026-12-08': { date: '2026-12-08', water: 1 } }
  });

  const overlays = env.document.body.children.filter(el => el.classList.contains('aop-quest-reward'));
  assert.equal(overlays.length, 1, 'Overlay mounted immediately on first glass of water');
  const layer = overlays[0];
  assert.ok(layer.classList.contains('aop-water-reward'), 'Overlay carries aop-water-reward class');
  assert.ok(layer.classList.contains('is-visible'), 'Overlay transitions to full black');
  assert.equal(layer.getAttribute('role'), null, 'Mandatory overlay must NOT have role=dialog so dialog-accessibility Escape cannot close it');
  assert.equal(env.rootEl.inert, true, 'Background site is made inert during transition');
  assert.equal(env.document.body.style.overflow, 'hidden', 'Page scroll is locked');
  assert.equal(layer.children.length, 1, 'Video mounted synchronously inside gesture with zero buttons or controls');
  const video = layer.children[0];
  assert.equal(video.tagName, 'VIDEO');
  assert.equal(video.src, './WATER.mp4');
  assert.equal(video.controls, false, 'Video controls must be false');
  assert.equal(video.playCalls, 1, 'video.play() invoked synchronously inside user click/tap gesture');

  // Simulate playing
  video.dispatchEvent(new env.FakeEvent('playing'));
  assert.ok(video.classList.contains('is-playing'), 'Video fades in smoothly once playing');
  assert.equal(env.localStorage.getItem('aop.reward.first-water.v1'), 'played', 'Marked played once playback starts');

  // Mandatory enforcement: Escape, Space, K must be intercepted and MUST NOT close the overlay
  for (const key of ['Escape', ' ', 'k', 'ArrowRight', 'MediaPlayPause']) {
    const ev = env.document.dispatchKey(key);
    assert.equal(ev.defaultPrevented, true, `${key} key must be prevented`);
    assert.equal(ev.propagationStopped, true, `${key} propagation must be stopped`);
  }
  assert.equal(layer.isConnected, true, 'Escape/keys cannot skip mandatory WATER.mp4');

  // External pause (e.g. headset unplug / OS pause) must auto-resume
  video.dispatchEvent(new env.FakeEvent('pause'));
  assert.equal(video.playCalls, 2, 'External pause while not ended must automatically resume play()');

  // Video ends naturally -> fades out and returns to site
  video.dispatchEvent(new env.FakeEvent('ended'));
  assert.equal(layer.classList.contains('is-visible'), false, 'Overlay fades out on ended');
  env.flushTimers(900);
  assert.equal(layer.isConnected, false, 'Overlay removed from DOM after fade-out');
  assert.equal(env.rootEl.inert, false, 'Site inert restored');
  assert.equal(env.document.body.style.overflow, '', 'Body scroll restored');
  assert.equal(env.document.activeElement, env.triggerBtn, 'Focus restored to previous trigger element');

  // Drinking 2nd glass or resetting today to 0 then 1 again must NEVER replay
  env.window.AOP.store.setState({
    settings: { onboarded: true },
    quests: [],
    health: { '2026-12-08': { date: '2026-12-08', water: 0 } }
  });
  env.window.AOP.store.setState({
    settings: { onboarded: true },
    quests: [],
    health: { '2026-12-08': { date: '2026-12-08', water: 2 } }
  });
  assert.equal(env.document.body.children.filter(el => el.classList.contains('aop-quest-reward')).length, 0, 'Never replays after first time');
}

// Scenario B: Existing user who already drank water in historical state does NOT get interrupted
{
  const existingUser = {
    settings: { onboarded: true },
    quests: [],
    health: { '2026-12-01': { date: '2026-12-01', water: 5 } }
  };
  const env = createDomEnv({ 'aop.state.v1': JSON.stringify(existingUser) });
  assert.equal(env.localStorage.getItem('aop.reward.first-water.v1'), 'played', 'Existing user with historical water is marked played');
  env.window.AOP.store.setState({
    settings: { onboarded: true },
    quests: [],
    health: {
      '2026-12-01': { date: '2026-12-01', water: 5 },
      '2026-12-08': { date: '2026-12-08', water: 1 }
    }
  });
  assert.equal(env.document.body.children.filter(el => el.classList.contains('aop-quest-reward')).length, 0, 'Existing user is not interrupted');
}

// Scenario C: Unmuted autoplay blocked by browser -> falls back to muted mandatory playback seamlessly
{
  const initialState = { settings: { onboarded: true }, quests: [], health: {} };
  const env = createDomEnv({ 'aop.state.v1': JSON.stringify(initialState) });
  env.playImpl = (video) => video.muted ? Promise.resolve() : Promise.reject(new Error('NotAllowedError'));

  env.window.AOP.store.setState({
    settings: { onboarded: true },
    quests: [],
    health: { '2026-12-08': { date: '2026-12-08', water: 1 } }
  });
  env.flushTimers(900);
  const layer = env.document.body.children.find(el => el.classList.contains('aop-quest-reward'));
  const video = layer.children[0];
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(video.muted, true, 'Falls back to muted if browser blocks unmuted play');
  assert.equal(video.playCalls, 2, 'Retried play() muted');
  assert.equal(layer.isConnected, true, 'Overlay stays open playing muted fallback');
}

// Scenario D: Server hydration via storage event updates historical water silently without playing
{
  const env = createDomEnv({ 'aop.state.v1': JSON.stringify({ settings: { onboarded: true }, quests: [], health: {} }) });
  const hydratedRaw = JSON.stringify({
    settings: { onboarded: true },
    quests: [],
    health: { '2026-12-02': { date: '2026-12-02', water: 3 } }
  });
  env.localStorage.setItem('aop.state.v1', hydratedRaw);
  env.window.dispatchStorage({ key: 'aop.state.v1', newValue: hydratedRaw });
  env.window.AOP.store.setState(JSON.parse(hydratedRaw));
  env.flushTimers(10);
  assert.equal(env.document.body.children.filter(el => el.classList.contains('aop-quest-reward')).length, 0, 'Server hydration does not falsely trigger video');
  assert.equal(env.localStorage.getItem('aop.reward.first-water.v1'), 'played', 'Hydrated water marks played');
}

console.log('PASS — WATER.mp4 optimization, synchronous user-gesture playback, mandatory buttonless black overlay, Escape/pause lock, hydration safety, and clean return to site');
