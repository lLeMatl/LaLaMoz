#!/usr/bin/env node
/* Externalize the 7 + 7 base64 part images of assets/data/workout-core.js into
   real WebP files under assets/images/parts/ and point the dataset at them.

   Why: every dashboard visit used to parse ~101 KB of base64 (104 KB gzip) that
   almost nobody ever looks at, and base64 costs a main-thread JSON.parse. The
   decoded WebP bytes are shipped as files, so:
     — dashboard critical path drops by ~76 KB gzip (~104 KB → ~28 KB),
     — the workout screen finally gets HTTP caching, lazy loading and the
       browser's own image decode (it already renders <img loading="lazy">),
     — picture quality is byte-identical: the base64 payload *is* the WebP file.

   Idempotent: re-running on an already externalized file changes nothing.
   Deterministic output so a review diff is meaningful.

   Usage:
     node scripts/perf_externalize_workout_images.mjs           # rewrite
     node scripts/perf_externalize_workout_images.mjs --check   # verify only
*/
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CORE = join(ROOT, 'assets/data/workout-core.js');
const OUT_DIR = join(ROOT, 'assets/images/parts');
const CHECK = process.argv.includes('--check');

/** "Full body" -> "full-body" (stable, ASCII, no percent-encoding in URLs). */
const slug = (name) =>
  String(name)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');

const source = readFileSync(CORE, 'utf8');
const jsonStart = source.indexOf('{');
if (jsonStart < 0) throw new Error('workout-core.js has no JSON payload');
const jsonText = source.slice(jsonStart).replace(/;\s*$/, '');
const data = JSON.parse(jsonText);

const DATA_URI = /^data:image\/webp;base64,/;
let extracted = 0;
let alreadyExternal = 0;
const written = [];

for (const field of ['part_images', 'part_thumbs']) {
  const map = data[field];
  if (!map || typeof map !== 'object') continue;
  for (const [part, value] of Object.entries(map)) {
    if (typeof value !== 'string') continue;
    if (!DATA_URI.test(value)) {
      if (value.startsWith('./assets/images/parts/')) alreadyExternal++;
      continue;
    }
    const bytes = Buffer.from(value.replace(DATA_URI, ''), 'base64');
    const name = field === 'part_thumbs' ? `${slug(part)}-thumb.webp` : `${slug(part)}.webp`;
    map[part] = `./assets/images/parts/${name}`;
    extracted++;
    written.push({ name, bytes, hash: createHash('sha256').update(bytes).digest('hex') });
  }
}

if (CHECK) {
  if (extracted > 0) {
    console.error(`perf: ${extracted} inline image(s) still embedded in workout-core.js`);
    process.exit(1);
  }
  const missing = written.filter(() => false);
  for (const [field, map] of Object.entries({ part_images: data.part_images, part_thumbs: data.part_thumbs })) {
    for (const [part, value] of Object.entries(map || {})) {
      if (typeof value !== 'string' || !value.startsWith('./assets/images/parts/')) {
        missing.push(`${field}/${part}`);
        continue;
      }
      if (!existsSync(join(ROOT, value))) missing.push(value);
    }
  }
  if (missing.length) {
    console.error('perf: referenced part image files are missing:', missing.join(', '));
    process.exit(1);
  }
  console.log(`perf: workout-core has no inline images (${alreadyExternal} external references verified)`);
  process.exit(0);
}

if (extracted === 0) {
  console.log(`perf: nothing to do — ${alreadyExternal} part image(s) are already files`);
  process.exit(0);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const { name, bytes, hash } of written) {
  const target = join(OUT_DIR, name);
  const same = existsSync(target) && createHash('sha256').update(readFileSync(target)).digest('hex') === hash;
  if (!same) writeFileSync(target, bytes);
}
writeFileSync(CORE, `window.AopWorkoutData=${JSON.stringify(data)};`);
console.log(`perf: externalized ${extracted} part image(s) -> assets/images/parts/ (${written.length} files)`);
