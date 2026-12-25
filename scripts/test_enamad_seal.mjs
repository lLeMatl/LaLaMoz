#!/usr/bin/env node
/* Regression tests for the official eNamad (نماد اعتماد الکترونیکی) integration.
 *
 * Verifies:
 *   1. Exact verbatim official snippet is present in both index.html (static HTML
 *      for crawlers & onboarded dashboard users) and aop-entry.html (welcome screen
 *      for un-onboarded visitors / payment-gateway reviewers).
 *   2. Both pages load security-guard.js?v=3, enamad.css?v=<n>, enamad-seal.js?v=1,
 *      and include https://trustseal.enamad.ir inside CSP img-src (and NOT in script-src/frame-src).
 *   3. enamad.css obeys repo invariants (no transition: all, no font-size < 12px,
 *      no .screen--welcome display override outside .active, prefers-reduced-motion,
 *      print hiding, fullscreen overlay hiding, >=48px anchor target).
 *   4. enamad-seal.js state machine handles loading, ready (>8x8), tiny 1x1 pixel fallback,
 *      error fallback, timeout fallback, late load recovery, and pre-completed images
 *      without mutating href, src, referrerpolicy, target, or code.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const EXACT_SNIPPET =
  "<a referrerpolicy='origin' target='_blank' href='https://trustseal.enamad.ir/?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY'>" +
  "<img referrerpolicy='origin' src='https://trustseal.enamad.ir/logo.aspx?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY' alt='' style='cursor:pointer' code='8wjrZyWsAKl0rZljve22zjTzRH7z0RkY'>" +
  '</a>';

const indexHtml = readFileSync('index.html', 'utf8');
const entryHtml = readFileSync('aop-entry.html', 'utf8');
const css = readFileSync('assets/css/enamad.css', 'utf8');
const jsSource = readFileSync('assets/js/enamad-seal.js', 'utf8');

for (const [name, html] of [['index.html', indexHtml], ['aop-entry.html', entryHtml]]) {
  const count = html.split(EXACT_SNIPPET).length - 1;
  assert.equal(count, 1, `${name} must contain the exact verbatim eNamad snippet once (found ${count})`);
  assert.match(html, /\.\/assets\/js\/security-guard\.js\?v=3/, `${name} must bump security-guard.js to ?v=3`);
  assert.match(html, /\.\/assets\/css\/enamad\.css\?v=\d+/, `${name} must load enamad.css?v=<n>`);
  assert.match(html, /\.\/assets\/js\/enamad-seal\.js\?v=1"\s+defer/, `${name} must defer enamad-seal.js?v=1`);

  const cspMatch = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(cspMatch, `${name} must carry a CSP meta tag`);
  const csp = cspMatch[1];
  const directives = Object.fromEntries(
    csp.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
      const [k, ...rest] = part.split(/\s+/);
      return [k.toLowerCase(), rest];
    })
  );
  assert.ok((directives['img-src'] || []).includes('https://trustseal.enamad.ir'),
    `${name}: img-src must allow https://trustseal.enamad.ir`);
  assert.ok(!(directives['script-src'] || []).includes('https://trustseal.enamad.ir'),
    `${name}: script-src must NOT allow trustseal.enamad.ir`);
  assert.ok(!(directives['frame-src'] || []).includes('https://trustseal.enamad.ir'),
    `${name}: frame-src must NOT allow trustseal.enamad.ir`);
  assert.ok(!(directives['connect-src'] || []).includes('https://trustseal.enamad.ir'),
    `${name}: connect-src must NOT allow trustseal.enamad.ir`);
}

/* index.html: footer must sit outside #root and after the boot watchdog script so test_boot_mount stays intact. */
assert.ok(indexHtml.indexOf('<footer class="aop-trust-footer') > indexHtml.indexOf('id="aop-boot"'),
  'index.html: footer must come after #aop-boot');
assert.ok(!indexHtml.includes('class="aop-trust-footer frame'),
  'index.html: footer must not use .frame class');

/* aop-entry.html: keep LaLaMoz brand literal strictly once (test_brand.mjs contract). */
assert.equal((entryHtml.match(/LaLaMoz/g) || []).length, 1,
  'aop-entry.html: LaLaMoz must still appear exactly once');

