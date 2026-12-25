/* The active tab has one indicator in its icon, not a second CSS-generated one. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const js = await read('assets/js/app.js');
const css = await read('assets/css/premium.css');
const html = await read('index.html');
const nav = js.match(/className:"aop-bottom-five",children:\[[\s\S]*?\}\)\}\)\}\)\]\}\)\}/);
assert.ok(nav, 'bottom navigation not found');
assert.equal((nav[0].match(/h-\[2px\] w-6/g) || []).length, 1, 'active icon needs exactly one indicator');
assert.doesNotMatch(css, /nav\.fixed\.bottom-0\s+button\[aria-current=[^\]]+\]::(?:before|after)\s*\{/, 'a pseudo-element duplicates the active indicator');
assert.match(html, /premium\.css\?v=5/, 'updated stylesheet must be cache-busted');
console.log('PASS — one active bottom navigation indicator');
