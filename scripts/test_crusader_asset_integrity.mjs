import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const gameRoot = join(root, 'game');
const html = readFileSync(join(gameRoot, 'index.html'), 'utf8');
const sw = readFileSync(join(gameRoot, 'sw.js'), 'utf8');

// Vite fingerprints change on every build; the service worker's optional warm-up
// list must always follow the files actually shipped by the current entry page.
const entryAssets = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^"?]+)"/g)]
  .map((match) => match[1]);
const precacheBlock = sw.match(/c\.addAll\(\[(.*?)\]\)\.catch/s)?.[1];
assert.ok(precacheBlock, 'service worker should expose its optional game warm-up asset list');
const warmAssets = [...precacheBlock.matchAll(/'\.\/(assets\/[^']+)'/g)].map((match) => match[1]);
assert.ok(warmAssets.length >= 3, 'warm-up list should include the entry bundle and core chunks');
for (const asset of [...new Set([...entryAssets, ...warmAssets])]) {
  assert.ok(existsSync(join(gameRoot, asset)), `missing game asset: ${asset}`);
}
for (const asset of warmAssets) {
  assert.ok(entryAssets.includes(asset), `stale or unreferenced warm-up asset: ${asset}`);
}
console.log(`PASS Crusader assets: ${new Set([...entryAssets, ...warmAssets]).size} referenced build assets exist; warm-up references current hashed outputs`);