/* CSS contract checks */
assert.ok(!/transition\s*:[^;]*\ball\b/i.test(css), 'enamad.css must not use transition: all');
assert.match(css, /prefers-reduced-motion:\s*reduce/, 'enamad.css must honor prefers-reduced-motion');
assert.match(css, /@media\s+print/, 'enamad.css must hide seal in print');
for (const sel of ['html.aop-chat-open', 'html.aop-qa-open', 'html.aw-session-live', 'body.aop-workout-open', 'body:has(.aop-fs-page)']) {
  assert.ok(css.includes(sel), `enamad.css must hide footer for ${sel}`);
}
for (const m of css.matchAll(/font-size\s*:\s*([0-9.]+)(px|rem)/gi)) {
  const val = Number(m[1]);
  const unit = m[2].toLowerCase();
  assert.ok(unit === 'px' ? val >= 12 : val >= 0.75, `font-size below 12px: ${m[0]}`);
}
assert.ok(!/\.screen--welcome(?![^{]*\.active)[^{]*\{[^}]*\bdisplay\s*:/i.test(css),
  'enamad.css must never set display on .screen--welcome outside .active');
assert.ok(css.includes('min-width: 48px') && css.includes('min-height: 48px'),
  'enamad.css must enforce >= 48x48px touch targets');
assert.match(css, /\.aop-trust-footer-inner\s*\{[^}]*flex-direction:\s*column/s,
  'enamad.css must stack the dashboard footer content on narrow screens');
assert.match(css, /\.aop-trust-brand-note\s*\{[^}]*text-align:\s*center/s,
  'enamad.css must center the dashboard footer brand note on narrow screens');

/* Runtime state-machine checks for assets/js/enamad-seal.js */
function makeEl(tag, initialAttrs = {}) {
  const attrs = { ...initialAttrs };
  const listeners = new Map();
  return {
    tagName: tag,
    complete: false,
    naturalWidth: 0,
    naturalHeight: 0,
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
    setAttribute(k, v) { attrs[k] = String(v); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    emit(type) {
      for (const fn of (listeners.get(type) || []).slice()) fn({ type });
    },
    snapshotAttrs() { return { ...attrs }; },
  };
}

function bootEnamad(boxes) {
  let nextId = 1;
  const timers = new Map();
  const win = {
    document: {
      readyState: 'interactive',
      querySelectorAll(sel) { return sel === '.aop-enamad-box' ? boxes : []; },
      addEventListener() {},
    },
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  };
  vm.runInNewContext(jsSource, { window: win });
  return {
    win,
    runTimers() {
      for (const [id, entry] of [...timers.entries()]) {
        timers.delete(id);
        entry.fn();
      }
    },
    pendingTimers() { return timers.size; },
  };
}

function makeSealBox() {
  const img = makeEl('IMG', {
    referrerpolicy: 'origin',
    src: 'https://trustseal.enamad.ir/logo.aspx?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY',
    alt: '',
    style: 'cursor:pointer',
    code: '8wjrZyWsAKl0rZljve22zjTzRH7z0RkY',
  });
  const anchor = makeEl('A', {
    referrerpolicy: 'origin',
    target: '_blank',
    href: 'https://trustseal.enamad.ir/?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY',
  });
  anchor.querySelector = (s) => (s === 'img' ? img : null);
  const box = makeEl('DIV', { class: 'aop-enamad-box' });
  box.querySelector = (s) => (s === 'a' ? anchor : s === 'img' ? img : null);
  return { box, anchor, img };
}

// 1) Normal load transitions loading -> ready and leaves official attributes untouched
{
  const { box, anchor, img } = makeSealBox();
  const beforeImg = img.snapshotAttrs();
  const env = bootEnamad([box]);
  assert.equal(box.getAttribute('data-enamad-state'), 'loading');
  assert.equal(env.pendingTimers(), 1);
  assert.ok((anchor.getAttribute('aria-label') || '').includes('نماد اعتماد الکترونیکی'));
  assert.equal(anchor.getAttribute('rel'), null, 'enamad-seal.js must not mutate rel');
  assert.equal(anchor.getAttribute('referrerpolicy'), 'origin');
  assert.equal(anchor.getAttribute('target'), '_blank');
  assert.equal(anchor.getAttribute('href'), 'https://trustseal.enamad.ir/?id=9122725&Code=8wjrZyWsAKl0rZljve22zjTzRH7z0RkY');

  img.complete = true;
  img.naturalWidth = 125;
  img.naturalHeight = 136;
  img.emit('load');
  assert.equal(box.getAttribute('data-enamad-state'), 'ready');
  assert.equal(env.pendingTimers(), 0);
  assert.deepEqual(img.snapshotAttrs(), beforeImg, 'official <img> attributes must remain untouched');
}

// 2) 1x1 blank tracking/error pixel falls back cleanly
{
  const { box, img } = makeSealBox();
  bootEnamad([box]);
  img.complete = true;
  img.naturalWidth = 1;
  img.naturalHeight = 1;
  img.emit('load');
  assert.equal(box.getAttribute('data-enamad-state'), 'fallback');
}

// 3) Network error falls back cleanly
{
  const { box, img } = makeSealBox();
  const env = bootEnamad([box]);
  img.emit('error');
  assert.equal(box.getAttribute('data-enamad-state'), 'fallback');
  assert.equal(env.pendingTimers(), 0);
}

// 4) Slow network timeout shows fallback, then late real image load upgrades to ready
{
  const { box, img } = makeSealBox();
  const env = bootEnamad([box]);
  env.runTimers();
  assert.equal(box.getAttribute('data-enamad-state'), 'fallback');
  img.complete = true;
  img.naturalWidth = 125;
  img.naturalHeight = 136;
  img.emit('load');
  assert.equal(box.getAttribute('data-enamad-state'), 'ready');
}

// 5) Cached/already-complete real image moves directly to ready without timers
{
  const { box, img } = makeSealBox();
  img.complete = true;
  img.naturalWidth = 125;
  img.naturalHeight = 136;
  const env = bootEnamad([box]);
  assert.equal(box.getAttribute('data-enamad-state'), 'ready');
  assert.equal(env.pendingTimers(), 0);
}

// 6) Already-complete broken image (0x0) moves directly to fallback
{
  const { box, img } = makeSealBox();
  img.complete = true;
  img.naturalWidth = 0;
  img.naturalHeight = 0;
  const env = bootEnamad([box]);
  assert.equal(box.getAttribute('data-enamad-state'), 'fallback');
  assert.equal(env.pendingTimers(), 0);
}

console.log('test_enamad_seal: OK (verbatim markup, CSP, CSS invariants, and state machine verified)');
